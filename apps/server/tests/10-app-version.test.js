const assert = require('node:assert/strict')
const { test } = require('node:test')
const { spawn, spawnSync } = require('node:child_process')
const { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

// Android 覆盖安装版本号脚本（scripts/app-version.mjs）的离线用例。
// 全部在系统临时目录里跑，绝不动仓库里的 manifest.json、version-state.json 与 .git。
// 跨工作树共享记录默认落在 <git 公共目录>/oceanlens/app-version.json；测试用
// OCEANLENS_APP_VERSION_GIT_DIR 把它指到临时目录，模拟「同一个仓库的多个 worktree」。
const repoRoot = resolve(__dirname, '../../..')
const scriptPath = join(repoRoot, 'scripts', 'app-version.mjs')
const repoClientDir = join(repoRoot, 'apps', 'client')

// manifest.json 是带 /* 注释 */ 的 JSONC，HBuilderX 风格是 4 空格缩进 + "键" : "值"
function manifestFixture(versionName, versionCode) {
	return [
		'{',
		'    "name" : "观海识物",',
		'    "versionName" : "' + versionName + '",',
		'    "versionCode" : "' + versionCode + '",',
		'    /* 注释里的 versionCode / versionName 不应被脚本误匹配 */',
		'    "vueVersion" : "3"',
		'}',
		'',
	].join('\n')
}

function makeClientDir(t, manifest, state) {
	const dir = mkdtempSync(join(tmpdir(), 'oceanlens-app-version-'))
	t.after(() => rmSync(dir, { recursive: true, force: true }))
	if (manifest !== null) writeFileSync(join(dir, 'manifest.json'), manifest, 'utf8')
	if (state !== null) writeFileSync(join(dir, 'version-state.json'), JSON.stringify(state, null, 2) + '\n', 'utf8')
	return dir
}

// 模拟「git 公共目录」：同一组 client 目录共用一个，脚本把共享记录写进 <gitDir>/oceanlens/
function makeGitDir(t) {
	const dir = mkdtempSync(join(tmpdir(), 'oceanlens-app-version-git-'))
	t.after(() => rmSync(dir, { recursive: true, force: true }))
	return dir
}

function sharedEnv(gitDir, extra = {}) {
	return Object.assign({}, process.env, { OCEANLENS_APP_VERSION_GIT_DIR: gitDir || '' }, extra)
}

function run(args, env) {
	const result = spawnSync(process.execPath, [scriptPath, ...args], { encoding: 'utf8', env: env || sharedEnv('') })
	return { code: result.status, stdout: result.stdout || '', stderr: result.stderr || '' }
}

function listRecord(gitDir) {
	const recordPath = join(gitDir, 'oceanlens', 'app-version.json')
	return existsSync(recordPath) ? JSON.parse(readFileSync(recordPath, 'utf8')) : null
}

function lockPathOf(gitDir) {
	return join(gitDir, 'oceanlens', 'app-version.lock')
}

function readCode(dir) {
	const text = readFileSync(join(dir, 'manifest.json'), 'utf8')
	const match = /^[\t ]*"versionCode"[\t ]*:[\t ]*"([^"]*)"/m.exec(text)
	assert.ok(match, 'manifest.json 应能解析出 versionCode')
	return match[1]
}

function readFloor(dir) {
	return JSON.parse(readFileSync(join(dir, 'version-state.json'), 'utf8')).committedFloor
}

// prepare 的结果从 stdout 的「本次版本码=N」稳定字段里取，同时断言进程成功退出
function prepareCode(dir, env) {
	const result = run(['prepare', '--root', dir], env)
	assert.equal(result.code, 0, 'prepare 应成功：' + result.stderr)
	const match = /本次版本码=(\d+)/.exec(result.stdout)
	assert.ok(match, 'prepare 输出应包含「本次版本码=N」：' + result.stdout)
	return Number(match[1])
}

