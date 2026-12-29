const { getDb } = require('../core/db-core')
const { CODES, HttpError } = require('../core/errors')

const FEEDBACK_STATUSES = ['pending', 'replied', 'resolved']

function countValue(sql) {
	const row = getDb().prepare(sql).get()
	return row ? Number(Object.values(row)[0]) || 0 : 0
}

function insertFeedback({ userId, type, content, contact, clientIp }) {
	const createdAt = Date.now()
	const info = getDb().prepare(`
		INSERT INTO feedbacks (user_id, type, content, contact, client_ip, created_at)
		VALUES (?, ?, ?, ?, ?, ?)
	`).run(
		userId ? String(userId) : null,
		String(type || 'other'),
		String(content),
		String(contact || ''),
		String(clientIp || ''),
		createdAt
	)
	return { id: Number(info.lastInsertRowid), createdAt }
}

function getAdminOverview() {
	const db = getDb()
	const archived = db.prepare(`
		SELECT
			COALESCE(SUM(CASE WHEN metric = 'recognition' THEN events ELSE 0 END), 0) AS recognitions,
			COALESCE(SUM(CASE WHEN metric = 'feedback' THEN events ELSE 0 END), 0) AS feedbacks,
			COALESCE(SUM(CASE WHEN metric = 'checkin' THEN events ELSE 0 END), 0) AS checkins,
			COALESCE(SUM(CASE WHEN metric = 'chat' AND bucket = 'bad' THEN events ELSE 0 END), 0) AS bad_chats
		FROM privacy_counts
	`).get()
	const archivedAi = db.prepare('SELECT COALESCE(SUM(calls), 0) AS n FROM privacy_ai_totals').get()
	const topSpecies = db.prepare(`
		WITH species_counts AS (
			SELECT species_name AS name, COUNT(*) AS n FROM recognitions GROUP BY species_name
			UNION ALL
			SELECT s.name, p.events FROM privacy_counts p JOIN species s ON s.id = p.category
			WHERE p.metric = 'recognition' AND p.category > 0 AND p.events >= 5
		)
		SELECT name, SUM(n) AS count FROM species_counts GROUP BY name
		ORDER BY count DESC, name ASC
		LIMIT 10
	`).all().map((row) => ({ name: String(row.name), count: Number(row.count) }))

	const since24h = Date.now() - 24 * 60 * 60 * 1000
	const aiCalls24hRow = db.prepare('SELECT COUNT(*) AS n FROM ai_call_logs WHERE created_at >= ?').get(since24h)

	return {
		privacyConflictCount: countValue(`
			SELECT (SELECT count(*) FROM checkins
			        WHERE user_id <> '' AND actor_key NOT IN ('', 'u:' || user_id))
			     + (SELECT count(*) FROM spot_favorites
			        WHERE user_id <> '' AND actor_key NOT IN ('', 'u:' || user_id)) AS n
		`),
		userCount: countValue('SELECT COUNT(*) AS n FROM users'),
		disabledUserCount: countValue('SELECT COUNT(*) AS n FROM users WHERE status = 0'),
		recognitionCount: countValue('SELECT COUNT(*) AS n FROM recognitions') + Number(archived.recognitions || 0),
		favoriteCount: countValue('SELECT COUNT(*) AS n FROM favorites'),
		pendingFeedbackCount: countValue("SELECT COUNT(*) AS n FROM feedbacks WHERE status = 'pending'"),
		totalFeedbackCount: countValue('SELECT COUNT(*) AS n FROM feedbacks') + Number(archived.feedbacks || 0),
		inviteUsedCount: countValue('SELECT COALESCE(SUM(used_count), 0) AS n FROM invite_codes'),
		inviteTotalCount: countValue('SELECT COUNT(*) AS n FROM invite_codes'),
		aiCallCount: countValue('SELECT COUNT(*) AS n FROM ai_call_logs') + Number(archivedAi.n || 0),
		aiCalls24h: Number(aiCalls24hRow && aiCalls24hRow.n) || 0,
		speciesCount: countValue('SELECT COUNT(*) AS n FROM species WHERE status = 1'),
		articleCount: countValue('SELECT COUNT(*) AS n FROM articles WHERE status = 1'),
		spotCount: countValue('SELECT COUNT(*) AS n FROM coastal_spots WHERE status = 1'),
		checkinCount: countValue('SELECT COUNT(*) AS n FROM checkins') + Number(archived.checkins || 0),
		badChatCount: countValue('SELECT COUNT(*) AS n FROM ai_chat_logs WHERE is_bad = 1') + Number(archived.bad_chats || 0),
		topSpecies
	}
}

function listFeedbacksAdmin(options = {}) {
	const db = getDb()
	const status = String(options.status || '').trim()
	if (status && FEEDBACK_STATUSES.indexOf(status) < 0) {
		throw new HttpError(CODES.PARAM, 'status 只能是 pending / replied / resolved', 400)
	}
	const limit = Math.min(100, Math.max(1, Number(options.limit) || 20))
	const offset = Math.max(0, Number(options.offset) || 0)
	const where = status ? ' WHERE f.status = ?' : ''
	const params = status ? [status] : []

	const totalRow = db.prepare('SELECT COUNT(*) AS n FROM feedbacks f' + where).get(...params)
	const rows = db.prepare(`
		SELECT f.id, f.user_id, f.type, f.content, f.contact, f.client_ip,
		       f.status, f.admin_reply, f.handled_at, f.created_at,
		       u.username, u.nickname
		FROM feedbacks f
		LEFT JOIN users u ON u.id = f.user_id
		${where}
		ORDER BY f.created_at DESC
		LIMIT ? OFFSET ?
	`).all(...params, limit, offset)

	return {
		total: Number(totalRow && totalRow.n) || 0,
		list: rows.map((row) => ({
			id: Number(row.id),
			userId: row.user_id || '',
			username: row.username || '游客',
			nickname: row.nickname || '游客',
			type: row.type,
			content: row.content,
			contact: row.contact,
			clientIp: row.client_ip,
			status: row.status,
			adminReply: row.admin_reply,
			handledAt: row.handled_at || 0,
			createdAt: row.created_at
		}))
	}
}

function updateFeedbackAdmin(id, patch = {}) {
	const db = getDb()
	const numericId = Number(id)
	const row = db.prepare('SELECT * FROM feedbacks WHERE id = ?').get(numericId)
	if (!row) return null

	const status = patch.status === undefined ? row.status : String(patch.status)
	if (FEEDBACK_STATUSES.indexOf(status) < 0) {
		throw new HttpError(CODES.PARAM, 'status 只能是 pending / replied / resolved', 400)
	}
	const adminReply = patch.adminReply === undefined
		? row.admin_reply
		: String(patch.adminReply).slice(0, 1000)
	const handledAt = status === 'pending' && !adminReply ? row.handled_at : Date.now()

	db.prepare(`
		UPDATE feedbacks
		SET status = ?, admin_reply = ?, handled_at = ?
		WHERE id = ?
	`).run(status, adminReply, handledAt, numericId)

	return {
		id: numericId,
		status,
		adminReply,
		handledAt
	}
}

module.exports = {
	FEEDBACK_STATUSES,
	insertFeedback,
	getAdminOverview,
	listFeedbacksAdmin,
	updateFeedbackAdmin
}
