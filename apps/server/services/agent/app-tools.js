/**
 * v4.0 AI Agent 内部业务工具集与客户端安全动作白名单（零第三方依赖）。
 *
 * 原则：
 * 1. 复用现有 species-kb / articles / coastal_spots / eco-scene / amap / qweather 能力，零重复造轮子；
 * 2. 所有返回给前端的动作指令 actions[] 必须经过 sanitizeClientAction() 严格白名单审查，
 *    禁止任意路由路径、禁止 javascript:/file:/data: 伪协议、禁止 (0,0) 无效坐标。
 */
const speciesKb = require('../species-kb')
const ecoScene = require('../eco-scene')
const amap = require('../../clients/amap')
const spotsRepo = require('../../repositories/spots')
const articlesRepo = require('../../repositories/articles')
const geoLib = require('../geo')
const { validatePublicHttpsUrlSyntax } = require('./web-tools')

/** 客户端允许由 AI 推荐跳转的严格内部路由白名单（对齐前端 config/routes.js） */
const SAFE_APP_ROUTES = Object.freeze({
	species_detail: {
		path: '/pkg-species/detail/detail',
		requireId: true,
		defaultIcon: '🐟',
		defaultLabel: '查看物种图鉴'
	},
	article_detail: {
		path: '/pkg-species/article/article',
		requireId: true,
		defaultIcon: '📖',
		defaultLabel: '阅读科普专栏'
	},
	spot_detail: {
		path: '/pkg-checkin/detail/detail',
		requireId: true,
		defaultIcon: '📌',
		defaultLabel: '观察点详情与打卡'
	},
	biome_detail: {
		path: '/pkg-species/biome/biome',
		requireKey: true,
		defaultIcon: '🌊',
		defaultLabel: '进入群系专题馆'
	},
	spots_list: {
		path: '/pkg-checkin/spots/spots',
		defaultIcon: '🗺️',
		defaultLabel: '浏览全部海岸观察点'
	},
	scene: {
		path: '/pkg-checkin/scene/scene',
		defaultIcon: '⛅',
		defaultLabel: '打开海况定位与潮汐页'
	},
	identify: {
		path: '/pkg-identify/identify/identify',
		defaultIcon: '📷',
		defaultLabel: '打开 AI 拍照识物'
	},
	checkin_mine: {
		path: '/pkg-checkin/mine/mine',
		defaultIcon: '👣',
		defaultLabel: '查看我的打卡足迹'
	},
	species_list: {
		path: '/pages/list/list',
		isTab: true,
		defaultIcon: '📚',
		defaultLabel: '打开 300 种海洋百科'
	}
})

/** 热门沿海地标快速坐标表（与前端 location.js 预设对齐，零外网也能秒命中） */
const QUICK_COASTAL_PLACES = [
	{ kw: ['洛阳桥', '洛江'], name: '泉州洛阳桥红树林滩涂', lat: 24.957, lng: 118.674, spotId: 1 },
	{ kw: ['六胜塔', '石湖', '石狮'], name: '石狮六胜塔与石湖古港', lat: 24.817, lng: 118.705, spotId: 2 },
	{ kw: ['蟳埔', '蚵壳厝'], name: '丰泽蟳埔蚵壳厝滩涂', lat: 24.882, lng: 118.632, spotId: 3 },
	{ kw: ['崇武', '惠安'], name: '惠安崇武古城海岸潮间带', lat: 24.881, lng: 118.917, spotId: 4 },
	{ kw: ['围头', '晋江'], name: '晋江围头湾浅海生态区', lat: 24.517, lng: 118.583, spotId: 5 },
	{ kw: ['泉州湾', '河口湿地'], name: '泉州湾河口湿地自然保护区', lat: 24.862, lng: 118.662, spotId: 6 },
	{ kw: ['五缘湾'], name: '厦门五缘湾红树林湿地', lat: 24.5305, lng: 118.181, spotId: 7 },
	{ kw: ['鼓浪屿', '环岛路', '厦门'], name: '厦门鼓浪屿与思明海岸', lat: 24.444, lng: 118.067, spotId: 8 },
	{ kw: ['坛南湾', '平潭'], name: '平潭坛南湾蓝眼泪观测点', lat: 25.456, lng: 119.774, spotId: 9 },
	{ kw: ['东庠岛'], name: '平潭东庠岛礁石潮间带', lat: 25.569, lng: 119.865, spotId: 10 },
	{ kw: ['霞浦', '北岐'], name: '宁德霞浦北岐滩涂', lat: 26.883, lng: 120.032, spotId: 11 },
	{ kw: ['东山', '马銮湾', '漳州'], name: '漳州东山马銮湾', lat: 23.712, lng: 117.486, spotId: 12 },
	{ kw: ['青岛', '栈桥'], name: '青岛栈桥海岸', lat: 36.0607, lng: 120.3192, spotId: null },
	{ kw: ['三亚', '亚龙湾'], name: '三亚亚龙湾珊瑚礁', lat: 18.2035, lng: 109.6395, spotId: null },
	{ kw: ['泉州'], name: '泉州洛阳桥红树林滩涂', lat: 24.957, lng: 118.674, spotId: 1 }
]

/** 记录已通过白名单校验的动作对象，使多次聚合（工具内部 → 编排器 → 原生循环）保持幂等。 */
const SANITIZED_ACTIONS = new WeakSet()

/**
 * 海况动作门禁：危险或未知海况只保留看信息的能力，不把用户引向现场。
 * riskLevel 为 stop / unknown 时，移除外部导航、GPS 打卡入口与任何撤离/避难引导动作；
 * 查看海况、切换潮汐位置、物种/文章卡和公开信息链接仍保留。caution 属于已知风险，不扩大阻断。
 * 本函数只做过滤，不改写风险值、安全文案或工具返回结构，供工具出口与编排器最终聚合共用。
 */
function normalizeCoastalRiskLevel(raw) {
	const level = String(raw || '').trim().toLowerCase()
	if (level === 'stop' || level === 'danger') return 'stop'
	if (level === 'unknown') return 'unknown'
	if (level === 'caution') return 'caution'
	if (level === 'go' || level === 'good' || level === 'optimal' || level === 'safe') return 'go'
	return null
}

function isRestrictedCoastalRisk(raw) {
	const level = normalizeCoastalRiskLevel(raw)
	return level === 'stop' || level === 'unknown'
}

/** 聚合多个海况结果时取最保守状态：stop > unknown > caution > go。 */
function selectCoastalRiskLevel(levels) {
	const normalized = (Array.isArray(levels) ? levels : [levels])
		.map(normalizeCoastalRiskLevel)
		.filter(Boolean)
	if (normalized.includes('stop')) return 'stop'
	if (normalized.includes('unknown')) return 'unknown'
	if (normalized.includes('caution')) return 'caution'
	if (normalized.includes('go')) return 'go'
	return null
}

function isRiskyCoastalAction(action) {
	if (!action || typeof action !== 'object') return false
	const type = String(action.type || '').trim().toLowerCase()
	if (/^open[_-]?nav(?:$|[_-])/.test(type)) return true
	const route = String(action.routeKey || action.route || '').trim().toLowerCase()
	const descriptors = [type, route, action.kind, action.category, action.action, action.purpose]
		.filter((item) => item !== undefined && item !== null)
		.map((item) => String(item).toLowerCase())
		.join(' ')
	if (/evac|shelter|escape|relocat|撤离|避险|疏散/.test(descriptors)) return true
	if (action.evacuation === true || action.evacuate === true || action.isEvacuation === true) return true
	if (/check[\s_-]?in|gps[\s_-]?checkin|打卡/.test(descriptors)) return true
	// 若候选联动把撤离引导做成 open_url 等通用类型，仍按用户可见文案兜底拦截。
	if (/撤离|避险|疏散|逃生|避难/.test([action.label, action.name, action.desc].filter(Boolean).join(' '))) return true
	return /spot[_-]?detail|spots[_-]?list|check[_-]?in|gps/.test(route)
}

function gateCoastalActionsByRisk(actions, riskLevel) {
	const list = Array.isArray(actions) ? actions : []
	if (!isRestrictedCoastalRisk(riskLevel)) return list.slice()
	return list.filter((action) => !isRiskyCoastalAction(action))
}

/**
 * 严格校验并归一化返回给前端的动作卡片对象；不合法一律返回 null 静默丢弃。
 * 已由本函数签发的对象再次聚合时直接复用，避免把已归一化的 `nav:...` 标识误当原始数字 id。
 */
function sanitizeClientAction(raw) {
	if (!raw || typeof raw !== 'object') return null
	if (SANITIZED_ACTIONS.has(raw)) return raw
	const type = String(raw.type || '').trim()
	const label = String(raw.label || '').trim().slice(0, 40)
	const desc = String(raw.desc || '').trim().slice(0, 72)

	if (type === 'app_navigate') {
		const routeKey = String(raw.routeKey || '').trim()
		const spec = SAFE_APP_ROUTES[routeKey]
		if (!spec) return null
		let url = spec.path
		if (spec.requireId) {
			const id = Number(raw.id)
			if (!Number.isInteger(id) || id <= 0) return null
			url += '?id=' + encodeURIComponent(id)
		} else if (spec.requireKey) {
			const key = String(raw.key || '').trim()
			if (!/^[a-z0-9_-]{2,32}$/i.test(key)) return null
			url += '?key=' + encodeURIComponent(key)
		}
		const action = {
			id: `nav:${routeKey}:${raw.id || raw.key || 'root'}`,
			type: 'app_navigate',
			icon: String(raw.icon || spec.defaultIcon).slice(0, 4),
			label: label || spec.defaultLabel,
			desc: desc || 'App 内直达',
			routeKey,
			url,
			isTab: Boolean(spec.isTab)
		}
		SANITIZED_ACTIONS.add(action)
		return action
	}

	if (type === 'open_url') {
		const syn = validatePublicHttpsUrlSyntax(raw.url)
		if (!syn.ok) return null
		const action = {
			id: `url:${syn.url.href}`,
			type: 'open_url',
			icon: String(raw.icon || '🌐').slice(0, 4),
			label: label || `打开 ${syn.domain}`,
			desc: desc || syn.domain,
			url: syn.url.href,
			domain: syn.domain
		}
		SANITIZED_ACTIONS.add(action)
		return action
	}

	if (type === 'open_nav' || type === 'sync_scene_location') {
		const lat = Number(raw.lat)
		const lng = Number(raw.lng)
		if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
		if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null
		if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return null
		const name = String(raw.name || label || '海岸观测点').trim().slice(0, 40)
		const gcj = raw.datum === 'GCJ02' ? { lat, lng } : amap.wgs84ToGcj02(lat, lng)
		const base = {
			id: `${type}:${lat.toFixed(4)},${lng.toFixed(4)}`,
			type,
			icon: type === 'open_nav' ? '🧭' : '📍',
			label: label || (type === 'open_nav' ? `导航去「${name}」` : `切换海况到「${name}」`),
			desc: desc || (type === 'open_nav' ? '唤起高德地图导航' : '同步首页与场景页天气潮汐'),
			name,
			lat: Number(lat.toFixed(6)),
			lng: Number(lng.toFixed(6)),
			datum: raw.datum === 'GCJ02' ? 'GCJ02' : 'WGS84'
		}
		if (type === 'open_nav') {
			base.gcj02 = { lat: Number(gcj.lat.toFixed(6)), lng: Number(gcj.lng.toFixed(6)) }
			base.webUrl = `https://uri.amap.com/marker?position=${base.gcj02.lng},${base.gcj02.lat}&name=${encodeURIComponent(name)}&coordinate=gaode&callnative=1`
			base.androidUri = `androidamap://viewMap?sourceApplication=OceanLens&poiname=${encodeURIComponent(name)}&lat=${base.gcj02.lat}&lon=${base.gcj02.lng}&dev=0`
		}
		SANITIZED_ACTIONS.add(base)
		return base
	}

	return null
}

