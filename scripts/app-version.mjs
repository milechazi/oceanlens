// Android 覆盖安装版本号管理（零依赖，只用 node 内置 API + 系统 git 命令）
//
// 背景：Android 覆盖安装只认 versionCode，versionName 只是展示用。
// 以前 apps/client/manifest.json 里的 versionCode 长期停在 "300"，
// 打包出来的 APK versionCode 永远是 300，手机上覆盖安装就不生效（系统认为是同一个包）。
//
// 版本记录在哪（这是本文件最重要的一条设计）：
//   权威记录 = <git 公共目录>/oceanlens/app-version.json
//   也就是 `git rev-parse --git-common-dir` 指到的那个 .git 目录（同一个仓库的所有 worktree 共享它）。
//   不能放在工作树里：工作树里的文件会被 `git restore` / 新 worktree / 新 clone 拉回到旧值，
//   旧版脚本就是这样在「状态回退到 300」后反复发出同一个 310。
//   仓库里仍保留 apps/client/version-state.json，但它的语义变成「提交进仓库的兜底下限」
//   （committedFloor）：只在独立 clone（全新 .git，读不到共享记录）时兜底，并会在输出里提示风险。
//
// 并发：所有 prepare 都要先原子创建锁文件（O_CREAT|O_EXCL，也就是 fs.openSync(..., 'wx')），
// 拿不到锁就短间隔重试；超过锁等待超时直接报错退出且不产生版本码；持有超过陈旧阈值视为崩溃残留锁，可被清理。
//
// manifest.json 里带 /* 注释 */（JSONC），JSON.parse 读不了，所以这里按行做定点文本替换，
// 缩进、"键" : "值" 的空格风格、注释和其它字段全部原样保留。
//
// 用法：
//   node scripts/app-version.mjs show              # 查看 manifest / 共享记录 / 兜底下限（只读）
//   node scripts/app-version.mjs prepare           # 打包前调用：算本次 versionCode 并写回
//   node scripts/app-version.mjs check             # 校验模式：拦住手工回退的版本码
//   node scripts/app-version.mjs prepare --root <目录>   # 指定含 manifest.json 的目录（测试用）
//
// 退出码：0 正常；1 版本码规则被破坏（疑似手工回退）；2 用法、锁等待或文件读写错误。

