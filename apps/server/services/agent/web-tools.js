/**
 * v4.0 AI Agent 外部联网检索与防 SSRF 网页摘要工具（零第三方依赖）。
 *
 * 安全红线（OWASP LLM / Agentic Top 10 2026）：
 * 1. 防 SSRF：仅允许 https:// 且默认 443 端口；DNS 解析后校验所有 IPv4/IPv6 地址，
 *    严格拦截环回、私网、云元数据 (169.254.169.254)、CGNAT、多播与 IPv4 映射 IPv6；
 *    禁止盲目跟随重定向（最多手动校验 2 跳，每跳重新检验 DNS/IP）。
 * 2. 防资源耗尽：强制超时与 512 KB 响应字节上限流式截断。
 * 3. 防间接 Prompt 注入：所有外部联网片段均经 wrapUntrustedWebData() 明确隔离包裹。
 * 4. 诚实降级：免 Key 模式优先走中文维基百科 + GBIF 权威开放 API；若配置了
 *    BOCHA_API_KEY 或 TAVILY_API_KEY 自动升级为商业联网搜索；上游不可达时明确返回 degraded。
 */
const dns = require('node:dns').promises
const { publicUrl, publicRequest, resolvePublic, isPrivateIp, PublicUrlError } = require('../../core/public-request')
const config = require('../../config')
const { createTtlCache } = require('../../core/ttl-cache')
const { logError } = require('../../core/http')

const USER_AGENT = 'OceanLensAgent/4.0 (+https://github.com/milechazi/oceanlens)'
const MAX_FETCH_BYTES = 512 * 1024
const SEARCH_CACHE_TTL_MS = 10 * 60 * 1000
const PAGE_CACHE_TTL_MS = 15 * 60 * 1000

const searchCache = createTtlCache({ maxEntries: 160 })
const pageCache = createTtlCache({ maxEntries: 80 })

function validatePublicHttpsUrlSyntax(rawUrl) {
	try {
		return { ok: true, ...publicUrl(rawUrl) }
	} catch (error) {
		return { ok: false, reason: error.message }
	}
}

async function validateSafePublicUrl(rawUrl, lookupFn = dns.lookup) {
	const syntax = validatePublicHttpsUrlSyntax(rawUrl)
	if (!syntax.ok) return syntax
	try {
		await resolvePublic(syntax.domain, lookupFn)
		return syntax
	} catch (error) {
		return { ok: false, reason: error.message }
	}
}

