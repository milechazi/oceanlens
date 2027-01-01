const crypto = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const config = require('../config')
const { CODES, HttpError } = require('../core/errors')
const { logInfo } = require('../core/http')
const { publicUrl, publicRequest } = require('../core/public-request')

const USER_AGENT = 'cxk-ocean-chat/1.0'
const KNOWLEDGE_RULE = '以下为本应用海洋生物知识库的权威词条，请优先依据这些资料准确回答，不要编造与资料矛盾的数字。'
const LEGACY_SYSTEM_PROMPT = '你是「海洋生物知识助手」，用简洁友好的中文回答海洋生物相关问题。'
const DEFAULT_SYSTEM_PROMPT = '你是「观海识物」的海洋与滨海生态知识助手，精通从海岸潮间带（藤壶、寄居蟹、贝类、红树林）、滨海湿地飞鸟（海鸥、白鹭、黑脸琵鹭）、珊瑚礁群落到远洋深海的各类生物科普，用准确、生动、友好的中文回答问题。'
const ANTHROPIC_VERSION = '2023-06-01'
const PROVIDER_TIMEOUT = 30000

/** 优先用 .env 里自定义的提示词；旧版默认提示词视为未配置，升级为「观海识物」人格。 */
function resolveSystemPrompt(customPrompt) {
	const custom = String(customPrompt || '').trim()
	if (custom) return custom
	const fromEnv = String(process.env.LLM_SYSTEM_PROMPT || '').trim()
	if (!fromEnv || fromEnv === LEGACY_SYSTEM_PROMPT) return DEFAULT_SYSTEM_PROMPT
	return fromEnv
}

function buildSystemPrompt({ customPrompt, knowledge } = {}) {
	const base = resolveSystemPrompt(customPrompt)
	if (!knowledge) return base
	return base + '\n\n' + KNOWLEDGE_RULE + '\n\n' + knowledge
}

function catalog() {
	return { default: config.LLM_MODEL, models: config.LLM_MODELS.slice() }
}

function isModelAllowed(model) {
	return config.LLM_MODELS.indexOf(String(model || '')) >= 0
}

/**
 * 网关要求每个会话带 x-opencode-session（缺失会 400 MissingSessionID）。
 * 用会话种子的短哈希：登录用户传用户 id，游客传 guest:IP，
 * 同一会话稳定，又不把内部 id 暴露给上游。
 */
function sessionId(seed) {
	const digest = crypto.createHash('sha256').update(String(seed)).digest('hex')
	return 'ses_' + digest.slice(0, 24)
}

function endpoint() {
	return config.LLM_BASE_URL.replace(/\/+$/, '') + '/chat/completions'
}

function abortError() {
	const error = new Error('aborted by client')
	error.code = 'CLIENT_ABORT'
	return error
}

function mapFetchError(timeoutSignal, clientSignal) {
	if (timeoutSignal && timeoutSignal.aborted) {
		return new HttpError(CODES.UPSTREAM_TIMEOUT, 'AI 服务响应超时，请稍后再试', 504)
	}
	if (clientSignal && clientSignal.aborted) return abortError()
	return new HttpError(
		CODES.UPSTREAM,
		'AI 服务请求失败：网络异常或目标地址受限',
		502
	)
}

/** 统一发起上游请求，返回 { status, ok, text }；超时/断开映射成既有错误码。 */
async function requestText(url, options, timeoutMs, signal) {
	const timeoutSignal = AbortSignal.timeout(timeoutMs || PROVIDER_TIMEOUT)
	const merged = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
	try {
		const { response: res } = await publicRequest(url, { ...options, signal: merged }, { webOnly: false })
		const text = await res.text()
		signal?.throwIfAborted()
		return { ok: res.ok, status: res.status, text: text }
	} catch {
		throw mapFetchError(timeoutSignal, signal)
	}
}

/* ==================== 自动重试与热备 ==================== */

const RETRY_STATUS = new Set([429, 502, 503, 504])
const RETRY_DELAYS = [450, 950]

function safeHost(rawUrl) {
	try {
		return new URL(String(rawUrl || '')).host
	} catch (error) {
		return ''
	}
}

function attachTelemetry(error, info) {
	if (error && typeof error === 'object' && !error.telemetry) {
		error.telemetry = info
	}
	return error
}

function emptyUsage() {
	return { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
}

function extractUsage(protocol, json) {
	if (!json || typeof json !== 'object') return null
	if (protocol === 'anthropic') {
		const raw = (json.message && json.message.usage) || json.usage
		if (!raw || typeof raw !== 'object') return null
		const promptTokens = Number(raw.input_tokens) || 0
		const completionTokens = Number(raw.output_tokens) || 0
		if (!promptTokens && !completionTokens) return null
		return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens }
	}
	const raw = json.usage
	if (!raw || typeof raw !== 'object') return null
	const promptTokens = Number(raw.prompt_tokens ?? raw.input_tokens) || 0
	const completionTokens = Number(raw.completion_tokens ?? raw.output_tokens) || 0
	const totalTokens = Number(raw.total_tokens) || (promptTokens + completionTokens)
	if (!promptTokens && !completionTokens && !totalTokens) return null
	return { promptTokens, completionTokens, totalTokens }
}