import {
	closeSync,
	existsSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync,
	writeFileSync,
	writeSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = dirname(SCRIPT_DIR)
// 默认操作仓库里的 apps/client，由脚本自身位置推导，不写死绝对路径
const DEFAULT_CLIENT_ROOT = join(REPO_ROOT, 'apps', 'client')
const MANIFEST_NAME = 'manifest.json'
const STATE_NAME = 'version-state.json'
const TAG = '[app-version]'

// 共享记录落在 git 公共目录下的子目录，避免和 git 自己的文件混在一起
const RECORD_DIR_NAME = 'oceanlens'
const RECORD_NAME = 'app-version.json'
const LOCK_NAME = 'app-version.lock'
// 历史条目封顶，避免记录文件无限膨胀
const HISTORY_LIMIT = 50
// 锁等待与陈旧阈值（测试可用环境变量缩短，默认值即正式行为）
const LOCK_TIMEOUT_MS = readPositiveIntEnv('OCEANLENS_APP_VERSION_LOCK_TIMEOUT_MS', 5000)
const LOCK_STALE_MS = readPositiveIntEnv('OCEANLENS_APP_VERSION_LOCK_STALE_MS', 30000)
const LOCK_RETRY_MS = 30
// 便于离线测试与特殊布局覆盖共享记录位置；默认必须走 git
const GIT_DIR_ENV = 'OCEANLENS_APP_VERSION_GIT_DIR'

const FLOOR_NOTE = '仓库内兜底的「已发码下限」；跨工作树的权威记录在 <git 公共目录>/oceanlens/app-version.json，本文件只在独立 clone（全新 .git）时兜底。prepare 后请与 manifest.json 一起提交。'

class CliError extends Error {
	constructor(message, exitCode) {
		super(message)
		this.exitCode = exitCode ?? 1
	}
}

function readPositiveIntEnv(name, fallback) {
	const raw = process.env[name]
	if (!raw) return fallback
	const value = Number(raw)
	return Number.isSafeInteger(value) && value > 0 ? value : fallback
}

function write(text) {
	process.stdout.write(text + '\n')
}

function writeErr(text) {
	process.stderr.write(text + '\n')
}

function sleepSync(ms) {
	const shared = new Int32Array(new SharedArrayBuffer(4))
	Atomics.wait(shared, 0, 0, ms)
}

// 读 manifest.json 里的字符串字段：只认「行首（允许缩进）+ 字段名」的写法，
// 这样 /* 注释 */ 里出现的同名文字不会被误匹配。
function readManifestField(source, key) {
	const pattern = new RegExp('^[\\t ]*"' + key + '"[\\t ]*:[\\t ]*"([^"\\r\\n]*)"', 'm')
	const match = pattern.exec(source)
	if (!match) {
		throw new CliError('无法在 manifest.json 中解析字段 "' + key + '"（文件格式可能被改坏了）', 2)
	}
	return match[1]
}

// 只替换 versionCode 的值，其它字节（缩进、空格风格、注释、尾换行）保持不动
function replaceManifestField(source, key, value) {
	const count = source.match(new RegExp('^[\\t ]*"' + key + '"[\\t ]*:', 'gm'))?.length ?? 0
	if (count !== 1) {
		throw new CliError('manifest.json 中字段 "' + key + '" 出现了 ' + count + ' 次，无法安全改写', 2)
	}
	const pattern = new RegExp('^([\\t ]*"' + key + '"[\\t ]*:[\\t ]*")([^"\\r\\n]*)(")', 'm')
	return source.replace(pattern, (whole, head, old, tail) => head + String(value) + tail)
}

function parseVersionCode(raw, origin) {
	if (!/^\d+$/.test(raw)) {
		throw new CliError(origin + ' 里的 versionCode 不是纯数字字符串：' + JSON.stringify(raw), 2)
	}
	const code = Number(raw)
	if (!Number.isSafeInteger(code) || code <= 0) {
		throw new CliError(origin + ' 里的 versionCode 取值非法：' + raw, 2)
	}
	return code
}

// 原子写：先写同目录临时文件再 rename 覆盖，中途出错不会留下半个文件
function atomicWrite(path, content) {
	const temp = path + '.tmp-' + process.pid
	try {
		writeFileSync(temp, content, 'utf8')
		renameSync(temp, path)
	} catch (error) {
		try {
			unlinkSync(temp)
		} catch (ignored) {
			// 临时文件可能压根没建出来，忽略清理失败
		}
		throw new CliError('写入失败（' + path + '）：' + error.message, 2)
	}
}

// git 公共目录：同一个仓库的所有 worktree 共享它，所以把版本记录放这里才能跨工作树不重复发码。
// 注意用 clientRoot 作为 git 的工作目录，而不是当前 cwd —— 打包哪个 checkout 就查哪个 checkout 的 git。
function resolveGitCommonDir(clientRoot) {
	const result = spawnSync('git', ['rev-parse', '--git-common-dir'], { cwd: clientRoot, encoding: 'utf8' })
	if (result.error) {
		return { dir: '', reason: 'git 命令不可用：' + (result.error.code ?? result.error.message) }
	}
	if (result.status !== 0) {
		const stderr = (result.stderr || '').trim().split(/\r?\n/)[0] ?? ''
		return { dir: '', reason: stderr || 'git rev-parse 退出码 ' + result.status }
	}
	let text = (result.stdout || '').trim().split(/\r?\n/)[0] ?? ''
	if (!text) return { dir: '', reason: 'git rev-parse --git-common-dir 没有输出' }
	// 主工作树返回相对路径 ".git"，链接工作树返回绝对路径；统一解析成绝对路径
	if (text.length > 1 && text.startsWith('"') && text.endsWith('"')) {
		text = text.slice(1, -1)
	}
	return { dir: isAbsolute(text) ? text : resolve(clientRoot, text), reason: '' }
}

function gitBranch(clientRoot) {
	const result = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: clientRoot, encoding: 'utf8' })
	if (result.error || result.status !== 0) return ''
	return (result.stdout || '').trim().split(/\r?\n/)[0] ?? ''
}

