const geo = require('./geo')
const amap = require('../clients/amap')
const qweather = require('../clients/qweather')
const speciesKb = require('./species-kb')
const spotsRepo = require('../repositories/spots')

const BIOME_TO_ZONE = {
	intertidal: 'intertidal',
	coral_reef: 'reef_shallow',
	kelp_forest: 'reef_shallow',
	pelagic: 'pelagic_deep',
	polar_deep: 'pelagic_deep'
}

const BIOME_NAMES = {
	intertidal: '潮间带与红树林湿地',
	coral_reef: '浅海珊瑚礁与海草床',
	kelp_forest: '温带海藻林与近岸浅海',
	pelagic: '远洋表层与回游海域',
	polar_deep: '深海与冷泉秘境'
}

const FUJIAN_REGION_RE = /福建|泉州|厦门|福州|平潭|宁德|霞浦|漳州|东山|莆田|晋江|石狮|惠安|洛江|丰泽/
const SOUTH_REEF_RE = /海南|三亚|西沙|南沙|北海|涠洲|深圳|珠海|汕头|阳江|湛江|台湾|垦丁|澎湖/
const NORTH_KELP_RE = /青岛|烟台|威海|大连|秦皇岛|日照|连云港|舟山|宁波|上海|天津|辽宁|山东/

function isFujianCoords(lat, lng) {
	return lat >= 23.3 && lat <= 27.6 && lng >= 116.8 && lng <= 120.8
}

function isSouthernCoastCoords(lat, lng) {
	return lat >= 16.0 && lat < 23.3 && lng >= 107.0 && lng <= 122.0
}

function isNorthernCoastCoords(lat, lng) {
	return lat > 27.6 && lat <= 41.5 && lng >= 117.0 && lng <= 126.0
}

function formatDistanceText(meters) {
	if (!Number.isFinite(meters)) return ''
	if (meters < 1000) return `${Math.round(meters)} m`
	if (meters < 10000) return `${(meters / 1000).toFixed(1)} km`
	return `${Math.round(meters / 1000)} km`
}

function extractSpotSpeciesIds(spot) {
	if (!spot || typeof spot !== 'object') return []
	const raw = spot.relatedSpeciesIds || spot.relatedSpecies || spot.related_species_ids || []
	if (Array.isArray(raw)) {
		return raw.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
	}
	if (typeof raw === 'string') {
		try {
			const parsed = JSON.parse(raw)
			if (Array.isArray(parsed)) {
				return parsed.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
			}
		} catch (e) {}
	}
	return []
}

/**
 * 将当前 WGS-84 坐标与 SQLite 中全部上架的海岸观察点做 Haversine 距离比对排序。
 */
function matchDatabaseSpots(wgsLat, wgsLng, limit = 6) {
	const result = spotsRepo.listSpots({ onlyOnline: true, page: 1, pageSize: 100 })
	const allSpots = Array.isArray(result.list) ? result.list : []
	const radiusM = geo.getCheckinRadiusM()

	const ranked = allSpots
		.filter((spot) => geo.isValidLatitude(Number(spot.lat)) && geo.isValidLongitude(Number(spot.lng)))
		.map((spot) => {
			const distanceM = geo.haversineDistanceMeters(wgsLat, wgsLng, Number(spot.lat), Number(spot.lng))
			const gcj = amap.wgs84ToGcj02(Number(spot.lat), Number(spot.lng))
			return {
				id: spot.id,
				name: spot.name,
				category: spot.category,
				district: spot.district,
				lat: Number(spot.lat),
				lng: Number(spot.lng),
				gcj02: gcj,
				address: spot.address,
				openTime: spot.openTime,
				tideTip: spot.tideTip,
				image: spot.image,
				summary: spot.summary,
				biomeKey: spot.biomeKey || 'intertidal',
				relatedSpeciesIds: extractSpotSpeciesIds(spot),
				guideCount: Number(spot.guideCount) || 0,
				checkinCount: Number(spot.checkinCount) || 0,
				distanceM,
				distanceText: formatDistanceText(distanceM),
				withinCheckinRadius: distanceM <= radiusM,
				nav: amap.buildNavUrls(gcj.lat, gcj.lng, spot.name)
			}
		})
		.sort((a, b) => a.distanceM - b.distanceM)

	const nearestSpot = ranked[0] || null
	return {
		nearestSpot,
		nearbyDbSpots: ranked.slice(0, Math.max(1, limit)),
		allRankedSpots: ranked,
		checkinRadiusM: radiusM
	}
}

