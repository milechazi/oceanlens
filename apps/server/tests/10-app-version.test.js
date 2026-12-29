const assert = require('node:assert/strict')
const { test } = require('node:test')
const { spawnSync } = require('node:child_process')
const { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')

// Android 覆盖安装版本号脚本（scripts/app-version.mjs）的离线用例。
// 全部在系统临时目录里跑，绝不动仓库里的 manifest.json 与 version-state.json。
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

function run(args) {
	const result = spawnSync(process.execPath, [scriptPath, ...args], { encoding: 'utf8' })
	return { code: result.status, stdout: result.stdout || '', stderr: result.stderr || '' }
}

function readCode(dir) {
	const text = readFileSync(join(dir, 'manifest.json'), 'utf8')
	const match = /^[\t ]*"versionCode"[\t ]*:[\t ]*"([^"]*)"/m.exec(text)
	assert.ok(match, 'manifest.json 应能解析出 versionCode')
	return match[1]
}

function readStateCode(dir) {
	const parsed = JSON.parse(readFileSync(join(dir, 'version-state.json'), 'utf8'))
	return parsed.highestIssuedCode
}

// prepare 的结果从 stdout 的「本次版本码=N」稳定字段里取，同时断言进程成功退出
function prepareCode(dir) {
	const result = run(['prepare', '--root', dir])
	assert.equal(result.code, 0, 'prepare 应成功：' + result.stderr)
	const match = /本次版本码=(\d+)/.exec(result.stdout)
	assert.ok(match, 'prepare 输出应包含「本次版本码=N」：' + result.stdout)
	return Number(match[1])
}

test('C1 首次 prepare 沿用 manifest 的 310，并把 310 记为最高已发码', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 300 })
	const before = readFileSync(join(dir, 'manifest.json'), 'utf8')

	const result = run(['prepare', '--root', dir])
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /versionName=3\.1\.0/)
	assert.match(result.stdout, /之前版本码=310/)
	assert.match(result.stdout, /本次版本码=310/)
	assert.equal(readCode(dir), '310')
	assert.equal(readStateCode(dir), 310)
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), before, '无需递增时 manifest.json 应逐字节不变')
})

test('C2 连续两次 prepare 自动递增为 310 -> 311，状态文件同步前进', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 300 })

	assert.equal(prepareCode(dir), 310)
	assert.equal(readStateCode(dir), 310)
	assert.equal(prepareCode(dir), 311)
	assert.equal(readCode(dir), '311')
	assert.equal(readStateCode(dir), 311)

	// 改写只允许动 versionCode 那一行：注释、缩进、其它字段全部保持原样
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), manifestFixture('3.1.0', '311'))
})

test('C3 有人手改到 400 时不降级：prepare 得 400，再 prepare 得 401', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 311 })

	writeFileSync(join(dir, 'manifest.json'), manifestFixture('3.1.0', '400'), 'utf8')
	assert.equal(prepareCode(dir), 400, '手动抬高的版本码必须被沿用，不能回落到 312')
	assert.equal(readStateCode(dir), 400)

	assert.equal(prepareCode(dir), 401, '400 已发出后下次自动应是 401')
	assert.equal(readCode(dir), '401')
	assert.equal(readStateCode(dir), 401)
})

test('C4 manifest 被手改回退到 305（状态 400）：check 报错退出非 0，prepare 抬到 401 而非输出低码', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '305'), { highestIssuedCode: 400 })

	const checked = run(['check', '--root', dir])
	assert.notEqual(checked.code, 0, 'check 必须拦住版本码回退')
	assert.match(checked.stderr, /低于已发出的最高版本码 400/)
	assert.equal(readCode(dir), '305', 'check 是只读的，不得改 manifest')

	const prepared = prepareCode(dir)
	assert.equal(prepared, 401, 'prepare 不允许输出低于 400 的版本码')
	assert.equal(readCode(dir), '401')
	assert.equal(readStateCode(dir), 401)
})