function resolvePaths(root) {
	const clientRoot = root ? resolve(process.cwd(), root) : DEFAULT_CLIENT_ROOT
	const manifestPath = join(clientRoot, MANIFEST_NAME)
	if (!existsSync(manifestPath)) {
		throw new CliError('找不到 manifest.json：' + manifestPath, 2)
	}
	return { clientRoot, manifestPath, statePath: join(clientRoot, STATE_NAME) }
}

// 共享记录位置。环境变量覆盖只用于离线测试/特殊布局，默认一定走 git 公共目录。
function resolveRecord(paths) {
	const override = (process.env[GIT_DIR_ENV] || '').trim()
	if (override) {
		const gitDir = resolve(process.cwd(), override)
		const dir = join(gitDir, RECORD_DIR_NAME)
		return {
			available: true,
			gitDir,
			dir,
			recordPath: join(dir, RECORD_NAME),
			lockPath: join(dir, LOCK_NAME),
			source: GIT_DIR_ENV + ' 环境变量（测试/特殊布局覆盖）',
			reason: '',
		}
	}
	const { dir: gitDir, reason } = resolveGitCommonDir(paths.clientRoot)
	if (!gitDir) {
		return {
			available: false,
			gitDir: '',
			dir: '',
			recordPath: '',
			lockPath: '',
			source: 'git rev-parse --git-common-dir',
			reason,
		}
	}
	const dir = join(gitDir, RECORD_DIR_NAME)
	return {
		available: true,
		gitDir,
		dir,
		recordPath: join(dir, RECORD_NAME),
		lockPath: join(dir, LOCK_NAME),
		source: 'git rev-parse --git-common-dir',
		reason: '',
	}
}

function readManifest(paths) {
	const source = readFileSync(paths.manifestPath, 'utf8')
	const versionName = readManifestField(source, 'versionName')
	const versionCodeText = readManifestField(source, 'versionCode')
	return { source, versionName, versionCodeText, versionCode: parseVersionCode(versionCodeText, 'manifest.json') }
}

// 仓库兜底文件（committedFloor）。兼容旧字段 highestIssuedCode（bc0bdb8 的写法），
// 文件缺失时按 0 处理；它只当下限，不参与「权威已发码」判定。
function readCommittedFloor(statePath) {
	if (!existsSync(statePath)) {
		return { floor: 0, raw: null, exists: false, legacy: false }
	}
	const text = readFileSync(statePath, 'utf8')
	let parsed
	try {
		parsed = JSON.parse(text)
	} catch (error) {
		throw new CliError('版本兜底文件解析失败（' + statePath + '）：' + error.message, 2)
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new CliError('版本兜底文件内容不是 JSON 对象：' + statePath, 2)
	}
	const legacy = parsed.committedFloor === undefined && parsed.highestIssuedCode !== undefined
	const code = parsed.committedFloor !== undefined ? parsed.committedFloor : parsed.highestIssuedCode
	if (code === undefined) {
		return { floor: 0, raw: parsed, exists: true, legacy: false }
	}
	if (!Number.isSafeInteger(code) || code < 0) {
		throw new CliError('版本兜底文件的 committedFloor 非法：' + JSON.stringify(code), 2)
	}
	return { floor: code, raw: parsed, exists: true, legacy }
}

// 共享记录：不存在返回 null（独立 clone / 首次运行）
function readRecord(recordPath) {
	if (!recordPath || !existsSync(recordPath)) return null
	const text = readFileSync(recordPath, 'utf8')
	let parsed
	try {
		parsed = JSON.parse(text)
	} catch (error) {
		throw new CliError('共享版本记录解析失败（' + recordPath + '）：' + error.message, 2)
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new CliError('共享版本记录内容不是 JSON 对象：' + recordPath, 2)
	}
	const code = parsed.highestPreparedCode
	if (!Number.isSafeInteger(code) || code < 0) {
		throw new CliError('共享版本记录的 highestPreparedCode 非法：' + JSON.stringify(code), 2)
	}
	return {
		highestPreparedCode: code,
		history: Array.isArray(parsed.history) ? parsed.history : [],
		raw: parsed,
	}
}

// 已知的最高「已准备/已发出」版本码 = max(共享记录, 仓库兜底)。
// 任何情况下 prepare 都不得产出比它更低（或与它相等而被再次使用）的版本码。
function knownCeiling(record, floor) {
	return Math.max(record ? record.highestPreparedCode : 0, floor)
}