/**
 * 综合地理位置、最近观察点、数据库 300 物种与实时天气/潮汐状态，
 * 为首页与场景页计算透明可解释的「此刻附近推荐生物」。
 */
function recommendSpeciesForScene({ wgs84, regionText = '', nearestSpot = null, suitability = null, limit = 8 }) {
	const idx = speciesKb.getIndex()
	const allSpecies = idx && Array.isArray(idx.rows) ? idx.rows : []
	if (!allSpecies.length) return []

	const lat = wgs84 ? Number(wgs84.lat) : Number.NaN
	const lng = wgs84 ? Number(wgs84.lng) : Number.NaN
	const inFujian = FUJIAN_REGION_RE.test(regionText) || (Number.isFinite(lat) && isFujianCoords(lat, lng))
	const inSouth = !inFujian && (SOUTH_REEF_RE.test(regionText) || (Number.isFinite(lat) && isSouthernCoastCoords(lat, lng)))
	const inNorth = !inFujian && !inSouth && (NORTH_KELP_RE.test(regionText) || (Number.isFinite(lat) && isNorthernCoastCoords(lat, lng)))

	const nearSpotActive = nearestSpot && nearestSpot.distanceM <= 80000
	const spotSpeciesSet = new Set(nearSpotActive ? extractSpotSpeciesIds(nearestSpot) : [])
	const spotZone = nearSpotActive ? (BIOME_TO_ZONE[nearestSpot.biomeKey] || 'intertidal') : ''

	const suitLevel = (suitability && suitability.level) || 'unknown'
	const inLowTide = Boolean(suitability && suitability.inLowTideWindow)
	const isNight = Boolean(suitability && suitability.isNight)
	const badSeaWeather = suitLevel === 'danger' || suitLevel === 'caution'

	const scored = []
	for (const row of allSpecies) {
		const sp = speciesKb.toSummary(row)
		const zoneKey = sp.habitatZone.key
		let score = 0
		const reasons = []

		if (spotSpeciesSet.has(Number(sp.id))) {
			score += 50
			reasons.push(`距「${nearestSpot.name}」${nearestSpot.distanceText} · 观察点代表种`)
		}

		if (nearSpotActive && spotZone && zoneKey === spotZone) {
			score += 22
			const biomeName = BIOME_NAMES[nearestSpot.biomeKey] || '附近生境'
			if (!reasons.length) reasons.push(`匹配附近${biomeName}`)
		}

		if (inFujian && sp.local) {
			score += 24
			reasons.push('福建沿海本土物种')
		} else if (inSouth && zoneKey === 'reef_shallow') {
			score += 24
			reasons.push('南海/暖海珊瑚礁常见')
		} else if (inNorth && (zoneKey === 'intertidal' || zoneKey === 'coastal_air')) {
			score += 18
			reasons.push('北方潮间带与滨海湿地常见')
		}

		// 天气与潮汐综合判断权重
		if (badSeaWeather) {
			if (zoneKey === 'coastal_air') {
				score += 20
				reasons.push('暂勿下滩 · 推荐线上观鸟图鉴')
			} else if (zoneKey === 'pelagic_deep') {
				score += 10
				reasons.push('暂勿下滩 · 推荐线上深度图鉴')
			} else if (zoneKey === 'intertidal') {
				score -= 8
			}
		} else if (inLowTide) {
			if (zoneKey === 'intertidal') {
				score += 24
				reasons.push(suitLevel === 'unknown' ? '干潮窗口 · 潮间带图鉴' : '干潮窗口期 · 潮间带易观察')
			} else if (zoneKey === 'coastal_air') {
				score += 10
				reasons.push('退潮滩涂鸟类觅食活跃')
			}
		} else if (isNight) {
			if (/海葵|章鱼|乌贼|蟹|鲎|水母/.test(sp.name + sp.groupName)) {
				score += 14
				reasons.push('夜间活跃物种图鉴')
			}
		} else if (suitLevel === 'good' || suitLevel === 'optimal') {
			if (zoneKey === 'intertidal' || zoneKey === 'reef_shallow') {
				score += 10
				if (!reasons.length) reasons.push('近岸生境物种图鉴')
			}
		}

		// 视觉丰富度微加分（有实拍视频或高识别度）
		if (sp.videoUrl) score += 4
		if (sp.local && !inFujian) score += 2

		if (score > 0) {
			scored.push({
				...sp,
				matchScore: score,
				matchReasons: reasons.slice(0, 3),
				primaryReason: reasons[0] || '海洋物种图鉴'
			})
		}
	}

	scored.sort((a, b) => b.matchScore - a.matchScore || Number(b.local) - Number(a.local) || a.id - b.id)
	return scored.slice(0, Math.max(1, Math.min(20, Number(limit) || 8)))
}

