const assert = require('node:assert/strict')
const { test } = require('node:test')
const { evaluateCoastalSuitability } = require('../clients/qweather')
const ecoScene = require('../services/eco-scene')
const { generateTideChecklist, getCoastalWeatherAndTide } = require('../services/agent/app-tools')

const place = { lat: 25.45, lng: 119.77 }
const clear = { text: '晴', windScale: '2', temp: '22', windDir: '北风', feelsLike: '23', humidity: '60', vis: '10' }
const warning = { title: '大风黄色预警' }
const clock = Date.parse('2026-12-21T12:00:00+08:00')
const low = { type: 'L', fxTime: '2026-12-21T12:30:00+08:00', height: '0.5' }
const high = { type: 'H', fxTime: '2026-12-21T18:30:00+08:00', height: '3.2' }
const tide = { station: { name: '平潭' }, tideTable: [low, high] }

const cases = [
	{ name: '天气和潮汐均缺失', level: 'unknown', label: '暂无法判断' },
	{ name: '晴天缺潮表', now: clear, level: 'unknown', label: '暂无法判断' },
	{ name: '仅满潮记录', tide: { ...tide, tideTable: [high] }, level: 'unknown', label: '暂无法判断' },
	{ name: '无效潮时', tide: { ...tide, tideTable: [null, { type: 'L', fxTime: 'invalid' }] }, level: 'unknown', label: '暂无法判断' },
	{ name: '潮表降级', tide: { ...tide, degraded: true }, level: 'unknown', label: '暂无法判断' },
	{ name: '缺天气有干潮', tide, level: 'unknown', label: '仅潮汐窗口可用' },
	{ name: '风力缺失', now: { ...clear, windScale: '' }, tide, level: 'unknown', label: '仅潮汐窗口可用' },
	{ name: '缺天气有严重预警', warnings: [warning], tide, level: 'stop', label: '暂勿下滩' },
	{ name: '强风覆盖低潮', now: { ...clear, windScale: '5-7' }, tide, level: 'stop', label: '暂勿下滩' },
	{ name: '雷雨且缺潮表', now: { ...clear, text: '雷雨' }, level: 'stop', label: '暂勿下滩' },
	{ name: '雨天覆盖低潮', now: { ...clear, text: '小雨' }, tide, level: 'caution', label: '暂勿下滩' },
	{ name: '干潮窗口外', now: clear, tide, time: clock - 2 * 3600000, level: 'caution', label: '暂勿下滩' },
	{ name: '夜间干潮', now: clear, tide, todaySun: { sunrise: '06:00', sunset: '11:55' }, level: 'caution', label: '暂勿下滩' },
	{ name: '干潮前恰好两小时', now: clear, tide, time: clock - 90 * 60000, level: 'go', label: '仅潮汐窗口可用' },
	{ name: '干潮后两小时已过一秒', now: clear, tide, time: clock + 150 * 60000 + 1000, level: 'unknown', label: '暂无法判断' },
	{ name: '整张潮表已过期', tide, time: clock + 86400000, level: 'unknown', label: '暂无法判断' },
	{ name: '干潮窗口内', now: clear, tide, level: 'go', label: '仅潮汐窗口可用' }
]

for (const scenario of cases) {
	test('#27 ' + scenario.name, async (t) => {
		t.mock.method(Date, 'now', () => scenario.time ?? clock)
		const { now = null, warnings = [], tide, level, label } = scenario
		const suitability = evaluateCoastalSuitability({ weatherNow: now, warnings, tide, todaySun: scenario.todaySun })
		assert.ok(suitability.label.includes(label))
		if (level === 'unknown') assert.equal(suitability.score, null)
		t.mock.method(ecoScene, 'buildCoastalContext', async () => ({
			weather: { now, warnings }, tide, suitability
		}))
		const weather = await getCoastalWeatherAndTide(place)
		const result = await generateTideChecklist(place)
		assert.equal(result.riskLevel, level)
		assert.equal(result.conditions.riskLevel, level)
		assert.deepEqual(result.conditions.suitability, suitability)
		if (level === 'unknown') assert.equal(result.degraded, true)
		for (const output of [weather.summary, weather.promptText, result.summary, result.promptText]) {
			assert.ok(output.includes(label), output)
			assert.deepEqual([...new Set(output.match(/暂无法判断|仅潮汐窗口可用|暂勿下滩/g))], [label])
			assert.doesNotMatch(output, /安全窗口|可择机赶海|适宜潮间带|短时活动|海况平稳|undefined/)
			if (!now) assert.doesNotMatch(output, /\d+℃|\d+级/)
		}
		if (suitability.inLowTideWindow) assert.match(result.summary, /干潮 12:30/)
		if (scenario.time > clock) {
			assert.equal(result.conditions.nextLowTide, null)
			assert.doesNotMatch(result.summary, /干潮 12:30/)
		}
	})
}

test('#27 缺天气时丢弃上游乐观文案，保留真实干潮时间', async (t) => {
	t.mock.method(Date, 'now', () => clock)
	t.mock.method(ecoScene, 'buildCoastalContext', async () => ({
		weather: { now: null }, tide,
		suitability: { level: 'optimal', label: '海况平稳', summary: '可以下滩', tips: ['适宜下滩'] }
	}))
	const result = await generateTideChecklist(place)
	assert.equal(result.riskLevel, 'unknown')
	assert.equal(result.conditions.suitability.inLowTideWindow, true)
	assert.match(result.summary, /干潮 12:30.*仅潮汐窗口可用/)
	assert.doesNotMatch(JSON.stringify(result), /海况平稳|可以下滩|适宜下滩/)
})