function stripHtmlTags(rawHtml) {
	return String(rawHtml || '')
		.replace(/<!--[\s\S]*?-->/g, ' ')
		.replace(/<(script|style|noscript|svg|iframe)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<\/(p|div|h[1-6]|li|tr|br|section|article)>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&nbsp;/gi, ' ')
		.replace(/&amp;/gi, '&')
		.replace(/&lt;/gi, '<')
		.replace(/&gt;/gi, '>')
		.replace(/&quot;/gi, '"')
		.replace(/&#39;/gi, "'")
		.replace(/[ \t]+\n/g, '\n')
		.replace(/\n{3,}/g, '\n\n')
		.replace(/[ \t]{2,}/g, ' ')
		.trim()
}

function extractHtmlTitle(rawHtml) {
	const m = String(rawHtml || '').match(/<title[^>]*>([\s\S]*?)<\/title>/i)
	return m ? stripHtmlTags(m[1]).slice(0, 120) : ''
}

function wrapUntrustedWebData(sourceLabel, content) {
	const safeSource = String(sourceLabel || 'external').replace(/[<>"]/g, '')
	const body = String(content || '').trim()
	return `<untrusted_web_data source="${safeSource}">\n${body}\n</untrusted_web_data>`
}

/** 带最大字节数截断的流式读取，防止超大网页打爆内存 */
async function readLimitedText(res, maxBytes = MAX_FETCH_BYTES) {
	if (!res.body || typeof res.body.getReader !== 'function') {
		const txt = await res.text()
		return txt.slice(0, maxBytes)
	}
	const reader = res.body.getReader()
	const chunks = []
	let total = 0
	try {
		while (true) {
			const { done, value } = await reader.read()
			if (done) break
			if (!value) continue
			const remain = maxBytes - total
			if (value.byteLength >= remain) {
				chunks.push(Buffer.from(value.buffer, value.byteOffset, remain))
				total += remain
				break
			}
			chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
			total += value.byteLength
		}
	} finally {
		try { await reader.cancel() } catch (e) {}
	}
	return Buffer.concat(chunks).toString('utf8')
}

async function fetchJsonSafe(url, opts = {}, timeoutMs = 6500, signal) {
	const tSig = AbortSignal.timeout(timeoutMs)
	const merged = signal ? AbortSignal.any([signal, tSig]) : tSig
	const { response: res } = await publicRequest(url, {
		...opts,
		headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...opts.headers },
		signal: merged
	})
	if (!res.ok) {
		await res.body?.cancel()
		throw new Error(`HTTP ${res.status}`)
	}
	return res.json()
}

/* ==================== 商业搜索源（配置 Key 时自动优先启用） ==================== */

async function searchBocha(query, limit, timeoutMs, signal) {
	const json = await fetchJsonSafe('https://api.bochaai.com/v1/web-search', {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: 'Bearer ' + config.BOCHA_API_KEY
		},
		body: JSON.stringify({ query, summary: true, count: limit })
	}, timeoutMs, signal)
	const pages = (json && json.data && json.data.webPages && json.data.webPages.value) || []
	return pages.slice(0, limit).map((item) => {
		const syn = validatePublicHttpsUrlSyntax(item.url)
		if (!syn.ok) return null
		return {
			title: String(item.name || '').trim().slice(0, 100),
			snippet: String(item.summary || item.snippet || '').trim().slice(0, 260),
			url: syn.url.href,
			domain: syn.domain,
			source: '博查联网搜索'
		}
	}).filter(Boolean)
}

async function searchTavily(query, limit, timeoutMs, signal) {
	const json = await fetchJsonSafe('https://api.tavily.com/search', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			api_key: config.TAVILY_API_KEY,
			query,
			max_results: limit,
			search_depth: 'basic',
			include_answer: false
		})
	}, timeoutMs, signal)
	const list = (json && Array.isArray(json.results)) ? json.results : []
	return list.slice(0, limit).map((item) => {
		const syn = validatePublicHttpsUrlSyntax(item.url)
		if (!syn.ok) return null
		return {
			title: String(item.title || '').trim().slice(0, 100),
			snippet: String(item.content || '').trim().slice(0, 260),
			url: syn.url.href,
			domain: syn.domain,
			source: 'Tavily 联网搜索'
		}
	}).filter(Boolean)
}

/* ==================== 免 Key 权威公开检索源（百度百科 OpenAPI + iNaturalist + GBIF + 中文维基） ==================== */

