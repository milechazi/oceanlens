const config = require('../config')
const db = require('../core/db')
const llm = require('../clients/llm')
const baidu = require('../clients/baidu')
const tts = require('../clients/tts')
const speciesKb = require('./species-kb')
const wsServer = require('../core/ws')

/**
 * AI 模型调用统计、脱敏摘要与运行态健康快照收集器。
 * 记录失败只打日志，绝不阻塞 AI 主流程。
 */

function safeErrorText(error) {
	if (!error) return ''
	const message = typeof error === 'string' ? error : (error.message || String(error))
	return String(message || '').replace(/\s+/g, ' ').trim().slice(0, 220)
}

function summarizeMessages(messages) {
	if (!Array.isArray(messages)) return ''
	for (let i = messages.length - 1; i >= 0; i -= 1) {
		const msg = messages[i]
		if (msg && msg.role === 'user' && msg.content) {
			return String(msg.content).replace(/\s+/g, ' ').trim().slice(0, 60)
		}
	}
	return ''
}

function logAiCall(entry) {
	try {
		return db.insertAiCallLog(entry)
	} catch (error) {
		console.error('[telemetry] 写入模型调用日志失败：', error)
		return null
	}
}

/** 统一写入 HTTP / WebSocket 对话或连通测试的调用记录 */
function logLlmCall({ kind, userId, requestedModel, customProvider, result, error, aborted, ragHits, toolTrace, summary, startedAt }) {
	const elapsed = Math.max(0, Date.now() - (Number(startedAt) || Date.now()))
	const meta = (error && error.telemetry) || {}
	const defaultProvider = customProvider ? 'custom' : 'primary'
	const traceList = Array.isArray(toolTrace) ? toolTrace : []

	if (aborted) {
		return logAiCall({
			kind: kind || 'chat_ws',
			userId: userId || '',
			provider: (result && result.provider) || meta.provider || defaultProvider,
			requestedModel: requestedModel || '',
			model: (result && result.model) || meta.model || requestedModel || '',
			status: 'aborted',
			latencyMs: (result && result.latencyMs) || elapsed,
			firstTokenMs: (result && result.firstTokenMs) || 0,
			reasoningChars: String((result && result.reasoning) || '').length,
			replyChars: String((result && result.reply) || '').length,
			ragHits: Number(ragHits) || 0,
			toolCallCount: traceList.length,
			toolTrace: traceList,
			summary: summary || ''
		})
	}

	if (error) {
		return logAiCall({
			kind: kind || 'chat_http',
			userId: userId || '',
			provider: meta.provider || defaultProvider,
			requestedModel: requestedModel || '',
			model: meta.model || requestedModel || '',
			status: 'error',
			latencyMs: elapsed,
			ragHits: Number(ragHits) || 0,
			fallbackUsed: Boolean(meta.fallbackUsed),
			toolCallCount: traceList.length,
			toolTrace: traceList,
			summary: summary || '',
			errorMessage: safeErrorText(error)
		})
	}

	const usage = (result && result.usage) || {}
	const fallbackUsed = Boolean(result && result.fallbackUsed)
	return logAiCall({
		kind: kind || 'chat_http',
		userId: userId || '',
		provider: (result && result.provider) || defaultProvider,
		requestedModel: requestedModel || '',
		model: (result && result.model) || requestedModel || '',
		status: fallbackUsed ? 'fallback_ok' : 'ok',
		latencyMs: (result && result.latencyMs) || elapsed,
		firstTokenMs: (result && result.firstTokenMs) || 0,
		promptTokens: Number(usage.promptTokens) || 0,
		completionTokens: Number(usage.completionTokens) || 0,
		totalTokens: Number(usage.totalTokens) || 0,
		reasoningChars: String((result && result.reasoning) || '').length,
		replyChars: String((result && result.reply) || '').length,
		ragHits: Number(ragHits) || 0,
		fallbackUsed: fallbackUsed,
		toolCallCount: traceList.length,
		toolTrace: traceList,
		summary: summary || ''
	})
}

function getSystemTelemetry() {
	const dbStats = db.getAiCallTelemetry()
	const mem = process.memoryUsage()
	return {
		summary: dbStats.summary,
		byModel: dbStats.byModel,
		byKind: dbStats.byKind,
		byProvider: dbStats.byProvider,
		runtime: {
			version: config.VERSION,
			nodeVersion: process.version,
			uptimeSec: Math.floor(process.uptime()),
			rssMb: Math.round((mem.rss / 1048576) * 10) / 10,
			heapUsedMb: Math.round((mem.heapUsed / 1048576) * 10) / 10,
			wsConnections: wsServer.connectionCount(),
			aiGuestDailyLimit: config.AI_GUEST_DAILY_LIMIT,
			llm: llm.getRuntimeStatus(),
			vision: baidu.getRuntimeStatus(),
			tts: tts.getRuntimeStatus(),
			kbCache: speciesKb.getCacheStatus()
		}
	}
}

module.exports = {
	safeErrorText,
	summarizeMessages,
	logAiCall,
	logLlmCall,
	getSystemTelemetry
}