test('C1 首次 prepare 沿用 manifest 的 310，并记入共享记录与仓库兜底', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const before = readFileSync(join(dir, 'manifest.json'), 'utf8')

	const result = run(['prepare', '--root', dir], sharedEnv(gitDir))
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /versionName=3\.1\.0/)
	assert.match(result.stdout, /之前版本码=310/)
	assert.match(result.stdout, /本次版本码=310/)
	assert.equal(readCode(dir), '310')
	assert.equal(readFloor(dir), 310)
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), before, '无需递增时 manifest.json 应逐字节不变')
	assert.equal(listRecord(gitDir).highestPreparedCode, 310)
	assert.equal(existsSync(lockPathOf(gitDir)), false, 'prepare 结束必须释放锁')
})

test('C2 连续两次 prepare 自动递增为 310 -> 311，manifest 格式保真', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const env = sharedEnv(gitDir)

	assert.equal(prepareCode(dir, env), 310)
	assert.equal(readFloor(dir), 310)
	assert.equal(prepareCode(dir, env), 311)
	assert.equal(readCode(dir), '311')
	assert.equal(readFloor(dir), 311)

	// 改写只允许动 versionCode 那一行：注释、缩进、其它字段全部保持原样
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), manifestFixture('3.1.0', '311'))
})

test('C3 有人手改到 400 时不降级：prepare 得 400，再 prepare 得 401', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	writeFileSync(join(dir, 'manifest.json'), manifestFixture('3.1.0', '400'), 'utf8')
	const env = sharedEnv(gitDir)

	assert.equal(prepareCode(dir, env), 400, '手动抬高的版本码必须被沿用，不能回落')
	assert.equal(prepareCode(dir, env), 401, '400 已准备后下次自动应是 401')
	assert.equal(readCode(dir), '401')
})

test('C4 manifest 被手改回退到 305（共享记录 400）：check 报错退出非 0，prepare 抬到 401', (t) => {
	const gitDir = makeGitDir(t)
	mkdirSync(join(gitDir, 'oceanlens'), { recursive: true })
	writeFileSync(join(gitDir, 'oceanlens', 'app-version.json'), JSON.stringify({ schema: 1, highestPreparedCode: 400, history: [] }))
	const dir = makeClientDir(t, manifestFixture('3.1.0', '305'), { committedFloor: 400 })
	const env = sharedEnv(gitDir)

	const checked = run(['check', '--root', dir], env)
	assert.equal(checked.code, 1, 'check 必须拦住版本码回退')
	assert.match(checked.stderr, /低于已发出的最高版本码 400/)
	assert.equal(readCode(dir), '305', 'check 是只读的，不得改 manifest')

	assert.equal(prepareCode(dir, env), 401, 'prepare 不允许输出低于 400 的版本码')
	assert.equal(readCode(dir), '401')
})

test('C5 manifest 等于最高已准备码时 check 通过，且 check 不写任何文件', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 310 })
	mkdirSync(join(gitDir, 'oceanlens'), { recursive: true })
	writeFileSync(join(gitDir, 'oceanlens', 'app-version.json'), JSON.stringify({ schema: 1, highestPreparedCode: 310, history: [] }))
	const manifestPath = join(dir, 'manifest.json')
	const statePath = join(dir, 'version-state.json')
	const snapshot = [
		[readFileSync(manifestPath, 'utf8'), statSync(manifestPath).mtimeMs],
		[readFileSync(statePath, 'utf8'), statSync(statePath).mtimeMs],
	]

	const result = run(['check', '--root', dir], sharedEnv(gitDir))
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /check 通过/)
	assert.deepEqual([readFileSync(manifestPath, 'utf8'), statSync(manifestPath).mtimeMs], snapshot[0], 'check 不应改写 manifest.json')
	assert.deepEqual([readFileSync(statePath, 'utf8'), statSync(statePath).mtimeMs], snapshot[1], 'check 不应改写 version-state.json')
})

test('C6 show 打印 versionName / manifest versionCode / 已知最高码与 HBuilderX 核对步骤', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })

	const result = run(['show', '--root', dir], sharedEnv(gitDir))
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /versionName=3\.1\.0/)
	assert.match(result.stdout, /manifestVersionCode=310/)
	assert.match(result.stdout, /已知最高已准备码=300/)
	assert.match(result.stdout, /HBuilderX 图形界面云打包步骤/)
	assert.match(result.stdout, /不会调用任何脚本/)
})