function mergeUsage(acc, inc) {
	if (!inc) return acc
	const promptTokens = Math.max(acc.promptTokens, inc.promptTokens || 0)
	const completionTokens = Math.max(acc.completionTokens, inc.completionTokens || 0)
	const totalTokens = Math.max(acc.totalTokens, inc.totalTokens || 0, promptTokens + completionTokens)
	return { promptTokens, completionTokens, totalTokens }
}

function isFallbackConfigured() {
	return !!(config.LLM_FALLBACK_BASE_URL && config.LLM_FALLBACK_API_KEY)
}

/**
 * 内置通道单次输出额度下限：思考型模型（如 deepseek-v4.1-flash）的推理内容与正文
 * 共用同一份额度，客户端旧版默认档位（400/800）会把额度全耗在思考上，导致正文为空。
 * 仅内置主备通道保底；用户自带 Key（customProvider）仍按传入值，不受影响。
 */
const BUILTIN_MIN_MAX_TOKENS = 4096

/** 单次输出额度上限：HTTP 与 WebSocket 路由统一引用，对应客户端最高档 24000。 */
const MAX_TOKENS_LIMIT = 24000

function builtinMaxTokens(clientValue) {
	return Math.max(Number(clientValue) || 0, config.LLM_MAX_TOKENS, BUILTIN_MIN_MAX_TOKENS)
}

/* ==================== 主网关熔断器 ==================== */

const CIRCUIT_FAILURE_THRESHOLD = 2
const CIRCUIT_OPEN_MS = 60 * 1000
let consecutivePrimaryFailures = 0
let primaryCircuitOpenUntil = 0

function isPrimaryCircuitOpen() {
	return Date.now() < primaryCircuitOpenUntil
}

function recordPrimarySuccess() {
	if (consecutivePrimaryFailures > 0 || primaryCircuitOpenUntil > 0) {
		logInfo('[llm] primary gateway recovered, circuit closed')
	}
	consecutivePrimaryFailures = 0
	primaryCircuitOpenUntil = 0
}

function recordPrimaryFailure() {
	consecutivePrimaryFailures += 1
	if (
		isFallbackConfigured() &&
		consecutivePrimaryFailures >= CIRCUIT_FAILURE_THRESHOLD &&
		!isPrimaryCircuitOpen()
	) {
		primaryCircuitOpenUntil = Date.now() + CIRCUIT_OPEN_MS
		logInfo(
			'[llm] primary circuit opened for 60s after ' + consecutivePrimaryFailures + ' failures'
		)
	}
}

function isClientAbort(error, signal) {
	if (error && error.code === 'CLIENT_ABORT') return true
	return !!(signal && signal.aborted)
}

/** 网络类失败（连接重置/超时/fetch failed）才重试；4xx 参数错误不重试 */
function isRetryableNetworkError(error) {
	if (!error) return false
	if (error.code === 'CLIENT_ABORT') return false
	if (error.code === CODES.UPSTREAM || error.code === CODES.UPSTREAM_TIMEOUT) return true
	const message = String(error.message || '')
	return /ECONNRESET|ETIMEDOUT|fetch failed|socket|连接超时|网络/i.test(message)
}

async function waitForRetry(attempt, signal) {
	try {
		await delay(RETRY_DELAYS[attempt] || 950, undefined, { signal })
	} catch (error) {
		if (signal?.aborted) throw abortError()
		throw error
	}
}

/**
 * 网络异常与 429/502/503/504 自动退避重试（最多 2 次，间隔 450ms / 950ms）。
 * 客户端主动取消时立即停止，不浪费上游额度。
 */
async function requestWithRetry(url, options, timeoutMs, signal, maxRetries = 2) {
	let attempt = 0
	while (true) {
		if (signal && signal.aborted) throw abortError()
		try {
			const result = await requestText(url, options, timeoutMs, signal)
			if (!result.ok && RETRY_STATUS.has(result.status) && attempt < maxRetries) {
				logInfo('[llm] retry ' + (attempt + 1) + '/' + maxRetries + ' after HTTP ' + result.status)
				await waitForRetry(attempt, signal)
				attempt += 1
				continue
			}
			return result
		} catch (error) {
			if (isClientAbort(error, signal)) throw abortError()
			if (attempt < maxRetries && isRetryableNetworkError(error)) {
				logInfo('[llm] retry ' + (attempt + 1) + '/' + maxRetries + ' after ' + String(error.message || error).slice(0, 120))
				await waitForRetry(attempt, signal)
				attempt += 1
				continue
			}
			throw error
		}
	}
}

function parseJson(text) {
	try {
		return JSON.parse(text)
	} catch (error) {
		return null
	}
}

function parseReply(protocol, body) {
	if (!body) return ''
	if (protocol === 'anthropic') {
		if (Array.isArray(body.content)) {
			return body.content
				.filter((part) => part && typeof part.text === 'string')
				.map((part) => part.text)
				.join('')
		}
		return ''
	}
	const choice = body.choices && body.choices[0]
	const message = choice && (choice.message || choice)
	if (message && typeof message.content === 'string') return message.content
	if (message && Array.isArray(message.content)) {
		return message.content.map((part) => (part && part.text) || '').join('')
	}
	return ''
}

