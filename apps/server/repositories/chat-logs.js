const { getDb, maskDeviceId } = require('./spots')

const MAX_EXPORT_ROWS = 50000

function redactSecret(text, maxLen = 500) {
	return String(text || '')
		.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer ***')
		.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
		.replace(/((?:api_?key|access_token|token|secret)=)[^&\s]+/gi, '$1***')
		.trim()
		.slice(0, maxLen)
}

function mapChatLogRow(row, withFullBody = false) {
	if (!row) return null
	const base = {
		id: Number(row.id),
		reqId: String(row.req_id || ''),
		conversationId: String(row.conversation_id || ''),
		userId: String(row.user_id || ''),
		username: String(row.username || (row.user_id ? row.user_id : '游客')),
		nickname: String(row.nickname || (row.user_id ? row.user_id : '游客')),
		deviceIdMasked: maskDeviceId(row.device_id),
		spotId: row.spot_id !== null && row.spot_id !== undefined ? Number(row.spot_id) : null,
		spotName: String(row.spot_name || ''),
		speciesId: row.species_id !== null && row.species_id !== undefined ? Number(row.species_id) : null,
		speciesName: String(row.species_name || ''),
		question: String(row.question || ''),
		answer: withFullBody ? String(row.answer || '') : String(row.answer || '').slice(0, 300),
		answerLength: String(row.answer || '').length,
		provider: String(row.provider || ''),
		model: String(row.model || ''),
		isBad: Number(row.is_bad) === 1,
		badReason: String(row.bad_reason || ''),
		errorMsg: String(row.error_msg || ''),
		createdAt: Number(row.created_at) || 0
	}
	return base
}

