const crypto = require('node:crypto')
const config = require('../config')
const rate = require('../core/rate-limit')
const { assertCurrentAccount, trackAccountSession } = require('../core/account-sessions')
const llm = require('../clients/llm')
const speciesKb = require('../services/species-kb')
const tokenLib = require('../core/token')
const db = require('../core/db')
const telemetry = require('../services/telemetry')
const promptBudget = require('../services/prompt-budget')
const ecoScene = require('../services/eco-scene')
const agentRunner = require('../services/agent/runner')
const chatLogsRepo = require('../repositories/chat-logs')
const { logError } = require('../core/http')
const { CODES, HttpError } = require('../core/errors')
const { asString } = require('../core/validate')

const RATE_WINDOW = 60 * 1000
const CHAT_USER_LIMIT = 20

function resolveUser(rawToken) {
	const text = String(rawToken || '').trim()
	if (!text) return null
	try {
		const payload = tokenLib.verifyToken(text)
		const row = db.findById(payload.uid)
		if (!row || row.account_state === 'merged' || Number(row.token_version) !== payload.version) return null
		return row
	} catch (error) {
		// 连接本身允许游客建立；chat 时会再强制要求非空 user
		return null
	}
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
		return { role: role, content: content }
	})
}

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

function guardChat(user) {
	const key = 'ws-chat:' + user.id
	if (rate.tooMany(key, CHAT_USER_LIMIT, RATE_WINDOW)) {
		throw new HttpError(CODES.RATE_LIMIT, '聊天太频繁，请稍后再试', 429)
	}
	rate.record(key)
}

function sendError(conn, reqId, error) {
	const known = error instanceof HttpError
	if (!known) logError('[ws] chat error:', error)
	conn.sendJson({
		type: 'error',
		reqId: reqId || '',
		code: known ? error.code : CODES.SERVER,
		message: known ? error.message : '服务开小差了，请稍后再试'
	})
}

function pickModel(body, customProvider) {
	if (customProvider) {
		const model = asString(body.model).trim()
		if (!model) throw new HttpError(CODES.PARAM, '请填写模型名称')
		if (Array.from(model).length > 80) throw new HttpError(CODES.PARAM, '模型名称最多 80 字')
		return model
	}
	const model = asString(body.model).trim() || config.LLM_MODEL
	if (!llm.isModelAllowed(model)) {
		throw new HttpError(CODES.PARAM, '不支持的模型：' + model)
	}
	return model
}