test('C5 manifest 等于最高已发码时 check 通过，且 check 不写任何文件', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 310 })
	const manifestPath = join(dir, 'manifest.json')
	const statePath = join(dir, 'version-state.json')
	const snapshot = [
		[readFileSync(manifestPath, 'utf8'), statSync(manifestPath).mtimeMs],
		[readFileSync(statePath, 'utf8'), statSync(statePath).mtimeMs],
	]

	const result = run(['check', '--root', dir])
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /check 通过/)
	assert.deepEqual(
		[readFileSync(manifestPath, 'utf8'), statSync(manifestPath).mtimeMs],
		snapshot[0],
		'check 不应改写 manifest.json')
	assert.deepEqual(
		[readFileSync(statePath, 'utf8'), statSync(statePath).mtimeMs],
		snapshot[1],
		'check 不应改写 version-state.json')
})

test('C6 show 打印 versionName / manifest versionCode / 最高已发码', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 300 })

	const result = run(['show', '--root', dir])
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /versionName=3\.1\.0/)
	assert.match(result.stdout, /manifestVersionCode=310/)
	assert.match(result.stdout, /highestIssuedCode=300/)
})

test('C7 状态文件缺失时按 0 处理并自动创建，不会白跳版本码', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), null)

	assert.equal(prepareCode(dir), 310)
	assert.equal(readStateCode(dir), 310)
	assert.equal(readCode(dir), '310')
})

test('C8 反复 prepare 幂等向前，manifest 格式不被破坏且不留临时文件', (t) => {
	const dir = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 300 })

	const codes = [prepareCode(dir), prepareCode(dir), prepareCode(dir), prepareCode(dir)]
	assert.deepEqual(codes, [310, 311, 312, 313])
	assert.equal(readCode(dir), '313')
	assert.equal(readStateCode(dir), 313)
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), manifestFixture('3.1.0', '313'))
	assert.deepEqual(
		readdirSync(dir).sort(),
		['manifest.json', 'version-state.json'],
		'原子写用的临时文件必须已被 rename 掉')
})

test('C9 manifest 字段损坏或参数非法时退出非 0，且不写坏任何文件', (t) => {
	const dir = makeClientDir(t, '{ "name" : "观海识物" }\n', { highestIssuedCode: 300 })
	const broken = run(['prepare', '--root', dir])
	assert.notEqual(broken.code, 0)
	assert.equal(readFileSync(join(dir, 'manifest.json'), 'utf8'), '{ "name" : "观海识物" }\n')
	assert.equal(readStateCode(dir), 300, '解析失败时不得推进状态文件')

	const badArgs = makeClientDir(t, manifestFixture('3.1.0', '310'), { highestIssuedCode: 300 })
	const unknown = run(['bogus', '--root', badArgs])
	assert.equal(unknown.code, 2)
	assert.equal(readCode(badArgs), '310')
	assert.equal(readStateCode(badArgs), 300)
})

test('C10 仓库基线：manifest 为 3.1.0 / 310，且 check 在仓库目录直接通过', (t) => {
	const dir = makeClientDir(t, null, null)
	copyFileSync(join(repoClientDir, 'manifest.json'), join(dir, 'manifest.json'))
	copyFileSync(join(repoClientDir, 'version-state.json'), join(dir, 'version-state.json'))

	const manifestText = readFileSync(join(repoClientDir, 'manifest.json'), 'utf8')
	assert.match(manifestText, /^[\t ]*"versionName"[\t ]*:[\t ]*"3\.1\.0"/m, 'manifest.json 版本名基线应为 3.1.0')
	assert.match(manifestText, /^[\t ]*"versionCode"[\t ]*:[\t ]*"310"/m, 'manifest.json 版本码基线应为 310')
	assert.equal(readCode(dir), '310')

	const state = JSON.parse(readFileSync(join(repoClientDir, 'version-state.json'), 'utf8'))
	assert.ok(Number.isInteger(state.highestIssuedCode), 'version-state.json 需记录最高已发码')
	assert.ok(state.highestIssuedCode >= 300 && state.highestIssuedCode <= 310, '最高已发码应在 300~310 之间，保证首次 prepare 得 310')

	const result = run(['check'])
	assert.equal(result.code, 0, result.stderr)
	assert.match(result.stdout, /check 通过/)
})