/* ==================== 流式 SSE 解析 ==================== */

	/** 从一条 SSE data JSON 中抽取正文增量 */
function extractStreamDelta(protocol, json) {
	if (!json) return ''
	if (protocol === 'anthropic') {
		if (json.type === 'content_block_delta' && json.delta && typeof json.delta.text === 'string') {
			return json.delta.text
		}
		return ''
	}
	const choice = json.choices && json.choices[0]
	const delta = choice && (choice.delta || choice.message)
	if (delta && typeof delta.content === 'string') return delta.content
	return ''
}

/** 从一条 SSE data JSON 中抽取思考增量：reasoning_content / reasoning / Anthropic thinking_delta */
function extractReasoningDelta(protocol, json) {
	if (!json) return ''
	if (protocol === 'anthropic') {
		if (
			json.type === 'content_block_delta' &&
			json.delta &&
			json.delta.type === 'thinking_delta' &&
			typeof json.delta.thinking === 'string'
		) {
			return json.delta.thinking
		}
		return ''
	}
	const choice = json.choices && json.choices[0]
	const delta = choice && (choice.delta || choice.message)
	if (!delta) return ''
	if (typeof delta.reasoning_content === 'string') return delta.reasoning_content
	if (typeof delta.reasoning === 'string') return delta.reasoning
	if (typeof delta.thinking === 'string') return delta.thinking
	return ''
}

/**
 * 读取上游 SSE（OpenAI data: {...} / Anthropic content_block_delta），逐段回调。
 * 兼容上游忽略 stream:true 直接返回整包 JSON：此时只回调一次完整正文。
 */
async function consumeStreamBody(res, protocol, onDelta, onReasoning, timeoutSignal, clientSignal) {
	const emitReasoning = typeof onReasoning === 'function' ? onReasoning : function noopReasoning() {}
	let usage = emptyUsage()
	let firstTokenAt = 0
	const markFirstToken = () => {
		if (!firstTokenAt) firstTokenAt = Date.now()
	}

	const contentType = String(res.headers.get('content-type') || '').toLowerCase()
	if (contentType.indexOf('text/event-stream') < 0 && contentType.indexOf('stream') < 0) {
		let raw
		try {
			raw = await res.text()
		} catch {
			throw mapFetchError(timeoutSignal, clientSignal)
		}
		const body = parseJson(raw)
		const reply = parseReply(protocol, body)
		const reasoning = extractReasoningDelta(protocol, body)
		usage = mergeUsage(usage, extractUsage(protocol, body))
		if (reasoning) {
			markFirstToken()
			emitReasoning(reasoning)
		}
		if (reply.trim()) {
			markFirstToken()
			onDelta(reply)
		}
		return { reply: reply.trim(), reasoning: reasoning, model: body && body.model, usage, firstTokenAt }
	}

	if (!res.body) throw new HttpError(CODES.UPSTREAM, 'AI 服务返回了空内容', 502)
	const reader = res.body.getReader()
	const decoder = new TextDecoder('utf-8')
	let buffer = ''
	let reply = ''
	let reasoning = ''
	let model = ''

	const handleLine = (line) => {
		const text = line.replace(/\r$/, '')
		if (!text.startsWith('data:')) return
		const data = text.slice(5).trim()
		if (!data || data === '[DONE]') return
		const json = parseJson(data)
		if (!json) return
		if (json.model) model = String(json.model)
		usage = mergeUsage(usage, extractUsage(protocol, json))
		const reasoningPiece = extractReasoningDelta(protocol, json)
		if (reasoningPiece) {
			markFirstToken()
			reasoning += reasoningPiece
			emitReasoning(reasoningPiece)
		}
		const piece = extractStreamDelta(protocol, json)
		if (piece) {
			markFirstToken()
			reply += piece
			onDelta(piece)
		}
	}

	try {
		while (true) {
			const { done, value } = await reader.read()
			if (done) break
			buffer += decoder.decode(value, { stream: true })
			let index = buffer.indexOf('\n')
			while (index >= 0) {
				handleLine(buffer.slice(0, index))
				buffer = buffer.slice(index + 1)
				index = buffer.indexOf('\n')
			}
		}
		if (buffer.trim()) handleLine(buffer)
	} catch (error) {
		if (timeoutSignal && timeoutSignal.aborted) {
			throw new HttpError(CODES.UPSTREAM_TIMEOUT, 'AI 流式响应超时，请稍后再试', 504)
		}
		if (clientSignal && clientSignal.aborted) throw abortError()
		throw new HttpError(
			CODES.UPSTREAM,
			'AI 流式响应中断：网络异常或目标地址受限',
			502
		)
	}
	return { reply: reply.trim(), reasoning: reasoning, model: model, usage, firstTokenAt }
}

