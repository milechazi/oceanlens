const crypto = require('node:crypto')
const config = require('../config')
const { CODES, HttpError } = require('../core/errors')
const { describeNetworkError } = require('../core/http')

const TOKEN_URL = 'https://aip.baidubce.com/oauth/2.0/token'
const ANIMAL_PATH = '/rest/2.0/image-classify/v1/animal'
const PLANT_PATH = '/rest/2.0/image-classify/v1/plant'
const GENERAL_PATH = '/rest/2.0/image-classify/v2/advanced_general'
const UPSTREAM_TIMEOUT = 20000
const VISION_TIMEOUT = 20000

// 主通道首项置信度低于该阈值（百分比）时启用辅通道
const LOW_SCORE = 30
// 百度首项低于该分数、为空或命中泛称时，追加多模态视觉精认
const VISION_SCORE = 45
const BACKGROUND_NAMES = new Set(['非动物', '非植物', '自然风景', '水域', '背景', '其他'])
const GENERIC_NAMES = new Set([
	'鱼', '鱼类', '热带鱼', '螃蟹', '蟹', '虾', '贝壳', '海螺', '螺', '贝类', '鸟', '海鸟', '水鸟',
	'水母', '海星', '海胆', '珊瑚', '海葵', '章鱼', '乌贼', '鱿鱼', '海龟', '鲨鱼', '海豚', '鲸鱼',
	'植物', '软体动物', '节肢动物', '海洋生物'
])

const VISION_PROMPT = '请识别图中最可能的海洋生物、潮间带生物、滨海湿地鸟类或红树林/海藻物种。请精确到具体中文正式物种名（例如优先输出“中华白海豚”“中国鲎”“眼斑双锯鱼”“黑脸琵鹭”“大砗磲”，避免只答“海豚”“鱼”“贝壳”等宽泛词），按可能性从高到低返回最多 5 个候选，严格只输出 JSON 数组，格式如：[{"name":"物种中文名","score":92.5}]，不要输出任何解释文字；若图中完全没有任何生物或自然物则返回 []。'

// 同一张图 10 分钟内只识别一次：演示/重试秒回，且不重复消耗百度与百炼额度
const IMAGE_CACHE_TTL = 10 * 60 * 1000
const IMAGE_CACHE_LIMIT = 64
const imageCache = new Map()

function imageCacheKey(image, cacheScope) {
	const hash = crypto.createHash('sha1').update(String(image)).digest('hex')
	const scope = String(cacheScope || '').trim()
	return scope ? `${hash}:${scope}` : hash
}

function imageCacheGet(key) {
	const hit = imageCache.get(key)
	if (!hit) return null
	if (Date.now() - hit.at > IMAGE_CACHE_TTL) {
		imageCache.delete(key)
		return null
	}
	// LRU：命中后挪到队尾
	imageCache.delete(key)
	imageCache.set(key, hit)
	return hit.results
}

function imageCacheSet(key, results) {
	imageCache.set(key, { at: Date.now(), results: results })
	while (imageCache.size > IMAGE_CACHE_LIMIT) {
		const oldest = imageCache.keys().next().value
		imageCache.delete(oldest)
	}
}

// access_token 按 expires_in 提前 1 天过期，进程内复用，避免每次识别都换 token。
let cachedToken = ''
let cachedTokenExpiresAt = 0

function isBaiduConfigured() {
	return !!(config.BAIDU_API_KEY && config.BAIDU_SECRET_KEY)
}

function isVisionConfigured() {
	return !!(config.VISION_BASE_URL && config.VISION_API_KEY)
}

function isConfigured() {
	return isBaiduConfigured() || isVisionConfigured()
}

function assertBaiduConfigured() {
	if (!isBaiduConfigured()) {
		throw new HttpError(CODES.AI_NOT_CONFIGURED, 'AI 服务未配置：缺少百度识别密钥', 503)
	}
}

function isTimeout(error) {
	const name = error && error.name
	return name === 'TimeoutError' || name === 'AbortError'
}

function upstreamError(prefix, error) {
	if (isTimeout(error)) {
		throw new HttpError(CODES.UPSTREAM_TIMEOUT, prefix + '：上游超时，请稍后再试', 504)
	}
	const reason = describeNetworkError(error)
	throw new HttpError(CODES.UPSTREAM, prefix + '：' + reason, 502)
}

