const { getDb } = require('../core/db-core')
const { CODES, HttpError } = require('../core/errors')

const AI_LOG_KINDS = ['chat_ws', 'chat_http', 'identify', 'tts', 'provider_test']
const AI_LOG_STATUSES = ['ok', 'fallback_ok', 'cache_hit', 'aborted', 'error']
const AI_LOG_MAX_ROWS = 2000
const AI_LOG_TRIM_THRESHOLD = 2400
let aiLogInsertSeq = 0

function countAiLogs() {
	const row = getDb().prepare('SELECT COUNT(*) AS n FROM ai_call_logs').get()
	return row ? Number(row.n) : 0
}

function redactSecretText(value, maxLen = 200) {
	return String(value || '')
		.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
		.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
		.replace(/((?:api_?key|access_token|token|secret)=)[^&\s]+/gi, '$1***')
		.replace(/[\r\n\t]+/g, ' ')
		.trim()
		.slice(0, maxLen)
}

function nonNegInt(value) {
	const num = Number(value)
	return Number.isFinite(num) && num > 0 ? Math.round(num) : 0
}

function sanitizeToolTrace(rawTrace) {
	if (!Array.isArray(rawTrace) || rawTrace.length === 0) return []
	return rawTrace.slice(0, 12).map((item) => ({
		tool: String((item && item.tool) || '').trim().slice(0, 48),
		label: String((item && item.label) || '').trim().slice(0, 64),
		ok: Boolean(item && item.ok !== false),
		cached: Boolean(item && item.cached),
		durationMs: nonNegInt(item && (item.durationMs !== undefined ? item.durationMs : item.ms)),
		summary: redactSecretText((item && item.summary) || '', 120)
	}))
}

function parseToolTraceJson(raw) {
	if (!raw) return []
	try {
		const parsed = JSON.parse(String(raw))
		return Array.isArray(parsed) ? parsed : []
	} catch {
		return []
	}
}

function insertAiCallLog(entry = {}) {
	const db = getDb()
	const kind = String(entry.kind || 'chat_http').trim().slice(0, 24) || 'chat_http'
	const status = AI_LOG_STATUSES.includes(entry.status) ? entry.status : 'ok'
	const createdAt = nonNegInt(entry.createdAt) || Date.now()
	const traceList = sanitizeToolTrace(entry.toolTrace)
	const toolCallCount = entry.toolCallCount !== undefined ? nonNegInt(entry.toolCallCount) : traceList.length

	const info = db.prepare(`
		INSERT INTO ai_call_logs (
			kind, user_id, provider, requested_model, model, status,
			latency_ms, first_token_ms, prompt_tokens, completion_tokens, total_tokens,
			reasoning_chars, reply_chars, rag_hits, fallback_used, cache_hit,
			tool_call_count, tool_trace_json,
			summary, error_message, created_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
	`).run(
		kind,
		String(entry.userId || '').slice(0, 64),
		String(entry.provider || '').slice(0, 32),
		String(entry.requestedModel || '').slice(0, 80),
		String(entry.model || '').slice(0, 80),
		status,
		nonNegInt(entry.latencyMs),
		nonNegInt(entry.firstTokenMs),
		nonNegInt(entry.promptTokens),
		nonNegInt(entry.completionTokens),
		nonNegInt(entry.totalTokens),
		nonNegInt(entry.reasoningChars),
		nonNegInt(entry.replyChars),
		nonNegInt(entry.ragHits),
		entry.fallbackUsed ? 1 : 0,
		entry.cacheHit ? 1 : 0,
		toolCallCount,
		JSON.stringify(traceList),
		redactSecretText(entry.summary || '', 120),
		redactSecretText(entry.errorMessage || '', 240),
		createdAt
	)

	aiLogInsertSeq += 1
	if (aiLogInsertSeq % 50 === 0) {
		const total = countAiLogs()
		if (total > AI_LOG_TRIM_THRESHOLD) {
			db.prepare(`
				DELETE FROM ai_call_logs
				WHERE id NOT IN (
					SELECT id FROM ai_call_logs ORDER BY created_at DESC, id DESC LIMIT ?
				)
			`).run(AI_LOG_MAX_ROWS)
		}
	}

	return { id: Number(info.lastInsertRowid), createdAt }
}

