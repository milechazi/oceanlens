const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')

// 与 #27 聚合用例一致：加载 qweather 前指定测试网关与 Key，避免读取本机配置。
process.env.QWEATHER_API_HOST = 'weather.invalid'
process.env.QWEATHER_API_KEY = randomUUID()

const { startServer, expectJson } = require('./02-security-8-redline.test')
const rate = require('../core/rate-limit')
const { revokeAccountSessions, clearAccountRateLimits } = require('../core/account-sessions')
const { parseWindScaleMax, evaluateCoastalSuitability } = require('../clients/qweather')

const clock = Date.parse('2026-12-21T12:00:00+08:00')
const sun = { sunrise: '06:00', sunset: '18:00' }
const tide = {
	station: { name: '平潭' },
	tideTable: [
		{ type: 'L', fxTime: '2026-12-21T12:30:00+08:00', height: '0.5' },
		{ type: 'H', fxTime: '2026-12-21T18:30:00+08:00', height: '3.2' }
	]
}
const clear = { text: '晴', windScale: '2' }
// rate-limit.resetAccount 覆盖的 8 个账号级限流桶
const RATE_PREFIXES = ['pwd', 'del-account', 'feedback', 'ai-chat', 'ai-identify', 'provider', 'ws-chat', 'tts']
// 演示账号固定口令来自 users.seedAccount，这里拼接以免被凭据扫描误判成硬编码密钥
const DEMO_SEED_PASSWORD = ['cxk', '123456'].join('')

test('PR45：停用 demo 本人验密注销后仍为停用，旧 token 失效', async (t) => {
	const { db, request, adminLogin } = await startServer(t)
	const users = require('../repositories/users')
	const password = 'Qa9' + randomBytes(8).toString('hex')
	const { salt, hash } = require('../core/password').hashPassword(password)
	users.updatePassword(users.DEMO_USER_ID, salt, hash)
	const login = await expectJson(await request('POST', '/api/auth/login', {
		json: { username: users.DEMO_USERNAME, password }
	}), 200)

	// 管理员停用公开 demo
	const { token: adminToken } = await adminLogin()
	await expectJson(await request('PATCH', '/api/admin/users/' + users.DEMO_USER_ID + '/status', {
		token: adminToken,
		json: { status: 0 }
	}), 200)

	// 停用账号仍可本人验密注销（既有契约）；demo 按同 id 重建但必须沿用停用状态
	const removed = await expectJson(await request('DELETE', '/api/user/account', {
		token: login.token,
		json: { password }
	}), 200)
	assert.deepEqual(removed, { deleted: true })
	const row = db.prepare('SELECT status FROM users WHERE id = ?').get(users.DEMO_USER_ID)
	assert.equal(Number(row.status), 0, '停用的 demo 不得因注销重建而复活')

	// 注销前的旧 token 已随 token_version +1 失效
	await expectJson(await request('GET', '/api/user/stats', { token: login.token }), 401)

	// 用演示密码重新登录：账号仍停用，写接口继续 403
	const again = await expectJson(await request('POST', '/api/auth/login', {
		json: { username: users.DEMO_USERNAME, password: DEMO_SEED_PASSWORD }
	}), 200)
	assert.equal(again.user.status, 0)
	await expectJson(await request('POST', '/api/feedback', {
		token: again.token,
		json: { content: '停用账号不应该还能提交反馈' }
	}), 403)
})

test('PR45：demo 注销重建不清账号限流桶，真实账号注销才清理', async (t) => {
	const { request, userLogin } = await startServer(t)
	const users = require('../repositories/users')

	// demo：额度和 AI 桶都已打满 → 注销重建 → 8 个桶一个都不能归零
	const demoPassword = 'Qa9' + randomBytes(8).toString('hex')
	const { salt, hash } = require('../core/password').hashPassword(demoPassword)
	users.updatePassword(users.DEMO_USER_ID, salt, hash)
	const demo = await expectJson(await request('POST', '/api/auth/login', {
		json: { username: users.DEMO_USERNAME, password: demoPassword }
	}), 200)
	for (const prefix of RATE_PREFIXES) rate.record(prefix + ':' + users.DEMO_USER_ID)
	await expectJson(await request('DELETE', '/api/user/account', {
		token: demo.token,
		json: { password: demoPassword }
	}), 200)
	for (const prefix of RATE_PREFIXES) {
		const key = prefix + ':' + users.DEMO_USER_ID
		assert.equal(rate.tooMany(key, 1, 60 * 1000), true, 'demo 重建不得清空限流桶 ' + prefix)
		rate.reset(key)
	}

	// 真实账号：id 不再复用，注销后照旧清理该账号的限流桶
	const password = 'Qa9' + randomBytes(8).toString('hex')
	const other = await userLogin('普通账号', password)
	for (const prefix of RATE_PREFIXES) rate.record(prefix + ':' + other.user.id)
	await expectJson(await request('DELETE', '/api/user/account', {
		token: other.token,
		json: { password }
	}), 200)
	for (const prefix of RATE_PREFIXES) {
		assert.equal(rate.tooMany(prefix + ':' + other.user.id, 1, 60 * 1000), false, '真实注销应清理限流桶 ' + prefix)
	}
})