/** 发流式请求，返回 fetch 响应与超时信号，供消费 SSE 时区分超时/主动取消 */
async function fetchStream(url, headers, payload, timeoutMs, signal) {
	const timeoutSignal = AbortSignal.timeout(timeoutMs || config.LLM_TIMEOUT)
	const merged = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal
	let res
	try {
		const result = await publicRequest(url, {
			method: 'POST',
			headers: headers,
			body: JSON.stringify(payload),
			signal: merged
		}, { webOnly: false })
		res = result.response
	} catch {
		throw mapFetchError(timeoutSignal, signal)
	}
	return { res: res, timeoutSignal: timeoutSignal }
}

function streamError(prefix, res) {
	return new HttpError(
		CODES.UPSTREAM,
		prefix + '返回错误（HTTP ' + res.status + '）',
		502
	)
}

/* ==================== 自定义供应商（防 SSRF） ==================== */

function validateCustomBaseUrl(rawUrl) {
	const raw = String(rawUrl || '').trim()
	if (!raw) throw new HttpError(CODES.PARAM, '请填写自定义接口地址', 400)
	try {
		return publicUrl(raw, false).url.href.replace(/\/+$/, '')
	} catch (error) {
		throw new HttpError(CODES.PARAM, error.message, 400)
	}
}

function apiUrl(baseUrl, suffix) {
	const base = String(baseUrl || '').replace(/\/+$/, '')
	if (/\/(chat\/completions|messages)$/i.test(base)) return base
	return base + suffix
}

function modelsUrl(baseUrl) {
	const base = String(baseUrl || '')
		.replace(/\/+$/, '')
		.replace(/\/(chat\/completions|messages|models)$/i, '')
	return base + '/models'
}

function providerHeaders(protocol, apiKey) {
	if (protocol === 'anthropic') {
		return {
			'Content-Type': 'application/json',
			'x-api-key': apiKey,
			'anthropic-version': ANTHROPIC_VERSION,
			'User-Agent': USER_AGENT
		}
	}
	return {
		'Content-Type': 'application/json',
		Authorization: 'Bearer ' + apiKey,
		'User-Agent': USER_AGENT
	}
}

async function customChat({ provider, messages, model, systemPrompt, temperature, maxTokens, signal, allowEmptyReply }) {
	const protocol = provider.protocol === 'anthropic' ? 'anthropic' : 'openai'
	const maxTokensValue = Number(maxTokens) || config.LLM_MAX_TOKENS
	const history = messages.map((message) => ({ role: message.role, content: message.content }))
	let url
	let payload

	if (protocol === 'anthropic') {
		url = apiUrl(provider.baseUrl, '/messages')
		payload = {
			model: model,
			max_tokens: maxTokensValue,
			system: systemPrompt,
			messages: history
		}
	} else {
		url = apiUrl(provider.baseUrl, '/chat/completions')
		payload = {
			model: model,
			messages: [{ role: 'system', content: systemPrompt }].concat(history),
			max_tokens: maxTokensValue,
			stream: false
		}
	}
	if (temperature !== undefined) payload.temperature = temperature

	const result = await requestText(url, {
		method: 'POST',
		headers: providerHeaders(protocol, provider.apiKey),
		body: JSON.stringify(payload)
	}, PROVIDER_TIMEOUT, signal)

	const body = parseJson(result.text)
	if (!result.ok) {
		throw new HttpError(
			CODES.UPSTREAM,
			'AI 服务返回错误（HTTP ' + result.status + '）',
			502
		)
	}
	if (!body) {
		throw new HttpError(CODES.UPSTREAM, 'AI 服务返回的不是 JSON', 502)
	}
	const reply = parseReply(protocol, body)
	const usage = extractUsage(protocol, body) || emptyUsage()
	if (!reply.trim()) {
		// 连通性测试只关心「能否打通」，上游 2xx 但空内容也算可达
		if (allowEmptyReply) return { reply: '', model: body.model || model, usage }
		throw new HttpError(CODES.UPSTREAM, 'AI 服务返回了空内容', 502)
	}
	return { reply: reply.trim(), model: body.model || model, usage }
}

/* ==================== 默认网关 / 热备网关 ==================== */

async function primaryChat({ sessionSeed, messages, model, signal, systemPrompt, temperature, maxTokens, allowEmptyReply }) {
	const hasFallback = isFallbackConfigured()
	// 思考型模型在复杂路线规划题常需 25~40s，单次给足 48s 预算避免误杀；有热备时不重复超时重试
	const timeout = hasFallback ? Math.min(config.LLM_TIMEOUT, 48000) : config.LLM_TIMEOUT
	const payload = {
		model,
		messages: [{ role: 'system', content: systemPrompt }].concat(messages),
		max_tokens: Number(maxTokens) || config.LLM_MAX_TOKENS,
		stream: false
	}
	if (temperature !== undefined) payload.temperature = temperature

	// 有热备网关时非流式主通道只试 1 次，避免连续 3 次超时白耗 54 秒、让热备毫秒级接管
	const result = await requestWithRetry(endpoint(), {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: 'Bearer ' + config.LLM_API_KEY,
			'x-opencode-session': sessionId(sessionSeed),
			'User-Agent': USER_AGENT
		},
		body: JSON.stringify(payload)
	}, timeout, signal, hasFallback ? 0 : 2)

	const body = parseJson(result.text)
	if (!result.ok) {
		throw new HttpError(
			CODES.UPSTREAM,
			'AI 服务返回错误（HTTP ' + result.status + '）',
			502
		)
	}
	if (!body) {
		throw new HttpError(CODES.UPSTREAM, 'AI 服务返回的不是 JSON', 502)
	}
	const reply = parseReply('openai', body)
	const usage = extractUsage('openai', body) || emptyUsage()
	if (!reply.trim()) {
		if (allowEmptyReply) return { reply: '', model: body.model || model, usage }
		throw new HttpError(CODES.UPSTREAM, 'AI 服务返回了空内容', 502)
	}
	return { reply: reply.trim(), model: body.model || model, usage }
}