/**
 * 汇总完整的海岸定位场景数据包（供 /api/geo/coastal-context 与 AI 问答/识图复用）。
 */
async function buildCoastalContext(rawLat, rawLng, rawDatum = 'WGS84', options = {}) {
	const parsed = amap.parseGeoCoords(rawLat, rawLng, rawDatum)
	if (!parsed.valid) {
		return { valid: false, errors: parsed.errors }
	}

	const recommendLimit = Number(options.recommendLimit) > 0 ? Math.min(16, Math.round(Number(options.recommendLimit))) : 8

	const [regeoRes, weatherBundle] = await Promise.all([
		amap.regeo(parsed.wgs84.lat, parsed.wgs84.lng, 'WGS84'),
		qweather.getCoastalWeatherBundle(parsed.wgs84.lat, parsed.wgs84.lng)
	])

	const dbMatch = matchDatabaseSpots(parsed.wgs84.lat, parsed.wgs84.lng, 6)

	// 组合最可靠的地区显示名（高德逆地理 -> 和风城市 -> 最近观察点区县 -> 坐标兜底）
	const amapLoc = regeoRes && !regeoRes.degraded ? regeoRes.data : null
	const qwCity = weatherBundle && weatherBundle.city ? weatherBundle.city : null
	let displayName = ''
	if (amapLoc && amapLoc.displayName) {
		displayName = amapLoc.displayName
	} else if (qwCity && (qwCity.adm2 || qwCity.name)) {
		displayName = [qwCity.adm2, qwCity.name].filter((v, i, arr) => v && arr.indexOf(v) === i).join(' · ')
	} else if (dbMatch.nearestSpot && dbMatch.nearestSpot.distanceM <= 50000) {
		displayName = `${dbMatch.nearestSpot.district}（近${dbMatch.nearestSpot.name}）`
	} else {
		displayName = `${parsed.wgs84.lat.toFixed(3)}°N, ${parsed.wgs84.lng.toFixed(3)}°E`
	}

	const regionText = [
		amapLoc && amapLoc.province,
		amapLoc && amapLoc.city,
		amapLoc && amapLoc.district,
		amapLoc && amapLoc.formattedAddress,
		qwCity && qwCity.adm1,
		qwCity && qwCity.adm2,
		qwCity && qwCity.name,
		dbMatch.nearestSpot && dbMatch.nearestSpot.distanceM <= 80000 ? dbMatch.nearestSpot.district : ''
	].filter(Boolean).join(' ')

	const recommendedSpecies = recommendSpeciesForScene({
		wgs84: parsed.wgs84,
		regionText,
		nearestSpot: dbMatch.nearestSpot,
		suitability: weatherBundle.suitability,
		limit: recommendLimit
	})

	const anyDegraded = Boolean((regeoRes && regeoRes.degraded) || (weatherBundle && weatherBundle.degraded))
	const degradedReasons = []
	if (regeoRes && regeoRes.degraded && regeoRes.reason) degradedReasons.push(`位置解析：${regeoRes.reason}`)
	if (weatherBundle && weatherBundle.degraded && weatherBundle.reason) degradedReasons.push(`气象服务：${weatherBundle.reason}`)
	if (weatherBundle && weatherBundle.tide && weatherBundle.tide.degraded && weatherBundle.tide.reason) {
		degradedReasons.push(`潮汐数据：${weatherBundle.tide.reason}`)
	}

	return {
		valid: true,
		degraded: anyDegraded,
		reason: degradedReasons.join('；'),
		coords: {
			datum: parsed.datum,
			wgs84: parsed.wgs84,
			gcj02: parsed.gcj02
		},
		location: {
			degraded: Boolean(regeoRes && regeoRes.degraded),
			reason: (regeoRes && regeoRes.reason) || '',
			displayName,
			formattedAddress: (amapLoc && amapLoc.formattedAddress) || '',
			province: (amapLoc && amapLoc.province) || (qwCity && qwCity.adm1) || '',
			city: (amapLoc && amapLoc.city) || (qwCity && qwCity.adm2) || '',
			district: (amapLoc && amapLoc.district) || (qwCity && qwCity.name) || '',
			township: (amapLoc && amapLoc.township) || ''
		},
		weather: weatherBundle.weather,
		tide: weatherBundle.tide,
		suitability: weatherBundle.suitability,
		nearestSpot: dbMatch.nearestSpot,
		nearbyDbSpots: dbMatch.nearbyDbSpots,
		checkinRadiusM: dbMatch.checkinRadiusM,
		recommendedSpecies,
		cacheHits: Object.assign({ regeo: Boolean(regeoRes && regeoRes.cacheHit) }, weatherBundle.cacheHits || {}),
		updatedAt: Date.now()
	}
}

