const config = require('../config')
const crypto = require('node:crypto')
const rate = require('../core/rate-limit')
const { assertCurrentAccount, trackAccountSession } = require('../core/account-sessions')
const llm = require('../clients/llm')
const baidu = require('../clients/baidu')
const speciesKb = require('../services/species-kb')
const tts = require('../clients/tts')
const telemetry = require('../services/telemetry')
const promptBudget = require('../services/prompt-budget')
const ecoScene = require('../services/eco-scene')
const agentRunner = require('../services/agent/runner')
const chatLogsRepo = require('../repositories/chat-logs')
const { clientIp, readBody, sendOk, logInfo } = require('../core/http')
const { optionalActiveUser, requireUser, getDeviceId } = require('../core/auth')
const { CODES, HttpError } = require('../core/errors')
const { asString } = require('../core/validate')

const CHAT_BODY_LIMIT = 128 * 1024
const IDENTIFY_BODY_LIMIT = 6 * 1024 * 1024
const RATE_WINDOW = 60 * 1000

// AI 算力接口一律要求登录，限流按用户计算
const LIMITS = {
	chatUser: 20,
	identifyUser: 10,
	providerUser: 20
}

function enforceLimit(key, max, message) {
	if (rate.tooMany(key, max, RATE_WINDOW)) {
		throw new HttpError(CODES.RATE_LIMIT, message, 429)
	}
	rate.record(key)
}

/** 未登录 / token 失效统一 401；已停用用户直接透传 403 */
function requireAiUser(req, message) {
	let user
	try {
		user = requireUser(req)
	} catch (error) {
		throw new HttpError(CODES.UNAUTHORIZED, message, 401)
	}
	const status = user.status === undefined || user.status === null ? 1 : Number(user.status)
	if (status !== 1) {
		throw new HttpError(403, '账号已被停用，当前仅支持浏览', 403)
	}
	return user
}

/** 识别 / 对话准入：必须先登录，再按用户限流 */
function guard(req, kind) {
	const user = requireAiUser(req, '请先登录后再使用 AI 识图与智能问答功能')
	enforceLimit(
		'ai-' + kind + ':' + user.id,
		kind === 'chat' ? LIMITS.chatUser : LIMITS.identifyUser,
		kind === 'chat' ? '聊天太频繁，请稍后再试' : '识别太频繁，请稍后再试'
	)
	return { user: user, sessionSeed: user.id }
}

function readMessages(input) {
	if (!Array.isArray(input) || input.length < 1 || input.length > 20) {
		throw new HttpError(CODES.PARAM, 'messages 需为 1–20 条')
	}
	return input.map((item, index) => {
		const position = '第 ' + (index + 1) + ' 条消息'
		const role = asString(item && item.role)
		if (role !== 'user' && role !== 'assistant') {
			throw new HttpError(CODES.PARAM, position + '的 role 只能是 user 或 assistant')
		}
		const content = asString(item && item.content)
		const length = Array.from(content).length
		if (length < 1 || length > 2000) {
			throw new HttpError(CODES.PARAM, position + '的 content 需为 1–2000 字')
		}
		return { role, content }
	})
}

/** 前端可能带 data:image/...;base64, 前缀，百度只要逗号后面的部分。 */
function stripDataPrefix(value) {
	const text = String(value || '')
	if (text.indexOf('data:') !== 0) return text
	const comma = text.indexOf(',')
	return comma < 0 ? '' : text.slice(comma + 1)
}

/**
 * 校验解码后字节流前 16 字节图片魔数（Magic Bytes）：
 * - JPEG: FF D8 FF
 * - PNG: 89 50 4E 47 0D 0A 1A 0A
 * - WebP: RIFF....WEBP
 */
function hasValidImageMagic(buffer) {
	if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false
	// JPEG
	if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true
	// PNG
	if (
		buffer[0] === 0x89 &&
		buffer[1] === 0x50 &&
		buffer[2] === 0x4e &&
		buffer[3] === 0x47 &&
		buffer[4] === 0x0d &&
		buffer[5] === 0x0a &&
		buffer[6] === 0x1a &&
		buffer[7] === 0x0a
	) {
		return true
	}
	// WebP
	if (
		buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
		buffer.subarray(8, 12).toString('ascii') === 'WEBP'
	) {
		return true
	}
	return false
}