/** 去重并裁剪动作卡片，最多保留 5 张保证界面清爽雅致 */
function dedupeActions(actions, maxCount = 5) {
	const out = []
	const seen = new Set()
	for (const raw of actions || []) {
		const clean = sanitizeClientAction(raw)
		if (!clean || seen.has(clean.id)) continue
		seen.add(clean.id)
		out.push(clean)
		if (out.length >= maxCount) break
	}
	return out
}

/**
 * 内部工具 1：综合检索 300 物种库 + 12 篇科普专栏 + 12 处观察点与 28 篇讲解词
 */
async function searchSpeciesAndGuides({ query = '', group = '', localOnly = false, limit = 4 } = {}) {
	const q = String(query || '').trim()
	const safeLimit = Math.min(6, Math.max(1, Number(limit) || 4))
	const speciesHits = []
	const seenSp = new Set()

	if (q) {
		const byExtract = speciesKb.extractMentionedSpecies(q, safeLimit) || []
		for (const sp of byExtract) {
			if (sp && !seenSp.has(sp.id)) {
				seenSp.add(sp.id)
				speciesHits.push(sp)
			}
		}
		if (speciesHits.length < safeLimit) {
			const page = speciesKb.querySpecies({
				keyword: q,
				group: String(group || '').trim(),
				local: Boolean(localOnly),
				limit: safeLimit,
				offset: 0
			})
			for (const sp of (page && page.list) || []) {
				if (sp && !seenSp.has(sp.id)) {
					seenSp.add(sp.id)
					speciesHits.push(sp)
				}
			}
		}
	}

	// 顺带检索科普专栏与海岸观察点讲解词
	let articleHits = []
	try {
		const list = articlesRepo.listPublishedArticles() || []
		if (q && Array.isArray(list)) {
			const tokens = q.split(/[\s，,。！？、]+/).filter((t) => t.length >= 2).slice(0, 4)
			articleHits = list
				.filter((a) => {
					const hay = `${a.title || ''} ${a.summary || ''} ${a.category || ''}`
					return tokens.some((tk) => hay.includes(tk))
				})
				.slice(0, 2)
		}
	} catch (e) {}

	const spotGuideText = q ? ecoScene.buildSpotGuideRagPrompt(q, 3) : ''
	const actions = []
	speciesHits.slice(0, 2).forEach((sp) => {
		actions.push({
			type: 'app_navigate',
			routeKey: 'species_detail',
			id: sp.id,
			label: `查看「${sp.name}」图鉴`,
			desc: `${sp.latinName || sp.groupName || '海洋生物档案'}`
		})
	})
	articleHits.slice(0, 1).forEach((art) => {
		actions.push({
			type: 'app_navigate',
			routeKey: 'article_detail',
			id: art.id,
			label: `阅读专栏：${String(art.title || '').slice(0, 14)}`,
			desc: `${art.category || '海洋科普'} · 约 ${art.readMinutes || 5} 分钟`
		})
	})

	const summaryParts = []
	if (speciesHits.length) summaryParts.push(`命中 ${speciesHits.length} 种图鉴`)
	if (articleHits.length) summaryParts.push(`${articleHits.length} 篇科普专栏`)
	if (spotGuideText) summaryParts.push('命中海岸观察点讲解词')

	return {
		ok: true,
		summary: summaryParts.length ? summaryParts.join(' · ') : '本地库未命中直接词条',
		species: speciesHits.map((sp) => ({
			id: sp.id,
			name: sp.name,
			latinName: sp.latinName,
			groupName: sp.groupName,
			local: Boolean(sp.local),
			iucn: sp.iucn,
			summary: sp.summary
		})),
		articles: articleHits.map((a) => ({ id: a.id, title: a.title, summary: a.summary })),
		knowledgeText: [
			speciesHits.length ? speciesKb.buildKnowledgePrompt(speciesHits) : '',
			spotGuideText,
			articleHits.length
				? '【命中科普专栏】\n' + articleHits.map((a) => `- 《${a.title}》：${a.summary}`).join('\n')
				: ''
		].filter(Boolean).join('\n\n'),
		refs: speciesHits.map(speciesKb.toMatched),
		actions: dedupeActions(actions, 3)
	}
}

/** 按地名解析坐标（先查 12 处观察点与内置沿海地标，再调高德关键字检索） */
async function resolvePlaceCoords(placeText) {
	const text = String(placeText || '').trim()
	if (!text) return null
	for (const p of QUICK_COASTAL_PLACES) {
		if (p.kw.some((k) => text.includes(k))) {
			return { name: p.name, lat: p.lat, lng: p.lng, datum: 'WGS84', spotId: p.spotId }
		}
	}
	try {
		const [dbRes, amapRes] = await Promise.all([
			Promise.resolve(spotsRepo.listSpots({ onlyOnline: true, keyword: text, page: 1, pageSize: 4 })),
			amap.searchText(text, { pageSize: 4 })
		])
		const dbList = (dbRes && Array.isArray(dbRes.list)) ? dbRes.list : []
		if (dbList.length) {
			const s = dbList[0]
			return { name: s.name, lat: Number(s.lat), lng: Number(s.lng), datum: 'WGS84', spotId: s.id }
		}
		const poiList = (amapRes && Array.isArray(amapRes.list)) ? amapRes.list : []
		if (poiList.length && poiList[0].gcj02) {
			const p = poiList[0]
			return { name: p.name, lat: Number(p.gcj02.lat), lng: Number(p.gcj02.lng), datum: 'GCJ02', spotId: null }
		}
	} catch (e) {}
	return null
}

/**
 * 内部工具 2：实时查询任意沿海城市/观察点的天气、风力、24 小时海洋潮汐与赶海适宜度
 */