async function handleChat(conn, state, msg) {
	const reqId = asString(msg.reqId).trim() || 'r_' + Date.now() + '_' + Math.random().toString(16).slice(2, 8)
	if (Array.from(reqId).length > 80) {
		throw new HttpError(CODES.PARAM, 'reqId 最多 80 字')
	}
	if (state.inflight.has(reqId)) {
		throw new HttpError(CODES.PARAM, '该 reqId 正在生成，请先 abort 或换一个 reqId')
	}

	// 强制登录：未登录/失效 token 直接 401；已停用账号禁止写操作返 403（堵死 WS 旁路）
	const user = resolveUser(msg.token || state.token)
	if (!user) {
		throw new HttpError(CODES.UNAUTHORIZED, '请先登录后再使用 AI 智能问答功能', 401)
	}
	const userStatus = user.status === undefined || user.status === null ? 1 : Number(user.status)
	if (userStatus !== 1) {
		throw new HttpError(403, '账号已被停用，当前仅支持浏览', 403)
	}
	guardChat(user)

	const messages = readMessages(msg.messages)
	const options = readOptions(msg.options)
	const customProvider = readCustomProvider(msg.customProvider)
	const model = pickModel(msg, customProvider)
	const enableRag = msg.enableRag !== false
	const enableTools = msg.enableTools === true || (msg.enableTools !== false && enableRag)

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

	const rawGeoContext = msg.geoContext || msg.geo_context || null
	const controller = new AbortController()
	const record = { controller, aborted: false, revoked: false }
	state.inflight.set(reqId, record)
	const startedAt = Date.now()
	const querySummary = telemetry.summarizeMessages(messages)
	let streamedReply = ''
	const conversationId = asString(msg.conversationId || msg.conversation_id).trim().slice(0, 64) || crypto.randomUUID()
	let spotId = null
	let speciesId = null
	let refs = []
	let preflight = { toolTrace: [], extraKnowledge: '', extraRefs: [], sources: [], actions: [], usedWeb: false }
	// 单条消息可以自带 token，任务归属以本轮鉴权结果为准。
	const release = trackAccountSession(user.id, () => {
		record.revoked = true
		abortChat(conn, state, reqId, record)
	})

	try {
		if (enableRag || rawGeoContext || enableTools) {
			conn.sendJson({
				type: 'status',
				reqId: reqId,
				stage: 'rag',
				message: rawGeoContext ? '正在结合当前位置海况与海洋知识库…' : '正在检索海洋图鉴与准备工具…'
			})
		}

		const mentioned = enableRag ? speciesKb.extractMentionedSpecies(userTexts.join('\n'), 3) : []
		const kbText = enableRag ? speciesKb.buildKnowledgePrompt(mentioned) : ''
		const spotGuideRag = enableRag ? ecoScene.buildSpotGuideRagPrompt(userTexts.join('\n'), 4) : ''
		const sceneCtx = await ecoScene.buildAiSceneContext(rawGeoContext)
		if (record.aborted) return
		assertCurrentAccount(user)

		preflight = enableTools
			? await agentRunner.runAgentPreflight({
				userQuestion,
				mentionedSpecies: mentioned,
				hasSpotGuideRag: Boolean(spotGuideRag),
				geoContext: rawGeoContext,
				signal: controller.signal,
				onToolStart: (info) => {
					if (record.aborted) return
					conn.sendJson({
						type: 'tool_start',
						reqId: reqId,
						callId: info.callId,
						tool: info.tool,
						label: info.label,
						argsSummary: info.argsSummary || ''
					})
				},
				onToolDone: (info) => {
					if (record.aborted) return
					conn.sendJson({
						type: 'tool_done',
						reqId: reqId,
						callId: info.callId,
						tool: info.tool,
						label: info.label,
						argsSummary: info.argsSummary || '',
						ok: Boolean(info.ok),
						cached: Boolean(info.cached),
						durationMs: Number(info.durationMs) || 0,
						summary: info.summary || ''
					})
				}
			})
			: { toolTrace: [], extraKnowledge: '', extraRefs: [], sources: [], actions: [], usedWeb: false }

		if (record.aborted) return
		assertCurrentAccount(user)

		const knowledge = [sceneCtx.promptText, spotGuideRag, kbText, preflight.extraKnowledge].filter(Boolean).join('\n\n')
		const seenRefId = new Set()
		refs = []
		for (const item of mentioned.map(speciesKb.toMatched).concat(preflight.extraRefs || [])) {
			if (!item || !item.id || seenRefId.has(item.id)) continue
			seenRefId.add(item.id)
			refs.push(item)
		}

		// v3.0/v4.0 上下文预算裁剪：先成对裁旧历史 -> 再截知识库尾部 -> 绝不截本轮提问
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
		const rawSpotId = Number(msg.spotId !== undefined ? msg.spotId : msg.spot_id)
		spotId = Number.isInteger(rawSpotId) && rawSpotId > 0 ? rawSpotId : (sceneCtx.spotId || null)
		const rawSpeciesId = Number(msg.speciesId !== undefined ? msg.speciesId : msg.species_id)
		speciesId = Number.isInteger(rawSpeciesId) && rawSpeciesId > 0
			? rawSpeciesId
			: (mentioned[0] ? Number(mentioned[0].id) || null : null)

		// 契约要求先推 refs，再开始流式正文
		conn.sendJson({ type: 'refs', reqId: reqId, refs: refs })
		conn.sendJson({
			type: 'status',
			reqId: reqId,
			stage: 'thinking',
			message: preflight.toolTrace.length
				? '已汇总工具检索结果，正在组织回答…'
				: 'DeepSeek 正在深度思考与组织回答…'
		})

		const result = await llm.streamChat({
			sessionSeed: user.id,
			messages: llmMessages,
			model: model,
			signal: controller.signal,
			knowledge: '',
			customProvider: customProvider,
			options: llmOptions,
			enableRag: false,
			onDelta: (piece) => {
				if (record.aborted) return
				streamedReply += piece
				conn.sendJson({ type: 'delta', reqId: reqId, content: piece })
			},
			onReasoning: (piece) => {
				if (record.aborted || !piece) return
				conn.sendJson({ type: 'reasoning', reqId: reqId, content: piece })
			}
		})
		if (record.revoked) return
		assertCurrentAccount(user)
		if (record.aborted) {
			telemetry.logLlmCall({
				kind: 'chat_ws',
				userId: user.id,
				requestedModel: model,
				customProvider,
				result,
				aborted: true,
				ragHits: refs.length,
				toolTrace: preflight && preflight.toolTrace,
				summary: querySummary,
				startedAt
			})
			try {
				chatLogsRepo.insertChatLog({
					reqId,
					conversationId,
					userId: user.id,
					deviceId: String(user.device_id || ''),
					spotId,
					speciesId,
					question: userQuestion || querySummary,
					answer: streamedReply || (result && result.reply) || '',
					provider: (result && result.provider) || (customProvider ? 'custom' : 'primary'),
					model: (result && result.model) || model,
					errorMsg: 'client aborted'
				})
			} catch (logErr) {}
			return
		}
		telemetry.logLlmCall({
			kind: 'chat_ws',
			userId: user.id,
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
				reqId,
				conversationId,
				userId: user.id,
				deviceId: String(user.device_id || ''),
				spotId,
				speciesId,
				question: userQuestion || querySummary,
				answer: result.reply || streamedReply || '',
				provider: result.provider || (customProvider ? 'custom' : 'primary'),
				model: result.model || model,
				errorMsg: ''
			})
		} catch (logErr) {}
		conn.sendJson({
			type: 'done',
			reqId: reqId,
			reply: result.reply,
			model: result.model,
			conversationId,
			refs: refs,
			reasoning: result.reasoning || '',
			sources: preflight.sources || [],
			actions: preflight.actions || [],
			toolTrace: preflight.toolTrace || []
		})
	} catch (error) {
		if (record.revoked) return
		try {
			assertCurrentAccount(user)
		} catch (accountError) {
			// 已取消的请求不能再给复用该 reqId 的新请求补发错误。
			if (!record.aborted) throw accountError
			if (!(accountError instanceof HttpError)) logError('[ws] account check failed:', accountError)
			return
		}
		const aborted = record.aborted || (error && error.code === 'CLIENT_ABORT')
		telemetry.logLlmCall({
			kind: 'chat_ws',
			userId: user.id,
			requestedModel: model,
			customProvider,
			error: aborted ? null : error,
			aborted,
			ragHits: refs.length,
			toolTrace: preflight && preflight.toolTrace,
			summary: querySummary,
			startedAt
		})
		try {
			chatLogsRepo.insertChatLog({
				reqId,
				conversationId,
				userId: user.id,
				deviceId: String(user.device_id || ''),
				spotId,
				speciesId,
				question: userQuestion || querySummary,
				answer: streamedReply,
				provider: customProvider ? 'custom' : 'primary',
				model,
				errorMsg: aborted ? 'client aborted' : telemetry.safeErrorText(error)
			})
		} catch (logErr) {}
		if (aborted) {
			if (!record.aborted) conn.sendJson({ type: 'aborted', reqId: reqId })
			return
		}
		sendError(conn, reqId, error)
	} finally {
		release()
		// 终态发出后 reqId 可立即复用，旧任务收尾不能删除新任务。
		if (state.inflight.get(reqId) === record) state.inflight.delete(reqId)
	}
}