/**
 * 规范化前端传给 AI 问答 / 识图接口的可选 geoContext。
 */
function parseOptionalGeoInput(raw) {
	if (!raw || typeof raw !== 'object') return null
	const hasCoords = raw.lat !== undefined && raw.lat !== null && raw.lat !== '' && raw.lng !== undefined && raw.lng !== null && raw.lng !== ''
	if (hasCoords) {
		const parsed = amap.parseGeoCoords(raw.lat, raw.lng, raw.datum || 'WGS84')
		if (parsed.valid) {
			return {
				lat: parsed.wgs84.lat,
				lng: parsed.wgs84.lng,
				datum: 'WGS84',
				label: String(raw.label || '').trim().slice(0, 80),
				spotId: Number.isInteger(Number(raw.spotId)) && Number(raw.spotId) > 0 ? Number(raw.spotId) : null
			}
		}
	}
	const spotId = Number(raw.spotId)
	if (Number.isInteger(spotId) && spotId > 0) {
		const spot = spotsRepo.getSpotById(spotId, { onlyOnline: true })
		if (spot) {
			return {
				lat: Number(spot.lat),
				lng: Number(spot.lng),
				datum: 'WGS84',
				label: spot.name,
				spotId: spot.id
			}
		}
	}
	return null
}

/**
 * 为 AI 问答（HTTP & WebSocket）生成精炼、真实的「当前地理位置与海况场景」上下文片段。
 * 设定 3000ms 短超时兜底：即使气象接口抖动也绝不拖慢或阻塞 AI 问答。
 */