/** 从长查询中提炼 1–2 个精确百科词条候选（如 “蓝眼泪（夜光藻）” -> ["夜光藻", "蓝眼泪"]） */
function extractEncyclopediaTerms(rawQuery) {
	const text = String(rawQuery || '').trim()
	if (!text) return []
	const out = []
	const pushTerm = (t) => {
		const clean = String(t || '')
			.replace(/[（）()《》【】「」"'`]/g, '')
			.replace(/(是什么|为什么|怎么|有哪些|的资料|权威资料|百科|外部链接|最新|科普|介绍)$/g, '')
			.trim()
		if (clean.length >= 2 && clean.length <= 24 && !out.includes(clean)) {
			out.push(clean)
		}
	}
	const parenMatches = text.match(/[（(]([^（）()]{2,20})[）)]/g) || []
	for (const m of parenMatches) pushTerm(m.slice(1, -1))
	const pieces = text.replace(/[（(][^（）()]*[）)]/g, ' ').split(/[\s、,，；;与和及/]+/)
	for (const p of pieces) pushTerm(p)
	if (!out.length) pushTerm(text.slice(0, 24))
	return out.slice(0, 2)
}

async function searchBaiduBaike(query, limit, timeoutMs, signal) {
	const terms = extractEncyclopediaTerms(query)
	if (!terms.length) return []
	const settled = await Promise.allSettled(terms.map(async (term) => {
		const url = 'https://baike.baidu.com/api/openapi/BaikeLemmaCardApi?scope=103&format=json&appid=379020&bk_key=' +
			encodeURIComponent(term)
		const json = await fetchJsonSafe(url, {}, Math.min(3500, timeoutMs), signal)
		if (!json || !json.title || (!json.abstract && !json.desc)) return null
		const title = String(json.title).trim().slice(0, 80)
		const snippet = String(json.abstract || json.desc || '').replace(/\s+/g, ' ').trim().slice(0, 240)
		const safeUrl = 'https://baike.baidu.com/item/' + encodeURIComponent(title)
		return {
			title: json.desc ? `${title}（${String(json.desc).slice(0, 24)}）` : title,
			snippet,
			url: safeUrl,
			domain: 'baike.baidu.com',
			source: '百度百科'
		}
	}))
	if (settled.every(item => item.status === 'rejected')) throw new Error('百度百科请求失败')
	const out = []
	const seen = new Set()
	for (const r of settled) {
		if (r.status === 'fulfilled' && r.value && !seen.has(r.value.url)) {
			seen.add(r.value.url)
			out.push(r.value)
			if (out.length >= limit) break
		}
	}
	return out
}

async function searchInaturalist(query, limit, timeoutMs, signal) {
	const terms = extractEncyclopediaTerms(query)
	const key = terms[0] || String(query || '').trim().slice(0, 40)
	if (!key) return []
	const url = 'https://api.inaturalist.org/v1/taxa/autocomplete?locale=zh-CN&per_page=' +
		encodeURIComponent(Math.min(4, limit)) + '&q=' + encodeURIComponent(key)
	const json = await fetchJsonSafe(url, {}, Math.min(4500, timeoutMs), signal)
	const list = (json && Array.isArray(json.results)) ? json.results : []
	const out = []
	for (const item of list) {
		const id = Number(item && item.id)
		const sci = String((item && item.name) || '').trim()
		if (!id || !sci) continue
		const zh = String(item.preferred_common_name || '').trim()
		const obs = Number(item.observations_count) || 0
		const rank = item.rank ? `[${item.rank}]` : ''
		out.push({
			title: zh ? `${zh} · ${sci}` : `${sci} ${rank}`.trim(),
			snippet: `iNaturalist 全球自然观察档案（分类阶元：${item.rank || 'taxon'}，全球记录 ${obs} 条）`,
			url: `https://www.inaturalist.org/taxa/${id}`,
			domain: 'www.inaturalist.org',
			source: 'iNaturalist 物种档案'
		})
		if (out.length >= limit) break
	}
	return out
}

async function searchZhWikipedia(query, limit, timeoutMs, signal) {
	const terms = extractEncyclopediaTerms(query)
	const q = terms[0] || query
	const url = 'https://zh.wikipedia.org/w/api.php?action=query&list=search&format=json&utf8=1&srlimit=' +
		encodeURIComponent(limit) + '&srsearch=' + encodeURIComponent(q)
	const json = await fetchJsonSafe(url, {}, Math.min(2500, timeoutMs), signal)
	const list = (json && json.query && Array.isArray(json.query.search)) ? json.query.search : []
	return list.slice(0, limit).map((item) => {
		const title = String(item.title || '').trim()
		if (!title) return null
		return {
			title,
			snippet: stripHtmlTags(item.snippet || '').slice(0, 240),
			url: 'https://zh.wikipedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_')),
			domain: 'zh.wikipedia.org',
			source: '中文维基百科'
		}
	}).filter(Boolean)
}

async function searchGbif(query, limit, timeoutMs, signal) {
	const terms = extractEncyclopediaTerms(query)
	const q = terms[0] || query
	const url = 'https://api.gbif.org/v1/species/search?limit=' + encodeURIComponent(limit) + '&q=' + encodeURIComponent(q)
	const json = await fetchJsonSafe(url, {}, timeoutMs, signal)
	const list = (json && Array.isArray(json.results)) ? json.results : []
	const out = []
	const seen = new Set()
	for (const item of list) {
		const key = Number(item.nubKey || item.key)
		const sci = String(item.scientificName || item.canonicalName || '').trim()
		if (!key || !sci || seen.has(key)) continue
		seen.add(key)
		const rank = item.rank ? `[${item.rank}]` : ''
		const taxon = [item.kingdom, item.phylum, item.class, item.order, item.family].filter(Boolean).join(' › ')
		out.push({
			title: `${sci} ${rank}`.trim(),
			snippet: taxon ? `GBIF 国际分类阶元：${taxon}${item.taxonomicStatus ? '（' + item.taxonomicStatus + '）' : ''}` : 'GBIF 全球生物多样性物种档案',
			url: `https://www.gbif.org/species/${key}`,
			domain: 'www.gbif.org',
			source: 'GBIF 生物多样性库'
		})
		if (out.length >= limit) break
	}
	return out
}