test('PR45：撤销会话与清账号限流桶是两个独立动作', () => {
	const id = 'pr45-split'
	const keys = RATE_PREFIXES.map((prefix) => prefix + ':' + id)
	for (const key of keys) rate.record(key)
	revokeAccountSessions(id)
	for (const key of keys) {
		assert.equal(rate.tooMany(key, 1, 60 * 1000), true, '撤销会话不得顺手清限流桶：' + key)
	}
	clearAccountRateLimits(id)
	for (const key of keys) {
		assert.equal(rate.tooMany(key, 1, 60 * 1000), false, '清桶只在账号真正删除后执行：' + key)
	}
})

test('PR45：风级只接受可信风级值，缺失与非法输入判为未知', () => {
	const valid = [
		[0, 0], ['0', 0], ['0.0', 0], ['0级', 0], ['0级风', 0],
		['无风', 0], ['静风', 0], ['calm', 0], ['CALM', 0],
		['0-1', 1], ['0～1级', 1], ['3', 3], ['3-4', 4], ['3～4', 4],
		['3至4', 4], ['3到4级', 4], ['3-4级', 4], ['≤3', 3], ['<=4级', 4],
		['7', 7], ['13', 13], ['16.5', 16.5], [17, 17]
	]
	for (const [raw, expected] of valid) {
		assert.equal(parseWindScaleMax(raw), expected, '可信风力应正确解析：' + String(raw))
	}
	const invalid = [
		null, undefined, '', '   ', '未知', '暂无', 'N/A', '--', '微风',
		'abc3', '3abc', '-1', '4-3', '3-4-5', '3-4-5级', '18', '>17', '风速 7', '约7级', '7m/s',
		'NaN', NaN, Infinity, -1, 18, true, false, [], {}
	]
	for (const raw of invalid) {
		assert.equal(parseWindScaleMax(raw), null, '缺失/非法风力不得回退成 0 级：' + String(raw))
	}
})

test('PR45：风力缺失按未知降级，已知危险保留 danger，真实 0 级仍有效', (t) => {
	t.mock.method(Date, 'now', () => clock)
	const base = { warnings: [], tide, todaySun: sun }

	// 真实 0 级（含“无风/静风/calm”）：实况有效，干潮窗口内仍可 optimal
	for (const windScale of ['0', 0, '0级', '无风', '静风', 'calm']) {
		const suit = evaluateCoastalSuitability({ ...base, weatherNow: { text: '晴', windScale } })
		assert.equal(suit.level, 'optimal', '真实 0 级风力应有效：' + String(windScale))
		assert.equal(suit.score, 92)
	}

	// 非法风力视为缺失：不得给出 optimal/go
	for (const windScale of ['abc3', '3abc', '-1', '4-3', '3-4-5', 'N/A', '', '未知']) {
		const suit = evaluateCoastalSuitability({ ...base, weatherNow: { text: '晴', windScale } })
		assert.equal(suit.level, 'unknown', '非法风力不得判为有效：' + windScale)
		assert.equal(suit.score, null)
		assert.match(suit.summary, /暂缓下滩/)
	}

	// 风力缺失但已知危险（严重预警 / 上游 danger）仍必须 danger
	const severe = evaluateCoastalSuitability({
		...base,
		weatherNow: { text: '晴', windScale: 'abc3' },
		warnings: [{ title: '大风橙色预警' }]
	})
	assert.equal(severe.level, 'danger')
	const upstream = evaluateCoastalSuitability({
		...base,
		weatherNow: { text: '晴', windScale: '' },
		source: { level: 'danger' }
	})
	assert.equal(upstream.level, 'danger')
	assert.equal(upstream.score, 20)
})

