const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { mock, test } = require('node:test')

// 在加载服务模块前隔离本机配置，测试进程只用临时值和内存数据库。
process.env.AUTH_SECRET = randomUUID()
process.env.DATA_DIR = __dirname
process.env.DB_PATH = ':memory:'
process.env.QWEATHER_API_HOST = 'weather.invalid'
process.env.QWEATHER_API_KEY = randomUUID()
const envLoader = mock.method(process, 'loadEnvFile', () => {})
const { getCoastalWeatherBundle } = require('../clients/qweather')
envLoader.mock.restore()
const amap = require('../clients/amap')
const speciesKb = require('../services/species-kb')
const spots = require('../repositories/spots')
const { generateTideChecklist } = require('../services/agent/app-tools')

const clock = Date.parse('2026-12-21T12:00:00+08:00')
const clear = { text: '晴', windScale: '2', temp: '22' }
const sun = { fxDate: '2026-12-21', sunrise: '06:00', sunset: '18:00' }
const severe = { title: '大风橙色预警' }
const cases = [
	{ name: '预警请求失败', warningResponse: { code: '503' } },
	{ name: '预警业务码 204 无数据', warningResponse: { code: '204' } },
	{ name: '预警响应缺少列表', warningResponse: {} },
	{ name: '预警列表格式错误', warningResponse: { warning: {} } },
	{ name: '预警条目损坏', warningResponse: { warning: [null, {}] } },
	{ name: '预警缺失且在干潮窗口外', warningResponse: {}, lowTime: '15:00' },
	{ name: '预报请求失败', dailyResponse: { code: '503' } },
	{ name: '日照条目损坏', dailyResponse: { daily: [null] } },
	{ name: '日出缺失', today: { ...sun, sunrise: '' } },
	{ name: '日落无效', today: { ...sun, sunset: '25:00' } },
	{ name: '分钟越界', today: { ...sun, sunrise: '06:60' } },
	{ name: '时序颠倒', today: { ...sun, sunrise: '19:00' } },
	{ name: '日期缺失', today: { ...sun, fxDate: '' } },
	{ name: '昨日预报', today: { ...sun, fxDate: '2026-12-20' } },
	{ name: '明日预报且在干潮窗口外', today: { ...sun, fxDate: '2026-12-22' }, lowTime: '15:00' },
	{ name: '严重级别优先于日照缺失', warningResponse: { warning: [{ severity: 'Severe' }] }, dailyResponse: {}, level: 'danger', warningsKnown: true },
	{ name: '严重预警优先于日照缺失和损坏条目', warningResponse: { warning: [null, severe] }, dailyResponse: {}, level: 'danger' },
	{ name: '雷雨优先于预警缺失', now: { ...clear, text: '雷雨' }, warningResponse: {}, level: 'danger' },
	{ name: '小雨优先于日照缺失', now: { ...clear, text: '小雨' }, dailyResponse: {}, level: 'caution' },
	{ name: '预警查询成功且白天干潮', level: 'optimal' },
	{ name: '日落当分钟', today: { ...sun, sunset: '12:00' }, level: 'caution', isNight: true },
	{ name: '有效日落后', today: { ...sun, sunset: '11:59' }, level: 'caution', isNight: true }
]

for (const [index, scenario] of cases.entries()) {
	test('#27 聚合与清单 · ' + scenario.name, async (t) => {
		// 每个场景使用独立坐标、站号。清单再次走真实场景聚合，复用同一组缓存。
		const place = { lat: 25 + index / 100, lng: 119.77 }
		const { now = clear, today = sun, lowTime = '12:30', level = 'unknown' } = scenario
		const low = { type: 'L', fxTime: `2026-12-21T${lowTime}:00+08:00`, height: '0.5' }
		const responses = {
			'/geo/v2/city/lookup': { location: [{ name: '平潭' }] },
			'/geo/v2/poi/lookup': { poi: [{ id: String(index + 1), name: '平潭' }] },
			'/v7/weather/now': { now },
			'/v7/weather/24h': { hourly: [] },
			'/v7/weather/7d': scenario.dailyResponse ?? { daily: [today] },
			'/v7/warning/now': scenario.warningResponse ?? { warning: [] },
			'/v7/ocean/tide': { tideTable: [low] }
		}
		t.mock.method(Date, 'now', () => clock)
		t.mock.method(globalThis, 'fetch', async (url) => Response.json({ code: '200', ...responses[new URL(url).pathname] }))
		t.mock.method(amap, 'regeo', async () => ({ data: null }))
		t.mock.method(spots, 'listSpots', () => ({ list: [] }))
		t.mock.method(speciesKb, 'getIndex', () => ({ rows: [] }))

		const bundle = await getCoastalWeatherBundle(place.lat, place.lng)
		const result = await generateTideChecklist(place)
		const suit = bundle.suitability
		assert.equal(suit.level, level)
		assert.equal(result.riskLevel, { unknown: 'unknown', danger: 'stop', caution: 'caution', optimal: 'go' }[level])
		assert.deepEqual(result.conditions.suitability, suit)
		assert.equal(result.conditions.weather.text, now.text)
		assert.equal(result.conditions.nextLowTide.time, lowTime)
		assert.equal(suit.warningsKnown, scenario.warningsKnown ?? !scenario.warningResponse)
		const missingSun = Boolean(scenario.dailyResponse || (scenario.today && !scenario.isNight))
		assert.equal(suit.isNight, missingSun ? null : Boolean(scenario.isNight))
		const degraded = missingSun || !suit.warningsKnown
		assert.equal(bundle.degraded, degraded)
		assert.equal(bundle.weather.degraded, degraded)
		assert.equal(result.degraded, degraded)
		if (level === 'unknown') {
			assert.equal(suit.score, null)
			assert.match(suit.summary, missingSun ? /日出日落/ : /预警/)
			assert.match(result.promptText, /暂缓下滩/)
		}
		if (level === 'danger') assert.match(result.summary, /暂勿下滩/)
		if (scenario.warningResponse?.warning?.includes?.(severe)) assert.match(result.promptText, /大风橙色预警/)
	})
}
