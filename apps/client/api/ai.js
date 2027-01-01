import { request, requestExternal, createAiSocketClient } from '@/utils/request.js'
import { SERVER_ORIGIN } from '@/config/env.js'

/**
 * AI 接口（支持持久 TCP SocketTask 长连接流式问答、云端托管与自定义供应商 BYOK 灵活接入）。
 * 所有网络请求一律经 utils/request.js 统一出口，严禁裸调用 uni.request。
 */

/** 语音播报的文本上限：URL 传参不能太长，超出的部分在朗读端自行裁剪 */
const TTS_TEXT_LIMIT = 280

/** 前端直连自定义供应商时的默认单次输出额度，与聊天页默认档位（8000）保持一致 */
const DIRECT_DEFAULT_MAX_TOKENS = 8000

/** 去掉换行与连续空白，避免 URL 里出现大段编码字符 */
function cleanTtsText(text) {
	return String(text || '')
		.replace(/[\s\u3000]+/g, ' ')
		.trim()
		.slice(0, TTS_TEXT_LIMIT)
}

/**
 * 拼接后端语音合成地址（WP8a 的 /api/ai/tts）。
 * H5 同源托管在 3000 / 3100 时走相对路径，其余端与开发端口直连服务器。
 * 纯函数，不做请求；是否可用由 utils/tts.js 在播放失败时回退。
 */
export function buildTtsUrl(text) {
	const cleanText = cleanTtsText(text)
	const query = '/api/ai/tts?text=' + encodeURIComponent(cleanText)

	// #ifdef H5
	if (typeof location !== 'undefined' && location && location.port) {
		const port = String(location.port)
		if (port === '3000' || port === '3100') return query
	}
	// #endif

	return SERVER_ORIGIN + query
}

/** 可用模型与默认模型；游客也能读 */
export function fetchModels() {
	return request({ url: '/ai/models', method: 'GET', auth: false })
}

/**
 * 创建 AI 问答 SocketTask 独立长连接客户端（单通道、心跳保活、断线重连）。
 */
export function createChatSocketClient(callbacks = {}) {
	return createAiSocketClient(callbacks)
}

/**
 * 前端直连自定义供应商对话（OpenAI / Anthropic 协议直连）。
 * 统一经 requestExternal 出口。
 */
async function directCustomChat(messages, options = {}) {
	const customProvider = options.customProvider || {}
	const baseUrl = String(customProvider.baseUrl || '').replace(/\/+$/, '')
	const protocol = customProvider.protocol || 'openai'
	const apiKey = customProvider.apiKey || ''
	const model = options.model || 'gpt-4o-mini'
	const opt = options.options || {}

	let url = baseUrl + '/chat/completions'
	let header = {
		'Content-Type': 'application/json'
	}
	if (apiKey) {
		header['Authorization'] = 'Bearer ' + apiKey
	}

	let data = {}
	if (protocol === 'anthropic') {
		url = baseUrl + '/v1/messages'
		header['x-api-key'] = apiKey
		header['anthropic-version'] = '2023-06-01'
		data = {
			model: model,
			messages: messages,
			max_tokens: opt.maxTokens || DIRECT_DEFAULT_MAX_TOKENS,
			temperature: opt.temperature !== undefined ? opt.temperature : 0.7
		}
		if (opt.systemPrompt) {
			data.system = opt.systemPrompt
		}
	} else {
		const formatted = []
		if (opt.systemPrompt) {
			formatted.push({ role: 'system', content: opt.systemPrompt })
		}
		formatted.push(...messages)
		data = {
			model: model,
			messages: formatted,
			temperature: opt.temperature !== undefined ? opt.temperature : 0.7,
			max_tokens: opt.maxTokens || DIRECT_DEFAULT_MAX_TOKENS
		}
	}

	const res = await requestExternal({
		url: url,
		method: 'POST',
		header: header,
		data: data,
		timeout: 70000,
		onTask: options.onTask
	})

	const status = res.statusCode || 0
	if (status >= 200 && status < 300) {
		const resData = res.data
		let reply = ''
		if (protocol === 'anthropic') {
			reply = (resData && resData.content && resData.content[0] && resData.content[0].text) || ''
		} else {
			reply = (resData && resData.choices && resData.choices[0] && resData.choices[0].message && resData.choices[0].message.content) || ''
		}
		return { reply: reply, refs: [] }
	}

	const msg = (res.data && res.data.error && (res.data.error.message || res.data.error)) || ('HTTP ' + status)
	throw new Error(msg)
}

/**
 * 对话（HTTP 方式，同时作为 WebSocket 不可达时的无缝兜底通道）。
 * @param {Array<{role:string, content:string}>} messages 最近的有效上下文
 * @param {{model?:string, onTask?:Function, enableRag?:boolean, options?:object, customProvider?:object}} options
 */