/** 对话可选参数：temperature / maxTokens / systemPrompt */
function readOptions(input) {
	if (input === undefined || input === null) return {}
	if (typeof input !== 'object' || Array.isArray(input)) {
		throw new HttpError(CODES.PARAM, 'options 格式不正确', 400)
	}
	const out = {}

	if (input.temperature !== undefined && input.temperature !== null && input.temperature !== '') {
		const temperature = Number(input.temperature)
		if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
			throw new HttpError(CODES.PARAM, 'temperature 需在 0–2 之间', 400)
		}
		out.temperature = temperature
	}
	if (input.maxTokens !== undefined && input.maxTokens !== null && input.maxTokens !== '') {
		const maxTokens = Number(input.maxTokens)
		if (!Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > llm.MAX_TOKENS_LIMIT) {
			throw new HttpError(CODES.PARAM, 'maxTokens 需为 1–' + llm.MAX_TOKENS_LIMIT + ' 的整数', 400)
		}
		out.maxTokens = maxTokens
	}
	if (input.systemPrompt !== undefined && input.systemPrompt !== null) {
		const systemPrompt = asString(input.systemPrompt)
		if (Array.from(systemPrompt).length > 1000) {
			throw new HttpError(CODES.PARAM, 'systemPrompt 最多 1000 字', 400)
		}
		out.systemPrompt = systemPrompt
	}
	return out
}

/** 自定义供应商：apiKey 为空视为未配置（回落默认网关）；填了就必须给合法 baseUrl。 */
function readCustomProvider(input) {
	if (input === undefined || input === null) return null
	if (typeof input !== 'object' || Array.isArray(input)) {
		throw new HttpError(CODES.PARAM, 'customProvider 格式不正确', 400)
	}
	const apiKey = asString(input.apiKey).trim()
	if (!apiKey) return null

	const baseUrl = asString(input.baseUrl).trim()
	if (!baseUrl) {
		throw new HttpError(CODES.PARAM, '请填写自定义接口地址', 400)
	}
	const protocol = asString(input.protocol).trim() || 'openai'
	if (protocol !== 'openai' && protocol !== 'anthropic') {
		throw new HttpError(CODES.PARAM, 'protocol 只支持 openai 或 anthropic', 400)
	}
	llm.validateCustomBaseUrl(baseUrl)
	return { baseUrl: baseUrl, apiKey: apiKey, protocol: protocol }
}

/** 供应商拉取/测试接口：同样强制登录，按用户每分钟 20 次。 */
function guardProvider(req) {
	const user = requireAiUser(req, '请先登录后再使用 AI 模型供应商功能')
	enforceLimit('provider:' + user.id, LIMITS.providerUser, '操作太频繁，请稍后再试')
	return { user: user, sessionSeed: user.id }
}

// 只绑定登录账号。即使上游忽略取消，注销后也不能把迟到结果交给调用方。
async function withAccountTask(user, run) {
	if (!user) return run()
	const controller = new AbortController()
	const release = trackAccountSession(user.id, () => controller.abort())
	try {
		return await run(controller.signal)
	} finally {
		release()
		if (controller.signal.aborted) assertCurrentAccount(user)
	}
}

async function models(req, res) {
	sendOk(res, llm.catalog())
}

async function chat(req, res) {
	const actor = guard(req, 'chat')
	const body = await readBody(req, CHAT_BODY_LIMIT)
	assertCurrentAccount(actor.user)
	const controller = new AbortController()
	const release = trackAccountSession(actor.user.id, () => controller.abort())
	try {
		await runChat(req, res, actor, body, controller)
	} finally {
		release()
	}
}

