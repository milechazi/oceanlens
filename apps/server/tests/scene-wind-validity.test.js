const assert = require('node:assert/strict')
const { test } = require('node:test')
const { evaluateCoastalSuitability } = require('../clients/qweather')

const clock = Date.parse('2026-12-28T12:00:00+08:00')
const todaySun = { sunrise: '06:00', sunset: '18:00' }
const sun = { text: '晴', temp: '24', feelsLike: '25', windDir: '东南风', humidity: '65', vis: '15' }
const low = { type: 'L', fxTime: '2026-12-28T12:30:00+08:00', height: '0.6' }
const high = { type: 'H', fxTime: '2026-12-28T18:30:00+08:00', height: '3.1' }
const tide = { station: { name: '平潭' }, tideTable: [low, high] }

function assess(t, windScale, options = {}) {
	t.mock.method(Date, 'now', () => options.time ?? clock)
	return evaluateCoastalSuitability({
		weatherNow: { ...sun, windScale },
		warnings: options.warnings ?? [],
		tide: options.tide ?? tide,
		todaySun
	})
}

test('#27 风力缺失或不可解析时不当作 0 级，按未知处理', (t) => {
	for (const invalid of [null, undefined, '', '   ', '未知', '暂无', 'N/A', '--', 'abc3', '3abc', '-1', '18', '4-3', '3-4-5', 'NaN', NaN, Infinity, true, false, [], {}]) {
		const result = assess(t, invalid)
		assert.equal(result.level, 'unknown', '非法风力不得成为有效实况：' + String(invalid))
		assert.equal(result.score, null)
		assert.match(result.summary, /暂缓下滩/)
	}
})

test('#27 真实零级风与可信低风区间保持正常等级，不被误降为 unknown', (t) => {
	for (const valid of [0, '0', '0.0', '0级', '无风', '静风', 'calm', '0-1', '0～1级', '≤3', '<=4级', '3至4级', '3']) {
		const result = assess(t, valid)
		assert.equal(result.level, 'optimal', '可信风力应保持正常潮窗等级：' + String(valid))
		assert.notEqual(result.score, null)
	}
	for (const strong of ['7', '7-8', 8, '≤9', '16.5']) {
		assert.equal(assess(t, strong).level, 'danger', '可信大风仍应触发停止：' + String(strong))
	}
	for (const gusty of ['4-5', '5', '5-6']) {
		assert.equal(assess(t, gusty).level, 'caution', '可信较强风仍应进入谨慎：' + String(gusty))
	}
})

test('#27 非法风力不掩盖已知严重预警；窗口外 good 直接展示暂勿下滩', (t) => {
	const severe = assess(t, 'abc3', { warnings: [{ title: '台风红色预警', typeName: '台风', level: '红色' }] })
	assert.equal(severe.level, 'danger', '已知严重预警优先于缺失风力')
	assert.match(severe.summary, /台风红色预警/)

	const outside = assess(t, '2', { time: clock - 2 * 3600000 })
	assert.equal(outside.level, 'good')
	assert.equal(outside.label, '暂勿下滩')
	assert.equal(outside.badge, '暂勿下滩', '首页只显示 badge，不能仍展示中性“窗口外”')
	assert.match(outside.summary, /干潮窗口外/)
})