async function buildAiSceneContext(rawGeoInput) {
	const input = parseOptionalGeoInput(rawGeoInput)
	if (!input) return { promptText: '', spotId: null, summary: null }

	try {
		const ctxPromise = buildCoastalContext(input.lat, input.lng, 'WGS84', { recommendLimit: 6 })
		const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(null), 3000))
		const scene = await Promise.race([ctxPromise, timeoutPromise])
		if (!scene || !scene.valid) {
			return { promptText: '', spotId: input.spotId, summary: null }
		}

		const locName = input.label || (scene.location && scene.location.displayName) || '当前位置'
		const lines = ['【用户当前真实地理位置与海况场景（服务端实采，供结合位置回答，严禁编造未提供的数据）】']
		lines.push(`- 所在位置：${locName}（${scene.coords.wgs84.lat.toFixed(4)}°N, ${scene.coords.wgs84.lng.toFixed(4)}°E）`)

		if (scene.nearestSpot) {
			const sp = scene.nearestSpot
			lines.push(`- 最近海岸生态观察点：${sp.name}（${sp.district} · ${sp.category}，距离约 ${sp.distanceText}）`)
			if (sp.tideTip && scene.suitability?.level === 'optimal') lines.push(`- 观察点档案中的潮汐提示（仅供参考）：${sp.tideTip}`)
		}

		const wNow = scene.weather && scene.weather.now
		if (wNow) {
			lines.push(`- 实时海况天气：${wNow.text}，气温 ${wNow.temp}℃（体感 ${wNow.feelsLike}℃），${wNow.windDir}${wNow.windScale}级，湿度 ${wNow.humidity}%，能见度 ${wNow.vis}km`)
		} else {
			lines.push('- 实时海况天气：暂未获取到实时气象数据（请勿自行编造温度或风力）')
		}

		const warnings = (scene.weather && Array.isArray(scene.weather.warnings)) ? scene.weather.warnings : []
		if (warnings.length) {
			lines.push(`- 生效气象预警（必须优先提醒安全）：${warnings.map((w) => `${w.typeName || w.title}(${w.level || w.severity})`).join('、')}`)
		}

		const suit = scene.suitability
		if (suit) {
			lines.push(`- 赶海/观测适宜度评估：${suit.label} —— ${suit.summary}`)
			if (suit.nextLowTide && suit.nextLowTide.time) {
				lines.push(`- 最近干潮参考：${suit.nextLowTide.time}（潮高 ${suit.nextLowTide.height}m）`)
			} else if (scene.tide && scene.tide.reason) {
				lines.push(`- 潮汐说明：${scene.tide.reason}`)
			}
		}

		if (scene.recommendedSpecies && scene.recommendedSpecies.length) {
			const names = scene.recommendedSpecies.slice(0, 6).map((item) => item.name).join('、')
			lines.push(`- 数据库结合位置与海况优先推荐物种：${names}`)
		}

		const resolvedSpotId = input.spotId || (scene.nearestSpot && scene.nearestSpot.distanceM <= 50000 ? scene.nearestSpot.id : null)
		return {
			promptText: lines.join('\n'),
			spotId: resolvedSpotId,
			summary: {
				locationName: locName,
				weatherText: wNow ? `${wNow.text} ${wNow.temp}℃ ${wNow.windDir}${wNow.windScale}级` : '',
				suitabilityLabel: suit ? suit.label : '',
				nearestSpotName: scene.nearestSpot ? scene.nearestSpot.name : '',
				nearestDistanceText: scene.nearestSpot ? scene.nearestSpot.distanceText : ''
			}
		}
	} catch (error) {
		return { promptText: '', spotId: input.spotId, summary: null }
	}
}

/**
 * 为搜图识别准备视觉地理先验提示，并在识别完成后对相近置信度候选做温和的地理先验标注与重排。
 * 原则：视觉画面客观特征永远第一，地理位置仅用于近缘歧义校准与本地常见度提示。
 */
