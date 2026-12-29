// Android 覆盖安装版本号管理（零依赖，只用 node 内置 API）
//
// 背景：Android 覆盖安装只认 versionCode，versionName 只是展示用。
// 以前 apps/client/manifest.json 里的 versionCode 长期停在 "300"，
// 打包出来的 APK versionCode 永远是 300，手机上覆盖安装就不生效（系统认为是同一个包）。
//
// 本脚本维护「已发出的最高 versionCode」（默认落在 apps/client/version-state.json），
// 每次打包前由 scripts/build-client.ps1 调用 prepare 自动递增，且永远不会低于
// 手动改高过的版本码（例如有人手改到 400，下次自动就是 401，不许回落到 311）。
//
// manifest.json 里带 /* 注释 */（JSONC），JSON.parse 读不了，所以这里按行做定点文本替换，
// 缩进、"键" : "值" 的空格风格、注释和其它字段全部原样保留。
//
// 用法：
//   node scripts/app-version.mjs show              # 查看 manifest 与状态文件当前值
//   node scripts/app-version.mjs prepare           # 打包前调用：算本次 versionCode 并写回
//   node scripts/app-version.mjs check             # 校验模式：拦住手工回退的版本码
//   node scripts/app-version.mjs prepare --root <目录>   # 指定含 manifest.json 的目录（测试用）
//
// 退出码：0 正常；1 版本码规则被破坏（疑似手工回退）；2 用法或文件读写错误。

import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = dirname(SCRIPT_DIR)
// 默认操作仓库里的 apps/client，由脚本自身位置推导，不写死绝对路径
const DEFAULT_CLIENT_ROOT = join(REPO_ROOT, 'apps', 'client')
const MANIFEST_NAME = 'manifest.json'
const STATE_NAME = 'version-state.json'
const TAG = '[app-version]'

class CliError extends Error {
	constructor(message, exitCode) {
		super(message)
		this.exitCode = exitCode ?? 1
	}
}

function write(text) {
	process.stdout.write(text + '\n')
}

