const assert = require('node:assert/strict')
const { mock, test } = require('node:test')
const { randomUUID } = require('node:crypto')

// 隔离本机配置，聚合测试以进程内模拟响应代替全部外部请求。
process.env.AUTH_SECRET = randomUUID()
process.env.DATA_DIR = __dirname
process.env.DB_PATH = ':memory:'
process.env.QWEATHER_API_HOST = 'weather.invalid'
process.env.QWEATHER_API_KEY = randomUUID()
const envLoader = mock.method(process, 'loadEnvFile', () => {})
const { evaluateCoastalSuitability, getCoastalWeatherBundle } = require('../clients/qweather')
envLoader.mock.restore()
const ecoScene = require('../services/eco-scene')
const { generateTideChecklist, getCoastalWeatherAndTide } = require('../services/agent/app-tools')

const place = { lat: 25.45, lng: 119.77 }
const clear = { text: '晴', windScale: '2' }
const ordinary = { title: '大雾黄色预警' }
const severe = { title: '大风橙色预警' }

async function assess(t, { now = null, warnings = [], warningsKnown = true, lowTime = '12:30', sunset = '18:00' }) {
	t.mock.method(Date, 'now', () => Date.parse('2026-12-21T12:00:00+08:00'))
	const tide = {
		station: { name: '平潭' },
		tideTable: [{ type: 'L', fxTime: `2026-12-21T${lowTime}:00+08:00`, height: '0.5' }]
	}
	const suitability = evaluateCoastalSuitability({
		weatherNow: now, warnings, warningsKnown, tide, todaySun: { sunrise: '06:00', sunset }
	})
	t.mock.method(ecoScene, 'buildCoastalContext', async () => ({ weather: { now, warnings }, tide, suitability }))
	const weather = await getCoastalWeatherAndTide(place)
	const result = await generateTideChecklist(place)
	assert.deepEqual(result.conditions.suitability, suitability)
	assert.equal(result.conditions.nextLowTide.time, lowTime)
	return { suitability, weather, result }
}

for (const scenario of [
	{ name: '普通预警', warnings: [ordinary] },
	{ name: '夜间', sunset: '11:59' },
	{ name: '干潮窗口外', lowTime: '15:00' }
]) {
	test('#27 ' + scenario.name + '的谨慎清单同时限定观察范围与撤离时间', async (t) => {
		const { result } = await assess(t, { now: clear, ...scenario })
		assert.equal(result.riskLevel, 'caution')
		const safety = result.checklist.safety.join('\n')
		assert.match(safety, /仅限高处岸线观察，不下滩/)
		assert.match(safety, /涨潮前至少提前 1 小时撤离/)
	})
}

for (const now of [null, { text: '小雨' }, { windScale: '5' }]) {
	test('#27 普通预警与有效潮表不能补全缺失实况 ' + JSON.stringify(now), async (t) => {
		const { suitability, weather, result } = await assess(t, { now, warnings: [ordinary] })
		assert.equal(suitability.level, 'unknown')
		assert.equal(suitability.score, null)
		assert.equal(result.riskLevel, 'unknown')
		assert.equal(result.degraded, true)
		for (const output of [weather.promptText, result.promptText]) assert.match(output, /大雾黄色预警/)
	})
}

test('#27 缺实况时严重预警仍优先停止下滩', async (t) => {
	const { suitability, result } = await assess(t, { warnings: [ordinary, severe] })
	assert.equal(suitability.level, 'danger')
	assert.equal(result.riskLevel, 'stop')
	assert.match(result.promptText, /大风橙色预警/)
})

test('#27 空白预警标题回退到台风类型，危险原因和清单均保留预警', async (t) => {
	const { suitability, weather, result } = await assess(t, { warnings: [{ title: '   ', typeName: '台风' }] })
	assert.equal(result.riskLevel, 'stop')
	for (const output of [weather.promptText, result.promptText]) {
		assert.doesNotMatch(output, /未返回生效预警/)
		assert.match(output, /生效气象预警：台风预警/)
	}
	assert.match(suitability.summary, /台风/)
})

test('#27 实况可用时预警请求失败仍须提示未知', async (t) => {
	const { result } = await assess(t, { now: clear, warningsKnown: false })
	assert.match(result.promptText, /预警状态未知/)
	assert.doesNotMatch(result.promptText, /未返回生效预警/)
})

test('#27 缺实况时保留查询成功的空预警列表语义', async (t) => {
	const { result } = await assess(t, {})
	assert.match(result.promptText, /未返回生效预警/)
	assert.doesNotMatch(result.promptText, /预警状态未知/)
})

const low = { type: 'L', fxTime: '2026-12-21T12:30:00+08:00', height: '0.5' }
const cases = [
	{ name: '潮表含空项', ocean: { tideTable: [null, low] }, warning: severe, level: 'danger' },
	{ name: '逐时潮汐含空项', ocean: { tideTable: [low], tideHourly: [null] }, warning: severe, level: 'danger' },
	{ name: '实况 204 和普通预警', weather: { code: '204' }, warning: ordinary, level: 'unknown' },
	{ name: '实况缺风力', weather: { now: { text: '晴' } }, warning: ordinary, level: 'unknown' },
	{ name: '缺风力仍保留雷雨', weather: { now: { text: '雷雨' } }, warning: ordinary, level: 'danger' }
]
for (const [index, scenario] of cases.entries()) {
	test('#27 降级聚合 · ' + scenario.name, async (t) => {
		const responses = {
			'/geo/v2/city/lookup': { location: [{ name: '平潭' }] },
			'/geo/v2/poi/lookup': { poi: [{ id: String(index + 1), name: '平潭' }] },
			'/v7/weather/now': scenario.weather ?? { now: clear },
			'/v7/weather/24h': { hourly: [] },
			'/v7/weather/7d': { daily: [{ fxDate: '2026-12-21', sunrise: '06:00', sunset: '18:00' }] },
			'/v7/warning/now': { warning: [scenario.warning] },
			'/v7/ocean/tide': scenario.ocean ?? { tideTable: [low] }
		}
		t.mock.method(Date, 'now', () => Date.parse('2026-12-21T12:00:00+08:00'))
		t.mock.method(globalThis, 'fetch', async (url) => Response.json({ code: '200', ...responses[new URL(url).pathname] }))
		const bundle = await getCoastalWeatherBundle(25 + index / 100, place.lng)
		assert.equal(bundle.degraded, true)
		assert.equal(bundle.tide.degraded, Boolean(scenario.ocean))
		assert.equal(bundle.weather.degraded, Boolean(scenario.weather))
		assert.equal(bundle.weather.warnings[0].title, scenario.warning.title)
		assert.equal(bundle.suitability.level, scenario.level)
		if (scenario.weather?.code === '204') assert.equal(bundle.weather.now, null)
	})
}