test('C7 状态文件缺失时按 0 处理并自动创建，不会白跳版本码', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), null)

	assert.equal(prepareCode(dir, sharedEnv(gitDir)), 310)
	assert.equal(readFloor(dir), 310)
	assert.equal(readCode(dir), '310')
})

test('C8 反复 prepare 幂等向前，manifest 格式不被破坏且不留临时文件', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const env = sharedEnv(gitDir)

	const codes = [prepareCode(dir, env), prepareCode(dir, env), prepareCode(dir, env), prepareCode(dir, env)]
	assert.deepEqual(codes, [310, 311, 312, 313])
	assert.equal(readCode(dir), '313')
	assert.equal(readFloor(dir), 313)
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), manifestFixture('3.1.0', '313'))
	assert.deepEqual(readdirSync(dir).sort(), ['manifest.json', 'version-state.json'], '原子写用的临时文件必须已被 rename 掉')
})

test('C9 manifest 字段损坏或参数非法时退出非 0，且不写坏任何文件', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, '{ "name" : "观海识物" }\n', { committedFloor: 300 })
	const broken = run(['prepare', '--root', dir], sharedEnv(gitDir))
	assert.notEqual(broken.code, 0)
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), '{ "name" : "观海识物" }\n')
	assert.equal(readFloor(dir), 300, '解析失败时不得推进状态文件')
	assert.equal(listRecord(gitDir), null, '解析失败时不得创建共享记录或抢锁')

	const badArgs = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const unknown = run(['bogus', '--root', badArgs], sharedEnv(gitDir))
	assert.equal(unknown.code, 2)
	assert.equal(readCode(badArgs), '310')
	assert.equal(readFloor(badArgs), 300)
})

test('C10 仓库基线：manifest 为 3.1.0 / 310，version-state 为 committedFloor 300，check 直接通过', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, null, null)
	copyFileSync(join(repoClientDir, 'manifest.json'), join(dir, 'manifest.json'))
	copyFileSync(join(repoClientDir, 'version-state.json'), join(dir, 'version-state.json'))

	const manifestText = readFileSync(join(repoClientDir, 'manifest.json'), 'utf8')
	assert.match(manifestText, /^[\t ]*"versionName"[\t ]*:[\t ]*"3\.1\.0"/m, 'manifest.json 版本名基线应为 3.1.0')
	assert.match(manifestText, /^[\t ]*"versionCode"[\t ]*:[\t ]*"310"/m, 'manifest.json 版本码基线应为 310')
	assert.equal(readCode(dir), '310')

	const state = JSON.parse(readFileSync(join(repoClientDir, 'version-state.json'), 'utf8'))
	assert.ok(Number.isInteger(state.committedFloor), 'version-state.json 需记录 committedFloor')
	assert.ok(state.committedFloor >= 300 && state.committedFloor <= 310, '兜底下限应在 300~310 之间，保证首次 prepare 得 310')

	// 用临时 git 目录（无共享记录）+ 仓库文件副本验证 check 通过，不触碰真实仓库
	const result = run(['check', '--root', dir], sharedEnv(gitDir))
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /check 通过/)
})

test('C11 状态回退不得重发旧码：共享记录 315 而 manifest/state 被还原为 310/300 时 prepare 得 316', (t) => {
	const gitDir = makeGitDir(t)
	mkdirSync(join(gitDir, 'oceanlens'), { recursive: true })
	writeFileSync(join(gitDir, 'oceanlens', 'app-version.json'), JSON.stringify({
		schema: 1,
		highestPreparedCode: 315,
		history: [{ code: 315, at: '2026-12-29T00:00:00.000Z', name: '3.1.0', worktree: 'elsewhere', branch: 'beta' }],
	}))
	// 模拟新 worktree / git restore：manifest 与 version-state 都回到旧值
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const env = sharedEnv(gitDir)

	const checked = run(['check', '--root', dir], env)
	assert.equal(checked.code, 1, 'manifest 310 低于共享记录 315，check 必须失败')

	assert.equal(prepareCode(dir, env), 316, '不得再发出已用过的 310，必须在共享记录上 +1')
	assert.equal(readCode(dir), '316')
	assert.equal(readFloor(dir), 316)
	assert.equal(listRecord(gitDir).highestPreparedCode, 316)
})