function writeErr(text) {
	process.stderr.write(text + '\n')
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

// 状态文件缺失时按 0 处理（等价于「还没发出过任何版本码」），首次 prepare 会创建它
function readState(statePath) {
	if (!existsSync(statePath)) {
		return { highestIssuedCode: 0, raw: null }
	}
	const raw = readFileSync(statePath, 'utf8')
	let parsed
	try {
		parsed = JSON.parse(raw)
	} catch (error) {
		throw new CliError('版本状态文件解析失败（' + statePath + '）：' + error.message, 2)
	}
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new CliError('版本状态文件内容不是 JSON 对象：' + statePath, 2)
	}
	const code = parsed.highestIssuedCode
	if (!Number.isSafeInteger(code) || code < 0) {
		throw new CliError('版本状态文件的 highestIssuedCode 非法：' + JSON.stringify(code), 2)
	}
	return { highestIssuedCode: code, raw: parsed }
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

function resolvePaths(root) {
	const clientRoot = root ? resolve(process.cwd(), root) : DEFAULT_CLIENT_ROOT
	const manifestPath = join(clientRoot, MANIFEST_NAME)
	if (!existsSync(manifestPath)) {
		throw new CliError('找不到 manifest.json：' + manifestPath, 2)
	}
	return { manifestPath, statePath: join(clientRoot, STATE_NAME) }
}

function readManifest(paths) {
	const source = readFileSync(paths.manifestPath, 'utf8')
	const versionName = readManifestField(source, 'versionName')
	const versionCodeText = readManifestField(source, 'versionCode')
	return { source, versionName, versionCodeText, versionCode: parseVersionCode(versionCodeText, 'manifest.json') }
}

// show：只读，不改任何文件
function commandShow(paths) {
	const manifest = readManifest(paths)
	const state = readState(paths.statePath)
	const highest = state.highestIssuedCode
	write(TAG + ' versionName=' + manifest.versionName + ' manifestVersionCode=' + manifest.versionCode)
	write(TAG + ' highestIssuedCode=' + highest + (state.raw ? '' : '（状态文件不存在，按 0 处理）'))
	write(TAG + ' 结论：' + (manifest.versionCode < highest
		? '异常，manifest.versionCode 低于已发出的最高版本码，需要 prepare 修复'
		: '正常，manifest.versionCode 不低于已发出的最高版本码'))
}

// check：只读校验，专门拦「有人把 versionCode 手改回退」的情况，适合放进 CI / 提交前钩子
function commandCheck(paths) {
	const manifest = readManifest(paths)
	const state = readState(paths.statePath)
	const highest = state.highestIssuedCode
	if (!state.raw && highest === 0) {
		writeErr(TAG + ' 提示：状态文件不存在（' + paths.statePath + '），按 highestIssuedCode=0 处理')
	}
	if (manifest.versionCode < highest) {
		throw new CliError(
			TAG + ' check 失败：manifest.json 的 versionCode=' + manifest.versionCode +
			' 低于已发出的最高版本码 ' + highest + '。\n' +
			'  Android 覆盖安装会因为版本码变小而被系统当成降级，请执行 ' +
			'`node scripts/app-version.mjs prepare` 让它自动抬到 ' + (highest + 1) + '，或手工填一个 >= ' + highest + ' 的值。', 1)
	}
	write(TAG + ' check 通过：versionName=' + manifest.versionName + ' versionCode=' + manifest.versionCode + ' highestIssuedCode=' + highest)
}

// prepare：打包前调用，计算本次 versionCode，写回状态文件（先）与 manifest.json（后）
function commandPrepare(paths) {
	const manifest = readManifest(paths)
	const state = readState(paths.statePath)
	const previousCode = manifest.versionCode
	const highest = state.highestIssuedCode

	// 本次版本码 = max(已发出的最高码, manifest 当前值)；
	// 若 highestIssued >= manifest.versionCode，说明这个码已经发过了，必须在最高码上 +1
	const bumped = highest >= previousCode
	const nextCode = bumped ? highest + 1 : previousCode

	// 兜底断言：任何分支都不允许产出比「已发出的最高码」更低的版本码
	if (nextCode < highest) {
		throw new CliError(TAG + ' 内部错误：算出的 versionCode=' + nextCode + ' 低于已发出的最高版本码 ' + highest + '，已中止且未写任何文件', 1)
	}

	// 先落状态文件再改 manifest：万一 manifest 写失败，只会多跳过一个版本码（无害），
	// 反过来则可能让同一个 versionCode 被打包两次（正是这次要修的 bug）。
	const nextState = Object.assign({}, state.raw ?? { highestIssuedCode: 0 }, { highestIssuedCode: nextCode })
	const nextStateText = JSON.stringify(nextState, null, 2) + '\n'
	if (nextStateText !== (state.raw ? readFileSync(paths.statePath, 'utf8') : null)) {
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

	write(TAG + ' versionName=' + manifest.versionName +
		' 之前版本码=' + previousCode +
		' 本次版本码=' + nextCode +
		' 最高已发码=' + nextCode +
		' 原因=' + (bumped ? '自动递增（已发码 ' + highest + ' + 1）' : '沿用 manifest 当前值'))
	write(TAG + ' prepare 完成：本次打包 versionCode=' + nextCode + '，已记录到 ' + paths.statePath)
}

function parseArgs(argv) {
	let command = ''
	let root = ''
	for (let index = 0; index < argv.length; index++) {
		const arg = argv[index]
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
	return { command, root }
}

function usage() {
	write('用法：node scripts/app-version.mjs <show|prepare|check> [--root <目录>]')
	write('  show     查看 manifest.json 的 versionName / versionCode 与已记录的最高已发码')
	write('  prepare  打包前调用：自动递增 versionCode 并写回 manifest.json 与 version-state.json')
	write('  check    校验模式：manifest.versionCode 低于最高已发码时报错退出非 0')
	write('  --root   指定含 manifest.json 与 version-state.json 的目录（默认 apps/client，测试用）')
}

function main() {
	const { command, root } = parseArgs(process.argv.slice(2))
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
		commandCheck(paths)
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
