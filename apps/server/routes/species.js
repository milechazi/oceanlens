const crypto = require('node:crypto')
const db = require('../core/db')
const kb = require('../services/species-kb')
const { sendOk, sendOkCached } = require('../core/http')
const { CODES, HttpError } = require('../core/errors')

const FEED_POOL_CACHE_MAX = 32
const PUBLIC_CACHE_CONTROL = 'public, max-age=30, must-revalidate'

let lastDbRef = null
let cachedSpeciesSig = ''
let cachedArticlesState = { sig: '', list: null }
let cachedHomeState = { key: '', data: null, etag: '' }
const feedPoolCache = new Map()

function resetCachesIfDbChanged() {
	const currentDb = db.getDb()
	if (currentDb !== lastDbRef) {
		lastDbRef = currentDb
		cachedSpeciesSig = ''
		cachedArticlesState = { sig: '', list: null }
		cachedHomeState = { key: '', data: null, etag: '' }
		feedPoolCache.clear()
	}
}

function makeWeakEtag(prefix, key) {
	const digest = crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 16)
	return `W/"${prefix}-${digest}"`
}

function todayLocalKey() {
	const now = new Date()
	const y = now.getFullYear()
	const m = String(now.getMonth() + 1).padStart(2, '0')
	const d = String(now.getDate()).padStart(2, '0')
	return `${y}-${m}-${d}`
}

/** 感知管理端物种上下架 / 排序变化，自动刷新内存索引与关联缓存 */
function syncKbCache() {
	resetCachesIfDbChanged()
	const sig = db.getActiveSpeciesSignature()
	if (sig !== cachedSpeciesSig) {
		cachedSpeciesSig = sig
		kb.refreshIndex()
		cachedHomeState = { key: '', data: null, etag: '' }
		feedPoolCache.clear()
	}
	return sig
}

/** 复用已发布专栏列表，避免每次首页/瀑布流重复反序列化 12 篇大体积 sections_json */
function getCachedPublishedArticles() {
	resetCachesIfDbChanged()
	const sig = db.getPublishedArticlesSignature()
	if (cachedArticlesState.sig !== sig || !cachedArticlesState.list) {
		cachedArticlesState = {
			sig,
			list: db.listPublishedArticles()
		}
		cachedHomeState = { key: '', data: null, etag: '' }
		feedPoolCache.clear()
	}
	return cachedArticlesState
}

function getContentSignature() {
	const speciesSig = syncKbCache()
	const { sig: articleSig } = getCachedPublishedArticles()
	return `${speciesSig}|${articleSig}`
}

function parsePositiveIntParam(raw, fieldName, fallback, max) {
	if (raw === null || raw === '') return fallback
	if (!/^\d+$/.test(String(raw).trim())) {
		throw new HttpError(400, `${fieldName} 必须是正整数`, 400, {
			errors: [{ field: fieldName, message: `${fieldName} 必须是正整数` }]
		})
	}
	const num = Number(raw)
	if (num < 1) {
		throw new HttpError(400, `${fieldName} 必须大于等于 1`, 400, {
			errors: [{ field: fieldName, message: `${fieldName} 必须大于等于 1` }]
		})
	}
	return max ? Math.min(max, num) : num
}

function parseIdList(raw) {
	return String(raw || '')
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean)
		.map(Number)
		.filter((id) => Number.isInteger(id) && id > 0)
}

function isTruthy(value) {
	return ['1', 'true', 'yes'].indexOf(String(value || '').toLowerCase()) >= 0
}

/**
 * 媒体地址规范化：站内相对路径补齐前导斜杠后原样保留，绝对地址（http/https/协议相对/data）直接透传。
 * 封面与章节内联图都走这一个函数，保证前端拿到的地址解析规则完全一致。
 */