async function runChat(req, res, actor, body, controller) {
	const messages = readMessages(body.messages)
	const options = readOptions(body.options)
	const customProvider = readCustomProvider(body.customProvider)
	const enableRag = body.enableRag !== false
	const enableTools = body.enableTools === true

	let model
	if (customProvider) {
		model = asString(body.model).trim()
		if (!model) {
			throw new HttpError(CODES.PARAM, '请填写模型名称')
		}
		if (Array.from(model).length > 80) {
			throw new HttpError(CODES.PARAM, '模型名称最多 80 字')
		}
	} else {
		model = asString(body.model).trim() || config.LLM_MODEL
		if (!llm.isModelAllowed(model)) {
			throw new HttpError(CODES.PARAM, '不支持的模型：' + model)
		}
	}

	// 停止生成：客户端断开时中断上游与工具请求，避免白烧 token。
	let clientClosed = false
	res.on('close', () => {
		if (res.writableEnded) return
		clientClosed = true
		controller.abort()
		logInfo('[ai] chat aborted by client')
	})

	// 知识库增强 + 可选实时地理海况场景上下文 + v4.0 智能工具编排（均纳入 Prompt 预算裁剪，不挤占本轮提问）
	const userTexts = messages
		.filter((message) => message.role === 'user')
		.slice(-2)
		.map((message) => message.content)
	let lastUserIdx = -1
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		if (messages[i].role === 'user') {
			lastUserIdx = i
			break
		}
	}
	const userQuestion = lastUserIdx >= 0 ? messages[lastUserIdx].content : ''
	const historyMessages = lastUserIdx >= 0 ? messages.slice(0, lastUserIdx) : messages.slice()

	const rawGeoContext = body.geoContext || body.geo_context || null
	const mentioned = enableRag ? speciesKb.extractMentionedSpecies(userTexts.join('\n'), 3) : []
	const kbText = enableRag ? speciesKb.buildKnowledgePrompt(mentioned) : ''
	const spotGuideRag = enableRag ? ecoScene.buildSpotGuideRagPrompt(userTexts.join('\n'), 4) : ''
	const sceneCtx = await ecoScene.buildAiSceneContext(rawGeoContext)
	assertCurrentAccount(actor.user)
	if (clientClosed) return
	const preflight = enableTools
		? await agentRunner.runAgentPreflight({
			userQuestion,
			mentionedSpecies: mentioned,
			hasSpotGuideRag: Boolean(spotGuideRag),
			geoContext: rawGeoContext,
			signal: controller.signal
		})
		: { toolTrace: [], extraKnowledge: '', extraRefs: [], sources: [], actions: [], usedWeb: false }
	assertCurrentAccount(actor.user)
	if (clientClosed) return

	const knowledge = [sceneCtx.promptText, spotGuideRag, kbText, preflight.extraKnowledge].filter(Boolean).join('\n\n')
	const seenRefId = new Set()
	const refs = []
	for (const item of mentioned.map(speciesKb.toMatched).concat(preflight.extraRefs || [])) {
		if (!item || !item.id || seenRefId.has(item.id)) continue
		seenRefId.add(item.id)
		refs.push(item)
	}

	// v3.0/v4.0 上下文预算裁剪：先成对丢最早历史 -> 再截知识库尾部 -> 绝不截本轮提问
	const basePrompt = promptBudget.composeSystemBase(options.systemPrompt || config.LLM_SYSTEM_PROMPT)
	const trimmed = promptBudget.trimPromptContext({
		systemBase: basePrompt,
		knowledgeText: knowledge,
		historyMessages,
		userQuestion
	})
	const llmMessages = trimmed.historyMessages.concat(
		userQuestion ? [{ role: 'user', content: userQuestion }] : []
	)
	const llmOptions = Object.assign({}, options, { systemPrompt: trimmed.systemContent })

	const conversationId = asString(body.conversationId || body.conversation_id).trim().slice(0, 64) || crypto.randomUUID()
	const rawSpotId = Number(body.spotId !== undefined ? body.spotId : body.spot_id)
	const spotId = Number.isInteger(rawSpotId) && rawSpotId > 0 ? rawSpotId : (sceneCtx.spotId || null)
	const rawSpeciesId = Number(body.speciesId !== undefined ? body.speciesId : body.species_id)
	const speciesId = Number.isInteger(rawSpeciesId) && rawSpeciesId > 0
		? rawSpeciesId
		: (mentioned[0] ? Number(mentioned[0].id) || null : null)
	const deviceId = getDeviceId(req) || String(actor.user.device_id || '')

	const startedAt = Date.now()
	const querySummary = telemetry.summarizeMessages(messages)
	try {
		const result = await llm.chat({
			sessionSeed: actor.sessionSeed,
			messages: llmMessages,
			model,
			signal: controller.signal,
			knowledge: '',
			customProvider,
			options: llmOptions,
			enableRag: false
		})
		assertCurrentAccount(actor.user)
		telemetry.logLlmCall({
			kind: 'chat_http',
			userId: actor.user.id,
			requestedModel: model,
			customProvider,
			result,
			ragHits: refs.length,
			toolTrace: preflight && preflight.toolTrace,
			summary: querySummary,
			startedAt
		})
		try {
			chatLogsRepo.insertChatLog({
				reqId: req.requestId || '',
				conversationId,
				userId: actor.user.id,
				deviceId,
				spotId,
				speciesId,
				question: userQuestion || querySummary,
				answer: result.reply || '',
				provider: result.provider || (customProvider ? 'custom' : 'primary'),
				model: result.model || model,
				errorMsg: ''
			})
		} catch (logErr) {}
		const payload = {
			reply: result.reply,
			model: result.model,
			conversationId,
			refs,
			sceneContext: sceneCtx.summary || null
		}
		if (enableTools) {
			payload.sources = preflight.sources || []
			payload.actions = preflight.actions || []
			payload.toolTrace = preflight.toolTrace || []
		}
		sendOk(res, payload)
	} catch (error) {
		assertCurrentAccount(actor.user)
		const aborted = clientClosed || (error && error.code === 'CLIENT_ABORT')
		telemetry.logLlmCall({
			kind: 'chat_http',
			userId: actor.user.id,
			requestedModel: model,
			customProvider,
			error: aborted ? null : error,
			aborted,
			ragHits: mentioned.length,
			toolTrace: preflight && preflight.toolTrace,
			summary: querySummary,
			startedAt
		})
		try {
			chatLogsRepo.insertChatLog({
				reqId: req.requestId || '',
				conversationId,
				userId: actor.user.id,
				deviceId,
				spotId,
				speciesId,
				question: userQuestion || querySummary,
				answer: '',
				provider: customProvider ? 'custom' : 'primary',
				model,
				errorMsg: aborted ? 'client disconnected' : telemetry.safeErrorText(error)
			})
		} catch (logErr) {}
		if (aborted) return
		throw error
	}
}