// ---- 并发锁 ----

function describeLock(lockPath) {
	try {
		const stat = statSync(lockPath)
		let content = ''
		try {
			content = readFileSync(lockPath, 'utf8')
		} catch (ignored) {
			// 锁文件可能刚被释放，读不到就当没有额外信息
		}
		const pid = /^pid=(\d+)/m.exec(content)?.[1] ?? ''
		return { exists: true, ageMs: Date.now() - stat.mtimeMs, pid }
	} catch (error) {
		if (error.code === 'ENOENT') return { exists: false, ageMs: 0, pid: '' }
		throw new CliError('读取版本号锁失败（' + lockPath + '）：' + error.message, 2)
	}
}

// 原子创建锁文件（O_CREAT|O_EXCL）：同一瞬间只有一个进程能建成功。
function acquireLock(lockPath, lockDir, holder) {
	try {
		mkdirSync(lockDir, { recursive: true })
	} catch (error) {
		throw new CliError('无法创建共享版本记录目录（' + lockDir + '）：' + error.message, 2)
	}
	const deadline = Date.now() + LOCK_TIMEOUT_MS
	let staleNotice = ''
	for (;;) {
		let fd = null
		try {
			fd = openSync(lockPath, 'wx')
			writeSync(fd, 'pid=' + process.pid + '\nsince=' + new Date().toISOString() + '\nholder=' + holder + '\n')
			closeSync(fd)
			fd = null
			return { staleNotice }
		} catch (error) {
			if (fd !== null) {
				try {
					closeSync(fd)
				} catch (ignored) {
					// 已拿到 fd 但写失败时尽力关闭，避免句柄泄漏
				}
			}
			if (error.code !== 'EEXIST') {
				throw new CliError('创建版本号锁失败（' + lockPath + '）：' + error.message, 2)
			}
		}
		// 锁被别人持有：先判断是不是崩溃留下的陈旧锁（持有时间超过阈值即可清理）
		const info = describeLock(lockPath)
		if (info.exists && info.ageMs > LOCK_STALE_MS) {
			try {
				unlinkSync(lockPath)
				staleNotice = '清理陈旧锁（已持有 ' + Math.round(info.ageMs / 1000) + 's，超过 ' + Math.round(LOCK_STALE_MS / 1000) + 's 阈值，pid=' + (info.pid || '未知') + '）'
				continue
			} catch (error) {
				if (error.code !== 'ENOENT') {
					throw new CliError('清理陈旧版本号锁失败（' + lockPath + '）：' + error.message, 2)
				}
			}
		}
		if (Date.now() >= deadline) {
			throw new CliError(
				TAG + ' 等待版本号锁超时（' + LOCK_TIMEOUT_MS + 'ms）：' + lockPath + '\n' +
				'  另一个 prepare 正在发码（持有者 pid=' + (info.pid || '未知') + '）。本次未产生任何版本码，可稍后重跑；' +
				'若确认残留（例如持有超过 ' + Math.round(LOCK_STALE_MS / 1000) + 's 会自动清理，也可手动删除该锁文件）后重试。', 2)
		}
		sleepSync(LOCK_RETRY_MS)
	}
}

function releaseLock(lockPath) {
	try {
		unlinkSync(lockPath)
	} catch (error) {
		if (error.code !== 'ENOENT') {
			writeErr(TAG + ' 警告：释放版本号锁失败（' + lockPath + '）：' + error.message)
		}
	}
}

// ---- 命令 ----

// show：只读，不改任何文件；顺带打印 HBuilderX 图形界面云打包的核对步骤（不消耗版本码）
function commandShow(paths) {
	const manifest = readManifest(paths)
	const floorInfo = readCommittedFloor(paths.statePath)
	const record = readRecord(resolveRecord(paths).recordPath)
	const ceiling = knownCeiling(record, floorInfo.floor)
	write(TAG + ' versionName=' + manifest.versionName + ' manifestVersionCode=' + manifest.versionCode)
	write(TAG + ' 共享记录：' + (record ? resolveRecord(paths).recordPath + ' highestPreparedCode=' + record.highestPreparedCode : '（尚不存在，本次运行不会创建）'))
	write(TAG + ' 仓库兜底：' + paths.statePath + ' committedFloor=' + floorInfo.floor + (floorInfo.exists ? '' : '（文件不存在，按 0 处理）'))
	write(TAG + ' 已知最高已准备码=' + ceiling)
	write(TAG + ' 结论：' + (manifest.versionCode < ceiling
		? '异常，manifest.versionCode 低于已发出的最高版本码，需要 prepare 修复'
		: '正常，manifest.versionCode 不低于已发出的最高版本码'))
	writeGuiSteps(manifest.versionCode, manifest.versionName)
}