/** 国内热备网关：OpenAI 兼容 /chat/completions，关闭 thinking 加速返回 */
async function fallbackChat({ sessionSeed, messages, signal, systemPrompt, temperature, maxTokens, allowEmptyReply }) {
	const payload = {
		model: config.LLM_FALLBACK_MODEL,
		messages: [{ role: 'system', content: systemPrompt }].concat(messages),
		max_tokens: Number(maxTokens) || config.LLM_MAX_TOKENS,
		stream: false,
		enable_thinking: false
	}
	if (temperature !== undefined) payload.temperature = temperature

	const result = await requestWithRetry(apiUrl(config.LLM_FALLBACK_BASE_URL, '/chat/completions'), {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: 'Bearer ' + config.LLM_FALLBACK_API_KEY,
			'x-opencode-session': sessionId(sessionSeed || 'fallback'),
			'User-Agent': USER_AGENT
		},
		body: JSON.stringify(payload)
	}, config.LLM_TIMEOUT, signal, 1)

	const body = parseJson(result.text)
	if (!result.ok) {
		throw new HttpError(
			CODES.UPSTREAM,
			'热备网关返回错误（HTTP ' + result.status + '）',
			502
		)
	}
	if (!body) {
		throw new HttpError(CODES.UPSTREAM, '热备网关返回的不是 JSON', 502)
	}
	const reply = parseReply('openai', body)
	const usage = extractUsage('openai', body) || emptyUsage()
	if (!reply.trim()) {
		if (allowEmptyReply) return { reply: '', model: body.model || config.LLM_FALLBACK_MODEL, usage }
		throw new HttpError(CODES.UPSTREAM, '热备网关返回了空内容', 502)
	}
	return { reply: reply.trim(), model: body.model || config.LLM_FALLBACK_MODEL, usage }
}

/* ==================== 流式生成（WebSocket 用） ==================== */

async function streamPrimaryChat({ sessionSeed, messages, model, signal, systemPrompt, temperature, maxTokens, onDelta, onReasoning }) {
	const timeout = isFallbackConfigured() ? Math.min(config.LLM_TIMEOUT, 18000) : config.LLM_TIMEOUT
	const payload = {
		model,
		messages: [{ role: 'system', content: systemPrompt }].concat(messages),
		max_tokens: Number(maxTokens) || config.LLM_MAX_TOKENS,
		stream: true
	}
	if (temperature !== undefined) payload.temperature = temperature

	const { res, timeoutSignal } = await fetchStream(endpoint(), {
		'Content-Type': 'application/json',
		Authorization: 'Bearer ' + config.LLM_API_KEY,
		'x-opencode-session': sessionId(sessionSeed),
		'User-Agent': USER_AGENT
	}, payload, timeout, signal)

	if (!res.ok) {
		await res.body?.cancel()
		throw streamError('AI 服务', res)
	}
	const result = await consumeStreamBody(res, 'openai', onDelta, onReasoning, timeoutSignal, signal)
	if (!result.reply.trim()) {
		throw new HttpError(CODES.UPSTREAM, 'AI 服务返回了空内容', 502)
	}
	return {
		reply: result.reply,
		reasoning: result.reasoning || '',
		model: result.model || model,
		usage: result.usage || emptyUsage(),
		firstTokenAt: result.firstTokenAt || 0
	}
}

async function streamFallbackChat({ sessionSeed, messages, signal, systemPrompt, temperature, maxTokens, onDelta, onReasoning }) {
	const payload = {
		model: config.LLM_FALLBACK_MODEL,
		messages: [{ role: 'system', content: systemPrompt }].concat(messages),
		max_tokens: Number(maxTokens) || config.LLM_MAX_TOKENS,
		stream: true,
		enable_thinking: false
	}
	if (temperature !== undefined) payload.temperature = temperature

	const { res, timeoutSignal } = await fetchStream(
		apiUrl(config.LLM_FALLBACK_BASE_URL, '/chat/completions'),
		{
			'Content-Type': 'application/json',
			Authorization: 'Bearer ' + config.LLM_FALLBACK_API_KEY,
			'x-opencode-session': sessionId(sessionSeed || 'fallback'),
			'User-Agent': USER_AGENT
		},
		payload,
		config.LLM_TIMEOUT,
		signal
	)

	if (!res.ok) {
		await res.body?.cancel()
		throw streamError('热备网关', res)
	}
	const result = await consumeStreamBody(res, 'openai', onDelta, onReasoning, timeoutSignal, signal)
	if (!result.reply.trim()) {
		throw new HttpError(CODES.UPSTREAM, '热备网关返回了空内容', 502)
	}
	return {
		reply: result.reply,
		reasoning: result.reasoning || '',
		model: result.model || config.LLM_FALLBACK_MODEL,
		usage: result.usage || emptyUsage(),
		firstTokenAt: result.firstTokenAt || 0
	}
}