/** POST /api/ai/provider-models：用自定义 Key 拉取远端模型列表。 */
async function providerModels(req, res) {
	const actor = guardProvider(req)
	const body = await readBody(req)
	assertCurrentAccount(actor.user)
	const baseUrl = asString(body.baseUrl).trim()
	const apiKey = asString(body.apiKey).trim()
	const protocol = asString(body.protocol).trim() || 'openai'

	if (!baseUrl) {
		throw new HttpError(CODES.PARAM, '请填写自定义接口地址', 400)
	}
	if (!apiKey) {
		throw new HttpError(CODES.PARAM, '请填写 API Key', 400)
	}
	if (protocol !== 'openai' && protocol !== 'anthropic') {
		throw new HttpError(CODES.PARAM, 'protocol 只支持 openai 或 anthropic', 400)
	}

	const result = await withAccountTask(actor.user, signal =>
		llm.listProviderModels({ baseUrl, apiKey, protocol, signal }))
	assertCurrentAccount(actor.user)
	sendOk(res, { models: result.models })
}

/** POST /api/ai/provider-test：测试默认网关或自定义网关的连通性与延迟。 */
async function providerTest(req, res) {
	const actor = guardProvider(req)
	const body = await readBody(req)
	assertCurrentAccount(actor.user)
	const baseUrl = asString(body.baseUrl).trim()
	const apiKey = asString(body.apiKey).trim()
	const protocol = asString(body.protocol).trim() || 'openai'
	const model = asString(body.model).trim()

	if (protocol !== 'openai' && protocol !== 'anthropic') {
		throw new HttpError(CODES.PARAM, 'protocol 只支持 openai 或 anthropic', 400)
	}
	if ((baseUrl && !apiKey) || (!baseUrl && apiKey)) {
		throw new HttpError(CODES.PARAM, '自定义接口地址与 API Key 需要同时填写', 400)
	}

	const startedAt = Date.now()
	const isCustom = Boolean(baseUrl)
	try {
		const result = await withAccountTask(actor.user, signal => llm.testProvider({
			baseUrl, apiKey, protocol, model, signal,
			sessionSeed: actor.sessionSeed
		}))
		assertCurrentAccount(actor.user)
		telemetry.logLlmCall({
			kind: 'provider_test',
			userId: actor.user.id,
			requestedModel: model || config.LLM_MODEL,
			customProvider: isCustom,
			result: {
				provider: result.provider || (isCustom ? 'custom' : 'primary'),
				model: result.model,
				fallbackUsed: result.fallbackUsed,
				latencyMs: result.latencyMs,
				usage: result.usage,
				reply: result.replyPreview
			},
			summary: isCustom ? '自定义网关连通测试' : '默认网关连通测试',
			startedAt
		})
		sendOk(res, {
			ok: true,
			model: result.model,
			latencyMs: result.latencyMs,
			replyPreview: result.replyPreview
		})
	} catch (error) {
		assertCurrentAccount(actor.user)
		telemetry.logLlmCall({
			kind: 'provider_test',
			userId: actor.user.id,
			requestedModel: model || config.LLM_MODEL,
			customProvider: isCustom,
			error,
			summary: isCustom ? '自定义网关连通测试' : '默认网关连通测试',
			startedAt
		})
		throw error
	}
}