function abortChat(conn, state, reqId, record) {
	if (!record || state.inflight.get(reqId) !== record) return
	state.inflight.delete(reqId)
	record.aborted = true
	record.controller.abort()
	if (conn.closed) return
	try {
		conn.sendJson({ type: 'aborted', reqId })
	} catch (error) {
		// 单条连接的写失败不能阻断其他会话的撤销。
		logError('[ws] abort notification failed:', error)
	}
}

async function handleMessage(conn, state, raw) {
	let msg
	try {
		msg = JSON.parse(String(raw))
	} catch (error) {
		throw new HttpError(CODES.PARAM, '消息不是合法 JSON')
	}
	if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
		throw new HttpError(CODES.PARAM, '消息必须是 JSON 对象')
	}

	const type = asString(msg.type).trim()
	if (type === 'ping') {
		conn.sendJson({ type: 'pong', time: msg.time, serverTime: Date.now() })
		return
	}
	if (type === 'abort') {
		const reqId = asString(msg.reqId).trim()
		abortChat(conn, state, reqId, state.inflight.get(reqId))
		return
	}
	if (type === 'chat') {
		const reqId = asString(msg.reqId).trim()
		try {
			await handleChat(conn, state, msg)
		} catch (error) {
			sendError(conn, reqId, error)
		}
		return
	}
	throw new HttpError(CODES.PARAM, '不支持的消息类型：' + (type || '（空）'))
}

/** HTTP Upgrade 成功后由 lib/ws.js 回调 */
function onConnection(conn, req) {
	let url = null
	try {
		url = new URL(String(req.url || ''), 'http://localhost')
	} catch (error) {
		url = null
	}
	const token = url ? String(url.searchParams.get('token') || '') : ''
	const owner = resolveUser(token)
	const release = owner && trackAccountSession(owner.id, () => {
		state.token = ''
		conn.close(1008, 'Session revoked')
	})
	const state = {
		token: token,
		inflight: new Map()
	}

	conn.sendJson({
		type: 'welcome',
		time: Date.now(),
		defaultModel: config.LLM_MODEL,
		models: config.LLM_MODELS.slice(),
		capabilities: {
			tools: true,
			webSearch: Boolean(config.AGENT_WEB_SEARCH_ENABLED)
		}
	})

	conn.onMessage((raw) => {
		handleMessage(conn, state, raw).catch((error) => {
			sendError(conn, '', error)
		})
	})

	conn.onClose(() => {
		if (release) release()
		for (const record of state.inflight.values()) {
			record.aborted = true
			record.controller.abort()
		}
		state.inflight.clear()
	})
}

module.exports = { onConnection }