async function searchDuckDuckGoInstant(query, timeoutMs, signal) {
	const url = 'https://api.duckduckgo.com/?format=json&no_html=1&skip_disambig=1&q=' + encodeURIComponent(query)
	const json = await fetchJsonSafe(url, {}, timeoutMs, signal)
	const out = []
	if (json && json.AbstractText && json.AbstractURL) {
		const syn = validatePublicHttpsUrlSyntax(json.AbstractURL)
		if (syn.ok) {
			out.push({
				title: String(json.Heading || query).trim().slice(0, 100),
				snippet: String(json.AbstractText).trim().slice(0, 240),
				url: syn.url.href,
				domain: syn.domain,
				source: String(json.AbstractSource || '公开百科')
			})
		}
	}
	return out
}

/**
 * 统一受控联网检索入口（支持商业 Key 优先升级 + 免 Key 公开权威源并发聚合 + 10 分钟 LRU 缓存）。
 */
async function webSearch(rawQuery, { limit = 4, signal } = {}) {
	if (!config.AGENT_WEB_SEARCH_ENABLED) {
		return {
			ok: false,
			provider: 'disabled',
			cached: false,
			degraded: true,
			reason: '服务端已通过 AGENT_WEB_SEARCH_ENABLED 关闭外部联网搜索',
			results: []
		}
	}
	const query = String(rawQuery || '').trim().slice(0, 120)
	if (!query) {
		return { ok: false, provider: 'none', cached: false, degraded: true, reason: '检索关键词不能为空', results: [] }
	}
	const safeLimit = Math.min(6, Math.max(1, Number(limit) || 4))
	const timeoutMs = Math.min(config.AGENT_TOOL_TIMEOUT_MS || 8000, 7500)
	const cacheKey = `ws:${safeLimit}:${query.toLowerCase()}`

	const { value, cacheHit } = await searchCache.getOrFetch(cacheKey, SEARCH_CACHE_TTL_MS, async () => {
		let commercialFailure = ''
		// 1. 若配置了商业中文/全球搜索 Key，优先调用
		if (config.BOCHA_API_KEY) {
			try {
				const rows = await searchBocha(query, safeLimit, timeoutMs, signal)
				if (rows.length) {
					return { ok: true, provider: 'bocha', degraded: false, reason: '', results: rows }
				}
			} catch {
				commercialFailure = '商业搜索请求失败，'
				logError('[agent/web] Bocha search failed')
			}
		}
		if (config.TAVILY_API_KEY) {
			try {
				const rows = await searchTavily(query, safeLimit, timeoutMs, signal)
				if (rows.length) {
					return { ok: true, provider: 'tavily', degraded: Boolean(commercialFailure), reason: commercialFailure && commercialFailure + '已切换至 Tavily', results: rows }
				}
			} catch {
				commercialFailure = '商业搜索请求失败，'
				logError('[agent/web] Tavily search failed')
			}
		}

		// 2. 免 Key 权威公开检索源并发查询（国内直连：百度百科 + iNaturalist + GBIF；海外加速：中文维基）
		const tasks = [
			searchBaiduBaike(query, Math.min(2, safeLimit), timeoutMs, signal),
			searchInaturalist(query, Math.min(2, safeLimit), timeoutMs, signal),
			searchGbif(query, 2, Math.min(4500, timeoutMs), signal),
			searchZhWikipedia(query, Math.min(2, safeLimit), timeoutMs, signal)
		]
		if (/[A-Za-z]{3,}/.test(query)) {
			tasks.push(searchDuckDuckGoInstant(query, Math.min(3500, timeoutMs), signal))
		}
		const settled = await Promise.allSettled(tasks)
		const merged = []
		const seenUrls = new Set()
		let anySucceeded = false
		for (const item of settled) {
			if (item.status === 'fulfilled') {
				anySucceeded = true
				for (const row of item.value || []) {
					if (!row || !row.url || seenUrls.has(row.url)) continue
					seenUrls.add(row.url)
					merged.push(row)
					if (merged.length >= safeLimit) break
				}
			}
		}
		if (!merged.length) {
			return {
				ok: anySucceeded,
				provider: 'public-open-science',
				degraded: Boolean(commercialFailure) || !anySucceeded,
				reason: commercialFailure + (anySucceeded
					? '公开百科与生物库未检出精确匹配条目'
					: '外部公开检索源网络受限或超时，已安全降级为本地知识库回答'),
				results: []
			}
		}
		return {
			ok: true,
			provider: 'public-open-science',
			degraded: Boolean(commercialFailure),
			reason: commercialFailure && commercialFailure + '已切换至公开检索源',
			results: merged
		}
	}, { shouldCache: (v) => Boolean(v && v.ok && !v.degraded) })

	return Object.assign({}, value, { cached: Boolean(cacheHit) })
}