async function identify(req, res) {
	const actor = guard(req, 'identify')
	const body = await readBody(req, IDENTIFY_BODY_LIMIT)
	assertCurrentAccount(actor.user)

	const image = stripDataPrefix(body.image).replace(/\s+/g, '')
	if (!image) {
		throw new HttpError(CODES.PARAM, '请提供图片的 base64 内容', 400)
	}
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
		throw new HttpError(CODES.PARAM, '图片内容不是合法的 base64', 400)
	}

	const decoded = Buffer.from(image, 'base64')
	if (!decoded.length) {
		throw new HttpError(CODES.PARAM, '图片内容为空', 400)
	}
	const maxBytes = (Number(config.UPLOAD_MAX_MB) || 5) * 1024 * 1024
	if (decoded.length > maxBytes) {
		throw new HttpError(CODES.PARAM, `图片体积超过 ${config.UPLOAD_MAX_MB || 5}MB 上限`, 413)
	}
	if (!hasValidImageMagic(decoded)) {
		throw new HttpError(415, '文件内容与图片格式不符', 415)
	}

	return withAccountTask(actor.user, signal => runIdentify(res, actor, body, image, signal))
}

async function runIdentify(res, actor, body, image, signal) {
	const startedAt = Date.now()
	const identifyScene = await ecoScene.prepareIdentifyScene(body.geoContext || body.geo_context)
	assertCurrentAccount(actor.user)
	let out
	try {
		out = await baidu.identifyWithMeta(image, {
			signal, geoHint: identifyScene?.geoHint, cacheScope: identifyScene?.cacheScope
		})
	} catch (error) {
		assertCurrentAccount(actor.user)
		telemetry.logAiCall({
			kind: 'identify',
			userId: actor.user.id,
			provider: baidu.isBaiduConfigured() ? 'baidu' : 'bailian_vl',
			model: baidu.isBaiduConfigured() ? 'baidu-classify' : config.VISION_MODEL,
			status: 'error',
			latencyMs: Date.now() - startedAt,
			summary: '图像识别调用失败',
			errorMessage: telemetry.safeErrorText(error)
		})
		throw error
	}

	assertCurrentAccount(actor.user)
	const results = out.results
	const meta = out.meta || {}
	const rawMatchedResults = results.map((item) => {
		const matched = speciesKb.matchSpeciesByName(item.name)
		const extra = matched ? {} : { unlistedCard: speciesKb.buildUnlistedCard(item.name) }
		return Object.assign({}, item, { matched: matched }, extra)
	})
	const matchedResults = ecoScene.enrichIdentifyResultsWithScene(rawMatchedResults, identifyScene)
	const kbHits = matchedResults.filter((item) => Boolean(item.matched)).length
	const topItem = matchedResults[0] || results[0]
	const status = meta.cacheHit ? 'cache_hit' : (meta.fallbackUsed ? 'fallback_ok' : 'ok')
	telemetry.logAiCall({
		kind: 'identify',
		userId: actor.user.id,
		provider: meta.provider || 'baidu',
		model: meta.model || 'baidu-classify',
		status,
		latencyMs: meta.latencyMs || (Date.now() - startedAt),
		ragHits: kbHits,
		replyChars: results.length,
		fallbackUsed: Boolean(meta.fallbackUsed),
		cacheHit: Boolean(meta.cacheHit),
		summary: topItem ? (topItem.name + ' (' + topItem.score + '%)') : '未命中生物候选'
	})
	sendOk(res, {
		results: matchedResults,
		sceneContext: identifyScene ? identifyScene.summary : null
	})
}