async function prepareIdentifyScene(rawGeoInput) {
	const input = parseOptionalGeoInput(rawGeoInput)
	if (!input) return null

	try {
		const ctxPromise = buildCoastalContext(input.lat, input.lng, 'WGS84', { recommendLimit: 8 })
		const timeoutPromise = new Promise((resolve) => setTimeout(() => resolve(null), 2500))
		const scene = await Promise.race([ctxPromise, timeoutPromise])
		if (!scene || !scene.valid) return null

		const locName = input.label || (scene.location && scene.location.displayName) || '当前海岸'
		const nearest = scene.nearestSpot && scene.nearestSpot.distanceM <= 80000 ? scene.nearestSpot : null
		const wNow = scene.weather && scene.weather.now
		const hintParts = [`拍照所在地区：${locName}`]
		if (nearest) hintParts.push(`邻近生境：${nearest.name}（${nearest.category}）`)
		if (wNow) hintParts.push(`当时天气：${wNow.text} ${wNow.temp}℃ ${wNow.windDir}${wNow.windScale}级`)

		return {
			geoHint: hintParts.join('；'),
			cacheScope: nearest ? `spot:${nearest.id}` : `cell:${input.lat.toFixed(1)},${input.lng.toFixed(1)}`,
			scene,
			summary: {
				locationName: locName,
				weatherText: wNow ? `${wNow.text} ${wNow.temp}℃ · ${wNow.windDir}${wNow.windScale}级` : '',
				suitabilityLabel: (scene.suitability && scene.suitability.label) || '',
				nearestSpotName: nearest ? nearest.name : '',
				nearestDistanceText: nearest ? nearest.distanceText : '',
				degraded: Boolean(scene.degraded)
			}
		}
	} catch (e) {
		return null
	}
}

function enrichIdentifyResultsWithScene(matchedResults, identifyScene) {
	if (!Array.isArray(matchedResults) || !identifyScene || !identifyScene.scene) {
		return matchedResults
	}
	const scene = identifyScene.scene
	const nearest = scene.nearestSpot && scene.nearestSpot.distanceM <= 80000 ? scene.nearestSpot : null
	const spotSpeciesSet = new Set(nearest ? extractSpotSpeciesIds(nearest) : [])
	const recommendedIds = new Set((scene.recommendedSpecies || []).map((s) => Number(s.id)))
	const inFujian = isFujianCoords(scene.coords.wgs84.lat, scene.coords.wgs84.lng)

	const enriched = matchedResults.map((item, idx) => {
		const sp = item.matched
		let boost = 0
		let geoTag = ''
		if (sp) {
			const spId = Number(sp.id)
			if (spotSpeciesSet.has(spId)) {
				boost = 4.5
				geoTag = `近「${nearest.name}」常见种`
			} else if (recommendedIds.has(spId)) {
				boost = 3.0
				geoTag = '当前位置与海况高概率种'
			} else if (inFujian && sp.local) {
				boost = 2.0
				geoTag = '福建沿海本土常见种'
			}
		}
		const baseScore = Number(item.score) || 0
		return {
			item: Object.assign({}, item, geoTag ? { geoTag, geoBoost: boost } : {}),
			rankScore: baseScore + boost,
			originalIndex: idx
		}
	})

	// 仅在视觉分接近时生效（最大加权 4.5 分），不会强行颠覆高置信度视觉判断
	enriched.sort((a, b) => b.rankScore - a.rankScore || a.originalIndex - b.originalIndex)
	return enriched.map((entry) => entry.item)
}

/**
 * 海岸观察点与 28 篇生态讲解词 RAG 检索：
 * 当用户提问涉及泉州/福建海岸观察点、海丝古港地标（如洛阳桥/六胜塔/崇武古城/蟳埔蚵壳厝）
 * 或赶海路线/开放规则时，从 SQLite 实时抽取匹配的观察点与讲解词片段，杜绝误拒答与编造。
 */