function averageMs(sum, count) {
	return count > 0 ? Math.round(sum / count) : 0
}

function getAiCallTelemetry() {
	const db = getDb()
	const archived = db.prepare(`
		SELECT COALESCE(SUM(calls), 0) AS calls, COALESCE(SUM(successes), 0) AS successes,
			COALESCE(SUM(errors), 0) AS errors, COALESCE(SUM(aborted), 0) AS aborted,
			COALESCE(SUM(fallbacks), 0) AS fallbacks, COALESCE(SUM(cache_hits), 0) AS cache_hits,
			COALESCE(SUM(latency_sum), 0) AS latency_sum, COALESCE(SUM(latency_count), 0) AS latency_count,
			COALESCE(SUM(first_token_sum), 0) AS first_token_sum, COALESCE(SUM(first_token_count), 0) AS first_token_count,
			COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens, COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
			COALESCE(SUM(total_tokens), 0) AS total_tokens, COALESCE(SUM(reasoning_chars), 0) AS reasoning_chars,
			COALESCE(SUM(reply_chars), 0) AS reply_chars
		FROM privacy_ai_totals
	`).get()
	const since24h = Date.now() - 24 * 60 * 60 * 1000
	const raw = db.prepare(`
		SELECT
			COUNT(*) AS total_calls,
			COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS calls_24h,
			COALESCE(SUM(CASE WHEN status IN ('ok', 'fallback_ok', 'cache_hit') THEN 1 ELSE 0 END), 0) AS success_calls,
			COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS error_calls,
			COALESCE(SUM(CASE WHEN status = 'aborted' THEN 1 ELSE 0 END), 0) AS aborted_calls,
			COALESCE(SUM(CASE WHEN fallback_used = 1 THEN 1 ELSE 0 END), 0) AS fallback_calls,
			COALESCE(SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END), 0) AS cache_hit_calls,
			COALESCE(SUM(CASE WHEN latency_ms > 0 THEN latency_ms END), 0) AS latency_sum,
			COUNT(CASE WHEN latency_ms > 0 THEN 1 END) AS latency_count,
			COALESCE(SUM(CASE WHEN first_token_ms > 0 THEN first_token_ms END), 0) AS first_token_sum,
			COUNT(CASE WHEN first_token_ms > 0 THEN 1 END) AS first_token_count,
			COALESCE(SUM(prompt_tokens), 0) AS total_prompt_tokens,
			COALESCE(SUM(completion_tokens), 0) AS total_completion_tokens,
			COALESCE(SUM(total_tokens), 0) AS total_tokens,
			COALESCE(SUM(reasoning_chars), 0) AS total_reasoning_chars,
			COALESCE(SUM(CASE WHEN kind IN ('chat_ws', 'chat_http', 'provider_test') THEN reply_chars ELSE 0 END), 0) AS total_reply_chars
		FROM ai_call_logs
	`).get(since24h) || {}

	const successCalls = Number(raw.success_calls) || 0
	const errorCalls = Number(raw.error_calls) || 0
	const archivedSuccesses = Number(archived.successes) || 0
	const archivedErrors = Number(archived.errors) || 0
	const finishedCalls = successCalls + errorCalls + archivedSuccesses + archivedErrors
	const successRate = finishedCalls > 0 ? Math.round(((successCalls + archivedSuccesses) / finishedCalls) * 1000) / 10 : null

	const byModel = db.prepare(`
		SELECT
			CASE WHEN model <> '' THEN model ELSE requested_model END AS model_name,
			COUNT(*) AS calls,
			COALESCE(SUM(CASE WHEN status IN ('ok', 'fallback_ok', 'cache_hit') THEN 1 ELSE 0 END), 0) AS success_calls,
			COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS error_calls,
			COALESCE(SUM(CASE WHEN fallback_used = 1 THEN 1 ELSE 0 END), 0) AS fallback_calls,
			ROUND(AVG(CASE WHEN latency_ms > 0 THEN latency_ms END)) AS avg_latency_ms,
			COALESCE(SUM(total_tokens), 0) AS total_tokens,
			COALESCE(SUM(reasoning_chars), 0) AS reasoning_chars,
			COALESCE(SUM(reply_chars), 0) AS reply_chars,
			MAX(created_at) AS last_called_at
		FROM ai_call_logs
		GROUP BY model_name
		ORDER BY calls DESC, last_called_at DESC
		LIMIT 20
	`).all().map((row) => ({
		model: String(row.model_name || '未指定'),
		calls: Number(row.calls) || 0,
		successCalls: Number(row.success_calls) || 0,
		errorCalls: Number(row.error_calls) || 0,
		fallbackCalls: Number(row.fallback_calls) || 0,
		avgLatencyMs: Number(row.avg_latency_ms) || 0,
		totalTokens: Number(row.total_tokens) || 0,
		reasoningChars: Number(row.reasoning_chars) || 0,
		replyChars: Number(row.reply_chars) || 0,
		lastCalledAt: Number(row.last_called_at) || 0
	}))

	// 匿名归档仅保留通道，模型、供应商和最近 24 小时仍以现存明细为准。
	const byKind = db.prepare(`
		WITH totals AS (
			SELECT kind, calls, successes, errors, cache_hits, latency_sum, latency_count
			FROM privacy_ai_totals
			UNION ALL
			SELECT kind, COUNT(*), SUM(status IN ('ok', 'fallback_ok', 'cache_hit')),
				SUM(status = 'error'), SUM(cache_hit = 1),
				SUM(CASE WHEN latency_ms > 0 THEN latency_ms ELSE 0 END), SUM(latency_ms > 0)
			FROM ai_call_logs GROUP BY kind
		)
		SELECT kind, SUM(calls) AS calls, SUM(successes) AS success_calls,
			SUM(errors) AS error_calls, SUM(cache_hits) AS cache_hit_calls,
			SUM(latency_sum) AS latency_sum, SUM(latency_count) AS latency_count
		FROM totals
		GROUP BY kind
		ORDER BY calls DESC
	`).all().map((row) => ({
		kind: String(row.kind || ''),
		calls: Number(row.calls) || 0,
		successCalls: Number(row.success_calls) || 0,
		errorCalls: Number(row.error_calls) || 0,
		cacheHitCalls: Number(row.cache_hit_calls) || 0,
		avgLatencyMs: averageMs(row.latency_sum, row.latency_count)
	}))

	const byProvider = db.prepare(`
		SELECT
			provider,
			COUNT(*) AS calls,
			COALESCE(SUM(CASE WHEN status IN ('ok', 'fallback_ok', 'cache_hit') THEN 1 ELSE 0 END), 0) AS success_calls,
			COALESCE(SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END), 0) AS error_calls,
			ROUND(AVG(CASE WHEN latency_ms > 0 THEN latency_ms END)) AS avg_latency_ms
		FROM ai_call_logs
		GROUP BY provider
		ORDER BY calls DESC
	`).all().map((row) => ({
		provider: String(row.provider || 'unknown'),
		calls: Number(row.calls) || 0,
		successCalls: Number(row.success_calls) || 0,
		errorCalls: Number(row.error_calls) || 0,
		avgLatencyMs: Number(row.avg_latency_ms) || 0
	}))

	return {
		summary: {
			totalCalls: (Number(raw.total_calls) || 0) + Number(archived.calls || 0),
			calls24h: Number(raw.calls_24h) || 0,
			successCalls: successCalls + Number(archived.successes || 0),
			errorCalls: errorCalls + Number(archived.errors || 0),
			abortedCalls: (Number(raw.aborted_calls) || 0) + Number(archived.aborted || 0),
			fallbackCalls: (Number(raw.fallback_calls) || 0) + Number(archived.fallbacks || 0),
			cacheHitCalls: (Number(raw.cache_hit_calls) || 0) + Number(archived.cache_hits || 0),
			successRate,
			avgLatencyMs: averageMs(raw.latency_sum + archived.latency_sum, raw.latency_count + archived.latency_count),
			avgFirstTokenMs: averageMs(raw.first_token_sum + archived.first_token_sum, raw.first_token_count + archived.first_token_count),
			totalPromptTokens: raw.total_prompt_tokens + archived.prompt_tokens,
			totalCompletionTokens: raw.total_completion_tokens + archived.completion_tokens,
			totalTokens: raw.total_tokens + archived.total_tokens,
			totalReasoningChars: raw.total_reasoning_chars + archived.reasoning_chars,
			totalReplyChars: raw.total_reply_chars + archived.reply_chars
		},
		byModel,
		byKind,
		byProvider
	}
}