function writeGuiSteps(versionCode, versionName) {
	write(TAG + ' HBuilderX 图形界面云打包步骤（以下只是提示，本命令不再消耗任何版本码）：')
	write(TAG + '   1. 用 HBuilderX 打开 apps/client 目录；')
	write(TAG + '   2. 打开 manifest.json 可视化界面「基础配置」，核对 应用版本名称=' + versionName +
		'、应用版本号=' + versionCode + '（必须与上面 manifestVersionCode 一致，不要手改小）；')
	write(TAG + '   3. 菜单「发行 → 原生 App-云打包」，勾选 Android，等待云端出包；')
	write(TAG + '   4. 核对 APK：aapt dump badging <apk> | findstr package  —— versionCode 必须等于 ' + versionCode + '；')
	write(TAG + '   5. 可选验签：apksigner verify --print-certs <apk>')
	write(TAG + '   注意：HBuilderX 界面点「云打包」不会调用任何脚本，机制上拦不住重复发码，只能靠第 2、4 步人工核对。')
}

// check：只读校验，拦「有人把 versionCode 手改回退」与「重复用已发码」，适合放进 CI / 提交前门禁
// warnOnly：只告警不改退出码，供 h5 构建使用 —— h5 不用 versionCode，别的 worktree 已 prepare 时
// 不能因为它把 manifest 顶高就拦死与版本号无关的 h5 构建。
function commandCheck(paths, { warnOnly = false } = {}) {
	const manifest = readManifest(paths)
	const floorInfo = readCommittedFloor(paths.statePath)
	const location = resolveRecord(paths)
	const record = readRecord(location.recordPath)
	const ceiling = knownCeiling(record, floorInfo.floor)

	if (!location.available) {
		writeErr(TAG + ' 提示：定位不到 git 公共目录（' + location.reason + '），本次只按仓库兜底值 ' +
			floorInfo.floor + ' 与 manifest 比对；跨工作树的已发码记录用不上。')
	} else if (!record) {
		writeErr(TAG + ' 提示：共享记录不存在（' + location.recordPath + '），按仓库兜底值 ' +
			floorInfo.floor + ' 做下限检查；独立 clone / 首次运行属于这种情况，仍可能重发旧码。')
	}
	if (floorInfo.legacy) {
		writeErr(TAG + ' 提示：' + paths.statePath + ' 用的是旧字段 highestIssuedCode（等价于 committedFloor）。')
	}
	if (manifest.versionCode < ceiling) {
		const detail = TAG + ' check 失败：manifest.json 的 versionCode=' + manifest.versionCode +
			' 低于已发出的最高版本码 ' + ceiling + '。\n' +
			'  Android 覆盖安装会因为版本码变小而被系统当成降级，请执行 ' +
			'`node scripts/app-version.mjs prepare` 让它自动抬到 ' + (ceiling + 1) + '，或手工填一个 >= ' + ceiling + ' 的值。'
		if (!warnOnly) throw new CliError(detail, 1)
		writeErr(TAG + ' check 告警（--warn-only，不中止本次构建）：manifest.json 的 versionCode=' +
			manifest.versionCode + ' 低于已知最高已准备码 ' + ceiling + '。\n' +
			'  h5 构建不使用 versionCode，继续构建；若要打 Android 包，先执行 `npm run pack:android` 或 ' +
			'`node scripts/app-version.mjs prepare`（会抬到 ' + (ceiling + 1) + '）。')
		return
	}
	write(TAG + ' check 通过：versionName=' + manifest.versionName + ' versionCode=' + manifest.versionCode +
		' 已知最高已准备码=' + ceiling +
		'（共享记录=' + (record ? record.highestPreparedCode : '无') + ' 仓库兜底=' + floorInfo.floor + '）')
}