export async function chat(messages, options = {}) {
	const data = { messages: messages }
	if (options && options.model) data.model = options.model
	if (options && typeof options.enableRag === 'boolean') data.enableRag = options.enableRag
	if (options && typeof options.enableTools === 'boolean') data.enableTools = options.enableTools
	if (options && options.options && typeof options.options === 'object') data.options = options.options
	if (options && options.customProvider && typeof options.customProvider === 'object') {
		data.customProvider = options.customProvider
	}
	if (options && options.geoContext && typeof options.geoContext === 'object') {
		data.geoContext = options.geoContext
	}

	const isCustom = options && options.customProvider && options.customProvider.baseUrl && options.customProvider.apiKey

	try {
		return await request({
			url: '/ai/chat',
			method: 'POST',
			data: data,
			timeout: 70000,
			onTask: options && options.onTask
		})
	} catch (err) {
		const isNotFound = err.code === 404 || err.code === 1008 || (err.message && /404|接口不存在|not found/i.test(err.message))
		if (isCustom && isNotFound) {
			return await directCustomChat(messages, options)
		}
		throw err
	}
}

/**
 * 前端直连拉取模型列表回退。
 * 统一经 requestExternal 出口。
 */
async function directFetchModels({ baseUrl = '', apiKey = '', protocol = 'openai' }) {
	const cleanBase = String(baseUrl || '').replace(/\/+$/, '')
	const url = cleanBase + '/models'
	const header = { 'Content-Type': 'application/json' }
	if (apiKey) header['Authorization'] = 'Bearer ' + apiKey
	if (protocol === 'anthropic') {
		header['x-api-key'] = apiKey
		header['anthropic-version'] = '2023-06-01'
	}

	const res = await requestExternal({
		url: url,
		method: 'GET',
		header: header,
		timeout: 12000
	})

	const status = res.statusCode || 0
	if (status >= 200 && status < 300) {
		const body = res.data
		let rawList = []
		if (Array.isArray(body)) {
			rawList = body
		} else if (body && Array.isArray(body.data)) {
			rawList = body.data
		} else if (body && Array.isArray(body.models)) {
			rawList = body.models
		}
		const list = rawList
			.map(m => typeof m === 'string' ? m : (m && m.id ? m.id : ''))
			.filter(Boolean)
		return { models: list }
	}

	const msg = (res.data && res.data.error && (res.data.error.message || res.data.error)) || ('HTTP ' + status)
	throw new Error(msg)
}

/**
 * 动态拉取指定供应商的模型列表。
 * @param {{baseUrl:string, apiKey?:string, protocol?:string}} param0
 */
export async function fetchProviderModels({ baseUrl = '', apiKey = '', protocol = 'openai' } = {}) {
	try {
		const res = await request({
			url: '/ai/provider-models',
			method: 'POST',
			data: { baseUrl, apiKey, protocol },
			timeout: 15000
		})
		if (res && Array.isArray(res.models)) return res
		if (res && res.data && Array.isArray(res.data.models)) return res.data
		if (res && Array.isArray(res)) return { models: res }
		return { models: [] }
	} catch (err) {
		const isNotFound = err.code === 404 || err.code === 1008 || (err.message && /404|接口不存在|not found/i.test(err.message))
		if (isNotFound && baseUrl) {
			return await directFetchModels({ baseUrl, apiKey, protocol })
		}
		throw err
	}
}

/**
 * 测试模型供应商连通性。
 * @param {{baseUrl?:string, apiKey?:string, protocol?:string, model?:string}} param0
 */
export async function testProviderConnection({ baseUrl = '', apiKey = '', protocol = 'openai', model = '' } = {}) {
	const start = Date.now()
	try {
		const res = await request({
			url: '/ai/provider-test',
			method: 'POST',
			data: { baseUrl, apiKey, protocol, model },
			timeout: 15000
		})
		return res
	} catch (err) {
		const isNotFound = err.code === 404 || err.code === 1008 || (err.message && /404|接口不存在|not found/i.test(err.message))
		if (!isNotFound && baseUrl) {
			return {
				ok: false,
				latencyMs: Date.now() - start,
				model,
				message: (err && err.message) || '连接失败'
			}
		}

		if (!baseUrl || !apiKey) {
			const tStart = Date.now()
			try {
				const data = await fetchModels()
				const latencyMs = Date.now() - tStart
				const defModel = model || (data && data.default) || (data && data.models && data.models[0]) || '云端托管模型'
				return {
					ok: true,
					latencyMs,
					model: defModel,
					message: '云端托管网关连接正常'
				}
			} catch (e) {
				return {
					ok: false,
					latencyMs: Date.now() - tStart,
					model,
					message: (e && e.message) || '云端托管网关连接失败'
				}
			}
		} else {
			const tStart = Date.now()
			try {
				const data = await directFetchModels({ baseUrl, apiKey, protocol })
				const latencyMs = Date.now() - tStart
				const curModel = model || (data.models && data.models[0]) || 'default'
				return {
					ok: true,
					latencyMs,
					model: curModel,
					message: '自定义供应商连接成功'
				}
			} catch (e) {
				return {
					ok: false,
					latencyMs: Date.now() - tStart,
					model,
					message: (e && e.message) || '连接失败，请检查 Base URL 与 API Key'
				}
			}
		}
	}
}

/**
 * 动物识别（支持可选 geoContext 地理与海况先验校准）。
 * @param {string} base64 图片 base64，可带 data: 前缀（后端会去掉）
 * @param {object|null} geoContext 可选地理上下文 { lat, lng, datum, label, spotId }
 */
export function identify(base64, geoContext = null) {
	const data = { image: base64 }
	if (geoContext && typeof geoContext === 'object') {
		data.geoContext = geoContext
	}
	return request({
		url: '/ai/identify',
		method: 'POST',
		data,
		timeout: 30000
	})
}