async function streamCustomChat({ provider, messages, model, systemPrompt, temperature, maxTokens, signal, onDelta, onReasoning }) {
	const protocol = provider.protocol === 'anthropic' ? 'anthropic' : 'openai'
	const maxTokensValue = Number(maxTokens) || config.LLM_MAX_TOKENS
	const history = messages.map((message) => ({ role: message.role, content: message.content }))
	const url = apiUrl(provider.baseUrl, protocol === 'anthropic' ? '/messages' : '/chat/completions')
	const payload = protocol === 'anthropic'
		? { model, max_tokens: maxTokensValue, system: systemPrompt, messages: history, stream: true }
		: {
			model,
			messages: [{ role: 'system', content: systemPrompt }].concat(history),
			max_tokens: maxTokensValue,
			stream: true
		}
	if (temperature !== undefined) payload.temperature = temperature

	const { res, timeoutSignal } = await fetchStream(
		url,
		providerHeaders(protocol, provider.apiKey),
		payload,
		PROVIDER_TIMEOUT,
		signal
	)
	if (!res.ok) {
		await res.body?.cancel()
		throw streamError('AI 服务', res)
	}
	const result = await consumeStreamBody(res, protocol, onDelta, onReasoning, timeoutSignal, signal)
	if (!result.reply.trim()) {
		throw new HttpError(CODES.UPSTREAM, 'AI 服务返回了空内容', 502)
	}
	return {
		reply: result.reply,
		reasoning: result.reasoning || '',
		model: result.model || model,
		usage: result.usage || emptyUsage(),
		firstTokenAt: result.firstTokenAt || 0
	}
}

async function defaultChat(options) {
	const startedAt = Date.now()
	const signal = options.signal
	let primaryError = null
	const circuitOpen = isFallbackConfigured() && isPrimaryCircuitOpen()

	if (circuitOpen) {
		logInfo('[llm] primary circuit open, direct fallback')
	}

	if (config.LLM_API_KEY && !circuitOpen) {
		try {
			const result = await primaryChat(options)
			recordPrimarySuccess()
			return Object.assign({}, result, {
				provider: 'primary',
				fallbackUsed: false,
				latencyMs: Date.now() - startedAt
			})
		} catch (error) {
			if (isClientAbort(error, signal)) throw error
			primaryError = error
			recordPrimaryFailure()
			logInfo(
				'[llm] primary gateway failed: ' + String(error.message || error).slice(0, 160) +
				(isFallbackConfigured() ? '，切换热备网关' : '')
			)
		}
	}

	if (isFallbackConfigured() && !(signal && signal.aborted)) {
		try {
			const result = await fallbackChat(options)
			return Object.assign({}, result, {
				provider: 'fallback',
				fallbackUsed: Boolean(primaryError || circuitOpen),
				latencyMs: Date.now() - startedAt
			})
		} catch (error) {
			if (isClientAbort(error, signal)) throw error
			logInfo('[llm] fallback gateway failed: ' + String(error.message || error).slice(0, 160))
			const errToThrow = primaryError || error
			throw attachTelemetry(errToThrow, {
				provider: primaryError ? 'primary+fallback' : 'fallback',
				model: primaryError ? options.model : config.LLM_FALLBACK_MODEL,
				fallbackUsed: Boolean(primaryError || circuitOpen)
			})
		}
	}

	if (primaryError) {
		throw attachTelemetry(primaryError, {
			provider: 'primary',
			model: options.model,
			fallbackUsed: false
		})
	}
	throw attachTelemetry(
		new HttpError(CODES.AI_NOT_CONFIGURED, 'AI 服务未配置：缺少大模型 API Key', 503),
		{ provider: 'primary', model: options.model, fallbackUsed: false }
	)
}

/**
 * 统一对话入口：
 * - 有 customProvider 且带 apiKey 时走用户自带的 OpenAI/Anthropic 兼容网关（防 SSRF）；
 * - 否则走服务端默认网关与白名单模型；
 * - knowledge 非空时拼进 system prompt（RAG 由调用方决定是否传）。
 */