// prepare：打包前调用。加锁 → 读共享记录/兜底/manifest → 算版本码 → 先写共享记录 → 再写兜底与 manifest → 解锁
function commandPrepare(paths) {
	// 先做一次只读解析，manifest 坏了就别去抢锁、也别留任何痕迹
	readManifest(paths)
	const location = resolveRecord(paths)
	const holder = paths.clientRoot
	const lock = location.available ? acquireLock(location.lockPath, location.dir, holder) : { staleNotice: '' }
	try {
		const manifest = readManifest(paths)
		const floorInfo = readCommittedFloor(paths.statePath)
		const record = readRecord(location.recordPath)
		const previousCode = manifest.versionCode
		const recordCode = record ? record.highestPreparedCode : 0
		const ceil = knownCeiling(record, floorInfo.floor)

		// 三种来源，按优先级：
		//   1. 手动提高：manifest 已经比已知最高码更大了，就沿用它（绝不回退到 ceil+1）
		//   2. 已被用过：共享记录或仓库兜底说「这个码发过了」，就在已知最高码上 +1
		//   3. 沿用 manifest：只在「没有任何记录说它被用过」时（首次运行 / 独立 clone 且兜底更低）
		let nextCode
		let reason
		if (previousCode > ceil) {
			nextCode = previousCode
			reason = '沿用manifest（当前值 ' + previousCode + ' 高于已知最高码 ' + ceil + '，视为手动提高，不回落）'
		} else if (record && recordCode >= previousCode) {
			nextCode = ceil + 1
			reason = '自动+1（共享记录已准备 ' + recordCode + '，含兜底后最高 ' + ceil + '）'
		} else if (floorInfo.floor >= previousCode) {
			nextCode = ceil + 1
			reason = '自动+1（无共享记录，但仓库兜底 ' + floorInfo.floor + ' 说该码已发出）'
		} else {
			nextCode = previousCode
			reason = '沿用manifest（尚无记录说该码被用过）'
		}

		// 兜底断言：任何分支都不允许产出 ≤ 已知最高码 的版本码（除非是上面明确的手动提高分支）
		if (nextCode < ceil || (nextCode === ceil && previousCode <= ceil && !(previousCode === nextCode && previousCode > ceil))) {
			throw new CliError(TAG + ' 内部错误：算出的 versionCode=' + nextCode + ' 不高于已知最高已发码 ' + ceil + '，已中止且未写任何文件', 1)
		}

		// 顺序很关键：先写共享记录（跨工作树可见），再写仓库兜底与 manifest。
		// 中途失败只会多跳过一个版本码（无害），反过来则可能让同一个 versionCode 被打包两次。
		if (location.available) {
			const history = (record ? record.history : []).slice()
			history.push({
				code: nextCode,
				at: new Date().toISOString(),
				name: manifest.versionName,
				worktree: paths.clientRoot,
				branch: gitBranch(paths.clientRoot),
			})
			const nextRecord = {
				schema: 1,
				highestPreparedCode: nextCode,
				updatedAt: new Date().toISOString(),
				history: history.slice(-HISTORY_LIMIT),
			}
			atomicWrite(location.recordPath, JSON.stringify(nextRecord, null, 2) + '\n')
		}

		const nextState = Object.assign({}, floorInfo.raw ?? {}, { committedFloor: nextCode, note: FLOOR_NOTE })
		delete nextState.highestIssuedCode
		const nextStateText = JSON.stringify(nextState, null, 2) + '\n'
		const currentStateText = existsSync(paths.statePath) ? readFileSync(paths.statePath, 'utf8') : null
		if (nextStateText !== currentStateText) {
			atomicWrite(paths.statePath, nextStateText)
		}

		if (nextCode !== previousCode) {
			const nextSource = replaceManifestField(manifest.source, 'versionCode', String(nextCode))
			// 写之前自检：改写后必须能重新读回同一个版本码，且版本名没被带偏
			if (readManifestField(nextSource, 'versionCode') !== String(nextCode)) {
				throw new CliError(TAG + ' 改写校验失败：manifest.json 写回后 versionCode 对不上，已中止（manifest 未改动）', 2)
			}
			if (readManifestField(nextSource, 'versionName') !== manifest.versionName) {
				throw new CliError(TAG + ' 改写校验失败：versionName 被意外改动，已中止（manifest 未改动）', 2)
			}
			atomicWrite(paths.manifestPath, nextSource)
		}

		if (lock.staleNotice) writeErr(TAG + ' ' + lock.staleNotice)
		if (!location.available) {
			writeErr(TAG + ' 警告：定位不到 git 公共目录（' + location.reason + '），本次没有写跨工作树共享记录，' +
				'只能靠仓库兜底值 ' + floorInfo.floor + '。请确认在 git 仓库内执行。')
		}
		write(TAG + ' versionName=' + manifest.versionName +
			' 之前版本码=' + previousCode +
			' 本次版本码=' + nextCode +
			' 最高已准备码=' + nextCode +
			' 来源=' + reason +
			(record ? '' : '（无共享记录）'))
		write(TAG + ' prepare 完成：本次打包 versionCode=' + nextCode +
			'；共享记录=' + (location.available ? location.recordPath : '未写入（找不到 git 公共目录）') +
			'；仓库兜底=' + paths.statePath)
		if (record) {
			write(TAG + ' 打包后请把 manifest.json 与 version-state.json 一起提交，独立 clone 才能靠兜底值继续不重发。')
		} else {
			write(TAG + ' 提示：独立 clone（全新 .git）读不到本机共享记录，只能依赖提交进仓库的 version-state.json 兜底值，' +
				'仍可能重发已用过的码；建议 prepare 后立刻把 manifest.json 与 version-state.json 一起提交。')
		}
	} finally {
		if (location.available) releaseLock(location.lockPath)
	}
}