function insertChatLog(entry = {}) {
	const database = getDb()
	const createdAt = Number(entry.createdAt) > 0 ? Math.round(Number(entry.createdAt)) : Date.now()
	const spotId = Number.isInteger(Number(entry.spotId)) && Number(entry.spotId) > 0 ? Number(entry.spotId) : null
	const speciesId =
		Number.isInteger(Number(entry.speciesId)) && Number(entry.speciesId) > 0 ? Number(entry.speciesId) : null

	const info = database
		.prepare(
			`INSERT INTO ai_chat_logs (
				req_id, conversation_id, user_id, device_id, spot_id, species_id,
				question, answer, provider, model, is_bad, bad_reason, error_msg, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.run(
			String(entry.reqId || '').trim().slice(0, 64),
			String(entry.conversationId || '').slice(0, 64),
			String(entry.userId || '').slice(0, 64),
			String(entry.deviceId || '').slice(0, 64),
			spotId,
			speciesId,
			String(entry.question || '').slice(0, 4000),
			String(entry.answer || '').slice(0, 16000),
			String(entry.provider || '').slice(0, 40),
			String(entry.model || '').slice(0, 80),
			entry.isBad ? 1 : 0,
			String(entry.badReason || '').slice(0, 500),
			redactSecret(entry.errorMsg || '', 500),
			createdAt
		)

	return getChatLogById(Number(info.lastInsertRowid))
}

function listChatLogs({
	keyword = '',
	isBad = null,
	hasError = null,
	startMs = null,
	endMs = null,
	spotId = null,
	speciesId = null,
	page = 1,
	pageSize = 20
} = {}) {
	const database = getDb()
	const clauses = []
	const params = []

	if (isBad === 0 || isBad === 1) {
		clauses.push('l.is_bad = ?')
		params.push(isBad)
	}
	if (hasError === 1) {
		clauses.push("TRIM(COALESCE(l.error_msg, '')) <> ''")
	} else if (hasError === 0) {
		clauses.push("TRIM(COALESCE(l.error_msg, '')) = ''")
	}
	if (Number.isFinite(startMs)) {
		clauses.push('l.created_at >= ?')
		params.push(Number(startMs))
	}
	if (Number.isFinite(endMs)) {
		clauses.push('l.created_at <= ?')
		params.push(Number(endMs))
	}
	if (spotId !== null && spotId !== undefined) {
		clauses.push('l.spot_id = ?')
		params.push(Number(spotId))
	}
	if (speciesId !== null && speciesId !== undefined) {
		clauses.push('l.species_id = ?')
		params.push(Number(speciesId))
	}
	const kw = String(keyword || '').trim()
	if (kw) {
		const like = `%${kw}%`
		clauses.push('(l.question LIKE ? OR l.answer LIKE ? OR l.bad_reason LIKE ? OR l.model LIKE ? OR u.username LIKE ? OR l.req_id LIKE ? OR l.conversation_id LIKE ?)')
		params.push(like, like, like, like, like, like, like)
	}

	const whereSql = clauses.length > 0 ? ' WHERE ' + clauses.join(' AND ') : ''
	const baseFrom =
		' FROM ai_chat_logs l' +
		' LEFT JOIN users u ON u.id = l.user_id' +
		' LEFT JOIN coastal_spots cs ON cs.id = l.spot_id' +
		' LEFT JOIN species sp ON sp.id = l.species_id' +
		whereSql

	const offset = (page - 1) * pageSize
	const totalRow = database.prepare('SELECT COUNT(*) AS n' + baseFrom).get(...params)
	const total = totalRow ? Number(totalRow.n) || 0 : 0

	const rows = database
		.prepare(
			`SELECT l.*, u.username, u.nickname, cs.name AS spot_name, sp.name AS species_name
			${baseFrom}
			ORDER BY l.created_at DESC, l.id DESC
			LIMIT ? OFFSET ?`
		)
		.all(...params, pageSize, offset)

	const list = rows.map((row) => mapChatLogRow(row, false))
	return {
		list,
		page,
		pageSize,
		total,
		hasMore: offset + list.length < total
	}
}

function getChatLogById(id) {
	const database = getDb()
	const row = database
		.prepare(
			`SELECT l.*, u.username, u.nickname, cs.name AS spot_name, sp.name AS species_name
			FROM ai_chat_logs l
			LEFT JOIN users u ON u.id = l.user_id
			LEFT JOIN coastal_spots cs ON cs.id = l.spot_id
			LEFT JOIN species sp ON sp.id = l.species_id
			WHERE l.id = ?`
		)
		.get(Number(id))
	return mapChatLogRow(row, true)
}

function markChatLogBad(id, { isBad, badReason = '' }) {
	const database = getDb()
	const existing = getChatLogById(id)
	if (!existing) return null

	const nextBad = isBad ? 1 : 0
	const nextReason = nextBad ? String(badReason || '').trim().slice(0, 500) : ''

	database
		.prepare('UPDATE ai_chat_logs SET is_bad = ?, bad_reason = ? WHERE id = ?')
		.run(nextBad, nextReason, Number(id))

	return getChatLogById(id)
}

function parseToolTraceNames(raw) {
	if (!raw) return { count: 0, names: '' }
	try {
		const parsed = JSON.parse(String(raw))
		if (!Array.isArray(parsed) || parsed.length === 0) return { count: 0, names: '' }
		const names = parsed
			.map((item) => String((item && (item.tool || item.label)) || '').trim())
			.filter(Boolean)
			.join(', ')
		return { count: parsed.length, names }
	} catch {
		return { count: 0, names: '' }
	}
}

function queryAiCallLogsForExport({ kind = '', status = '', model = '', startMs = null, endMs = null } = {}) {
	const database = getDb()
	const clauses = []
	const params = []

	if (kind) {
		clauses.push('l.kind = ?')
		params.push(String(kind))
	}
	if (status) {
		clauses.push('l.status = ?')
		params.push(String(status))
	}
	if (model) {
		const like = `%${String(model).toLowerCase()}%`
		clauses.push('(LOWER(l.model) LIKE ? OR LOWER(l.requested_model) LIKE ?)')
		params.push(like, like)
	}
	if (Number.isFinite(startMs)) {
		clauses.push('l.created_at >= ?')
		params.push(Number(startMs))
	}
	if (Number.isFinite(endMs)) {
		clauses.push('l.created_at <= ?')
		params.push(Number(endMs))
	}

	const whereSql = clauses.length > 0 ? ' WHERE ' + clauses.join(' AND ') : ''
	const rows = database
		.prepare(
			`SELECT l.*, u.username, u.nickname
			FROM ai_call_logs l
			LEFT JOIN users u ON u.id = l.user_id
			${whereSql}
			ORDER BY l.created_at DESC, l.id DESC
			LIMIT ?`
		)
		.all(...params, MAX_EXPORT_ROWS)

	return rows.map((row) => {
		const traceInfo = parseToolTraceNames(row.tool_trace_json)
		const storedCount = Number(row.tool_call_count) || 0
		return {
			id: Number(row.id),
			kind: String(row.kind || ''),
			userId: String(row.user_id || ''),
			username: String(row.username || (row.user_id ? row.user_id : '游客')),
			nickname: String(row.nickname || (row.user_id ? row.user_id : '游客')),
			provider: String(row.provider || ''),
			requestedModel: String(row.requested_model || ''),
			model: String(row.model || ''),
			status: String(row.status || ''),
			latencyMs: Number(row.latency_ms) || 0,
			firstTokenMs: Number(row.first_token_ms) || 0,
			promptTokens: Number(row.prompt_tokens) || 0,
			completionTokens: Number(row.completion_tokens) || 0,
			totalTokens: Number(row.total_tokens) || 0,
			reasoningChars: Number(row.reasoning_chars) || 0,
			replyChars: Number(row.reply_chars) || 0,
			ragHits: Number(row.rag_hits) || 0,
			toolCallCount: storedCount > 0 ? storedCount : traceInfo.count,
			toolNames: traceInfo.names,
			fallbackUsed: Boolean(row.fallback_used),
			cacheHit: Boolean(row.cache_hit),
			summary: String(row.summary || ''),
			errorMessage: String(row.error_message || ''),
			createdAt: Number(row.created_at) || 0
		}
	})
}

module.exports = {
	insertChatLog,
	listChatLogs,
	getChatLogById,
	markChatLogBad,
	queryAiCallLogsForExport
}