/**
 * 防 SSRF 外部网页正文摘要提取（仅 HTTPS 443，逐跳校验 DNS/IP，流式限制 512 KB）。
 */
async function fetchWebpageSummary(rawUrl, { signal, lookupFn = dns.lookup } = {}) {
	if (!config.AGENT_WEB_SEARCH_ENABLED) {
		return { ok: false, degraded: true, reason: '外部联网功能已关闭', title: '', url: '', domain: '', summary: '' }
	}
	const initialCheck = validatePublicHttpsUrlSyntax(rawUrl)
	if (!initialCheck.ok) {
		return { ok: false, degraded: true, reason: initialCheck.reason, title: '', url: '', domain: '', summary: '' }
	}

	const cacheKey = `page:${initialCheck.url.href}`
	const { value, cacheHit } = await pageCache.getOrFetch(cacheKey, PAGE_CACHE_TTL_MS, async () => {
		let currentUrl = initialCheck.url.href
		let currentDomain = initialCheck.domain
		const timeoutMs = Math.min(config.AGENT_TOOL_TIMEOUT_MS || 7000, 6500)

		try {
			const timeout = AbortSignal.timeout(timeoutMs)
			const { response: res, target } = await publicRequest(currentUrl, {
				method: 'GET',
				headers: {
					'User-Agent': USER_AGENT,
					Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5'
				},
				signal: signal ? AbortSignal.any([signal, timeout]) : timeout
			}, { lookup: lookupFn, allowCrossOrigin: true })
			currentUrl = target.url.href
			currentDomain = target.domain

			if (!res.ok) {
				await res.body?.cancel()
				return {
					ok: false,
					degraded: true,
					reason: `外部网页返回 HTTP ${res.status}`,
					title: '',
					url: currentUrl,
					domain: currentDomain,
					summary: ''
				}
			}

			const ct = String(res.headers.get('content-type') || '').toLowerCase()
			if (ct && !/text\/html|text\/plain|application\/xhtml|application\/json/.test(ct)) {
				await res.body?.cancel()
				return {
					ok: false,
					degraded: true,
					reason: '目标链接为非文本资源，暂不支持抓取正文',
					title: '',
					url: currentUrl,
					domain: currentDomain,
					summary: ''
				}
			}

			const raw = await readLimitedText(res, MAX_FETCH_BYTES)
			const title = extractHtmlTitle(raw) || currentDomain
			const summary = stripHtmlTags(raw).slice(0, 2200)
			if (!summary) {
				return {
					ok: false,
					degraded: true,
					reason: '网页正文为空或需要客户端脚本渲染',
					title,
					url: currentUrl,
					domain: currentDomain,
					summary: ''
				}
			}
			return {
				ok: true,
				degraded: false,
				reason: '',
				title,
				url: currentUrl,
				domain: currentDomain,
				summary
			}
		} catch (err) {
			const cause = err instanceof PublicUrlError ? err : err.cause
			return {
				ok: false,
				degraded: true,
				reason: cause instanceof PublicUrlError ? cause.message : '读取外部网页超时或网络受限',
				title: '',
				url: currentUrl,
				domain: currentDomain,
				summary: ''
			}
		}
	}, { shouldCache: (v) => Boolean(v && v.ok && !v.degraded) })

	return Object.assign({}, value, { cached: Boolean(cacheHit) })
}

module.exports = {
	isPrivateIp,
	validatePublicHttpsUrlSyntax,
	validateSafePublicUrl,
	stripHtmlTags,
	wrapUntrustedWebData,
	webSearch,
	fetchWebpageSummary
}