function listAiCallLogsAdmin(options = {}) {
	const db = getDb()
	const kind = String(options.kind || '').trim()
	if (kind && AI_LOG_KINDS.indexOf(kind) < 0) {
		throw new HttpError(CODES.PARAM, 'kind 只能是 chat_ws / chat_http / identify / tts / provider_test', 400)
	}
	const status = String(options.status || '').trim()
	if (status && AI_LOG_STATUSES.indexOf(status) < 0) {
		throw new HttpError(CODES.PARAM, 'status 只能是 ok / fallback_ok / cache_hit / aborted / error', 400)
	}
	const modelFilter = String(options.model || '').trim().toLowerCase()
	const limit = Math.min(100, Math.max(1, Number(options.limit) || 20))
	const offset = Math.max(0, Number(options.offset) || 0)

	const clauses = []
	const params = []
	if (kind) {
		clauses.push('l.kind = ?')
		params.push(kind)
	}
	if (status) {
		clauses.push('l.status = ?')
		params.push(status)
	}
	if (modelFilter) {
		clauses.push('(LOWER(l.model) LIKE ? OR LOWER(l.requested_model) LIKE ?)')
		const like = '%' + modelFilter + '%'
		params.push(like, like)
	}
	const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : ''

	const totalRow = db.prepare('SELECT COUNT(*) AS n FROM ai_call_logs l' + where).get(...params)
	const rows = db.prepare(`
		SELECT l.*, u.username, u.nickname
		FROM ai_call_logs l
		LEFT JOIN users u ON u.id = l.user_id
		${where}
		ORDER BY l.created_at DESC, l.id DESC
		LIMIT ? OFFSET ?
	`).all(...params, limit, offset)

	return {
		total: Number(totalRow && totalRow.n) || 0,
		list: rows.map((row) => ({
			id: Number(row.id),
			kind: row.kind,
			userId: row.user_id || '',
			username: row.username || (row.user_id ? row.user_id : '游客'),
			nickname: row.nickname || (row.user_id ? row.user_id : '游客'),
			provider: row.provider || '',
			requestedModel: row.requested_model || '',
			model: row.model || '',
			status: row.status,
			latencyMs: Number(row.latency_ms) || 0,
			firstTokenMs: Number(row.first_token_ms) || 0,
			promptTokens: Number(row.prompt_tokens) || 0,
			completionTokens: Number(row.completion_tokens) || 0,
			totalTokens: Number(row.total_tokens) || 0,
			reasoningChars: Number(row.reasoning_chars) || 0,
			replyChars: Number(row.reply_chars) || 0,
			ragHits: Number(row.rag_hits) || 0,
			fallbackUsed: Boolean(row.fallback_used),
			cacheHit: Boolean(row.cache_hit),
			toolCallCount: Number(row.tool_call_count) || 0,
			toolTrace: parseToolTraceJson(row.tool_trace_json),
			summary: row.summary || '',
			errorMessage: row.error_message || '',
			createdAt: Number(row.created_at) || 0
		}))
	}
}

module.exports = {
	AI_LOG_KINDS,
	AI_LOG_STATUSES,
	redactSecretText,
	insertAiCallLog,
	getAiCallTelemetry,
	listAiCallLogsAdmin
}