test('C12 跨工作树共享记录：A 树 prepare 得 310 后，B 树即使文件还停在旧基线也只得 311', (t) => {
	const gitDir = makeGitDir(t)
	const env = sharedEnv(gitDir)
	const treeA = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const treeB = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })

	assert.equal(prepareCode(treeA, env), 310)
	assert.equal(prepareCode(treeB, env), 311, '另一棵工作树不得再发出 310')
	assert.equal(readCode(treeB), '311')
	const record = listRecord(gitDir)
	assert.equal(record.highestPreparedCode, 311)
	assert.equal(record.history.length, 2)
	assert.deepEqual(record.history.map((item) => item.code), [310, 311])
})

test('C13 并发发码：两棵树同时 prepare，两次都成功且版本码不重复', async (t) => {
	const gitDir = makeGitDir(t)
	const env = sharedEnv(gitDir, { OCEANLENS_APP_VERSION_LOCK_TIMEOUT_MS: '4000' })
	const treeA = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const treeB = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })

	const spawnOne = (dir) => new Promise((resolvePromise, rejectPromise) => {
		const child = spawn(process.execPath, [scriptPath, 'prepare', '--root', dir], { env })
		let out = ''
		let err = ''
		child.stdout.on('data', (chunk) => { out += chunk })
		child.stderr.on('data', (chunk) => { err += chunk })
		child.on('error', rejectPromise)
		child.on('close', (code) => resolvePromise({ code, out, err }))
	})

	const results = await Promise.all([spawnOne(treeA), spawnOne(treeB)])
	for (const result of results) assert.equal(result.code, 0, '并发 prepare 应成功：' + result.err)
	const codes = results.map((result) => Number(/本次版本码=(\d+)/.exec(result.out)[1]))
	assert.deepEqual(codes.slice().sort((a, b) => a - b), [310, 311], '并发发码不得重复')
	assert.equal(listRecord(gitDir).highestPreparedCode, 311)
	assert.equal(existsSync(lockPathOf(gitDir)), false, '并发结束后不得残留锁')
})

test('C14 锁被占用时超时退出 2 且不消耗版本码；陈旧锁可自动清理后成功', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const lockPath = lockPathOf(gitDir)
	mkdirSync(join(gitDir, 'oceanlens'), { recursive: true })
	writeFileSync(lockPath, 'pid=424242\nsince=2026-12-29T00:00:00.000Z\nholder=other\n')

	// 新鲜锁：短超时 → 失败退出 2，不写 manifest / state / 记录
	const blocked = run(['prepare', '--root', dir], sharedEnv(gitDir, { OCEANLENS_APP_VERSION_LOCK_TIMEOUT_MS: '150' }))
	assert.equal(blocked.code, 2, blocked.stdout + blocked.stderr)
	assert.match(blocked.stderr, /等待版本号锁超时/)
	assert.equal(readCode(dir), '310')
	assert.equal(readFloor(dir), 300)
	assert.equal(listRecord(gitDir), null)
	assert.equal(existsSync(lockPath), true, '超时不得删除别人持有的锁')

	// 陈旧锁：把 mtime 改成 60 秒前 → 自动清理并成功发码
	const old = new Date(Date.now() - 60 * 1000)
	utimesSync(lockPath, old, old)
	const prepared = run(['prepare', '--root', dir], sharedEnv(gitDir, { OCEANLENS_APP_VERSION_LOCK_STALE_MS: '30000' }))
	assert.equal(prepared.code, 0, prepared.stderr)
	assert.match(prepared.stderr, /清理陈旧锁/)
	assert.match(prepared.stdout, /本次版本码=310/)
	assert.equal(existsSync(lockPath), false, '成功后应释放锁')
})