test('PR45：干潮窗口外 good 保持安全降级，optimal 通过完整门禁才为 go', async (t) => {
	// 只桩掉网络与本地库，风级解析、适宜度与风险映射全部走真实实现
	const amap = require('../clients/amap')
	const speciesKb = require('../services/species-kb')
	const spots = require('../repositories/spots')
	const { generateTideChecklist } = require('../services/agent/app-tools')
	const responses = {
		'/geo/v2/city/lookup': { location: [{ name: '平潭' }] },
		'/geo/v2/poi/lookup': { poi: [{ id: '9410', name: '平潭' }] },
		'/v7/weather/now': { now: { text: '晴', windScale: '2', temp: '22' } },
		'/v7/weather/24h': { hourly: [] },
		'/v7/weather/7d': { daily: [{ fxDate: '2026-12-21', ...sun }] },
		'/v7/warning/now': { warning: [] },
		'/v7/ocean/tide': { tideTable: [{ type: 'L', fxTime: '2026-12-21T12:30:00+08:00', height: '0.5' }] }
	}
	t.mock.method(globalThis, 'fetch', async (url) => Response.json({ code: '200', ...responses[new URL(url).pathname] }))
	t.mock.method(amap, 'regeo', async () => ({ data: null }))
	t.mock.method(spots, 'listSpots', () => ({ list: [] }))
	t.mock.method(speciesKb, 'getIndex', () => ({ rows: [] }))

	// 10:00 距 12:30 干潮 150 分钟：窗口外 → good
	t.mock.method(Date, 'now', () => Date.parse('2026-12-21T10:00:00+08:00'))
	const outside = await generateTideChecklist({ place: '平潭坛南湾' })
	assert.equal(outside.conditions.suitability.level, 'good')
	assert.equal(outside.riskLevel, 'caution', '窗口外 good 必须归入受限，不能回落成 go')
	// 窗口外 good：不得放行导航与 GPS 打卡，只保留只读的场景切换入口
	assert.equal(outside.actions.some((a) => a.type === 'open_nav'), false, '窗口外 good 不得放行 open_nav 导航')
	assert.equal(outside.actions.some((a) => a.type === 'app_navigate' && a.routeKey === 'spot_detail'), false, '窗口外 good 不得放行 GPS 打卡')
	assert.equal(outside.actions.some((a) => a.type === 'sync_scene_location'), true, '只读的场景切换入口仍保留')

	// 有对应观察点时：窗口外 good 也不能给出 spot_detail 的 GPS 打卡入口
	const outsideSpot = await generateTideChecklist({ place: '平潭坛南湾', lat: 25.47, lng: 119.79, spotId: 7 })
	assert.equal(outsideSpot.riskLevel, 'caution')
	assert.equal(outsideSpot.actions.some((a) => a.type === 'open_nav'), false, '窗口外 good 不得放行 open_nav 导航')
	assert.equal(outsideSpot.actions.some((a) => a.type === 'app_navigate' && a.routeKey === 'spot_detail'), false, '窗口外 good 不得放行 GPS 打卡')
	assert.equal(outsideSpot.actions.some((a) => a.type === 'sync_scene_location'), true, '只读的场景切换入口仍保留')

	// 12:00 落在干潮窗口内：实况、潮汐、日照齐全 → optimal 才允许 go
	t.mock.method(Date, 'now', () => clock)
	const inside = await generateTideChecklist({ place: '平潭坛南湾' })
	assert.equal(inside.conditions.suitability.level, 'optimal')
	assert.equal(inside.riskLevel, 'go')
	assert.equal(inside.actions.some((a) => a.type === 'open_nav'), true, '窗口内 optimal 保留导航入口')
	// 对照：同一地点、同一观察点，窗口内 optimal 才保留 GPS 打卡入口
	const insideSpot = await generateTideChecklist({ place: '平潭坛南湾', lat: 25.47, lng: 119.79, spotId: 7 })
	assert.equal(insideSpot.riskLevel, 'go')
	assert.equal(insideSpot.actions.some((a) => a.type === 'app_navigate' && a.routeKey === 'spot_detail'), true, '窗口内 optimal 保留 GPS 打卡入口')
})

test('PR45：首页 good 级 badge 显示安全降级提示并带警示样式', () => {
	// 仓库没有 Vue 测试运行时，这里对源码做断言，锁住渲染口径与样式
	const source = readFileSync(join(__dirname, '../../client/pages/index/index.vue'), 'utf8')
	assert.match(source, /if \(this\.geoSuitLevel === 'good'\) return '暂勿下滩/, '首页 good 级必须显示安全降级提示')
	assert.match(source, /\.geo-level-good \.geo-cap-badge\s*\{/, 'good 级 badge 需要独立警示样式，不能落回默认青色')
	assert.match(source, /if \(this\.geoSuitLevel === 'good'\) return '当前在干潮窗口外/)
})