function toPublicMediaUrl(value) {
	const raw = String(value === undefined || value === null ? '' : value).trim()
	if (!raw) return ''
	if (/^(?:https?:)?\/\//i.test(raw) || /^data:/i.test(raw)) return raw
	return raw.charAt(0) === '/' ? raw : '/' + raw
}

/** 正文按换行切成非空段落数组，供前端逐段排版；老数据没有 \n 时自然退化成单段。 */
function toParagraphs(body) {
	return String(body === undefined || body === null ? '' : body)
		.split(/\n+/)
		.map((text) => text.trim())
		.filter(Boolean)
}

/**
 * 章节 → 接口结构。
 * heading / body 原样保留（向后兼容），在此之上生成 paragraphs，并把可选的
 * 实拍图、图注、CC 署名、本节要点与关联物种无损透传出去。
 */
function resolveSection(section) {
	const body = String((section && section.body) || '')
	const out = {
		heading: String((section && (section.heading || section.title)) || '').trim(),
		body: body,
		paragraphs: toParagraphs(body)
	}
	if (section && section.title) out.title = String(section.title).trim()
	if (section && section.image) out.image = toPublicMediaUrl(section.image)
	if (section && section.caption) out.caption = String(section.caption)
	if (section && section.author) out.author = String(section.author)
	if (section && section.license) out.license = String(section.license)
	if (section && section.keyPoint) out.keyPoint = String(section.keyPoint)

	const speciesId = Number(section && section.speciesId)
	if (Number.isInteger(speciesId) && speciesId > 0) {
		const species = kb.getSpeciesById(speciesId)
		out.speciesId = speciesId
		// 物种名优先取知识库，库里查不到时才回退静态数据自带的名称
		out.speciesName = (species && species.name) || String((section && section.speciesName) || '')
	}
	return out
}

/** 配图数量：封面算一张，含图章节各算一张，供列表与详情的摘要展示。 */
function countImages(article) {
	const sections = Array.isArray(article.sections) ? article.sections : []
	return (article.coverImage ? 1 : 0) + sections.filter((section) => section && section.image).length
}

/** 科普文章 → 接口结构：列表不带 sections，详情带结构化正文与朗读文本。 */
function resolveArticle(article, withSections) {
	const relatedSpecies = kb.getSummariesByIds(article.relatedIds || [])
	const base = {
		id: article.id,
		slug: article.slug || '',
		title: article.title,
		subtitle: article.subtitle,
		category: article.category,
		readMinutes: article.readMinutes,
		coverImage: toPublicMediaUrl(article.coverImage),
		summary: article.summary,
		imageCount: countImages(article)
	}
	if (!withSections) return Object.assign(base, { relatedSpecies })

	const sections = (article.sections || []).map(resolveSection)
	const parts = [article.title, article.subtitle].concat(
		(article.sections || []).map((section) => section.heading + '。' + section.body)
	)
	return Object.assign(base, {
		sections: sections,
		ttsText: parts.filter(Boolean).join('\n'),
		relatedSpecies: relatedSpecies
	})
}

/* ==================== 信息流卡片与洗牌 ==================== */

function seededRng(seedText) {
	let seed = 2166136261
	const text = String(seedText || '')
	for (let i = 0; i < text.length; i++) {
		seed ^= text.charCodeAt(i)
		seed = Math.imul(seed, 16777619)
	}
	return function next() {
		seed = (seed + 0x6D2B79F5) | 0
		let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

/** 确定性洗牌：同一个 seed 得到同一顺序，不同 seed 顺序不同 */
function shuffleList(list, seedText) {
	const out = list.slice()
	const rnd = seededRng(seedText)
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rnd() * (i + 1))
		const temp = out[i]
		out[i] = out[j]
		out[j] = temp
	}
	return out
}

function videoCard(species) {
	const summary = kb.toSummary(species)
	const images = Array.isArray(species.images) ? species.images : []
	const altImage = images.length > 1 && images[1] && images[1].large
		? '/media/' + images[1].large
		: summary.heroImage
	const desc = summary.summary || (species.funFacts && species.funFacts[0]) || ''
	return {
		feedId: 'vid-' + summary.id,
		cardType: 'video',
		id: summary.id,
		speciesId: summary.id,
		title: summary.name + ' · 生态实录',
		subtitle: desc,
		cover: altImage,
		videoUrl: summary.videoUrl,
		durationText: summary.videoDuration || species.videoDuration || '00:15',
		groupName: summary.groupName,
		habitatZone: summary.habitatZone,
		iucn: summary.iucn,
		viewsText: (((summary.id * 7) % 90 + 10) / 10).toFixed(1) + '万次观看'
	}
}

function biomeVideoCard(biome, index) {
	return {
		feedId: 'vid-biome-' + biome.key,
		cardType: 'video',
		id: 'biome-' + biome.key,
		speciesId: 0,
		biomeKey: biome.key,
		title: biome.name + ' · 全景纪录片',
		subtitle: biome.subtitle || biome.intro || '',
		cover: biome.coverImage,
		videoUrl: biome.videoUrl,
		durationText: biome.durationText || biome.videoDuration || '00:48',
		groupName: biome.badge || '群系纪录',
		viewsText: ((index + 2) * 1.8).toFixed(1) + '万次观看'
	}
}

function biomeCard(biome) {
	const firstMetric = biome.envMetrics && biome.envMetrics[0]
	return {
		feedId: 'biome-' + biome.key,
		cardType: 'biome',
		id: 'biome-' + biome.key,
		key: biome.key,
		biomeKey: biome.key,
		title: biome.name,
		subtitle: biome.subtitle,
		badge: biome.badge,
		cover: biome.coverImage,
		videoUrl: biome.videoUrl,
		durationText: biome.durationText || biome.videoDuration || '00:48',
		speciesCount: biome.speciesCount,
		metricPreview: firstMetric ? firstMetric.value : ''
	}
}

function articleCard(article) {
	return {
		feedId: 'art-' + article.id,
		cardType: 'article',
		id: article.id,
		slug: article.slug || '',
		title: article.title,
		subtitle: article.summary,
		category: article.category,
		cover: article.coverImage,
		readMinutes: article.readMinutes
	}
}

function speciesCard(species) {
	const summary = kb.toSummary(species)
	return Object.assign({}, summary, {
		feedId: 'sp-' + species.id,
		cardType: 'species',
		funFact: (species.funFacts && species.funFacts[0]) || summary.summary || ''
	})
}

/** 精选视频物种：热门物种 + 类群代表 + 其余有专属视频的物种（最多 36 个，全部必须有专属视频） */
function representativeVideoSpecies() {
	const rows = kb.getIndex().rows
	const picked = []
	const seen = new Set()
	const add = (species) => {
		if (!species || seen.has(species.id) || !kb.pickVideo(species)) return
		seen.add(species.id)
		picked.push(species)
	}

	;['宽吻海豚', '蓝鲸', '中华白海豚', '虎鲸', '大白鲨', '绿海龟'].forEach((name) => {
		add(rows.find((species) => species.name === name))
	})

	const groups = Array.from(new Set(rows.map((species) => species.group)))
	for (const group of groups) {
		add(rows.find((species) => species.group === group && kb.pickVideo(species)))
	}

	for (const species of rows) {
		if (picked.length >= 36) break
		add(species)
	}
	return picked.slice(0, 36)
}

/** 按类群交错：先取每个类群第 1 个，再第 2 个，保证同类群不扎堆 */
function interleaveByGroup(rows) {
	const buckets = new Map()
	for (const species of rows) {
		if (!buckets.has(species.group)) buckets.set(species.group, [])
		buckets.get(species.group).push(species)
	}
	const groups = Array.from(buckets.keys())
	const out = []
	let index = 0
	while (true) {
		let added = false
		for (const group of groups) {
			const list = buckets.get(group)
			if (index < list.length) {
				out.push(list[index])
				added = true
			}
		}
		if (!added) break
		index += 1
	}
	return out
}

function buildFeedPool(tab, seed, contentSig) {
	const sig = contentSig || getContentSignature()
	const cacheKey = `${sig}|${tab}|${seed}`
	const hit = feedPoolCache.get(cacheKey)
	if (hit) {
		// 简单 LRU 续期：命中移到队尾
		feedPoolCache.delete(cacheKey)
		feedPoolCache.set(cacheKey, hit)
		return hit
	}

	const rows = kb.getIndex().rows
	const biomesList = kb.listBiomes()
	const publishedArticles = getCachedPublishedArticles().list
	let pool = []

	if (tab === 'video') {
		const biomeVids = shuffleList(biomesList.map(biomeVideoCard), 'bvid:' + seed)
		const spVids = shuffleList(
			interleaveByGroup(rows.filter((species) => kb.pickVideo(species))).map(videoCard),
			'svid:' + seed
		)
		// 群系长纪录片与物种实录交错排布
		const out = []
		let bi = 0
		let si = 0
		while (bi < biomeVids.length || si < spVids.length) {
			if (bi < biomeVids.length) out.push(biomeVids[bi++])
			if (si < spVids.length) out.push(spVids[si++])
			if (si < spVids.length) out.push(spVids[si++])
		}
		pool = out
	} else if (tab === 'biome') {
		// 群系奇观频道：首屏优先展示 5 大生物群系专题卡与群系纪录片，随后展示严格去重的各群系代表物种
		const topBiomeCards = shuffleList(biomesList.map(biomeCard), 'biome-top:' + seed)
		const topBiomeVideos = shuffleList(biomesList.map(biomeVideoCard), 'biome-vid:' + seed)
		const biomeVideoCovers = new Set(topBiomeVideos.map((card) => card.cover))
		const seenSpecies = new Set()
		const repSpecies = []
		for (const biome of biomesList) {
			const speciesPage = kb.listBiomeSpecies(biome.key, { page: 1, pageSize: 10 })
			;(speciesPage.list || []).forEach((summary) => {
				if (!summary || seenSpecies.has(summary.id)) return
				// 同屏去重：已经作为群系纪录片封面出现过的图片不再重复出现在物种卡
				if (biomeVideoCovers.has(summary.heroImage)) return
				const species = kb.getSpeciesById(summary.id)
				if (species) {
					seenSpecies.add(species.id)
					repSpecies.push(speciesCard(species))
				}
			})
		}
		const shuffledSpecies = shuffleList(repSpecies, 'biome-sp:' + seed)
		const head = []
		for (let i = 0; i < topBiomeCards.length; i++) {
			head.push(topBiomeCards[i])
			if (i < topBiomeVideos.length) head.push(topBiomeVideos[i])
		}
		pool = head.concat(shuffledSpecies)
	} else if (tab === 'article') {
		// 科普专栏频道：首屏固定优先展示全部科普专栏长文卡，下方附严格去重的关联物种卡（绝不让重复海豚卡霸占首屏）
		const artCards = shuffleList(publishedArticles.map(articleCard), 'art-top:' + seed)
		const seenSpecies = new Set()
		const relSpecies = []
		for (const article of publishedArticles) {
			kb.getRowsByIds(article.relatedIds || []).forEach((species) => {
				if (!species || seenSpecies.has(species.id)) return
				seenSpecies.add(species.id)
				relSpecies.push(speciesCard(species))
			})
		}
		pool = artCards.concat(shuffleList(relSpecies, 'art-sp:' + seed))
	} else if (tab === 'local') {
		// 闽海生灵频道：每个福建本土物种只出现 1 次（有专属视频的优先间隔穿插视频卡，绝不把同物种的 vid 与 sp 同时塞进流中）
		const localRows = shuffleList(rows.filter((item) => item.local), 'local:' + seed)
		const withVideo = []
		const onlySpecies = []
		for (const species of localRows) {
			if (kb.pickVideo(species)) withVideo.push(videoCard(species))
			else onlySpecies.push(speciesCard(species))
		}
		const out = []
		let vi = 0
		let si = 0
		while (vi < withVideo.length || si < onlySpecies.length) {
			if (vi < withVideo.length) out.push(withVideo[vi++])
			for (let k = 0; k < 3 && si < onlySpecies.length; k++) {
				out.push(onlySpecies[si++])
			}
		}
		pool = out
	} else {
		// all（综合推荐）：将已入选视频卡的物种从普通物种卡前排剔除，彻底杜绝同一物种的视频卡与图文卡在同屏撞车！
		const repVideos = representativeVideoSpecies()
		const videoSpeciesIds = new Set(repVideos.map((s) => s.id))
		const videos = shuffleList(
			biomesList.map(biomeVideoCard).concat(repVideos.map(videoCard)),
			'video:' + seed
		)
		const features = shuffleList(
			biomesList.map(biomeCard).concat(publishedArticles.map(articleCard)),
			'feature:' + seed
		)
		const nonVideoSpeciesCards = shuffleList(
			rows.filter((s) => !videoSpeciesIds.has(s.id)).map(speciesCard),
			'species-main:' + seed
		)
		const tailSpeciesCards = shuffleList(
			rows.filter((s) => videoSpeciesIds.has(s.id)).map(speciesCard),
			'species-tail:' + seed
		)
		const speciesCards = nonVideoSpeciesCards.concat(tailSpeciesCards)

		let videoIndex = 0
		let featureIndex = 0
		let speciesIndex = 0
		const maxBlocks = Math.max(
			videos.length,
			features.length,
			Math.ceil(speciesCards.length / 2)
		)

		for (let block = 0; block < maxBlocks; block++) {
			if (videoIndex < videos.length) pool.push(videos[videoIndex++])
			if (featureIndex < features.length) pool.push(features[featureIndex++])
			if (speciesIndex < speciesCards.length) pool.push(speciesCards[speciesIndex++])
			if (speciesIndex < speciesCards.length) pool.push(speciesCards[speciesIndex++])
		}
	}

	if (feedPoolCache.size >= FEED_POOL_CACHE_MAX) {
		const oldestKey = feedPoolCache.keys().next().value
		if (oldestKey !== undefined) feedPoolCache.delete(oldestKey)
	}
	feedPoolCache.set(cacheKey, pool)
	return pool
}

function paginateFeed(pool, page, pageSize) {
	const offset = (page - 1) * pageSize
	return {
		list: pool.slice(offset, offset + pageSize),
		total: pool.length,
		page: page,
		pageSize: pageSize,
		hasMore: offset + pageSize < pool.length
	}
}

async function groups(req, res) {
	const sig = syncKbCache()
	const etag = makeWeakEtag('groups', sig)
	sendOkCached(req, res, () => kb.groupSummary(), { etag, cacheControl: PUBLIC_CACHE_CONTROL })
}

async function home(req, res) {
	const contentSig = getContentSignature()
	const cacheKey = `${contentSig}|${todayLocalKey()}`
	const etag = makeWeakEtag('home', cacheKey)
	sendOkCached(
		req,
		res,
		() => {
			if (cachedHomeState.key === cacheKey && cachedHomeState.data) {
				return cachedHomeState.data
			}
			const data = kb.homeData()
			data.articles = getCachedPublishedArticles().list
				.slice(0, 4)
				.map((article) => resolveArticle(article, false))
			data.biomes = kb.listBiomes()
			cachedHomeState = { key: cacheKey, data, etag }
			return data
		},
		{ etag, cacheControl: PUBLIC_CACHE_CONTROL }
	)
}

async function biomes(req, res) {
	const sig = syncKbCache()
	const etag = makeWeakEtag('biomes', sig)
	sendOkCached(req, res, () => ({ list: kb.listBiomes() }), { etag, cacheControl: PUBLIC_CACHE_CONTROL })
}

async function biomeDetail(req, res, ctx) {
	syncKbCache()
	const key = String(ctx.params.key || '')
	const biome = kb.getBiome(key)
	if (!biome) {
		throw new HttpError(CODES.USER_NOT_FOUND, '未找到该生物群系', 404)
	}

	const params = ctx.url.searchParams
	const speciesPage = kb.listBiomeSpecies(key, {
		page: params.get('page'),
		pageSize: params.get('pageSize') || 12,
		group: params.get('group') || '',
		iucn: params.get('iucn') || '',
		keyword: params.get('keyword') || ''
	})

	const articleIds = kb.BIOME_ARTICLE_IDS[key] || []
	const articles = db.getPublishedArticlesByIds(articleIds)
		.map((article) => resolveArticle(article, false))

	sendOk(res, Object.assign({}, biome, {
		articles: articles,
		speciesList: speciesPage.list,
		total: speciesPage.total,
		page: speciesPage.page,
		pageSize: speciesPage.pageSize,
		hasMore: speciesPage.hasMore
	}))
}

/** GET /api/species/feed：Bilibili 式混合内容信息流（带 LRU 洗牌池与 ETag/304 协商缓存） */
async function feed(req, res, ctx) {
	const params = ctx.url.searchParams
	const tab = String(params.get('tab') || 'all').trim()
	if (['all', 'video', 'biome', 'article', 'local'].indexOf(tab) < 0) {
		throw new HttpError(CODES.PARAM, '未知的频道：' + tab, 400)
	}
	const page = Math.max(1, Number(params.get('page')) || 1)
	const pageSize = Math.min(30, Math.max(1, Number(params.get('pageSize')) || 12))
	const seed = String(params.get('seed') || 'default')

	const contentSig = getContentSignature()
	const etag = makeWeakEtag('feed', `${contentSig}|${tab}|${seed}|${page}|${pageSize}`)
	sendOkCached(
		req,
		res,
		() => {
			const pool = buildFeedPool(tab, seed, contentSig)
			return paginateFeed(pool, page, pageSize)
		},
		{ etag, cacheControl: PUBLIC_CACHE_CONTROL }
	)
}

async function articles(req, res) {
	syncKbCache()
	sendOk(res, {
		list: db.listPublishedArticles().map((article) => resolveArticle(article, false))
	})
}

async function articleDetail(req, res, ctx) {
	syncKbCache()
	const raw = String(ctx.params.id || '')
	if (!/^\d+$/.test(raw)) {
		throw new HttpError(CODES.USER_NOT_FOUND, '未找到该文章', 404)
	}
	const article = db.getPublishedArticleById(Number(raw))
	if (!article) {
		throw new HttpError(CODES.USER_NOT_FOUND, '未找到该文章', 404)
	}
	sendOk(res, resolveArticle(article, true))
}

async function list(req, res, ctx) {
	syncKbCache()
	const params = ctx.url.searchParams
	const ids = parseIdList(params.get('ids'))

	// ids 用于收藏列表批量取卡片：按传入顺序返回，不分页
	if (ids.length) {
		const rows = kb.getSummariesByIds(Array.from(new Set(ids)))
		sendOk(res, {
			list: rows,
			total: rows.length,
			page: 1,
			pageSize: rows.length,
			hasMore: false
		})
		return
	}

	const page = parsePositiveIntParam(params.get('page'), 'page', 1)
	const pageSize = parsePositiveIntParam(params.get('pageSize'), 'pageSize', 10, 50)
	const offset = (page - 1) * pageSize
	const keyword = params.get('keyword') || ''
	const group = params.get('group') || ''
	const local = isTruthy(params.get('local'))
	const iucn = params.get('iucn') || ''
	const zone = String(params.get('zone') || '').trim()

	if (zone && !kb.ZONE_MAP[zone]) {
		throw new HttpError(CODES.PARAM, '未知的生境分区：' + zone, 400)
	}

	const result = kb.querySpecies({
		zone: zone,
		keyword: keyword,
		group: group,
		local: local,
		iucn: iucn,
		limit: pageSize,
		offset: offset
	})

	sendOk(res, {
		list: result.list,
		total: result.total,
		unfilteredTotal: result.unfilteredTotal,
		page: page,
		pageSize: pageSize,
		hasMore: offset + result.list.length < result.total
	})
}

async function detail(req, res, ctx) {
	syncKbCache()
	const raw = String(ctx.params.id || '')
	if (!/^\d+$/.test(raw)) {
		throw new HttpError(CODES.USER_NOT_FOUND, '未找到该物种', 404)
	}
	const species = kb.getSpeciesById(Number(raw))
	if (!species) {
		throw new HttpError(CODES.USER_NOT_FOUND, '未找到该物种', 404)
	}
	sendOk(res, kb.toDetail(species))
}

module.exports = {
	groups,
	home,
	biomes,
	biomeDetail,
	feed,
	articles,
	articleDetail,
	list,
	detail
}