test('C15 独立 clone 限制：找不到共享记录时只靠 committedFloor 兜底，状态回退仍可能重发（已知限制）', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const noShared = sharedEnv('')

	const first = run(['prepare', '--root', dir], noShared)
	assert.equal(first.code, 0, first.stderr)
	assert.match(first.stdout, /本次版本码=310/)
	assert.match(first.stderr, /定位不到 git 公共目录/)
	assert.equal(readFloor(dir), 310)

	// 模拟状态回退到 300：没有共享记录时只能依据仓库兜底，310 会被再次发出（独立 clone 的已知限制）
	writeFileSync(join(dir, 'version-state.json'), JSON.stringify({ committedFloor: 300 }, null, 2) + '\n', 'utf8')
	const reused = run(['prepare', '--root', dir], noShared)
	assert.equal(reused.code, 0, reused.stderr)
	assert.match(reused.stdout, /本次版本码=310/)
})

test('C16 旧字段 highestIssuedCode 兼容：读作 committedFloor，prepare 后改写为新字段', (t) => {
	const gitDir = makeGitDir(t)
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 305 })
	const env = sharedEnv(gitDir)

	const checked = run(['check', '--root', dir], env)
	assert.equal(checked.code, 0, checked.stderr)
	assert.match(checked.stderr, /旧字段 highestIssuedCode/)

	assert.equal(prepareCode(dir, env), 310)
	const state = JSON.parse(readFileSync(join(dir, 'version-state.json'), 'utf8'))
	assert.equal(state.committedFloor, 310)
	assert.equal(state.highestIssuedCode, undefined, '写回时统一为新字段 committedFloor')
})

test('C17 共享记录损坏时退出 2，不写坏 manifest 与状态文件', (t) => {
	const gitDir = makeGitDir(t)
	mkdirSync(join(gitDir, 'oceanlens'), { recursive: true })
	writeFileSync(join(gitDir, 'oceanlens', 'app-version.json'), '{ broken json')
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const before = readFileSync(join(dir, 'manifest.json'), 'utf8')

	const result = run(['prepare', '--root', dir], sharedEnv(gitDir))
	assert.equal(result.code, 2)
	assert.match(result.stderr, /共享版本记录解析失败/)
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), before)
	assert.equal(readFloor(dir), 300)
	assert.equal(existsSync(lockPathOf(gitDir)), false, '失败也要释放锁')
})

test('C18 h5 构建不被版本号误拦：check --warn-only 在 manifest 低于共享记录时退出 0 且只告警', (t) => {
	const gitDir = makeGitDir(t)
	mkdirSync(join(gitDir, 'oceanlens'), { recursive: true })
	// 别的 worktree 已 prepare 到 316，本树的 manifest 还停在 310（h5 不消耗版本码，也不该被拦）
	writeFileSync(join(gitDir, 'oceanlens', 'app-version.json'), JSON.stringify({
		schema: 1,
		highestPreparedCode: 316,
		history: [{ code: 316, at: '2026-12-29T00:00:00.000Z', name: '3.1.0', worktree: 'elsewhere', branch: 'beta' }],
	}))
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { committedFloor: 300 })
	const env = sharedEnv(gitDir)
	const before = [readFileSync(join(dir, 'manifest.json'), 'utf8'), readFileSync(join(dir, 'version-state.json'), 'utf8')]

	// 不加 --warn-only 时仍然硬拦（Android 包用）
	const strict = run(['check', '--root', dir], env)
	assert.equal(strict.code, 1, 'check 默认仍必须拦住 Android 版本码偏低')

	const soft = run(['check', '--warn-only', '--root', dir], env)
	assert.equal(soft.code, 0, 'h5 的告警模式不得阻断构建：' + soft.stderr)
	assert.match(soft.stderr, /低于已知最高已准备码 316/)
	assert.doesNotMatch(soft.stdout, /check 通过/, '告警不等于通过')
	assert.deepEqual([readFileSync(join(dir, 'manifest.json'), 'utf8'), readFileSync(join(dir, 'version-state.json'), 'utf8')], before, '--warn-only 不得改写文件')

	// 也不得偷偷消耗版本码
	assert.equal(listRecord(gitDir).highestPreparedCode, 316)
	// h5 构建脚本给 h5 传的就是 --warn-only：源码级断言，避免以后被改回硬 check
	const ps1 = readFileSync(join(repoRoot, 'scripts', 'build-client.ps1'), 'utf8')
	assert.match(ps1, /@\('check', '--warn-only', '--root', \$Root\)/, 'build-client.ps1 的 h5 分支必须走 check --warn-only')
})