async function getCoastalWeatherAndTide({ place = '', lat, lng, datum = 'WGS84', spotId: inputSpotId = null } = {}) {
	let targetLat = Number(lat)
	let targetLng = Number(lng)
	let targetDatum = datum === 'GCJ02' ? 'GCJ02' : 'WGS84'
	let resolvedName = String(place || '').trim()
	let matchedSpotId = Number.isInteger(Number(inputSpotId)) && Number(inputSpotId) > 0 ? Number(inputSpotId) : null

	if (!Number.isFinite(targetLat) || !Number.isFinite(targetLng) || (Math.abs(targetLat) < 1e-6 && Math.abs(targetLng) < 1e-6)) {
		const hit = await resolvePlaceCoords(resolvedName || '泉州洛阳桥')
		if (!hit) {
			return { ok: false, summary: '未能定位该沿海地点坐标', promptText: '', actions: [] }
		}
		targetLat = hit.lat
		targetLng = hit.lng
		targetDatum = hit.datum
		resolvedName = hit.name
		matchedSpotId = hit.spotId
	}

	const ctx = await ecoScene.buildCoastalContext(targetLat, targetLng, targetDatum, { recommendLimit: 4 })
	const locName = (ctx.location && ctx.location.displayName) || resolvedName || '沿海位置'
	const now = ctx.weather && ctx.weather.now
	const suit = ctx.suitability || {}
	const tide = ctx.tide || {}
	const warnings = (ctx.weather && Array.isArray(ctx.weather.warnings)) ? ctx.weather.warnings : []
	const riskLevel = deriveCoastalRiskLevel({ now, suitability: suit, warnings })
	const windScaleText = formatWindScaleText(now ? now.windScale : null)
	const lines = [
		`【实时海况与海洋潮汐工具返回 · ${resolvedName || locName}】`,
		`- 实况地区：${locName}${ctx.location && ctx.location.formattedAddress ? '（' + ctx.location.formattedAddress + '）' : ''}`
	]
	if (now) {
		lines.push(`- 实时天气：${now.text} ${now.temp}℃（体感 ${now.feelsLike}℃），${now.windDir || '风向暂缺'} ${windScaleText || '风力资料暂缺'}，湿度 ${now.humidity}%，能见度 ${now.vis}km`)
	} else {
		lines.push('- 实时天气：暂不可用（已优雅降级）')
	}
	if (warnings.length) {
		lines.push(`- 生效气象预警：${warnings.map(formatWarning).filter(Boolean).join('、')}`)
	}
	if (tide.station && Array.isArray(tide.tideTable) && tide.tideTable.length) {
		const tableStr = tide.tideTable.slice(0, 4)
			.map((t) => `${t.type === 'L' ? '干潮' : '满潮'} ${String(t.fxTime || '').slice(11, 16)}(${t.height}m)`)
			.join(' / ')
		lines.push(`- 海洋潮汐（${tide.station.name}站）：${tableStr}`)
	} else if (tide.reason) {
		lines.push(`- 海洋潮汐：${tide.reason}`)
	}
	if (suit.label) {
		lines.push(`- 赶海观测适宜度：${suit.label} —— ${suit.summary || ''}`)
	}
	if (riskLevel === 'stop') {
		lines.push('- 综合风险：已确认危险海况，建议取消下滩并远离滩涂、礁石和迎浪岸线。')
	} else if (riskLevel === 'unknown') {
		lines.push('- 综合风险：海况未知，暂缓下滩并先核实当地气象与官方潮汐信息。')
	}
	if (ctx.nearestSpot) {
		lines.push(`- 最近精选观察点：${ctx.nearestSpot.name}（距此 ${ctx.nearestSpot.distanceText}，潮汐提示：${ctx.nearestSpot.tideTip || '退潮前后观察'}）`)
	}
	if (Array.isArray(ctx.recommendedSpecies) && ctx.recommendedSpecies.length) {
		lines.push(`- 当地推荐观察物种：${ctx.recommendedSpecies.map((s) => s.name).join('、')}`)
	}

	const shortPlace = String(resolvedName || locName).replace(/(蓝眼泪观测点|红树林滩涂|自然保护区|生态区|潮间带)$/, '').slice(0, 10)
	const actions = [
		{
			type: 'sync_scene_location',
			name: resolvedName || locName,
			lat: targetLat,
			lng: targetLng,
			datum: targetDatum,
			label: `切换海况到「${shortPlace}」`,
			desc: now ? `${now.text} ${now.temp}℃ · 实时同步首页潮汐` : '同步至海况定位页'
		},
		{
			type: 'open_nav',
			name: resolvedName || locName,
			lat: targetLat,
			lng: targetLng,
			datum: targetDatum,
			label: `高德导航去「${shortPlace}」`,
			desc: '一键拉起外部高德地图路线'
		}
	]
	const spotId = matchedSpotId || (ctx.nearestSpot && ctx.nearestSpot.distanceM <= 20000 ? ctx.nearestSpot.id : null)
	if (spotId) {
		actions.push({
			type: 'app_navigate',
			routeKey: 'spot_detail',
			id: spotId,
			label: `去「${shortPlace}」GPS 打卡`,
			desc: '查看生态讲解词与 500m 地理围栏'
		})
	} else {
		actions.push({
			type: 'app_navigate',
			routeKey: 'scene',
			label: '查看 24 小时潮汐图表',
			desc: '打开海况定位与互动实景地图'
		})
	}

	const shortSummary = [
		resolvedName || locName,
		now ? `${now.text} ${now.temp}℃ ${now.windDir || '风向暂缺'}${windScaleText || '风力资料暂缺'}` : '海况已查',
		suit.nextLowTide ? `干潮 ${suit.nextLowTide.time}` : '',
		riskLevel === 'stop' ? '建议取消下滩' : (riskLevel === 'unknown' ? '海况未知 · 暂缓下滩' : '')
	].filter(Boolean).join(' · ')

	return {
		ok: true,
		cached: Boolean(ctx.cached),
		summary: shortSummary,
		promptText: lines.join('\n'),
		// 危险/未知只移除把用户引向现场的动作，连接仍有实时信息价值的看海况/物种卡。
		riskLevel,
		actions: gateCoastalActionsByRisk(dedupeActions(actions, 3), riskLevel),
		// 供内部组合工具（赶海清单等）复用同一份实采海况，避免重复请求上游与口径漂移。
		snapshot: {
			resolvedName: resolvedName || locName,
			locName,
			now: now || null,
			suit,
			tide,
			warnings,
			nearestSpot: ctx.nearestSpot || null,
			recommendedSpecies: Array.isArray(ctx.recommendedSpecies) ? ctx.recommendedSpecies : [],
			sourceDegraded: Boolean(ctx.degraded)
		}
	}
}

/* ==================== v4.1 内部工具 4：双物种科学对比 ==================== */

const MAX_TOOL_NAME_LENGTH = 40
const COMPARISON_INTENT = /有什么区别|有啥区别|区别是什么|区别在哪|有什么不同|有啥不同|有何不同|有何区别|不同点|怎么区分|如何区分|怎样区分|怎么分辨|如何分辨|怎样分辨|怎么辨别|如何辨别|怎样辨别|怎么识别|如何识别|怎样识别|(?:^|请|帮我|麻烦|来|想)(?:对比|比较)(?:一下|下)?|\bvs\.?\b/i
const COMPARISON_TRAILING = /(?:(?:到底|究竟|具体|主要|一般)?(?:有|存在|是)?(?:什么|啥|哪些|怎样|怎么|如何|哪个|哪一个)?(?:的)?(?:(?:体型|体长|大小|体重|食性|饮食|栖息地|栖息环境|分布|保护等级|保护级别|危险程度|危险性|习性|寿命|外形|外观|特点|特征)(?:的)?)?(?:区别是什么|不同是什么|差异是什么|区别在哪|不同在哪|差异在哪|区别有哪些|不同有哪些|差异有哪些|区别|不同|差异|差别|分别是什么|分别在哪|分别|怎么区分|如何区分|怎样区分|怎么分辨|如何分辨|怎样分辨|怎么辨别|如何辨别|怎样辨别|怎么识别|如何识别|怎样识别|哪里不一样|哪儿不一样)(?:呢|呀|啊|吗)?)$/