async function readJson(res, label) {
	const raw = await res.text()
	let body = null
	try {
		body = JSON.parse(raw)
	} catch (error) {
		body = null
	}
	if (!res.ok || !body) {
		throw new HttpError(CODES.UPSTREAM, `百度${label}请求失败（HTTP ${res.status}）`, 502)
	}
	return body
}

function requestSignal(signal, timeoutMs) {
	signal?.throwIfAborted()
	const timeout = AbortSignal.timeout(timeoutMs)
	return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function getAccessToken(signal) {
	signal?.throwIfAborted()
	assertBaiduConfigured()
	if (cachedToken && Date.now() < cachedTokenExpiresAt) return cachedToken

	const form = new URLSearchParams({
		grant_type: 'client_credentials',
		client_id: config.BAIDU_API_KEY,
		client_secret: config.BAIDU_SECRET_KEY
	})

	let res
	try {
		res = await fetch(TOKEN_URL, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: form.toString(),
			signal: requestSignal(signal, UPSTREAM_TIMEOUT)
		})
	} catch (error) {
		signal?.throwIfAborted()
		upstreamError('获取百度 access_token 失败', error)
	}

	const body = await readJson(res, '令牌服务')
	signal?.throwIfAborted()
	if (body.error || !body.access_token) {
		const reason = body.error_description || body.error || '未知错误'
		throw new HttpError(CODES.UPSTREAM, '获取百度 access_token 失败：' + reason, 502)
	}

	const expiresIn = Number(body.expires_in) || 30 * 24 * 3600
	cachedToken = String(body.access_token)
	cachedTokenExpiresAt = Date.now() + Math.max(60, expiresIn - 24 * 3600) * 1000
	return cachedToken
}

/** 通用图像分类调用：同一 access_token 可复用于动物 / 植物 / 通用物体。 */
async function callClassify(path, image, token, extraParams, signal) {
	const url = 'https://aip.baidubce.com' + path + '?access_token=' + encodeURIComponent(token)
	const form = new URLSearchParams(Object.assign({ image: image, baike_num: '0' }, extraParams))

	let res
	try {
		res = await fetch(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: form.toString(),
			signal: requestSignal(signal, UPSTREAM_TIMEOUT)
		})
	} catch (error) {
		signal?.throwIfAborted()
		upstreamError('百度识别请求失败', error)
	}

	const body = await readJson(res, '识别服务')
	signal?.throwIfAborted()
	if (body.error_code) {
		if (Number(body.error_code) === 110 || Number(body.error_code) === 111) {
			cachedToken = ''
			cachedTokenExpiresAt = 0
		}
		throw new HttpError(
			CODES.UPSTREAM,
			'百度识别失败：' + (body.error_msg || '错误码 ' + body.error_code),
			502
		)
	}
	return body
}

/** 统一成 { name, value(百分比数值) }，过滤背景词 */
function normalizeItems(list, nameKey) {
	return (Array.isArray(list) ? list : [])
		.map((item) => ({
			name: String((item && (item[nameKey] || item.name || item.keyword)) || '').trim(),
			value: Number(item && item.score) * 100
		}))
		.filter((item) => item.name && !BACKGROUND_NAMES.has(item.name) && Number.isFinite(item.value) && item.value > 0)
}

/** 百度动物/植物/通用物体识别，返回 [{name,value}]；失败抛出 HttpError */
async function baiduCandidates(image, signal) {
	const token = await getAccessToken(signal)
	const animalBody = await callClassify(ANIMAL_PATH, image, token, { top_num: '5' }, signal)
	const rawAnimal = Array.isArray(animalBody.result) ? animalBody.result : []
	const first = rawAnimal[0] || null
	const firstScore = first ? Number(first.score) * 100 : 0
	const needExtra = !rawAnimal.length || String((first && first.name) || '') === '非动物' || !(firstScore >= LOW_SCORE)

	let candidates = normalizeItems(rawAnimal, 'name')

	if (needExtra) {
		const requests = [
			callClassify(PLANT_PATH, image, token, { top_num: '5' }, signal).then((body) => normalizeItems(body.result, 'name')),
			callClassify(GENERAL_PATH, image, token, { top_num: '5' }, signal).then((body) => normalizeItems(body.result, 'keyword'))
		]
		const settled = await Promise.allSettled(requests)
		signal?.throwIfAborted()
		for (const result of settled) {
			if (result.status === 'fulfilled' && Array.isArray(result.value)) {
				candidates = candidates.concat(result.value)
			}
		}
	}
	return candidates
}