const TTS_LIMIT = 30
const TTS_TEXT_MAX = 300

/**
 * 语音播报：GET /api/ai/tts?text=... 或 POST /api/ai/tts { text }。
 * 游客与登录用户都能用，按用户 / IP 每分钟 30 次；超出 300 字自动截断。
 */
async function ttsAudio(req, res, ctx) {
	const user = optionalActiveUser(req)
	let raw = ''
	if (req.method === 'POST') {
		const body = await readBody(req)
		raw = asString(body.text)
	} else {
		raw = asString(ctx.url.searchParams.get('text'))
	}

	const text = raw.replace(/\s+/g, ' ').trim()
	const chars = Array.from(text)
	if (!chars.length) {
		throw new HttpError(CODES.PARAM, '请输入要朗读的文本', 400)
	}
	const clipped = chars.slice(0, TTS_TEXT_MAX).join('')

	assertCurrentAccount(user)
	const ip = clientIp(req)
	const key = user ? 'tts:' + user.id : 'tts-ip:' + ip
	if (rate.tooMany(key, TTS_LIMIT, RATE_WINDOW)) {
		throw new HttpError(CODES.RATE_LIMIT, '语音播报太频繁，请稍后再试', 429)
	}
	rate.record(key)

	const startedAt = Date.now()
	let synthesized
	try {
		synthesized = await withAccountTask(user, signal => tts.synthesizeWithMeta(clipped, signal))
	} catch (error) {
		assertCurrentAccount(user)
		telemetry.logAiCall({
			kind: 'tts',
			userId: user ? user.id : '',
			provider: 'tts',
			model: 'tts-fallback-chain',
			status: 'error',
			latencyMs: Date.now() - startedAt,
			summary: clipped.slice(0, 40),
			errorMessage: telemetry.safeErrorText(error)
		})
		throw error
	}
	assertCurrentAccount(user)
	const buffer = synthesized.buffer
	const meta = synthesized.meta || {}
	telemetry.logAiCall({
		kind: 'tts',
		userId: user ? user.id : '',
		provider: meta.channel || 'tts',
		model: meta.model || 'tts',
		status: meta.cacheHit ? 'cache_hit' : (meta.fallbackUsed ? 'fallback_ok' : 'ok'),
		latencyMs: meta.latencyMs || (Date.now() - startedAt),
		replyChars: buffer.length,
		fallbackUsed: Boolean(meta.fallbackUsed),
		cacheHit: Boolean(meta.cacheHit),
		summary: clipped.slice(0, 40)
	})
	if (res.writableEnded) return
	res.writeHead(200, {
		'Content-Type': 'audio/mpeg',
		'Content-Length': buffer.length,
		'Accept-Ranges': 'bytes',
		'Cache-Control': 'public, max-age=86400',
		'Access-Control-Allow-Origin': '*',
		'X-Content-Type-Options': 'nosniff'
	})
	res.end(buffer)
}

module.exports = { models, chat, identify, tts: ttsAudio, providerModels, providerTest }