function parseArgs(argv) {
	let command = ''
	let root = ''
	let warnOnly = false
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index]
		if (arg === '--warn-only') {
			warnOnly = true
			continue
		}
		if (arg === '--root' || arg === '-r') {
			root = argv[index + 1] ?? ''
			if (!root) throw new CliError('--root 需要一个目录参数', 2)
			index++
			continue
		}
		if (arg.startsWith('--root=')) {
			root = arg.slice('--root='.length)
			continue
		}
		if (arg === '--help' || arg === '-h') {
			command = 'help'
			continue
		}
		if (arg.startsWith('-')) {
			throw new CliError('未知参数：' + arg, 2)
		}
		if (command) throw new CliError('一次只能执行一个命令，多余参数：' + arg, 2)
		command = arg
	}
	return { command, root, warnOnly }
}

function usage() {
	write('用法：node scripts/app-version.mjs <show|prepare|check> [--root <目录>] [--warn-only]')
	write('  show     查看 manifest / 共享记录 / 仓库兜底下限，并打印 HBuilderX 云打包核对步骤（只读）')
	write('  prepare  打包前调用：自动递增 versionCode 并写入共享记录 + manifest.json + version-state.json')
	write('  check    校验模式：manifest.versionCode 低于已知最高已发码时报错退出非 0')
	write('  --warn-only  仅配合 check：版本码偏低时只告警、不改退出码（h5 构建使用）')
	write('  --root   指定含 manifest.json 与 version-state.json 的目录（默认 apps/client，测试用）')
	write('共享记录位置：<git 公共目录>/oceanlens/app-version.json（git rev-parse --git-common-dir，跨 worktree 共享）')
	write('可用环境变量：' + GIT_DIR_ENV + ' 覆盖 git 公共目录（测试用）；' +
		'OCEANLENS_APP_VERSION_LOCK_TIMEOUT_MS / OCEANLENS_APP_VERSION_LOCK_STALE_MS 调整锁等待与陈旧阈值')
}

function main() {
	const { command, root, warnOnly } = parseArgs(process.argv.slice(2))
	if (command === 'help' || command === '') {
		usage()
		return
	}
	const paths = resolvePaths(root)
	if (command === 'show') {
		commandShow(paths)
		return
	}
	if (command === 'prepare') {
		commandPrepare(paths)
		return
	}
	if (command === 'check') {
		commandCheck(paths, { warnOnly })
		return
	}
	throw new CliError('未知命令：' + command + '（可用：show / prepare / check）', 2)
}

try {
	main()
} catch (error) {
	if (error instanceof CliError) {
		writeErr(error.message)
		process.exitCode = error.exitCode
	} else {
		writeErr(TAG + ' 运行失败（' + (error.code ?? error.name) + '）：' + error.message)
		process.exitCode = 2
	}
}