function cleanToolText(value, maxLength = MAX_TOOL_NAME_LENGTH) {
	if (typeof value !== 'string') return ''
	const text = value.trim().replace(/^[「『“"'《【(\s]+|[」』”"'》】)？?！!。，,；;：:\s]+$/g, '').trim()
	return Array.from(text).length <= maxLength ? text : ''
}

function normalizeComparisonPhrase(question) {
	let text = String(question || '').trim().replace(/[？?！!。]+$/g, '').trim()
	const polite = /^(?:请问|请帮我|请帮忙|请|帮我|帮忙|麻烦|我想知道|想知道|那么|那|你能|能不能|可以|可不可以|给我|帮我看看)/
	const verb = /^(?:怎么|如何|怎样)?(?:对比|比较|区分|分辨|辨别|分析|区别|介绍一下|介绍|说说|看看)(?:一下|下)?/
	for (let i = 0; i < 6; i += 1) {
		const next = text.replace(polite, '').trim()
		if (next === text) break
		text = next
	}
	for (let i = 0; i < 3; i += 1) {
		const next = text.replace(verb, '').trim()
		if (next === text) break
		text = next
	}
	return text.replace(COMPARISON_TRAILING, '').trim().replace(/[？?！!。]+$/g, '').trim()
}

function isExactSpeciesTerm(input, matched) {
	const species = matched && speciesKb.getSpeciesById(matched.id)
	if (!species) return false
	const target = String(input || '').trim().toLowerCase()
	return [species.name, species.latinName].concat(species.aliases || [])
		.some((term) => String(term || '').trim().toLowerCase() === target)
}

/**
 * 从自然语言中抽取“对比对象 A / B”，按知识库真实条目校验并保持用户语序。
 * 同时支持“鲸鲨和大白鲨有什么区别”“藤壶和牡蛎怎么区分”“对比鲸鲨与大白鲨”等表达。
 */
function extractComparisonPair(question) {
	const source = String(question || '').trim()
	if (!source || !COMPARISON_INTENT.test(source)) return null
	const phrase = normalizeComparisonPhrase(source)
	if (!phrase) return null
	const connector = /\s*(?:和|与|跟|同|及|还是|、|，|,|；|;|\bvs\.?\b)\s*/gi
	let best = null
	let match
	while ((match = connector.exec(phrase)) !== null) {
		const rawA = cleanToolText(phrase.slice(0, match.index))
		const rawB = cleanToolText(phrase.slice(match.index + match[0].length))
		if (!rawA || !rawB) continue
		const matchedA = speciesKb.matchSpeciesByName(rawA)
		const matchedB = speciesKb.matchSpeciesByName(rawB)
		if (!matchedA && !matchedB) continue
		let score = (matchedA ? 100 : 0) + (matchedB ? 100 : 0)
		if (matchedA && isExactSpeciesTerm(rawA, matchedA)) score += 10
		if (matchedB && isExactSpeciesTerm(rawB, matchedB)) score += 10
		// 截断过长的残句：仍保留至少一个已命中物种用于优雅降级，但不把整段话当作物种名。
		if (rawA.length > 36) score -= 8
		if (rawB.length > 36) score -= 8
		if (!best || score > best.score) {
			best = {
				score,
				speciesA: rawA,
				speciesB: rawB,
				matchedA: matchedA ? { id: matchedA.id, name: matchedA.name } : null,
				matchedB: matchedB ? { id: matchedB.id, name: matchedB.name } : null
			}
		}
	}
	if (!best) return null
	return {
		speciesA: best.speciesA,
		speciesB: best.speciesB,
		matchedA: best.matchedA,
		matchedB: best.matchedB
	}
}

function buildSpeciesProfile(rawName) {
	const input = cleanToolText(rawName)
	if (!input) return { ok: false, reason: 'invalid', name: typeof rawName === 'string' ? rawName.trim().slice(0, 40) : '' }
	const matched = speciesKb.matchSpeciesByName(input)
	if (!matched) return { ok: false, reason: 'not_found', name: input }
	const species = speciesKb.getSpeciesById(matched.id)
	if (!species) return { ok: false, reason: 'not_found', name: input }
	const stats = species.stats || {}
	const zone = speciesKb.resolveHabitatZone(species)
	const safety = speciesKb.resolveSafety(species)
	return {
		ok: true,
		profile: {
			id: species.id,
			name: species.name,
			latinName: String(species.latinName || '').trim(),
			groupName: String(species.groupName || '').trim(),
			local: Boolean(species.local),
			habitatZone: { key: zone.key, name: zone.name, desc: zone.desc },
			size: {
				length: String(stats.length || '').trim() || '资料暂缺',
				weight: String(stats.weight || '').trim() || '资料暂缺'
			},
			diet: String(stats.diet || '').trim() || '资料暂缺',
			iucn: { code: String((species.iucn && species.iucn.code) || 'NE'), label: String((species.iucn && species.iucn.label) || '未评估') },
			safety: { level: safety.level, label: safety.label, tip: safety.tip }
		}
	}
}

function formatSpeciesProfileBlock(profile) {
	return [
		`【${profile.name}】${profile.latinName ? '（' + profile.latinName + '）' : ''}`,
		`- 所属类群：${profile.groupName || '资料暂缺'}${profile.local ? ' · 福建沿海物种' : ''}`,
		`- 栖息带：${profile.habitatZone.name}（${profile.habitatZone.desc}）`,
		`- 体型：体长 ${profile.size.length}；体重 ${profile.size.weight}`,
		`- 食性：${profile.diet}`,
		`- IUCN 保护等级：${profile.iucn.code} · ${profile.iucn.label}`,
		`- 接触安全等级：${profile.safety.label}。${profile.safety.tip}`
	].join('\n')
}

function speciesProfileAction(profile) {
	return {
		type: 'app_navigate',
		routeKey: 'species_detail',
		id: profile.id,
		label: `查看「${profile.name}」图鉴`,
		desc: profile.latinName || profile.groupName || '海洋生物档案'
	}
}

function compareArgsError(summary) {
	return { ok: false, summary, promptText: '', refs: [], actions: [], comparison: null }
}

/**
 * 内部工具 4（compare_species）：仅依据本地 300 物种库，对两个物种做五维科学对比。
 * 任一名称缺失/未收录时返回可解释的降级结果，绝不编造未知物种的任何属性。
 */
async function compareSpecies(input = {}) {
	if (!input || typeof input !== 'object' || Array.isArray(input)) return compareArgsError('参数校验失败：请传入包含 speciesA 与 speciesB 的对象')
	const unknownKeys = Object.keys(input).filter((key) => !['speciesA', 'speciesB'].includes(key))
	if (unknownKeys.length) return compareArgsError('参数校验失败：compare_species 仅接受 speciesA 与 speciesB')
	if (typeof input.speciesA !== 'string' || typeof input.speciesB !== 'string') {
		return compareArgsError('参数校验失败：speciesA 与 speciesB 均须为 1–40 字的物种名称')
	}
	const left = buildSpeciesProfile(input.speciesA)
	const right = buildSpeciesProfile(input.speciesB)
	const invalid = [left, right].filter((item) => item.reason === 'invalid')
	if (invalid.length) return compareArgsError('参数校验失败：物种名称须为 1–40 字的有效字符串')
	const found = [left, right].filter((item) => item.ok).map((item) => item.profile)
	const missing = [left, right].filter((item) => !item.ok).map((item) => item.name)
	if (missing.length) {
		if (found.length === 1) {
			const profile = found[0]
			return {
				ok: false,
				partial: true,
				summary: `本地图鉴未收录「${missing[0]}」，仅能找到「${profile.name}」，无法完成双物种对比`,
				promptText: [
					'【双物种科学对比工具返回 · 部分命中】',
					formatSpeciesProfileBlock(profile),
					`【未收录】「${missing[0]}」不在本地 300 物种图鉴中，其一无所知：不得编造它的学名、栖息带、体型、食性、IUCN 等级或毒性/接触安全等级。`,
					'【回答要求】明确告知用户本地库查无此种、无法完成对比；仅可介绍已命中物种的真实档案，并建议补充清晰照片或形态特征以便进一步核实。'
				].join('\n\n'),
				refs: [speciesKb.toMatched(speciesKb.getSpeciesById(profile.id))].filter(Boolean),
				actions: dedupeActions([speciesProfileAction(profile)], 1),
				comparison: null
			}
		}
		return {
			ok: false,
			partial: false,
			summary: `本地图鉴均未收录「${missing.join('」「')}」，无法生成科学对比`,
			promptText: `【双物种科学对比工具返回 · 均未命中】本地 300 物种图鉴中不存在「${missing.join('」「')}」。请明确告知用户未收录，不得编造任何物种属性、保护等级或食性。`,
			refs: [],
			actions: [],
			comparison: null
		}
	}
	const [a, b] = found
	if (a.id === b.id) {
		return compareArgsError(`「${input.speciesA.trim()}」与「${input.speciesB.trim()}」指向同一物种「${a.name}」，请提供两个不同物种再对比`)
	}
	const dimensions = [
		{ key: 'habitat', label: '栖息带', a: a.habitatZone.name, b: b.habitatZone.name },
		{ key: 'size', label: '体型', a: `体长 ${a.size.length}；体重 ${a.size.weight}`, b: `体长 ${b.size.length}；体重 ${b.size.weight}` },
		{ key: 'diet', label: '食性', a: a.diet, b: b.diet },
		{ key: 'iucn', label: 'IUCN 保护等级', a: `${a.iucn.code} · ${a.iucn.label}`, b: `${b.iucn.code} · ${b.iucn.label}` },
		{ key: 'safety', label: '接触安全等级', a: a.safety.label, b: b.safety.label }
	].map((item) => Object.assign({ same: item.a === item.b }, item))
	const promptText = [
		'【双物种科学对比工具返回 · 仅依据本地 300 物种图鉴的真实档案】',
		`对比对象：${a.name} 与 ${b.name}`,
		formatSpeciesProfileBlock(a),
		formatSpeciesProfileBlock(b),
		'【五项核心对比】\n' + dimensions.map((item) => `- ${item.label}：${a.name} → ${item.a}；${b.name} → ${item.b}`).join('\n'),
		`- 接触安全提醒：${a.name}——${a.safety.tip} ${b.name}——${b.safety.tip}`,
		'【回答要求】请用自然语言提炼两者在栖息带、体型、食性、IUCN 等级与接触安全上的关键差异；只可使用以上本地库事实，不得编造未提供的分布细节、毒性或保护级别，并引导用户点击下方两张物种图鉴卡片。'
	].join('\n\n')
	const refs = [a, b].map((profile) => speciesKb.toMatched(speciesKb.getSpeciesById(profile.id))).filter(Boolean)
	return {
		ok: true,
		summary: `${a.name} vs ${b.name} · 栖息带/体型/食性/IUCN/接触安全 5 维对比`,
		promptText,
		refs,
		actions: dedupeActions([speciesProfileAction(a), speciesProfileAction(b)], 2),
		comparison: { species: [a, b], dimensions }
	}
}

/* ==================== v4.1 内部工具 5：赶海安全与装备清单 ==================== */

/**
 * 解析蒲福风级并返回可信最大值；缺失或不可解析返回 null，绝不回退成 0 级。
 * 接受数值/字符串的单个等级、常见区间（如 3-4、3～4、3至4）、上限写法（≤3）及“0级/无风”。
 */
function parseWindScaleMax(rawWindScale) {
	if (typeof rawWindScale === 'number') {
		return Number.isFinite(rawWindScale) && rawWindScale >= 0 && rawWindScale <= 17 ? rawWindScale : null
	}
	if (typeof rawWindScale !== 'string') return null
	let text = rawWindScale.trim()
	if (!text) return null
	if (/^(?:无风|静风|calm)$/i.test(text)) return 0
	text = text.replace(/^(?:≤|<=)\s*/, '').replace(/\s*级风?$/, '').trim()
	const match = text.match(/^(\d+(?:\.\d+)?)\s*(?:(?:-|—|–|~|～|至|到)\s*(\d+(?:\.\d+)?))?$/)
	if (!match) return null
	const numbers = [Number(match[1])]
	if (match[2] !== undefined) numbers.push(Number(match[2]))
	if (numbers.some((value) => !Number.isFinite(value) || value < 0 || value > 17)) return null
	if (numbers.length === 2 && numbers[1] < numbers[0]) return null
	return Math.max.apply(null, numbers)
}

/** 仅对可信风力原值追加“级”；缺失/非法值返回空串，由安全文案标注资料暂缺。 */
function formatWindScaleText(rawWindScale) {
	if (parseWindScaleMax(rawWindScale) === null) return ''
	if (typeof rawWindScale === 'number') return `${rawWindScale}级`
	const text = rawWindScale.trim()
	if (/^(?:无风|静风|calm)$/i.test(text)) return '0级'
	return /级风?$/.test(text) ? text : `${text}级`
}

function formatTideHm(event) {
	if (!event) return ''
	if (event.time) return String(event.time)
	const raw = String(event.fxTime || '')
	const m = raw.match(/T(\d{2}:\d{2})/) || raw.match(/(\d{2}:\d{2})/)
	return m ? m[1] : raw
}

function formatWarning(warning) {
	if (!warning || typeof warning !== 'object') return ''
	return String(warning.title || `${warning.typeName || '气象'}预警${warning.level ? '（' + warning.level + '）' : ''}`).trim()
}

/**
 * 与赶海清单一同使用风险口径：缺实时天气/适宜度或适宜度未知 → unknown；
 * 大风≥7级、暴雨/强对流或高等级预警 → stop；雷雨、夜间、一般预警等已知风险 → caution；
 * 其余可观测海况 → go。只有 stop（含上游 danger）与 unknown 进入动作门禁。
 */
function deriveCoastalRiskLevel({ now, suitability, warnings } = {}) {
	const suit = suitability || {}
	const activeWarnings = Array.isArray(warnings) ? warnings.filter((item) => item && typeof item === 'object') : []
	const weatherText = String((now && now.text) || '')
	const windMax = parseWindScaleMax(now ? now.windScale : null)
	const windKnown = windMax !== null
	const severeWarning = activeWarnings.some((item) => /台风|大风|暴雨|雷电|海浪|风暴潮|冰雹|高温|寒潮|暴雪|霜冻|道路结冰|橙|红|orange|red|severe|extreme/i.test(`${formatWarning(item)} ${item.typeName || ''} ${item.level || ''} ${item.severity || ''} ${item.severityColor || ''}`))
	const stormy = /暴雨|雷阵雨|台风|冰雹|暴雪|雷暴大风|强对流|狂风/.test(weatherText)
	// 严重预警和上游 danger 是独立于天气实况的已知危险证据：实况超时也必须保留 stop。
	const danger = Boolean(suit.level === 'danger' || severeWarning || stormy || (windKnown && windMax >= 7))
	const caution = Boolean(now && !danger && (suit.level === 'caution' || (windKnown && windMax >= 5) || /雨|雷/.test(weatherText) || activeWarnings.length > 0 || /雪|雾|霾|沙尘/.test(weatherText) || suit.isNight))
	// 已知危险/灾害预警优先保留；其余场景缺可靠风力时不能把 0 级回退当成安全结论。
	if (danger) return 'stop'
	if (!now) return 'unknown'
	if (!windKnown || !suit.level || suit.level === 'unknown') return 'unknown'
	return caution ? 'caution' : 'go'
}

function tideArgsError(summary) {
	return { ok: false, degraded: true, summary, promptText: '', actions: [], checklist: { gear: [], safety: [], redlines: [] }, conditions: null }
}

/**
 * 内部工具 5（generate_tide_checklist）：结合实时风力、气温、预警与潮汐状态，
 * 生成分项装备与安全红线清单；正常/已知风险时附观察点等快捷入口，危险或未知时
 * 只保留安全文案、风险状态与信息类动作，明确标注未知、绝不伪造实况。
 */
async function generateTideChecklist(input = {}) {
	if (!input || typeof input !== 'object' || Array.isArray(input)) return tideArgsError('参数校验失败：请传入包含 place 或 lat/lng 的对象')
	const allowedKeys = ['place', 'lat', 'lng', 'datum', 'spotId']
	const unknownKeys = Object.keys(input).filter((key) => !allowedKeys.includes(key))
	if (unknownKeys.length) return tideArgsError(`参数校验失败：generate_tide_checklist 不支持参数 ${unknownKeys.join('、')}`)
	const place = input.place === undefined || input.place === null ? '' : input.place
	if (typeof place !== 'string') return tideArgsError('参数校验失败：place 须为沿海地点名称字符串')
	if (Array.from(place.trim()).length > 40) return tideArgsError('参数校验失败：place 最长 40 字')
	const datum = input.datum === undefined || input.datum === null || input.datum === '' ? 'WGS84' : input.datum
	if (datum !== 'WGS84' && datum !== 'GCJ02') return tideArgsError('参数校验失败：datum 仅支持 WGS84 或 GCJ02')
	const hasLat = input.lat !== undefined && input.lat !== null && input.lat !== ''
	const hasLng = input.lng !== undefined && input.lng !== null && input.lng !== ''
	if (hasLat !== hasLng) return tideArgsError('参数校验失败：lat 与 lng 必须成对提供')
	let lat
	let lng
	if (hasLat) {
		lat = Number(input.lat)
		lng = Number(input.lng)
		if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
			return tideArgsError('参数校验失败：lat 须在 -90–90、lng 须在 -180–180 之间')
		}
		if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return tideArgsError('参数校验失败：拒绝 (0, 0) 无效坐标')
	}
	let spotId = null
	if (input.spotId !== undefined && input.spotId !== null && input.spotId !== '') {
		spotId = Number(input.spotId)
		if (!Number.isInteger(spotId) || spotId <= 0) return tideArgsError('参数校验失败：spotId 须为正整数')
	}
	if (!place.trim() && !hasLat) return tideArgsError('参数校验失败：请至少提供赶海地点 place 或有效经纬度')

	const base = await getCoastalWeatherAndTide({
		place: place.trim(),
		lat: hasLat ? lat : undefined,
		lng: hasLng ? lng : undefined,
		datum,
		spotId
	})
	if (!base.ok) {
		return tideArgsError(`无法生成赶海清单：${base.summary || '未能定位该沿海地点'}`)
	}
	const snapshot = base.snapshot || {}
	const now = snapshot.now || null
	const suit = snapshot.suit || {}
	const tide = snapshot.tide || {}
	const warnings = Array.isArray(snapshot.warnings) ? snapshot.warnings.filter((item) => item && typeof item === 'object') : []
	const displayName = String(snapshot.resolvedName || snapshot.locName || place.trim() || '该沿海地点')
	const suitLabel = String(suit.label || '').trim()
	const suitSummary = String(suit.summary || '').trim().replace(/[。；;，,\s]+$/g, '')
	const suitDetail = suitSummary ? '——' + suitSummary : ''
	const weatherText = String((now && now.text) || '')
	const windDir = String((now && now.windDir) || '')
	const windMax = parseWindScaleMax(now ? now.windScale : null)
	const windScaleText = formatWindScaleText(now ? now.windScale : null)
	const temp = now && Number.isFinite(Number(now.temp)) && String(now.temp).trim() !== '' ? Number(now.temp) : null
	const feelsLike = now && Number.isFinite(Number(now.feelsLike)) && String(now.feelsLike).trim() !== '' ? Number(now.feelsLike) : null
	const table = Array.isArray(tide.tideTable) ? tide.tideTable : []
	const stationName = String((tide.station && tide.station.name) || '')
	const tideKnown = Boolean(stationName && table.length)
	const tableText = table.slice(0, 4).map((item) => `${item.type === 'L' ? '干潮' : '满潮'} ${formatTideHm(item)}（${item.height}m）`).join(' / ')
	const lowEvent = suit.nextLowTide && formatTideHm(suit.nextLowTide)
		? { time: formatTideHm(suit.nextLowTide), height: suit.nextLowTide.height }
		: (() => { const hit = table.find((item) => item.type === 'L'); return hit ? { time: formatTideHm(hit), height: hit.height } : null })()
	const highEvent = suit.nextHighTide && formatTideHm(suit.nextHighTide)
		? { time: formatTideHm(suit.nextHighTide), height: suit.nextHighTide.height }
		: (() => { const hit = table.find((item) => item.type === 'H'); return hit ? { time: formatTideHm(hit), height: hit.height } : null })()
	const isNight = Boolean(suit.isNight)
	const inLowWindow = Boolean(suit.inLowTideWindow)
	const rainy = /雨|雷/.test(weatherText)
	const snowOrFog = /雪|雾|霾|沙尘/.test(weatherText)
	const thunder = /雷/.test(weatherText) || warnings.some((item) => /雷电|雷雨/.test(formatWarning(item)))
	const warningSummary = warnings.map(formatWarning).filter(Boolean).join('、')
	const severeWarning = warnings.some((item) => /台风|大风|暴雨|雷电|海浪|风暴潮|冰雹|高温|寒潮|暴雪|霜冻|道路结冰|橙|红/.test(`${formatWarning(item)} ${item.typeName || ''} ${item.level || ''} ${item.severity || ''}`))
	const riskLevel = deriveCoastalRiskLevel({ now, suitability: suit, warnings })
	const riskLabel = { stop: '建议取消下滩', caution: '谨慎前往 · 岸线观察优先', go: '可择机赶海 · 仍须守潮汐红线', unknown: '海况未知 · 暂勿下滩' }[riskLevel]
	const riskyActionsRestricted = isRestrictedCoastalRisk(riskLevel)
	const actionGuidance = riskyActionsRestricted
		? '当前风险等级不提供导航、GPS 打卡或撤离引导类动作，不要声称下方有相关卡片。'
		: '并提醒用户可点击下方观察点卡片查看详情与打卡。'

	const gear = []
	gear.push('防滑鞋（必备）：穿包脚、鞋底有深纹且能涉水的溯溪鞋或防滑雨靴；礁石附着藤壶与牡蛎壳、泥滩湿滑，严禁穿拖鞋、凉鞋或赤脚。')
	if (now) {
		const parts = []
		if (/晴|多云|少云|晴间/.test(weatherText) || (temp !== null && temp >= 26)) parts.push('宽檐遮阳帽、透气防晒衣、防晒霜和太阳镜')
		if ((windMax !== null && windMax >= 4) || (temp !== null && temp <= 18) || (feelsLike !== null && feelsLike <= 17)) parts.push(`防风外套（当前${windDir || '风向暂缺'}${windScaleText || '风力资料暂缺'}${temp !== null ? '、气温 ' + temp + '℃' : ''}）`)
		if ((temp !== null && temp <= 15) || (feelsLike !== null && feelsLike <= 13)) parts.push('保暖速干内层，衣物打湿后及时更换')
		if (rainy || /雪/.test(weatherText)) parts.push('轻便雨衣、防水裤和手机防水袋（海边风大优先雨衣，不建议打伞）')
		if (!parts.length) parts.push('轻便防晒帽、透气长袖防晒衣、防晒霜与轻薄防风外套')
		gear.push(`防晒防风：${parts.join('；')}。`)
	} else {
		gear.push('防晒防风：实时气温与风力暂缺，无法判断冷热和风雨；请先备齐遮阳帽、防晒衣、防风外套和雨衣，临行前核实当地天气再增减衣物。')
	}
	gear.push('补水与补给：携带足量饮用水和少量高能量食物；不喝生海水、不采摘不认识的贝类、蟹类、海藻或鱼卵食用。')
	gear.push('急救包：创可贴、碘伏棉签、无菌纱布、防水手套、驱蚊液与常用个人药品；礁石划伤先冲洗消毒，被海洋生物蜇伤或刺伤后立即上岸求助。')
	gear.push('观察小工具：小桶、软毛刷、圆头镊子、防割手套与可降解垃圾袋；工具只用于轻取轻放观察，离开前将非保护小生物原样放归。')
	if (isNight) gear.push('夜观照明：暖光头灯或手电、备用电池/充电宝、口哨和反光标识；夜间至少两人以上同行，不进入深泥滩和礁石区。')
	else gear.push('通信与电量：手机提前充满电并带充电宝，保存当地潮汐时刻表与紧急联系人，佩戴口哨便于求助。')

	const safety = []
	safety.push('结伴与报备：不独自赶海，出发前告知家人准确地点、同行人和返回时间，全程保持通信畅通，未成年人须成人全程看护。')
	if (riskLevel === 'stop') {
		safety.push(`停止下滩（首要红线）：${suitLabel || '海况危险'}${suitDetail}。请取消下滩涂、登礁石和追浪拍照行程，只在岸上安全区域远观。`)
		safety.push(`防风浪红线：当前${windDir || '风向暂缺'}${windScaleText || '风力资料暂缺'}${weatherText ? '、' + weatherText : ''}${temp !== null ? '、气温 ' + temp + '℃' : ''}；严禁进入礁石区、低洼泥滩、潮沟和迎浪堤岸，不靠近浪涌与涌浪区。`)
	} else if (riskLevel === 'caution') {
		safety.push(`谨慎观测：${suitLabel || '海况需留意'}${suitDetail}。优先走高处栈道、堤顶或坚硬岸线，不进入低洼滩涂和孤立礁石。`)
		if ((windMax !== null && windMax >= 5) || suit.level === 'caution') safety.push(`防风浪提醒：当前${windDir || '风向暂缺'}${windScaleText || '风力资料暂缺'}${weatherText ? '、' + weatherText : ''}，远离礁石迎浪面、浪蚀沟与湿滑斜坡，不背浪拍照、不在浪大时靠近水线。`)
	} else if (riskLevel === 'unknown') {
		safety.push('海况不明：实时天气、风力或潮汐数据不完整，无法判断是否适合下滩；按暂缓下滩处理，请先核实当地气象与潮汐官方信息，海况不明时不进入礁石和滩涂。')
	} else {
		safety.push(`海况总体平稳但仍须守红线：${suitLabel || '海况平稳'}${suitDetail}。只在已开放、熟悉的岸线短时活动，不涉水过深、不攀爬湿滑礁石。`)
	}
	if (warnings.length) {
		safety.push(`气象预警：${warningSummary}。${severeWarning ? '预警生效期间不要下滩涂或礁石，服从当地管理部门与救生人员劝导。' : '留意预警是否升级，风浪增大时立即上岸。'}`)
	}
	if (rainy || thunder) {
		safety.push(`防雨防雷：${thunder ? '雷雨时立即离开沙滩、礁石和空旷岸线，不靠近孤立高树、金属杆和迎风坡；' : '雨天岸线湿滑且能见度下降，缩短停留时间；'}穿雨衣不撑伞，避开积水潮沟。`)
	}
	if (tideKnown) {
		const tideNodes = [lowEvent ? `最近干潮 ${lowEvent.time}${lowEvent.height !== undefined ? '（潮高 ' + lowEvent.height + 'm）' : ''}` : '', highEvent ? `下次满潮 ${highEvent.time}${highEvent.height !== undefined ? '（潮高 ' + highEvent.height + 'm）' : ''}` : ''].filter(Boolean).join('，')
		const tideAdvice = riskLevel === 'stop'
			? '但综合海况已判定停止下滩，即使临近干潮也不得进入滩涂、礁石和潮沟；若已在岸边请远离低洼处并及时撤离。'
			: (inLowWindow ? '当前正值干潮前后窗口，但仍须在涨潮前至少提前 1 小时撤离。' : '只在干潮前后安全窗口短时活动，涨潮前至少提前 1 小时撤离低洼滩涂、潮沟和礁石。')
		safety.push(`潮汐红线：${tideNodes ? tideNodes + '。' : ''}${tideAdvice}不追逐退潮线，不困守沙洲或孤礁，发现海水回涨立即向高处撤离。`)
		if (isNight) safety.push('夜观红线：当前为夜间，光线不足且涨潮难辨；必须结伴携灯并穿反光标识，只走熟悉的高处岸线，严禁下深泥滩或未开发礁石。')
	} else {
		safety.push(`潮汐红线：实时潮汐数据暂不可用${tide.reason ? '（' + tide.reason + '）' : ''}。未核实当地官方潮汐表、不知道干满潮时刻与涨落潮方向时，不要下滩涂或礁石，更不能凭感觉判断潮水。`)
	}
	if ((temp !== null && temp >= 35) || (feelsLike !== null && feelsLike >= 35)) {
		safety.push(`高温防暑：当前气温 ${temp !== null ? temp + '℃' : '较高'}${feelsLike !== null ? '、体感 ' + feelsLike + '℃' : ''}，避开正午暴晒时段，及时补水补盐；出现头晕、恶心或乏力立即到阴凉处求助并拨打 120。`)
	}
	if ((temp !== null && temp <= 12) || (feelsLike !== null && feelsLike <= 10)) {
		safety.push(`低温防风：当前气温 ${temp !== null ? temp + '℃' : '偏低'}${feelsLike !== null ? '、体感 ' + feelsLike + '℃' : ''}，穿防水保暖衣物并缩短涉水时间，湿冷发抖时立即上岸更换干衣。`)
	}
	safety.push('通用环境红线：不攀爬湿滑礁石与陡坡，不进入养殖区、航道、泄洪口和未开放禁区；雷雨、大雾、天黑前或身体不适时立即上岸，不冒险跳水、不酒后赶海。')
	safety.push('受伤处置：不徒手触碰水母、海蛇、毒鲉、芋螺等刺毒生物；被蜇伤、刺伤或割伤后立即上岸，不采用不明偏方，尽快就医，出现呼吸困难、剧痛或意识异常立即拨打 120。')

	const redlines = [
		'保护物种禁捕红线：中国鲎等重点保护及濒危海洋野生动物严禁捕捞、伤害、收购、出售、食用或带走；不采挖珊瑚、砗磲，不捕捉海龟、海鸟、海豚等保护动物，误捕误触须立即原地放归并远离。',
		'文明观察红线：只观不扰，不投喂、不追逐、不围堵海洋生物，不撒盐或倒液体逼出滩涂生物，不撬砸礁石、不破坏贝床与红树林；垃圾全部带走，不留下塑料和渔网。',
		'饮食安全红线：不采食不认识的野生贝类、螺类、蟹类、海藻和鱼卵，不食用河豚及来源不明的海鲜，避免麻痹性贝类毒素和细菌性食物中毒；赶海收获请遵守当地禁采期与最小规格规定。'
	]

	const weatherLine = now
		? `${weatherText || '天气实况'}，气温 ${temp !== null ? temp + '℃' : '资料暂缺'}（体感 ${feelsLike !== null ? feelsLike + '℃' : '资料暂缺'}），${windDir || '风向资料暂缺'} ${windScaleText || '风力资料暂缺'}，湿度 ${now.humidity || '资料暂缺'}%，能见度 ${now.vis || '资料暂缺'}km`
		: '暂未获取到实时天气（海况服务降级，不编造气温或风力；请先核实当地官方预报再出行）'
	const tideLine = tideKnown
		? `${stationName}站：${tableText || '潮汐表暂缺'}`
		: `暂不可用${tide.reason ? '（' + tide.reason + '）' : ''}，不编造潮位`
	const windowLine = tideKnown
		? `${inLowWindow ? '当前处于干潮前后安全窗口附近；' : ''}${lowEvent ? '最近干潮 ' + lowEvent.time : '干潮时刻待核实'}${highEvent ? '，下次满潮 ' + highEvent.time : ''}`
		: '潮汐窗口未知'
	const promptText = [
		`【赶海安全与装备清单工具返回 · ${displayName}】（结合实时风力、气温、预警与潮汐状态）`,
		`- 实时天气：${weatherLine}`,
		`- 海洋潮汐：${tideLine}`,
		`- 潮汐窗口：${windowLine}`,
		`- 赶海适宜度：${suit.label || '海况数据暂缺'}${suit.summary ? '——' + suit.summary : ''}`,
		`- 生效气象预警：${warnings.length ? warningSummary : (now ? '当前接口未返回生效预警，仍须以当地气象台最新发布为准' : '海况服务降级，预警状态未知')}`,
		`- 综合风险判定：${riskLabel}`,
		'',
		'一、行前装备清单',
		...gear.map((item, index) => `${index + 1}. ${item}`),
		'',
		'二、安全红线',
		...safety.map((item, index) => `${index + 1}. ${item}`),
		'',
		'三、生态保护与禁捕红线',
		...redlines.map((item, index) => `${index + 1}. ${item}`),
		'',
		`【回答要求】请严格依据以上实时气温、风力、潮汐与预警逐项给出分点清单，优先强调停止/谨慎判定与撤离时机；实时数据缺失的部分必须明确告知未知，绝不编造数值、潮位或预警。${actionGuidance}`
	].join('\n')
	const summary = [
		displayName,
		now ? `${weatherText || '实时天气'} ${temp !== null ? temp + '℃' : ''} ${windDir || '风向暂缺'}${windScaleText || '风力资料暂缺'}`.replace(/\s+/g, ' ').trim() : '实时海况暂缺',
		tideKnown ? [lowEvent ? `干潮 ${lowEvent.time}` : '', highEvent ? `满潮 ${highEvent.time}` : ''].filter(Boolean).join(' / ') || '潮汐已查' : '潮汐暂缺',
		riskLabel
	].filter(Boolean).join(' · ')
	return {
		ok: true,
		cached: Boolean(base.cached),
		degraded: Boolean(snapshot.sourceDegraded || !now || !tideKnown || windMax === null || riskLevel === 'unknown'),
		riskLevel,
		summary,
		promptText,
		actions: gateCoastalActionsByRisk(base.actions || [], riskLevel),
		checklist: { gear, safety, redlines },
		conditions: {
			location: displayName,
			weather: now,
			warnings,
			tideKnown,
			tideTable: table,
			suitability: suit,
			nextLowTide: lowEvent,
			nextHighTide: highEvent,
			riskLevel
		}
	}
}

/* ==================== v4.3 内部工具 6：海岸研学路线规划（WP28） ==================== */

const ITINERARY_NEARBY_RADIUS_M = 50000

function itineraryArgsError(summary, reason = 'INVALID_ARGS') {
	return { ok: false, degraded: true, partial: false, reason, summary, promptText: '', actions: [], itinerary: null }
}

function formatItineraryDistance(distanceM) {
	const meters = Math.max(0, Math.round(Number(distanceM) || 0))
	return meters < 1000 ? `${meters} m` : `${(meters / 1000).toFixed(1)} km`
}

/** 归一化城市/区域别名：去空白、引号与行政后缀，仅用于本地观察点 district/name/address/category 精确包含匹配。 */
function normalizeItineraryRegion(raw) {
	return String(raw || '')
		.trim()
		.replace(/[「」『』“”"'《》【】\s]/g, '')
		.replace(/(?:特别行政区|自治州|自治县|自治旗|自治区|综合实验区|新区|市|县|区)/g, '')
		.toLowerCase()
}

function spotMatchesItineraryRegion(spot, regionKey) {
	if (!regionKey) return false
	return [spot.district, spot.name, spot.address, spot.category]
		.some((value) => normalizeItineraryRegion(value).includes(regionKey))
}

function byOfficialSpotOrder(a, b) {
	return (Number(a.sortOrder) || 0) - (Number(b.sortOrder) || 0) || Number(a.id) - Number(b.id)
}

function isValidSpotCoordinates(spot) {
	const lat = Number(spot.lat)
	const lng = Number(spot.lng)
	return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

/**
 * 内部工具 6（plan_coastal_itinerary）：纯本地、零外网请求的海岸研学路线规划。
 * - city/place：从本地开放观察点按真实 district/name/address/category 筛选，以运营首推站为首站，再用 Haversine 就近串联；
 * - lat/lng：严格解析坐标后，以当前位置为起点按 Haversine 直线距离由近到远选取 2–3 站；
 * - 开放时段、生境特色、潮汐安全提示全部来自 coastal_spots 真实记录；缺字段如实说明，城市无结果明确告知不编造。
 */
async function planCoastalItinerary(input = {}) {
	if (!input || typeof input !== 'object' || Array.isArray(input)) {
		return itineraryArgsError('参数校验失败：请传入包含 city/place 或 lat/lng 的对象')
	}
	const allowedKeys = ['city', 'place', 'lat', 'lng', 'datum', 'limit']
	const unknownKeys = Object.keys(input).filter((key) => !allowedKeys.includes(key))
	if (unknownKeys.length) return itineraryArgsError(`参数校验失败：plan_coastal_itinerary 不支持参数 ${unknownKeys.join('、')}`)

	for (const key of ['city', 'place']) {
		const value = input[key]
		if (value !== undefined && value !== null && typeof value !== 'string') return itineraryArgsError(`参数校验失败：${key} 须为城市或区域名称字符串`)
	}
	const cityValue = typeof input.city === 'string' ? input.city.trim() : ''
	const placeValue = typeof input.place === 'string' ? input.place.trim() : ''
	if (cityValue && placeValue && cityValue !== placeValue) return itineraryArgsError('参数校验失败：city 与 place 为同一含义的别名，请只提供一个')
	const cityText = cityValue || placeValue
	if (Array.from(cityText).length > 40) return itineraryArgsError('参数校验失败：城市/地名最长 40 字')
	if (cityText && !normalizeItineraryRegion(cityText)) return itineraryArgsError('参数校验失败：城市/地名去除行政后缀后不能为空')

	let datum = 'WGS84'
	if (input.datum !== undefined && input.datum !== null && input.datum !== '') {
		if (typeof input.datum !== 'string') return itineraryArgsError('参数校验失败：datum 仅支持 WGS84 或 GCJ02')
		const normalized = amap.normalizeDatum(input.datum)
		if (!normalized) return itineraryArgsError('参数校验失败：datum 仅支持 WGS84 或 GCJ02')
		datum = normalized
	}
	const hasLat = input.lat !== undefined && input.lat !== null && input.lat !== ''
	const hasLng = input.lng !== undefined && input.lng !== null && input.lng !== ''
	if (hasLat !== hasLng) return itineraryArgsError('参数校验失败：lat 与 lng 必须成对提供')
	let origin = null
	if (hasLat) {
		const parsed = amap.parseGeoCoords(input.lat, input.lng, datum)
		if (!parsed.valid) {
			const first = parsed.errors[0] || { message: '经纬度不合法' }
			return itineraryArgsError(`参数校验失败：${first.message}`)
		}
		// 内部排序与返回的 origin 始终是 WGS84 数值；原始输入基准单独保存在 inputDatum 供说明。
		origin = { datum: 'WGS84', lat: parsed.wgs84.lat, lng: parsed.wgs84.lng }
	}

	let limit = 3
	if (input.limit !== undefined && input.limit !== null) {
		if (typeof input.limit !== 'number' || !Number.isInteger(input.limit) || input.limit < 2 || input.limit > 3) {
			return itineraryArgsError('参数校验失败：limit 须为 2 或 3 的整数')
		}
		limit = input.limit
	}
	if (!cityText && !origin) return itineraryArgsError('参数校验失败：请至少提供目标城市 city/place 或当前位置经纬度 lat/lng', 'NEEDS_LOCATION')

	let spotsResult
	try {
		spotsResult = spotsRepo.listSpots({ onlyOnline: true, page: 1, pageSize: 100 })
	} catch (error) {
		return itineraryArgsError('本地观察点库暂不可用，无法规划路线，请稍后重试', 'SPOT_STORE_UNAVAILABLE')
	}
	const onlineSpots = ((spotsResult && Array.isArray(spotsResult.list)) ? spotsResult.list : [])
		.filter((spot) => spot && Number.isInteger(Number(spot.id)) && Number(spot.id) > 0 && String(spot.name || '').trim() && isValidSpotCoordinates(spot))
		.map((spot) => Object.assign({}, spot, { id: Number(spot.id), lat: Number(spot.lat), lng: Number(spot.lng), sortOrder: Number(spot.sortOrder) || 0 }))
	if (!onlineSpots.length) {
		return itineraryArgsError('本地观察点库暂未导入开放记录，无法规划路线；请先执行数据库种子导入后再试，不会凭空编造观察点', 'NO_SPOT_DATA')
	}

	const mode = cityText ? 'city' : 'nearby'
	let matchedCount = 0
	let ordered = []
	let nearbyNoRadiusHit = false
	if (mode === 'city') {
		const regionKey = normalizeItineraryRegion(cityText)
		const matched = onlineSpots.filter((spot) => spotMatchesItineraryRegion(spot, regionKey))
		matchedCount = matched.length
		if (!matched.length) {
			return itineraryArgsError(`本地开放观察点库暂未收录「${cityText}」的可用记录，无法规划该地路线；请更换沿海城市/区域或提供当前位置坐标，不会编造不存在的观察点或开放时段`, 'CITY_NOT_FOUND')
		}
		if (origin) {
			ordered = matched
				.map((spot) => ({ spot, originM: geoLib.haversineDistanceMeters(origin.lat, origin.lng, spot.lat, spot.lng) }))
				.sort((a, b) => a.originM - b.originM || byOfficialSpotOrder(a.spot, b.spot))
				.slice(0, limit)
				.map((item) => Object.assign({}, item.spot, { distanceFromOriginM: item.originM }))
		} else {
			const remaining = matched.slice().sort(byOfficialSpotOrder)
			ordered.push(Object.assign({}, remaining.shift()))
			while (ordered.length < limit && remaining.length) {
				const current = ordered[ordered.length - 1]
				let bestIndex = 0
				let bestDistance = Infinity
				for (let i = 0; i < remaining.length; i += 1) {
					const candidateDistance = geoLib.haversineDistanceMeters(current.lat, current.lng, remaining[i].lat, remaining[i].lng)
					if (candidateDistance < bestDistance) {
						bestDistance = candidateDistance
						bestIndex = i
					}
				}
				ordered.push(Object.assign({}, remaining.splice(bestIndex, 1)[0]))
			}
		}
	} else {
		// “附近”只串联当前位置 50 km 邻近范围内的真实观察点，避免把跨城数百公里的站点硬拼成一日路线。
		const nearbyRanked = onlineSpots
			.map((spot) => ({ spot, originM: geoLib.haversineDistanceMeters(origin.lat, origin.lng, spot.lat, spot.lng) }))
			.sort((a, b) => a.originM - b.originM || byOfficialSpotOrder(a.spot, b.spot))
		const withinRadius = nearbyRanked.filter((item) => item.originM <= ITINERARY_NEARBY_RADIUS_M)
		matchedCount = withinRadius.length
		nearbyNoRadiusHit = withinRadius.length === 0
		ordered = (withinRadius.length ? withinRadius : nearbyRanked.slice(0, 1))
			.slice(0, limit)
			.map((item) => Object.assign({}, item.spot, { distanceFromOriginM: item.originM }))
	}

	const legs = []
	let totalDistanceM = 0
	for (let i = 1; i < ordered.length; i += 1) {
		const from = ordered[i - 1]
		const to = ordered[i]
		const distanceM = geoLib.haversineDistanceMeters(from.lat, from.lng, to.lat, to.lng)
		totalDistanceM += distanceM
		legs.push({
			fromOrder: i,
			fromId: from.id,
			fromName: from.name,
			toOrder: i + 1,
			toId: to.id,
			toName: to.name,
			distanceM,
			distanceText: formatItineraryDistance(distanceM)
		})
	}
	const slotLabels = ordered.length === 1
		? ['单站深度研学']
		: (ordered.length === 2 ? ['上午首站', '午后第二站'] : ['上午首站', '午间转场后第二站', '傍晚前收尾站'])
	const stops = ordered.map((spot, index) => {
		const previousLeg = index > 0 ? legs[index - 1] : null
		const hasOriginDistance = Number.isFinite(spot.distanceFromOriginM)
		return {
			order: index + 1,
			suggestedSlot: slotLabels[index],
			id: spot.id,
			name: String(spot.name || '').trim(),
			category: String(spot.category || '').trim() || '海岸生态观察点',
			district: String(spot.district || '').trim() || '资料暂缺',
			address: String(spot.address || '').trim() || '地址以现场导航为准',
			lat: spot.lat,
			lng: spot.lng,
			openTime: String(spot.openTime || '').trim() || '档案未提供开放时段，请以现场公告为准',
			habitatHighlight: String(spot.summary || spot.description || '').trim() || '本地档案暂未提供更多生境介绍',
			tideTip: String(spot.tideTip || '').trim() || '档案未提供该点潮汐细则；抵达前请查询当地潮汐与天气并遵守现场安全指引',
			distanceFromOriginM: hasOriginDistance ? spot.distanceFromOriginM : null,
			distanceFromOriginText: hasOriginDistance ? formatItineraryDistance(spot.distanceFromOriginM) : null,
			distanceFromPreviousM: previousLeg ? previousLeg.distanceM : null,
			distanceFromPreviousText: previousLeg ? previousLeg.distanceText : null
		}
	})
	const routeNames = stops.map((stop) => stop.name).join(' → ')
	const regionLabel = mode === 'city' ? `目标区域「${cityText}」` : '当前位置周边'
	const sourceLine = mode === 'city'
		? `- 数据来源：本地 coastal_spots 中匹配到 ${matchedCount} 处开放观察点，精选 ${stops.length} 站；名称、坐标、开放时段、生境特色与潮汐提示均取自数据库真实记录。`
		: (nearbyNoRadiusHit
			? `- 数据来源：当前位置 50 km 内未命中本地开放观察点，仅如实给出全库距离最近的一处（${stops[0].name}，直线 ${stops[0].distanceFromOriginText}）供评估路程，不建议强行拼成多站一日游。`
			: `- 数据来源：当前位置 50 km 邻近范围内按 Haversine 直线距离命中 ${matchedCount} 处开放观察点，精选 ${stops.length} 站；名称、坐标、开放时段、生境特色与潮汐提示均取自数据库真实记录。`)
	const lines = [
		`【海岸研学路线规划工具返回 · ${regionLabel}】（纯本地观察点真实档案，零外部请求）`,
		sourceLine
	]
	if (origin) {
		const basis = datum === 'GCJ02'
			? `GCJ02 输入已换算为 WGS84 (${origin.lat}, ${origin.lng})`
			: `WGS84 输入 (${origin.lat}, ${origin.lng})`
		lines.push(`- 规划起点：${basis}，按 services/geo.js Haversine 球面直线距离由近到远选取。`)
	} else {
		lines.push('- 规划方式：按目标区域筛选后，以本地运营首推站为首站，其后每站按 Haversine 球面直线距离选择最近的下一站。')
	}
	if (stops.length === 1) {
		lines.push(`- 范围提示：${nearbyNoRadiusHit ? '当前位置 50 km 内没有本地开放观察点，仅保留最近一处作参考' : (mode === 'city' ? '本地当前仅命中 1 处匹配的开放观察点' : '当前位置 50 km 邻近范围内仅命中这一处开放观察点')}，无法组成 2 站以上串联路线；以下只推荐这一处真实单站深度研学，绝不虚构第二站。`)
	} else {
		lines.push(`- 路线概览：${routeNames}；站间直线距离合计 ${formatItineraryDistance(totalDistanceM)}。`)
	}
	lines.push('', '推荐研学顺序：')
	for (const stop of stops) {
		lines.push(`第${stop.order}站｜${stop.name}（${stop.category} · ${stop.district}）`)
		lines.push(`  地址：${stop.address}`)
		lines.push(`  开放时段（档案原文）：${stop.openTime}`)
		lines.push(`  生境特色：${stop.habitatHighlight}`)
		lines.push(`  潮汐与安全提示（档案原文）：${stop.tideTip}`)
		lines.push(`  建议时段标签：${stop.suggestedSlot}`)
		if (stop.order === 1) {
			lines.push(stop.distanceFromOriginText !== null ? `  距离当前位置：${stop.distanceFromOriginText}（Haversine 直线距离）` : '  距上一站：路线起点，无前序站间距离。')
		} else {
			lines.push(`  距上一站：${stop.distanceFromPreviousText}（自第${stop.order - 1}站「${stops[stop.order - 2].name}」出发的 Haversine 直线距离）`)
			if (stop.distanceFromOriginText !== null) lines.push(`  距离当前位置：${stop.distanceFromOriginText}（Haversine 直线距离）`)
		}
		lines.push('')
	}
	if (legs.length) {
		lines.push('站间距离明细（球面直线距离，不是驾车/步行导航耗时）：')
		for (const leg of legs) lines.push(`- 第${leg.fromOrder}站「${leg.fromName}」→ 第${leg.toOrder}站「${leg.toName}」：${leg.distanceText}`)
	} else {
		lines.push('站间距离明细：仅命中 1 站，无站间换乘距离。')
	}
	lines.push(
		'',
		`【回答要求】请只依据以上真实站点、开放时段原文、生境特色、潮汐安全提示与站间直线距离组织一日/半日串联建议，明确建议顺序并提醒实际出发前核实当地实时天气、潮汐与官方开放公告；站间距离是 Haversine 直线估算，不得编造成驾车耗时、门票、票价或库外景点。若仅1站，必须如实说明是筛选范围内仅命中这一处、推荐单站深度研学，不得补造第二站。最后提醒用户按第1→${stops.length}站顺序点击下方 spot_detail 卡片查看详情与打卡。`
	)
	const rawActions = stops.map((stop) => ({
		type: 'app_navigate',
		routeKey: 'spot_detail',
		id: stop.id,
		label: `第${stop.order}站 · ${stop.name}`,
		desc: `${stop.category} · ${stop.district}`
	}))
	const summary = stops.length === 1
		? (nearbyNoRadiusHit
			? `当前位置周边 · 50 km内未命中本地观察点，仅提供最近一处「${stops[0].name}」（直线 ${stops[0].distanceFromOriginText}，请先评估路程）`
			: `${mode === 'city' ? cityText : '当前位置周边'} · 仅命中1站：${stops[0].name}（建议单站深度研学）`)
		: `${mode === 'city' ? cityText + ' · ' : '当前位置周边 · '}${stops.length}站顺路研学路线：${routeNames}（站间直线合计 ${formatItineraryDistance(totalDistanceM)}）`
	return {
		ok: true,
		cached: false,
		degraded: false,
		partial: stops.length < 2,
		reason: stops.length < 2 ? 'SINGLE_STOP_ONLY' : '',
		summary,
		promptText: lines.join('\n'),
		actions: dedupeActions(rawActions, stops.length),
		itinerary: {
			mode,
			region: mode === 'city' ? cityText : '',
			origin: origin ? { datum: 'WGS84', inputDatum: datum, lat: origin.lat, lng: origin.lng } : null,
			matchedCount,
			requestedStops: limit,
			stops,
			legs,
			totalDistanceM,
			totalDistanceText: formatItineraryDistance(totalDistanceM)
		}
	}
}

/**
 * 内部工具 3：搜索周边海滩/湿地/观察点 POI
 */
async function searchNearbyCoastalSpots({ keyword = '', region = '', lat, lng, datum = 'WGS84' } = {}) {
	const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) &&
		(Math.abs(Number(lat)) > 1e-6 || Math.abs(Number(lng)) > 1e-6)
	let dbSpots = []
	let amapPois = []
	if (hasCoords && !keyword) {
		const parsed = amap.parseGeoCoords(lat, lng, datum)
		if (parsed.valid) {
			const [aroundRes, dbMatch] = await Promise.all([
				amap.searchAround(parsed.wgs84.lat, parsed.wgs84.lng, { datum: 'WGS84', radius: 15000, pageSize: 6 }),
				Promise.resolve(ecoScene.matchDatabaseSpots(parsed.wgs84.lat, parsed.wgs84.lng, 6))
			])
			dbSpots = (dbMatch && Array.isArray(dbMatch.nearbyDbSpots)) ? dbMatch.nearbyDbSpots.slice(0, 4) : []
			amapPois = (aroundRes && Array.isArray(aroundRes.list)) ? aroundRes.list.slice(0, 4) : []
		}
	} else {
		const kw = String(keyword || region || '海滩').trim()
		const reg = String(region || '').trim()
		const [amapRes, dbRes] = await Promise.all([
			amap.searchText(kw, { region: reg, pageSize: 6 }),
			Promise.resolve(spotsRepo.listSpots({ onlyOnline: true, keyword: reg || kw, page: 1, pageSize: 6 }))
		])
		dbSpots = (dbRes && Array.isArray(dbRes.list)) ? dbRes.list.slice(0, 4) : []
		amapPois = (amapRes && Array.isArray(amapRes.list)) ? amapRes.list.slice(0, 4) : []
	}
	const lines = ['【周边海岸观察点与高德实景 POI 检索结果】']
	dbSpots.forEach((s) => {
		lines.push(`- [精选观察点 #${s.id}] ${s.name}（${s.district || ''} · ${s.category || ''}）：${s.summary || s.address || ''}`)
	})
	amapPois.forEach((p) => {
		lines.push(`- [高德实景地标] ${p.name}（${p.address || p.district || ''}）`)
	})

	const actions = []
	if (dbSpots[0]) {
		actions.push({
			type: 'app_navigate',
			routeKey: 'spot_detail',
			id: dbSpots[0].id,
			label: `前往「${String(dbSpots[0].name).slice(0, 10)}」打卡`,
			desc: `${dbSpots[0].district || ''} · ${dbSpots[0].category || '观察点'}`
		})
	}
	if (amapPois[0] && amapPois[0].gcj02) {
		actions.push({
			type: 'open_nav',
			name: amapPois[0].name,
			lat: amapPois[0].gcj02.lat,
			lng: amapPois[0].gcj02.lng,
			datum: 'GCJ02',
			label: `高德导航：${String(amapPois[0].name).slice(0, 10)}`,
			desc: amapPois[0].address || '周边海岸实景地标'
		})
	}

	return {
		ok: true,
		summary: `命中 ${dbSpots.length} 处精选观察点 · ${amapPois.length} 处高德地标`,
		promptText: lines.join('\n'),
		actions: dedupeActions(actions, 3)
	}
}

/** 根据用户自然语言直接匹配客户端内页直达动作（如“帮我打开拍照识图 / 打卡足迹 / 海况潮汐”） */
function detectDirectAppActions(question) {
	const q = String(question || '')
	const out = []
	if (/拍照|识图|识别一下|扫一扫/.test(q) && /打开|去|跳转|帮我|入口|怎么进/.test(q)) {
		out.push({ type: 'app_navigate', routeKey: 'identify', label: '打开 AI 拍照识物', desc: '拍照或相册双引擎识别海洋生物' })
	}
	if (/打卡足迹|我的足迹|打卡记录/.test(q) && /看|查|打开|去|跳转/.test(q)) {
		out.push({ type: 'app_navigate', routeKey: 'checkin_mine', label: '查看我的打卡足迹', desc: '浏览历史 GPS 海岸打卡记录' })
	}
	if (/观察点列表|所有观察点|全部观察点|去哪打卡|哪里可以打卡/.test(q)) {
		out.push({ type: 'app_navigate', routeKey: 'spots_list', label: '浏览 12 处福建海岸观察点', desc: '按区域/生境筛选并实地 GPS 打卡' })
	}
	if (/海况|潮汐表|赶海时间|天气|退潮|涨潮/.test(q)) {
		out.push({ type: 'app_navigate', routeKey: 'scene', label: '查看 24 小时潮汐与海况图', desc: '实时风力、潮位柱图与周边地图' })
	}
	return dedupeActions(out, 2)
}

/** 列出全部观察点供提示词参考 */
function listSpotNames() {
	try {
		const res = spotsRepo.listSpots({ status: 1, page: 1, pageSize: 20 })
		return ((res && res.list) || []).map((s) => s.name)
	} catch (e) {
		return []
	}
}

module.exports = {
	SAFE_APP_ROUTES,
	QUICK_COASTAL_PLACES,
	normalizeCoastalRiskLevel,
	isRestrictedCoastalRisk,
	selectCoastalRiskLevel,
	isRiskyCoastalAction,
	gateCoastalActionsByRisk,
	deriveCoastalRiskLevel,
	parseWindScaleMax,
	sanitizeClientAction,
	dedupeActions,
	searchSpeciesAndGuides,
	getCoastalWeatherAndTide,
	extractComparisonPair,
	compareSpecies,
	generateTideChecklist,
	normalizeItineraryRegion,
	planCoastalItinerary,
	searchNearbyCoastalSpots,
	detectDirectAppActions,
	listSpotNames
}
