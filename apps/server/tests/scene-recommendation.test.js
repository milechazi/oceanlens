const assert = require('node:assert/strict')
const { test } = require('node:test')
const speciesKb = require('../services/species-kb')
const ecoScene = require('../services/eco-scene')

const lowTide = { level: 'optimal', inLowTideWindow: true }
const video = 'https://example.org/species.mp4'

// 避开种子库的同 ID 视频，让真实 toSummary 从索引行解析专片和生境。
function speciesRow(id, fields = {}) {
	return {
		id,
		name: '样本' + id,
		group: 'crustacean',
		local: false,
		video: '',
		iucn: { code: 'LC', label: '无危' },
		...fields
	}
}

test('#26 福建本土种按 local 加 24 分，区域外仅加 2 分', (t) => {
	const rows = [speciesRow(91001), speciesRow(91002, { local: true })]
	t.mock.method(speciesKb, 'getIndex', () => ({ rows }))

	const nearby = ecoScene.recommendSpeciesForScene({ regionText: '泉州' })
	assert.deepEqual(nearby.map((item) => [item.id, item.local, item.matchScore]), [[91002, true, 24]])
	const elsewhere = ecoScene.recommendSpeciesForScene({ regionText: '杭州' })
	assert.deepEqual(elsewhere.map((item) => [item.id, item.matchScore]), [[91002, 2]])
})

test('#26 仅摘要解析出的专属视频加 4 分，类群视频不加分', (t) => {
	const rows = [speciesRow(92001, { video: 'crustacean.mp4' }), speciesRow(92002, { video })]
	t.mock.method(speciesKb, 'getIndex', () => ({ rows }))

	const result = ecoScene.recommendSpeciesForScene({})
	assert.deepEqual(result.map((item) => [item.id, item.videoUrl, item.matchScore]), [[92002, video, 4]])
})

test('#26 低潮按摘要生境加分，远洋鲸豚仅保留视频分', (t) => {
	const rows = [
		speciesRow(93001, { group: 'cetacean', video }),
		speciesRow(93002, { group: 'seabird' }),
		speciesRow(93003)
	]
	t.mock.method(speciesKb, 'getIndex', () => ({ rows }))

	const result = ecoScene.recommendSpeciesForScene({ suitability: lowTide })
	assert.deepEqual(result.map((item) => [item.id, item.habitatZone.key, item.matchScore]), [
		[93003, 'intertidal', 24],
		[93002, 'coastal_air', 10],
		[93001, 'pelagic_deep', 4]
	])
	assert.ok(result[2].matchReasons.every((reason) => !/干潮|潮间带/.test(reason)))
})

test('#26 推荐按总分降序，同分本土优先再按 ID 升序，排序后截取', (t) => {
	// 福建本土鲸豚和非本土潮间带物种各得 24 分。
	const rows = [
		speciesRow(94002),
		speciesRow(94003, { group: 'cetacean', local: true }),
		speciesRow(94001),
		speciesRow(94004, { video })
	]
	t.mock.method(speciesKb, 'getIndex', () => ({ rows }))

	const result = ecoScene.recommendSpeciesForScene({
		regionText: '福建',
		suitability: lowTide,
		limit: 3
	})
	assert.deepEqual(result.map((item) => [item.id, item.matchScore]), [
		[94004, 28],
		[94003, 24],
		[94001, 24]
	])
})

test('#26 福建识别按 matched.local 加 2 分重排，保留原始视觉分', () => {
	const candidates = [
		{ matched: speciesKb.toMatched(speciesRow(95001)), score: 95 },
		{ matched: speciesKb.toMatched(speciesRow(95002)), score: 81 },
		{ matched: speciesKb.toMatched(speciesRow(95003, { local: true })), score: 80 }
	]
	const scene = { coords: { wgs84: { lat: 24.95, lng: 118.67 } } }
	const result = ecoScene.enrichIdentifyResultsWithScene(candidates, { scene })
	assert.deepEqual(result.map((item) => [item.matched.id, item.score, item.geoBoost ?? 0]), [
		[95001, 95, 0],
		[95003, 80, 2],
		[95002, 81, 0]
	])
})