/** 根据纯 base64 首部推断 MIME，拼成 data URL 给视觉模型 */
function imageDataUrl(image) {
	const head = String(image || '').slice(0, 8)
	let mime = 'image/jpeg'
	if (head.indexOf('iVBOR') === 0) mime = 'image/png'
	else if (head.indexOf('UklGR') === 0) mime = 'image/webp'
	else if (head.indexOf('R0lGOD') === 0) mime = 'image/gif'
	return 'data:' + mime + ';base64,' + image
}

function parseVisionContent(content) {
	let text = ''
	if (typeof content === 'string') text = content
	else if (Array.isArray(content)) {
		text = content.map((part) => (part && typeof part.text === 'string' ? part.text : '')).join('')
	}
	text = String(text || '').trim()
	if (!text) return []

	const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
	if (fenced) text = fenced[1]
	const start = text.indexOf('[')
	const end = text.lastIndexOf(']')
	if (start >= 0 && end > start) text = text.slice(start, end + 1)

	let parsed = null
	try {
		parsed = JSON.parse(text)
	} catch (error) {
		return []
	}
	if (!Array.isArray(parsed)) return []
	return parsed
		.map((item) => ({
			name: String((item && item.name) || '').trim(),
			value: Math.min(99.9, Math.max(1, Number(item && item.score)))
		}))
		.filter((item) => item.name && Number.isFinite(item.value))
}

/**
 * 多模态视觉精认：百炼 VL / OpenAI Vision 兼容 /chat/completions。
 * 未配置、网络异常、上游非 2xx 或 JSON 解析失败时一律静默返回 []，不拖崩识图主流程。
 */
async function visionIdentify(image, geoHint = '', signal) {
	if (!isVisionConfigured()) return []
	const base = config.VISION_BASE_URL.replace(/\/+$/, '')
	const cleanHint = String(geoHint || '').trim().slice(0, 260)
	const promptText = cleanHint
		? `${VISION_PROMPT}\n【拍摄地与海况参考】${cleanHint}。请以画面客观形态特征为第一依据；仅当存在近缘物种视觉歧义时，结合该海域常见分布做校准，严禁违背画面强行编造本地物种。`
		: VISION_PROMPT
	const payload = {
		model: config.VISION_MODEL,
		temperature: 0.1,
		max_tokens: 300,
		enable_thinking: false,
		messages: [{
			role: 'user',
			content: [
				{ type: 'image_url', image_url: { url: imageDataUrl(image) } },
				{ type: 'text', text: promptText }
			]
		}]
	}

	try {
		const res = await fetch(base + '/chat/completions', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				Authorization: 'Bearer ' + config.VISION_API_KEY
			},
			body: JSON.stringify(payload),
			signal: requestSignal(signal, VISION_TIMEOUT)
		})
		const raw = await res.text()
		if (!res.ok) {
			console.log('[vision] 上游返回 HTTP ' + res.status)
			return []
		}
		const body = JSON.parse(raw)
		const content = body && body.choices && body.choices[0] &&
			body.choices[0].message && body.choices[0].message.content
		return parseVisionContent(content)
	} catch (error) {
		signal?.throwIfAborted()
		console.log('[vision] 视觉识别失败：' + String((error && error.message) || error).slice(0, 120))
		return []
	}
}

function shouldUseVision(candidates) {
	if (!candidates.length) return true
	const first = candidates[0]
	if (first.value < VISION_SCORE) return true
	return GENERIC_NAMES.has(first.name)
}

/**
 * 双引擎识图：
 * - 仅配置 Vision：直接视觉精认；
 * - 配置百度：先跑动物/植物/通用通道，低分、空结果或泛称时再调视觉模型融合；
 * - 合并去重（同名取高分），非泛称精确种优先，最终取前 5。
 */
