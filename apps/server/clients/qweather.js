const config = require('../config')
const { logError, describeNetworkError } = require('../core/http')
const { createTtlCache } = require('../core/ttl-cache')

// 分层 TTL：城市/潮汐站 24h、实时天气 10m、预警 5m、预报 30m、海洋潮汐 3h
const CITY_TTL_MS = 24 * 60 * 60 * 1000
const TIDE_STATION_TTL_MS = 24 * 60 * 60 * 1000
const NOW_TTL_MS = 10 * 60 * 1000
const FORECAST_TTL_MS = 30 * 60 * 1000
const WARNING_TTL_MS = 5 * 60 * 1000
const TIDE_TTL_MS = 3 * 60 * 60 * 1000
const DEGRADED_TTL_MS = 60 * 1000

const cache = createTtlCache({ maxEntries: 400 })

function getApiHost() {
	const raw = String(process.env.QWEATHER_API_HOST || config.QWEATHER_API_HOST || '').trim()
	return raw.replace(/^https?:\/\//i, '').replace(/\/+$/, '')
}

function getApiKey() {
	return String(process.env.QWEATHER_API_KEY || config.QWEATHER_API_KEY || '').trim()
}

function isConfigured() {
	return Boolean(getApiHost() && getApiKey())
}

function getTimeoutMs() {
	const val = Number(process.env.GEO_TIMEOUT_MS || config.GEO_TIMEOUT_MS)
	return Number.isFinite(val) && val >= 1000 ? Math.min(20000, Math.round(val)) : 8000
}

function formatLocationParam(lat, lng) {
	// 和风位置参数：经度在前、纬度在后，最多保留 2 位小数
	return `${Number(lng).toFixed(2)},${Number(lat).toFixed(2)}`
}

function todayYyyymmddChina() {
	const now = new Date(Date.now() + 8 * 3600 * 1000)
	const y = now.getUTCFullYear()
	const m = String(now.getUTCMonth() + 1).padStart(2, '0')
	const d = String(now.getUTCDate()).padStart(2, '0')
	return `${y}${m}${d}`
}

/**
 * 解析蒲福风级并返回可信最大值；缺失或不可解析一律返回 null，绝不回退成 0 级。
 * 接受数值/字符串的单个等级、常见区间（3-4 / 3～4 / 3至4）、上限写法（≤3）与「无风/静风/calm」；
 * 超出蒲福风级范围（>17）、倒序区间（4-3）、多段区间（3-4-5）与夹杂文字（abc3、3abc）均视为非法。
 */
function parseWindScaleMax(windScale) {
	if (typeof windScale === 'number') {
		return Number.isFinite(windScale) && windScale >= 0 && windScale <= 17 ? windScale : null
	}
	if (typeof windScale !== 'string') return null
	let text = windScale.trim()
	if (!text) return null
	if (/^(?:无风|静风|calm)$/i.test(text)) return 0
	text = text.replace(/^(?:≤|<=|＜=)\s*/, '').replace(/\s*级风?$/, '').trim()
	const match = text.match(/^(\d+(?:\.\d+)?)\s*(?:(?:-|—|–|~|～|至|到)\s*(\d+(?:\.\d+)?))?$/)
	if (!match) return null
	const values = [Number(match[1])]
	if (match[2] !== undefined) values.push(Number(match[2]))
	if (values.some((value) => !Number.isFinite(value) || value < 0 || value > 17)) return null
	if (values.length === 2 && values[1] < values[0]) return null
	return Math.max(...values)
}

function weatherFacts(now) {
	const weatherText = String(now?.text || '').trim()
	const windMax = parseWindScaleMax(now?.windScale)
	const weatherKnown = Boolean(weatherText && weatherText !== '未知' && Number.isFinite(windMax))
	return { weatherText, windMax, weatherKnown }
}

function resolveDegradedTtl(result, normalTtl) {
	return result && result.degraded ? DEGRADED_TTL_MS : normalTtl
}

async function fetchQWeather(pathname, paramsObj = {}) {
	const host = getApiHost()
	const apiKey = getApiKey()
	if (!host || !apiKey) {
		return {
			ok: false,
			httpStatus: 0,
			code: 'NO_CONFIG',
			reason: '未配置和风天气专属域名或 API Key（QWEATHER_API_HOST / QWEATHER_API_KEY）'
		}
	}

	const query = new URLSearchParams()
	for (const [k, v] of Object.entries(paramsObj)) {
		if (v !== undefined && v !== null && String(v).trim() !== '') {
			query.set(k, String(v).trim())
		}
	}
	const qs = query.toString()
	const url = `https://${host}${pathname}${qs ? '?' + qs : ''}`

	try {
		const res = await fetch(url, {
			method: 'GET',
			headers: {
				'X-QW-Api-Key': apiKey,
				Accept: 'application/json'
			},
			signal: AbortSignal.timeout(getTimeoutMs())
		})
		const text = await res.text()
		let json = null
		try {
			json = JSON.parse(text)
		} catch (e) {
			json = null
		}

		if (res.status === 403 || (json && String(json.code) === '403')) {
			logError(`[qweather] ${pathname} 403 无接口访问权限`)
			return { ok: false, httpStatus: res.status, code: '403', permissionDenied: true, reason: '当前和风订阅未开通该接口权限（403）' }
		}
		if (res.status === 401 || (json && String(json.code) === '401')) {
			logError(`[qweather] ${pathname} 401 鉴权失败`)
			return { ok: false, httpStatus: res.status, code: '401', reason: '和风天气 Key 校验未通过（401）' }
		}
		if (res.status === 402 || (json && String(json.code) === '402')) {
			logError(`[qweather] ${pathname} 402 超过当日配额`)
			return { ok: false, httpStatus: res.status, code: '402', reason: '和风天气接口今日调用额度已用尽（402）' }
		}
		if (json && String(json.code) === '204') {
			return { ok: true, empty: true, json }
		}
		if (!res.ok || !json || String(json.code) !== '200') {
			const code = (json && String(json.code)) || String(res.status)
			logError(`[qweather] ${pathname} 异常 HTTP=${res.status} code=${code}`)
			return { ok: false, httpStatus: res.status, code, reason: `和风天气接口暂不可用（code ${code}）` }
		}
		return { ok: true, empty: false, json }
	} catch (error) {
		const msg = describeNetworkError(error)
		logError(`[qweather] ${pathname} 请求失败：${msg}`)
		return { ok: false, httpStatus: 0, code: 'NETWORK', reason: `和风天气请求失败：${msg}` }
	}
}

async function lookupCity(lat, lng) {
	const loc = formatLocationParam(lat, lng)
	const { value, cacheHit } = await cache.getOrFetch(
		`qw:city:${loc}`,
		CITY_TTL_MS,
		async () => {
			const res = await fetchQWeather('/geo/v2/city/lookup', { location: loc, lang: 'zh' })
			if (!res.ok) return { degraded: true, reason: res.reason, data: null }
			const first = Array.isArray(res.json.location) ? res.json.location[0] : null
			if (!first) return { degraded: false, reason: '', data: null }
			return {
				degraded: false,
				reason: '',
				data: {
					id: String(first.id || ''),
					name: String(first.name || ''),
					adm2: String(first.adm2 || ''),
					adm1: String(first.adm1 || ''),
					country: String(first.country || '')
				}
			}
		},
		{ resolveTtl: resolveDegradedTtl }
	)
	return Object.assign({}, value, { cacheHit })
}

async function lookupTideStation(lat, lng) {
	const loc = formatLocationParam(lat, lng)
	const { value, cacheHit } = await cache.getOrFetch(
		`qw:tsta:${loc}`,
		TIDE_STATION_TTL_MS,
		async () => {
			const res = await fetchQWeather('/geo/v2/poi/lookup', {
				location: loc,
				type: 'TSTA',
				range: '50',
				number: '3',
				lang: 'zh'
			})
			if (!res.ok) {
				// 404/204 表示 50km 内无潮汐观测站（例如内陆城市），属于正常无站而非故障
				if (res.code === '404' || res.code === '204') {
					return { degraded: false, reason: '50km 内无潮汐观测站', station: null }
				}
				return {
					degraded: true,
					permissionDenied: Boolean(res.permissionDenied),
					reason: res.reason,
					station: null
				}
			}
			if (res.empty || !Array.isArray(res.json.poi) || !res.json.poi.length) {
				return { degraded: false, reason: '50km 内无潮汐观测站', station: null }
			}
			const first = res.json.poi[0]
			return {
				degraded: false,
				reason: '',
				station: {
					id: String(first.id || ''),
					name: String(first.name || ''),
					adm2: String(first.adm2 || ''),
					adm1: String(first.adm1 || ''),
					lat: Number(first.lat) || null,
					lng: Number(first.lon) || null
				}
			}
		},
		{ resolveTtl: resolveDegradedTtl }
	)
	return Object.assign({}, value, { cacheHit })
}

async function getWeatherNow(lat, lng) {
	const loc = formatLocationParam(lat, lng)
	const { value, cacheHit } = await cache.getOrFetch(
		`qw:now:${loc}`,
		NOW_TTL_MS,
		async () => {
			const res = await fetchQWeather('/v7/weather/now', { location: loc, lang: 'zh' })
			if (!res.ok) return { degraded: true, reason: res.reason, data: null }
			const now = res.json.now
			if (res.empty || !now || typeof now !== 'object' || Array.isArray(now)) {
				return { degraded: true, reason: '实时天气暂缺', data: null }
			}
			// 保留部分实况，雷雨或强风单独出现也能触发危险判定。
			const { weatherKnown } = weatherFacts(now)
			return {
				degraded: !weatherKnown,
				reason: weatherKnown ? '' : '实时天气或风力暂缺',
				data: {
					obsTime: String(now.obsTime || ''),
					temp: String(now.temp || ''),
					feelsLike: String(now.feelsLike || ''),
					text: String(now.text || ''),
					icon: String(now.icon || ''),
					windDir: String(now.windDir || ''),
					windScale: String(now.windScale ?? ''),
					windSpeed: String(now.windSpeed || ''),
					humidity: String(now.humidity || ''),
					vis: String(now.vis || ''),
					precip: String(now.precip || '')
				}
			}
		},
		{ resolveTtl: resolveDegradedTtl }
	)
	return Object.assign({}, value, { cacheHit })
}

async function getWeather24h(lat, lng) {
	const loc = formatLocationParam(lat, lng)
	const { value, cacheHit } = await cache.getOrFetch(
		`qw:24h:${loc}`,
		FORECAST_TTL_MS,
		async () => {
			const res = await fetchQWeather('/v7/weather/24h', { location: loc, lang: 'zh' })
			if (!res.ok) return { degraded: true, reason: res.reason, list: [] }
			const raw = Array.isArray(res.json.hourly) ? res.json.hourly : []
			const list = raw.slice(0, 12).map((h) => ({
				fxTime: String(h.fxTime || ''),
				temp: String(h.temp || ''),
				text: String(h.text || ''),
				icon: String(h.icon || ''),
				windDir: String(h.windDir || ''),
				windScale: String(h.windScale || ''),
				pop: String(h.pop || '')
			}))
			return { degraded: false, reason: '', list }
		},
		{ resolveTtl: resolveDegradedTtl }
	)
	return Object.assign({}, value, { cacheHit })
}

async function getWeather7d(lat, lng) {
	const loc = formatLocationParam(lat, lng)
	const { value, cacheHit } = await cache.getOrFetch(
		`qw:7d:${loc}:${todayYyyymmddChina()}`,
		FORECAST_TTL_MS,
		async () => {
			const res = await fetchQWeather('/v7/weather/7d', { location: loc, lang: 'zh' })
			if (!res.ok) return { degraded: true, reason: res.reason, today: null, list: [] }
			const raw = Array.isArray(res.json.daily) ? res.json.daily : []
			const list = raw.slice(0, 3).filter(Boolean).map((d) => ({
				fxDate: typeof d.fxDate === 'string' ? d.fxDate : '',
				sunrise: typeof d.sunrise === 'string' ? d.sunrise : '',
				sunset: typeof d.sunset === 'string' ? d.sunset : '',
				tempMax: String(d.tempMax || ''),
				tempMin: String(d.tempMin || ''),
				textDay: String(d.textDay || ''),
				textNight: String(d.textNight || ''),
				windScaleDay: String(d.windScaleDay || ''),
				uvIndex: String(d.uvIndex || '')
			}))
			return { degraded: false, reason: '', today: list[0] || null, list }
		},
		{ resolveTtl: resolveDegradedTtl }
	)
	return Object.assign({}, value, { cacheHit })
}

async function getWarnings(lat, lng) {
	const loc = formatLocationParam(lat, lng)
	const { value, cacheHit } = await cache.getOrFetch(
		`qw:warn:${loc}`,
		WARNING_TTL_MS,
		async () => {
			const res = await fetchQWeather('/v7/warning/now', { location: loc, lang: 'zh' })
			if (!res.ok) return { degraded: true, reason: res.reason, list: [] }
			// 保留能识别的预警，单条损坏不能掩盖同批次的危险信号。
			const raw = res.json.warning
			const entries = Array.isArray(raw) ? raw : [raw]
			const valid = entries.filter((w) => w && typeof w === 'object' &&
				[w.title, w.typeName, w.level, w.severity, w.severityColor].some((v) => typeof v === 'string' && v.trim()))
			const degraded = res.empty || !Array.isArray(raw) || valid.length !== entries.length
			const list = valid.map((w) => ({
				id: String(w.id || ''),
				title: String(w.title || ''),
				typeName: String(w.typeName || ''),
				level: String(w.level || ''),
				severity: String(w.severity || ''),
				severityColor: String(w.severityColor || ''),
				pubTime: String(w.pubTime || ''),
				text: String(w.text || '').slice(0, 240)
			}))
			return { degraded, reason: degraded ? '预警数据缺失或格式异常' : '', list }
		},
		{ resolveTtl: resolveDegradedTtl }
	)
	return Object.assign({}, value, { cacheHit })
}

async function getOceanTide(stationId, dateStr) {
	const id = String(stationId || '').trim()
	const date = String(dateStr || todayYyyymmddChina()).trim()
	if (!id) {
		return { degraded: false, permissionDenied: false, reason: '附近无潮汐观测站', tideTable: [], tideHourly: [], cacheHit: false }
	}
	const { value, cacheHit } = await cache.getOrFetch(
		`qw:tide:${id}:${date}`,
		TIDE_TTL_MS,
		async () => {
			const res = await fetchQWeather('/v7/ocean/tide', { location: id, date })
			if (!res.ok) {
				if (res.permissionDenied) {
					return {
						degraded: true,
						permissionDenied: true,
						reason: '潮汐权限未开通，仅展示实时风力与天气',
						tideTable: [],
						tideHourly: []
					}
				}
				return {
					degraded: true,
					permissionDenied: false,
					reason: res.reason,
					tideTable: [],
					tideHourly: []
				}
			}
			const rawTable = Array.isArray(res.json.tideTable) ? res.json.tideTable : []
			const rawHourly = Array.isArray(res.json.tideHourly) ? res.json.tideHourly : []
			const tideTable = rawTable.filter(Boolean).map((t) => ({
				fxTime: String(t.fxTime || ''),
				height: String(t.height || ''),
				type: String(t.type || '') // H=满潮, L=干潮
			}))
			const tideHourly = rawHourly.filter(Boolean).map((t) => ({
				fxTime: String(t.fxTime || ''),
				height: String(t.height || '')
			}))
			const degraded = res.empty || !tideTable.length || tideTable.length !== rawTable.length || tideHourly.length !== rawHourly.length
			return {
				degraded,
				permissionDenied: false,
				reason: degraded ? '潮汐数据缺失或不完整' : '',
				tideTable,
				tideHourly
			}
		},
		{ resolveTtl: resolveDegradedTtl }
	)
	return Object.assign({}, value, { cacheHit })
}

function chinaTime(ms) {
	return new Date(ms + 8 * 3600000).toISOString()
}

function formatTideHm(event) {
	return chinaTime(Date.parse(event.fxTime)).slice(11, 16)
}

function validTideEvents(tide) {
	if (!tide?.station?.name?.trim() || tide.degraded || tide.permissionDenied || !Array.isArray(tide.tideTable)) return []
	return tide.tideTable.filter((item) => item && (item.type === 'L' || item.type === 'H') &&
		Number.isFinite(Date.parse(item.fxTime)))
}

// 聚合预报必须匹配东八区的今天。兼容直接传入一对时刻的调用方。
function resolveNight(todaySun, chinaNow) {
	if (!todaySun || (todaySun.fxDate !== undefined && todaySun.fxDate !== chinaNow.slice(0, 10))) return null
	const { sunrise, sunset } = todaySun
	const hm = /^(?:[01]\d|2[0-3]):[0-5]\d$/
	if (!hm.test(sunrise) || !hm.test(sunset) || sunrise >= sunset) return null
	const time = chinaNow.slice(11, 16)
	return time < sunrise || time >= sunset
}

// 潮时是独立观测事实。预警可单独触发停止，即使天气实况请求失败。
function assessBeachRisk(weatherNow, warnings, suit) {
	const { weatherText, windMax, weatherKnown } = weatherFacts(weatherNow)
	const lowKnown = Boolean(suit.nextLowTide)
	const severeWarning = warnings.find((warning) =>
		/台风|大风|暴雨|雷电|海浪|风暴潮|冰雹|高温|寒潮|暴雪|霜冻|道路结冰|橙|红|orange|red|severe|extreme/i.test(
			[warning.title, warning.typeName, warning.level, warning.severity, warning.severityColor].join(' ')
		))
	const storm = /暴雨|雷|台风|冰雹|大风|暴雪|强对流|狂风/.test(weatherText)
	const facts = { windMax, weatherKnown, severeWarning }
	if (severeWarning || storm || windMax >= 7 || suit.level === 'danger') {
		let reason = '海况危险'
		if (severeWarning) reason = String(severeWarning.title || '').trim() || String(severeWarning.typeName || '').trim() || '严重气象预警'
		else if (windMax >= 7) reason = '当前海风达 ' + weatherNow.windScale + ' 级'
		else if (storm) reason = '当前天气为' + weatherText
		return { ...facts, level: 'danger', label: '暂勿下滩 · 建议取消下滩', summary: reason + '，请远离滩涂、礁石和迎浪堤岸。' }
	}
	// 普通预警和部分天气信息不能替代完整实况，已知危险仍优先停止。
	if (weatherKnown && (warnings.length || windMax >= 5 || /雨|雪|雾|霾|沙尘/.test(weatherText))) {
		return {
			...facts, level: 'caution', label: '暂勿下滩 · 请谨慎前往岸上观测点',
			summary: windMax >= 5 ? '海风偏大 · 谨慎观测，请远离水线。' : '请留意气象预警和现场限制，远离水线。'
		}
	}
	if (!suit.warningsKnown || suit.isNight === null) {
		const missing = [!suit.warningsKnown && '气象预警', suit.isNight === null && '今日日出日落'].filter(Boolean)
		return {
			...facts, level: 'unknown', label: '海况未知 · 暂无法判断',
			summary: missing.join('、') + '信息暂缺，请核实后再出行，暂缓下滩。'
		}
	}
	if (!weatherKnown || !lowKnown || suit.level === 'unknown') {
		const tideOnly = !weatherKnown && lowKnown
		return {
			...facts, level: 'unknown', label: tideOnly ? '仅潮汐窗口可用' : '海况未知 · 暂无法判断',
			summary: (tideOnly ? '实时天气或风力暂缺，干潮时刻仅供参考。' : '海况资料不完整。') + '请先核实当地天气与潮汐，暂缓下滩。'
		}
	}
	if (suit.isNight || suit.level === 'caution') {
		return { ...facts, level: 'caution', label: '暂勿下滩', summary: suit.isNight ? '夜间光线不足，请远离滩涂。' : '海况需留意，请远离水线。' }
	}
	if (!suit.inLowTideWindow) {
		return { ...facts, level: 'good', label: '暂勿下滩', summary: '当前处于干潮窗口外，请远离滩涂。' }
	}
	return { ...facts, level: 'optimal', label: '仅潮汐窗口可用', summary: '当前处于干潮前后两小时内，潮时仅供参考，请核实现场风浪和开放限制。' }
}

/**
 * 基于真实气象、灾害预警与潮汐表评估「赶海 / 潮间带观测适宜度」。
 * 严禁编造任何未获取到的天气或潮汐数据。
 */
function coastalAssessment({ weatherNow, warnings, tide, todaySun, source, warningsKnown = source?.warningsKnown ?? true }) {
	const activeWarnings = Array.isArray(warnings) ? warnings.filter(Boolean) : []
	const tideTable = validTideEvents(tide)
	const nowMs = Date.now()

	// 计算最近干潮（L）与满潮（H）
	let nextLow = null
	let nextHigh = null
	for (const item of tideTable) {
		const ts = Date.parse(item.fxTime)
		const diffMin = (ts - nowMs) / 60000
		if (item.type === 'L') {
			if (diffMin >= -120 && (!nextLow || ts < nextLow.ts)) {
				nextLow = { ts, fxTime: item.fxTime, hm: formatTideHm(item), height: item.height, diffMin }
			}
		} else if (item.type === 'H') {
			if (diffMin >= 0 && (!nextHigh || ts < nextHigh.ts)) {
				nextHigh = { ts, fxTime: item.fxTime, hm: formatTideHm(item), height: item.height, diffMin }
			}
		}
	}
	const inLowTideWindow = Boolean(nextLow && nextLow.diffMin <= 120)

	// 重算优先使用本次预报。旧快照只有明确的昼夜标记时才可沿用。
	const chinaNow = chinaTime(nowMs)
	const date = chinaNow.slice(0, 10)
	const sun = todaySun === undefined ? source?.todaySun : todaySun
	const isNight = sun === undefined && typeof source?.isNight === 'boolean'
		? source.isNight : resolveNight(sun, chinaNow)

	const tideEvent = (event) => event && { time: event.hm, height: event.height, fxTime: event.fxTime }
	const nextLowTide = tideEvent(nextLow)
	const nextHighTide = tideEvent(nextHigh)
	const risk = assessBeachRisk(weatherNow, activeWarnings, { level: source?.level, inLowTideWindow, isNight, warningsKnown, nextLowTide })
	if (risk.level === 'good' && sun && chinaTime(nextLow.ts).slice(0, 10) === date &&
		nextLow.ts - 120 * 60000 >= Date.parse(`${date}T${sun.sunset}:00+08:00`)) {
		risk.summary = `今天不宜下滩，下一干潮窗口在日落后（干潮 ${nextLow.hm}），请远离滩涂。`
		risk.windowAfterSunset = true
	}
	const score = { danger: 20, caution: 52, unknown: null, good: 78, optimal: 92 }
	const badge = { danger: '安全警示', caution: '谨慎观测', unknown: '资料暂缺', good: '暂勿下滩', optimal: '干潮参考' }
	const suitability = {
		level: risk.level,
		score: score[risk.level],
		label: risk.label,
		badge: badge[risk.level],
		summary: risk.summary,
		tips: ['核实当地气象预警和潮汐表', '发现海水回涨立即向高处撤离'],
		inLowTideWindow,
		warningsKnown,
		isNight,
		...(sun && isNight !== null ? { todaySun: { fxDate: date, sunrise: sun.sunrise, sunset: sun.sunset } } : {}),
		nextLowTide,
		nextHighTide
	}
	return { suitability, risk, tideTable, warnings: activeWarnings }
}

function evaluateCoastalSuitability(input) {
	return coastalAssessment(input).suitability
}

/**
 * 一次性并行聚合当前坐标的天气、预警、24h/7d 预报、潮汐观测站与当日潮汐表。
 */
async function getCoastalWeatherBundle(lat, lng) {
	if (!isConfigured()) {
		const reason = '未配置和风天气专属域名或 API Key'
		const suitability = evaluateCoastalSuitability({ weatherNow: null, warnings: [], warningsKnown: false, tide: null, todaySun: null })
		return {
			degraded: true,
			reason,
			city: null,
			weather: {
				degraded: true,
				reason,
				now: null,
				hourly24: [],
				today: null,
				warnings: []
			},
			tide: {
				degraded: true,
				permissionDenied: false,
				reason,
				station: null,
				tideTable: [],
				tideHourly: []
			},
			suitability,
			cacheHits: { city: false, now: false, hourly24: false, daily7d: false, warnings: false, tideStation: false, tide: false }
		}
	}

	const [cityRes, nowRes, h24Res, d7Res, warnRes, stationRes] = await Promise.all([
		lookupCity(lat, lng),
		getWeatherNow(lat, lng),
		getWeather24h(lat, lng),
		getWeather7d(lat, lng),
		getWarnings(lat, lng),
		lookupTideStation(lat, lng)
	])

	let tideRes = {
		degraded: Boolean(stationRes.degraded),
		permissionDenied: Boolean(stationRes.permissionDenied),
		reason: stationRes.reason || '',
		tideTable: [],
		tideHourly: [],
		cacheHit: Boolean(stationRes.cacheHit)
	}
	if (stationRes.station && stationRes.station.id) {
		tideRes = await getOceanTide(stationRes.station.id, todayYyyymmddChina())
	}

	const tidePayload = {
		degraded: Boolean(tideRes.degraded),
		permissionDenied: Boolean(tideRes.permissionDenied),
		reason: tideRes.reason || '',
		station: stationRes.station || null,
		tideTable: tideRes.tideTable || [],
		tideHourly: tideRes.tideHourly || []
	}

	const suitability = evaluateCoastalSuitability({
		weatherNow: nowRes.data,
		warnings: warnRes.list,
		warningsKnown: !warnRes.degraded,
		tide: tidePayload,
		todaySun: d7Res.today
	})
	const reason = [
		nowRes.degraded && nowRes.reason,
		warnRes.degraded && '气象预警暂不可用',
		suitability.isNight === null && '今日日出日落暂不可用'
	].filter(Boolean).join('；')
	const weatherDegraded = nowRes.degraded || warnRes.degraded || suitability.isNight === null

	return {
		degraded: weatherDegraded || tidePayload.degraded,
		reason: [reason, tidePayload.degraded && tidePayload.reason].filter(Boolean).join('；'),
		city: cityRes.data || null,
		weather: {
			degraded: weatherDegraded,
			reason,
			now: nowRes.data || null,
			hourly24: h24Res.list || [],
			today: d7Res.today || null,
			warnings: warnRes.list || []
		},
		tide: tidePayload,
		suitability,
		cacheHits: {
			city: Boolean(cityRes.cacheHit),
			now: Boolean(nowRes.cacheHit),
			hourly24: Boolean(h24Res.cacheHit),
			daily7d: Boolean(d7Res.cacheHit),
			warnings: Boolean(warnRes.cacheHit),
			tideStation: Boolean(stationRes.cacheHit),
			tide: Boolean(tideRes.cacheHit)
		}
	}
}

module.exports = {
	isConfigured,
	lookupCity,
	lookupTideStation,
	getWeatherNow,
	getWeather24h,
	getWeather7d,
	getWarnings,
	getOceanTide,
	formatTideHm,
	coastalAssessment,
	evaluateCoastalSuitability,
	parseWindScaleMax,
	getCoastalWeatherBundle,
	cacheStats: () => cache.stats()
}