async function chat({ sessionSeed, messages, model, signal, knowledge, customProvider, options, enableRag }) {
	const opts = options || {}
	const useRag = enableRag !== false
	const systemPrompt = buildSystemPrompt({
		customPrompt: opts.systemPrompt,
		knowledge: useRag ? knowledge : ''
	})

	if (customProvider && customProvider.apiKey) {
		const startedAt = Date.now()
		const baseUrl = validateCustomBaseUrl(customProvider.baseUrl)
		try {
			const result = await customChat({
				provider: {
					baseUrl: baseUrl,
					apiKey: String(customProvider.apiKey),
					protocol: customProvider.protocol === 'anthropic' ? 'anthropic' : 'openai'
				},
				messages: messages,
				model: model,
				systemPrompt: systemPrompt,
				temperature: opts.temperature,
				maxTokens: opts.maxTokens,
				signal: signal
			})
			return Object.assign({}, result, {
				provider: 'custom',
				fallbackUsed: false,
				latencyMs: Date.now() - startedAt
			})
		} catch (error) {
			throw attachTelemetry(error, { provider: 'custom', model: model, fallbackUsed: false })
		}
	}

	return defaultChat({
		sessionSeed: sessionSeed,
		messages: messages,
		model: model,
		signal: signal,
		systemPrompt: systemPrompt,
		temperature: opts.temperature,
		maxTokens: builtinMaxTokens(opts.maxTokens)
	})
}

/**
 * 流式对话：每收到上游一段增量就回调 onDelta(piece)，返回完整 reply。
 * 支持 OpenAI / Anthropic SSE、整包 JSON 兼容、推理字段过滤、主备切换与熔断。
 */
async function streamChat({ sessionSeed, messages, model, signal, knowledge, customProvider, options, enableRag, onDelta, onReasoning }) {
	const startedAt = Date.now()
	const opts = options || {}
	const emit = typeof onDelta === 'function' ? onDelta : function noop() {}
	const emitReasoning = typeof onReasoning === 'function' ? onReasoning : function noopReasoning() {}
	const useRag = enableRag !== false
	let accumulatedReasoning = ''
	const pushReasoning = (piece) => {
		if (!piece) return
		accumulatedReasoning += piece
		emitReasoning(piece)
	}
	const finish = (result, provider, fallbackUsed) => Object.assign({}, result, {
		reasoning: accumulatedReasoning || result.reasoning || '',
		provider: provider,
		fallbackUsed: Boolean(fallbackUsed),
		firstTokenMs: result.firstTokenAt ? Math.max(1, result.firstTokenAt - startedAt) : 0,
		latencyMs: Date.now() - startedAt
	})
	const systemPrompt = buildSystemPrompt({
		customPrompt: opts.systemPrompt,
		knowledge: useRag ? knowledge : ''
	})

	if (customProvider && customProvider.apiKey) {
		const baseUrl = validateCustomBaseUrl(customProvider.baseUrl)
		try {
			return finish(await streamCustomChat({
				provider: {
					baseUrl: baseUrl,
					apiKey: String(customProvider.apiKey),
					protocol: customProvider.protocol === 'anthropic' ? 'anthropic' : 'openai'
				},
				messages: messages,
				model: model,
				systemPrompt: systemPrompt,
				temperature: opts.temperature,
				maxTokens: opts.maxTokens,
				signal: signal,
				onDelta: emit,
				onReasoning: pushReasoning
			}), 'custom', false)
		} catch (error) {
			throw attachTelemetry(error, { provider: 'custom', model: model, fallbackUsed: false })
		}
	}

	let emitted = false
	const push = (piece) => {
		if (!piece) return
		emitted = true
		emit(piece)
	}

	let primaryError = null
	const circuitOpen = isFallbackConfigured() && isPrimaryCircuitOpen()
	if (circuitOpen) {
		logInfo('[llm] primary circuit open, direct fallback stream')
	}

	if (config.LLM_API_KEY && !circuitOpen) {
		try {
			const result = await streamPrimaryChat({
				sessionSeed,
				messages,
				model,
				signal,
				systemPrompt,
				temperature: opts.temperature,
				maxTokens: builtinMaxTokens(opts.maxTokens),
				onDelta: push,
				onReasoning: pushReasoning
			})
			recordPrimarySuccess()
			return finish(result, 'primary', false)
		} catch (error) {
			if (isClientAbort(error, signal)) throw error
			primaryError = error
			recordPrimaryFailure()
			logInfo(
				'[llm] primary stream failed: ' + String(error.message || error).slice(0, 160) +
				(isFallbackConfigured() ? '，切换热备网关' : '')
			)
			// 已经吐出一部分正文时不能再切备，避免前端正文重复/拼接错乱
			if (!isFallbackConfigured() || emitted) {
				throw attachTelemetry(error, { provider: 'primary', model: model, fallbackUsed: false })
			}
		}
	}

	if (isFallbackConfigured() && !(signal && signal.aborted)) {
		try {
			return finish(await streamFallbackChat({
				sessionSeed,
				messages,
				signal,
				systemPrompt,
				temperature: opts.temperature,
				maxTokens: builtinMaxTokens(opts.maxTokens),
				onDelta: push,
				onReasoning: pushReasoning
			}), 'fallback', Boolean(primaryError || circuitOpen))
		} catch (error) {
			if (isClientAbort(error, signal)) throw error
			logInfo('[llm] fallback stream failed: ' + String(error.message || error).slice(0, 160))
			const errToThrow = primaryError || error
			throw attachTelemetry(errToThrow, {
				provider: primaryError ? 'primary+fallback' : 'fallback',
				model: primaryError ? model : config.LLM_FALLBACK_MODEL,
				fallbackUsed: Boolean(primaryError || circuitOpen)
			})
		}
	}

	if (primaryError) {
		throw attachTelemetry(primaryError, { provider: 'primary', model: model, fallbackUsed: false })
	}
	throw attachTelemetry(
		new HttpError(CODES.AI_NOT_CONFIGURED, 'AI 服务未配置：缺少大模型 API Key', 503),
		{ provider: 'primary', model: model, fallbackUsed: false }
	)
}