async function identifyWithMeta(image, options = {}) {
	const signal = options?.signal
	signal?.throwIfAborted()
	const startedAt = Date.now()
	if (!isConfigured()) {
		throw new HttpError(CODES.AI_NOT_CONFIGURED, 'AI 服务未配置：缺少百度识别密钥或视觉模型密钥', 503)
	}

	const geoHint = options && typeof options === 'object' ? String(options.geoHint || '').trim() : ''
	const cacheScope = options && typeof options === 'object' ? String(options.cacheScope || '').trim() : ''
	const cacheKey = imageCacheKey(image, cacheScope)
	const cached = imageCacheGet(cacheKey)
	if (cached) {
		return {
			results: cached.map((item) => ({ name: item.name, score: item.score })),
			meta: {
				provider: 'cache',
				model: 'image-lru-cache',
				cacheHit: true,
				fallbackUsed: false,
				latencyMs: Date.now() - startedAt
			}
		}
	}

	let candidates = []
	let baiduError = null
	const baiduUsed = isBaiduConfigured()
	if (baiduUsed) {
		try {
			candidates = await baiduCandidates(image, signal)
		} catch (error) {
			signal?.throwIfAborted()
			baiduError = error
			if (!isVisionConfigured()) throw error
			console.log('[baidu] 百度识别失败，转视觉模型：' + String((error && error.message) || error).slice(0, 120))
		}
	}

	signal?.throwIfAborted()
	let visionCandidates = []
	const visionUsed = isVisionConfigured() && shouldUseVision(candidates)
	if (visionUsed) {
		visionCandidates = await visionIdentify(image, geoHint, signal)
		signal?.throwIfAborted()
	}

	if (!candidates.length && !visionCandidates.length) {
		if (baiduError) throw baiduError
		return {
			results: [],
			meta: {
				provider: visionUsed ? (baiduUsed ? 'baidu+vl' : 'bailian_vl') : 'baidu',
				model: visionUsed ? (baiduUsed ? 'baidu+' + config.VISION_MODEL : config.VISION_MODEL) : 'baidu-classify',
				cacheHit: false,
				fallbackUsed: Boolean(baiduError && visionUsed),
				latencyMs: Date.now() - startedAt
			}
		}
	}

	const merged = new Map()
	for (const item of candidates.concat(visionCandidates)) {
		const current = merged.get(item.name)
		if (!current || item.value > current.value) merged.set(item.name, item)
	}

	const results = Array.from(merged.values())
		.sort((a, b) => {
			const genericDiff = Number(GENERIC_NAMES.has(a.name)) - Number(GENERIC_NAMES.has(b.name))
			return genericDiff || b.value - a.value
		})
		.slice(0, 5)
		.map((item) => ({ name: item.name, score: item.value.toFixed(1) }))

	signal?.throwIfAborted()
	imageCacheSet(cacheKey, results)

	let provider = 'baidu'
	let model = 'baidu-classify'
	if (baiduError && visionUsed) {
		provider = 'bailian_vl'
		model = config.VISION_MODEL
	} else if (baiduUsed && visionUsed) {
		provider = 'baidu+vl'
		model = 'baidu+' + config.VISION_MODEL
	} else if (!baiduUsed && visionUsed) {
		provider = 'bailian_vl'
		model = config.VISION_MODEL
	}

	return {
		results,
		meta: {
			provider,
			model,
			cacheHit: false,
			fallbackUsed: Boolean(baiduError && visionUsed),
			latencyMs: Date.now() - startedAt
		}
	}
}

async function identify(image) {
	const out = await identifyWithMeta(image)
	return out.results
}

function getRuntimeStatus() {
	const hasValidToken = Boolean(cachedToken && Date.now() < cachedTokenExpiresAt)
	return {
		baiduConfigured: isBaiduConfigured(),
		baiduTokenCached: hasValidToken,
		baiduTokenExpiresInSec: hasValidToken ? Math.max(0, Math.ceil((cachedTokenExpiresAt - Date.now()) / 1000)) : 0,
		visionConfigured: isVisionConfigured(),
		visionModel: config.VISION_MODEL || '',
		imageCacheSize: imageCache.size,
		imageCacheLimit: IMAGE_CACHE_LIMIT
	}
}

module.exports = {
	isConfigured,
	isBaiduConfigured,
	isVisionConfigured,
	getAccessToken,
	visionIdentify,
	identify,
	identifyWithMeta,
	getRuntimeStatus,
	imageCacheSize: () => imageCache.size
}