function buildSpotGuideRagPrompt(rawText, maxGuides = 4) {
	const text = String(rawText || '').trim()
	if (!text) return ''

	try {
		const res = spotsRepo.listSpots({ onlyOnline: true, page: 1, pageSize: 50 })
		const spots = Array.isArray(res && res.list) ? res.list : []
		if (!spots.length) return ''

		const isRouteQuery = /路线|一日游|一天|半天|安排|怎么玩|去哪|推荐.*观察点/.test(text)
		const isQuanzhouRoute = isRouteQuery && /泉州|洛江|石狮|丰泽|惠安|晋江|海岸|赶海/.test(text)

		// 地标与别名匹配词表，增强短称命中（例如“六胜塔”“崇武古城”“蚵壳厝”“北岐”“蓝眼泪”）
		const SPOT_ALIASES = [
			['洛阳桥', ['洛阳桥', '万安桥', '种蛎固基']],
			['六胜塔', ['六胜塔', '石湖', '古港']],
			['蟳埔', ['蟳埔', '蚵壳厝', '簪花围']],
			['崇武', ['崇武', '崇武古城']],
			['围头湾', ['围头湾', '围头']],
			['泉州湾河口湿地', ['泉州湾', '河口湿地', '自然保护区', '无人机']],
			['五缘湾', ['五缘湾']],
			['鼓浪屿', ['鼓浪屿']],
			['坛南湾', ['坛南湾', '蓝眼泪']],
			['东庠岛', ['东庠岛', '东庠']],
			['北岐', ['霞浦', '北岐']],
			['马銮湾', ['东山', '东山岛', '马銮湾', '海草床']]
		]

		const matchedSpots = []
		for (const spot of spots) {
			let score = 0
			if (text.includes(spot.name)) score += 10
			if (spot.district && text.includes(spot.district)) score += 4
			for (const [key, aliases] of SPOT_ALIASES) {
				if (spot.name.includes(key)) {
					for (const alias of aliases) {
						if (text.includes(alias)) score += 8
					}
				}
			}
			if (isQuanzhouRoute && String(spot.district || '').startsWith('泉州')) {
				score += 3
			}
			if (score > 0) {
				matchedSpots.push({ spot, score })
			}
		}

		if (!matchedSpots.length) return ''
		matchedSpots.sort((a, b) => b.score - a.score || a.spot.id - b.spot.id)

		const lines = ['【本地海岸生态观察点与官方讲解词资料（严格依据此资料回答，勿编造未提及的票价或机构）】']
		if (isQuanzhouRoute) {
			const qzSpots = spots.filter((s) => String(s.district || '').startsWith('泉州'))
			lines.push('泉州真实收录观察点：' + qzSpots.map((s) => `${s.name}（${s.district}·${s.category}；${s.openTime}）`).join('；'))
		}

		let guideCount = 0
		for (const entry of matchedSpots.slice(0, 3)) {
			const sp = entry.spot
			lines.push(`- 观察点「${sp.name}」（${sp.district} · ${sp.category}）：${sp.summary}｜开放：${sp.openTime}｜潮汐安全：${sp.tideTip}`)
			if (guideCount < maxGuides) {
				const guides = spotsRepo.listAllGuidesBySpot(sp.id) || []
				for (const g of guides.slice(0, 2)) {
					if (guideCount >= maxGuides) break
					const body = String(g.content || '').replace(/\s+/g, ' ').slice(0, 180)
					lines.push(`  · 讲解词《${g.title}》：${body}`)
					guideCount += 1
				}
			}
		}

		return lines.join('\n').slice(0, 1100)
	} catch (e) {
		return ''
	}
}

module.exports = {
	formatDistanceText,
	matchDatabaseSpots,
	recommendSpeciesForScene,
	buildCoastalContext,
	parseOptionalGeoInput,
	buildAiSceneContext,
	buildSpotGuideRagPrompt,
	prepareIdentifyScene,
	enrichIdentifyResultsWithScene
}