/* ==================== 供应商模型列表 / 连通性测试 ==================== */

async function listProviderModels({ baseUrl, apiKey, protocol, signal }) {
	const base = validateCustomBaseUrl(baseUrl)
	const key = String(apiKey || '').trim()
	if (!key) {
		throw new HttpError(CODES.PARAM, '请填写 API Key', 400)
	}
	const proto = protocol === 'anthropic' ? 'anthropic' : 'openai'
	const result = await requestText(modelsUrl(base), {
		method: 'GET',
		headers: providerHeaders(proto, key)
	}, PROVIDER_TIMEOUT, signal)

	const body = parseJson(result.text)
	if (!result.ok) {
		throw new HttpError(
			CODES.UPSTREAM,
			'拉取模型列表失败（HTTP ' + result.status + '）',
			502
		)
	}
	if (!body) {
		throw new HttpError(CODES.UPSTREAM, '模型列表返回的不是 JSON', 502)
	}
	const raw = Array.isArray(body.data)
		? body.data
		: (Array.isArray(body.models) ? body.models : (Array.isArray(body) ? body : []))
	const models = raw
		.map((item) => (typeof item === 'string' ? item : item && item.id))
		.filter(Boolean)
		.map(String)
	return { models: models, protocol: proto }
}

async function testProvider({ baseUrl, apiKey, protocol, model, sessionSeed, signal }) {
	const startedAt = Date.now()
	const hasKey = !!(String(apiKey || '').trim())
	const requestBase = String(baseUrl || '').trim()

	if (!requestBase && !hasKey) {
		const result = await defaultChat({
			signal,
			sessionSeed: sessionSeed || 'provider-test',
			messages: [{ role: 'user', content: 'ping' }],
			model: model && isModelAllowed(model) ? model : config.LLM_MODEL,
			systemPrompt: resolveSystemPrompt(''),
			maxTokens: 24,
			allowEmptyReply: true
		})
		return {
			model: result.model,
			provider: result.provider || 'primary',
			fallbackUsed: Boolean(result.fallbackUsed),
			latencyMs: Date.now() - startedAt,
			replyPreview: String(result.reply || '').slice(0, 80),
			usage: result.usage || emptyUsage()
		}
	}

	if (!requestBase) {
		throw new HttpError(CODES.PARAM, '请填写自定义接口地址', 400)
	}
	if (!hasKey) {
		throw new HttpError(CODES.PARAM, '请填写 API Key', 400)
	}

	const proto = protocol === 'anthropic' ? 'anthropic' : 'openai'
	let testModel = String(model || '').trim()
	if (!testModel) {
		const listed = await listProviderModels({ baseUrl: requestBase, apiKey: apiKey, protocol: proto, signal })
		signal?.throwIfAborted()
		testModel = listed.models[0] || ''
	}
	if (!testModel) {
		throw new HttpError(CODES.PARAM, '请填写模型名称', 400)
	}

	const result = await customChat({
		signal,
		provider: {
			baseUrl: validateCustomBaseUrl(requestBase),
			apiKey: String(apiKey),
			protocol: proto
		},
		messages: [{ role: 'user', content: 'ping' }],
		model: testModel,
		systemPrompt: resolveSystemPrompt(''),
		maxTokens: 24,
		allowEmptyReply: true
	})
	return {
		model: result.model,
		provider: 'custom',
		fallbackUsed: false,
		latencyMs: Date.now() - startedAt,
		replyPreview: String(result.reply || '').slice(0, 80),
		usage: result.usage || emptyUsage()
	}
}

function getRuntimeStatus() {
	const open = isPrimaryCircuitOpen()
	return {
		defaultModel: config.LLM_MODEL,
		allowedModels: config.LLM_MODELS.slice(),
		primaryConfigured: Boolean(config.LLM_API_KEY),
		primaryHost: safeHost(config.LLM_BASE_URL),
		primaryCircuit: {
			state: open ? 'open' : 'closed',
			consecutiveFailures: consecutivePrimaryFailures,
			threshold: CIRCUIT_FAILURE_THRESHOLD,
			reopenInSec: open ? Math.max(1, Math.ceil((primaryCircuitOpenUntil - Date.now()) / 1000)) : 0
		},
		fallbackConfigured: isFallbackConfigured(),
		fallbackHost: safeHost(config.LLM_FALLBACK_BASE_URL),
		fallbackModel: config.LLM_FALLBACK_MODEL || ''
	}
}

module.exports = {
	catalog,
	isModelAllowed,
	chat,
	streamChat,
	validateCustomBaseUrl,
	listProviderModels,
	testProvider,
	getRuntimeStatus,
	MAX_TOKENS_LIMIT
}
