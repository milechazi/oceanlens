const path = require('node:path')
const crypto = require('node:crypto')
const { DATA_DIR } = require('../config')
const { getDb, transaction } = require('../core/db-core')
const { hashPassword } = require('../core/password')
const { CODES, HttpError } = require('../core/errors')
const { normalizeInviteCode, readInviteSeed } = require('../services/invites')
const { logInfo } = require('../core/http')

const DEMO_ACCOUNT = {
	id: 'u_seed_demo',
	username: 'demo',
	nickname: '观海探索者',
	studentId: '',
	bio: '探索从潮间带到蔚蓝深海的生命奥秘'
}
const DEMO_USERNAME = DEMO_ACCOUNT.username
const DEMO_USER_ID = DEMO_ACCOUNT.id

function maskDeviceId(deviceId) {
	const text = String(deviceId || '').trim()
	if (!text) return ''
	if (text.length <= 8) return '****'
	return `${text.slice(0, 4)}****${text.slice(-4)}`
}

function toPublicUser(row) {
	if (!row) return null
	const status = row.status === undefined || row.status === null ? 1 : Number(row.status)
	return {
		id: row.id,
		username: row.username,
		nickname: row.nickname,
		studentId: row.student_id,
		avatar: row.avatar,
		bio: row.bio,
		status: status === 0 ? 0 : 1,
		deviceIdMasked: maskDeviceId(row.device_id),
		createdAt: row.created_at,
		lastLoginAt: row.last_login_at || 0
	}
}

function findById(id) {
	return getDb().prepare(`
		SELECT u.*, c.account_state FROM users u
		LEFT JOIN user_account_controls c ON c.user_id = u.id WHERE u.id = ?
	`).get(String(id))
}

function findByUsername(username) {
	return getDb().prepare(`
		SELECT u.*, c.account_state FROM users u
		LEFT JOIN user_account_controls c ON c.user_id = u.id WHERE u.username = ?
	`).get(String(username))
}

function createUser({ username, password, nickname, studentId, bio }) {
	const db = getDb()
	const id = 'u_' + crypto.randomUUID()
	const { salt, hash } = hashPassword(password)
	const now = Date.now()
	db.prepare(`
		INSERT INTO users
			(id, username, nickname, student_id, avatar, bio, password_hash, password_salt, token_version, status, device_id, created_at, last_login_at)
		VALUES
			(?, ?, ?, ?, '', ?, ?, ?, 0, 1, '', ?, ?)
	`).run(
		id,
		username,
		nickname,
		studentId,
		bio || '',
		hash,
		salt,
		now,
		now
	)
	return findById(id)
}

/**
 * 注册时原子核销邀请码并创建用户：
 * 查询 → 校验 → 建号 → UPDATE ... WHERE used_count < max_uses → changes===1。
 * 任一步失败都 ROLLBACK，保证「1 码 1 户」，并发请求也不会双花。
 */
function createUserWithInvite({ username, password, nickname, studentId, bio, inviteCode }) {
	const code = normalizeInviteCode(inviteCode)
	if (!code) {
		throw new HttpError(CODES.PARAM, '请输入内测邀请码', 400)
	}

	const id = 'u_' + crypto.randomUUID()
	const { salt, hash } = hashPassword(password)
	const now = Date.now()

	return transaction((db) => {
		const invite = db.prepare(
			'SELECT code, max_uses, used_count FROM invite_codes WHERE code = ?'
		).get(code)

		if (!invite) {
			throw new HttpError(CODES.PARAM, '邀请码无效，请核对后重试', 400)
		}
		if (Number(invite.used_count) >= Number(invite.max_uses)) {
			throw new HttpError(CODES.PARAM, '该邀请码已被使用，请更换新的邀请码', 400)
		}

		db.prepare(`
			INSERT INTO users
				(id, username, nickname, student_id, avatar, bio, password_hash, password_salt, token_version, status, device_id, created_at, last_login_at)
			VALUES
				(?, ?, ?, ?, '', ?, ?, ?, 0, 1, '', ?, ?)
		`).run(
			id,
			username,
			nickname,
			studentId,
			bio || '',
			hash,
			salt,
			now,
			now
		)

		const updated = db.prepare(`
			UPDATE invite_codes
			SET used_count = used_count + 1, used_by = ?, used_at = ?
			WHERE code = ? AND used_count < max_uses
		`).run(id, now, code)

		if (Number(updated.changes) !== 1) {
			throw new HttpError(CODES.PARAM, '该邀请码已被使用，请更换新的邀请码', 400)
		}

		return findById(id)
	})
}

function touchLogin(id) {
	const now = Date.now()
	getDb().prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, id)
	return now
}

function touchDeviceId(id, deviceId) {
	const clean = String(deviceId || '').trim()
	if (!clean) return
	getDb().prepare('UPDATE users SET device_id = ? WHERE id = ?').run(clean, String(id))
}

function updateProfile(id, patch = {}) {
	const nickname = patch.nickname === undefined ? null : patch.nickname
	const avatar = patch.avatar === undefined ? null : patch.avatar
	const bio = patch.bio === undefined ? null : patch.bio
	getDb().prepare(`
		UPDATE users
		SET nickname = COALESCE(?, nickname),
			avatar = COALESCE(?, avatar),
			bio = COALESCE(?, bio)
		WHERE id = ?
	`).run(nickname, avatar, bio, id)
	return findById(id)
}

function updateUserStatus(id, status) {
	const targetStatus = Number(status) === 0 ? 0 : 1
	const db = getDb()
	const existing = findById(id)
	if (!existing) return null
	if (existing.account_state === 'merged') throw relationConflict(1)
	db.prepare('UPDATE users SET status = ? WHERE id = ?').run(targetStatus, String(id))
	return { id: existing.id, status: targetStatus }
}

function updatePassword(id, salt, hash) {
	getDb().prepare('UPDATE users SET password_salt = ?, password_hash = ? WHERE id = ?')
		.run(salt, hash, id)
}

function bumpTokenVersion(id) {
	getDb().prepare('UPDATE users SET token_version = token_version + 1 WHERE id = ?').run(id)
}

function relationConflict(count) {
	return new HttpError(409, '账号仍有关联数据，请联系管理员处理', 409, {
		data: { relatedCount: count }
	})
}

function addCount(db, metric, category, bucket, events) {
	if (!events) return
	db.prepare(`
		INSERT INTO privacy_counts (metric, category, bucket, events) VALUES (?, ?, ?, ?)
		ON CONFLICT(metric, category, bucket) DO UPDATE SET events = events + excluded.events
	`).run(metric, Number(category) || 0, String(bucket || ''), Number(events))
}

function archiveAndDeleteAccountData(db, userId) {
	const recognitionRows = db.prepare(`
		SELECT coalesce(s.id, 0) AS species_id, COUNT(*) AS n
		FROM recognitions r LEFT JOIN species s ON s.id = r.species_id
		WHERE r.user_id = ? GROUP BY s.id
	`).all(userId)
	for (const row of recognitionRows) addCount(db, 'recognition', row.species_id, '', row.n)

	const checkinRows = db.prepare(`
		SELECT spot_id,
			CASE WHEN distance_m < 100 THEN '0-99' WHEN distance_m < 500 THEN '100-499' ELSE '500+' END AS bucket,
			COUNT(*) AS n
		FROM checkins
		WHERE (user_id = ? AND actor_key IN ('', ?)) OR (user_id = '' AND actor_key = ?)
		GROUP BY spot_id, bucket
	`).all(userId, 'u:' + userId, 'u:' + userId)
	for (const row of checkinRows) addCount(db, 'checkin', row.spot_id, row.bucket, row.n)

	const feedbackRows = db.prepare(`
		SELECT CASE WHEN type IN ('bug', 'suggestion', 'data') THEN type ELSE 'other' END || '/' ||
			CASE WHEN status IN ('pending', 'replied', 'resolved') THEN status ELSE 'unknown' END AS bucket,
			COUNT(*) AS n FROM feedbacks WHERE user_id = ? GROUP BY bucket
	`).all(userId)
	for (const row of feedbackRows) addCount(db, 'feedback', 0, row.bucket, row.n)

	const chatRows = db.prepare(`
		SELECT CASE WHEN is_bad = 1 THEN 'bad' ELSE 'normal' END AS bucket, COUNT(*) AS n
		FROM ai_chat_logs WHERE user_id = ? GROUP BY bucket
	`).all(userId)
	for (const row of chatRows) addCount(db, 'chat', 0, row.bucket, row.n)
	const errors = db.prepare(`
		SELECT count(*) AS n FROM ai_chat_logs WHERE user_id = ? AND trim(error_msg) <> ''
	`).get(userId)
	addCount(db, 'chat_error', 0, '', errors.n)

	const aiRows = db.prepare(`
		SELECT CASE WHEN kind IN ('chat_ws','chat_http','identify','tts','provider_test')
			THEN kind ELSE 'other' END AS kind, COUNT(*) AS calls,
			SUM(status IN ('ok', 'fallback_ok', 'cache_hit')) AS successes,
			SUM(status = 'error') AS errors, SUM(status = 'aborted') AS aborted,
			SUM(fallback_used = 1) AS fallbacks, SUM(cache_hit = 1) AS cache_hits,
			SUM(CASE WHEN latency_ms > 0 THEN latency_ms ELSE 0 END) AS latency_sum,
			SUM(latency_ms > 0) AS latency_count,
			SUM(CASE WHEN first_token_ms > 0 THEN first_token_ms ELSE 0 END) AS first_token_sum,
			SUM(first_token_ms > 0) AS first_token_count,
			SUM(prompt_tokens) AS prompt_tokens, SUM(completion_tokens) AS completion_tokens,
			SUM(total_tokens) AS total_tokens, SUM(reasoning_chars) AS reasoning_chars,
			SUM(CASE WHEN kind IN ('chat_http', 'chat_ws', 'provider_test') THEN reply_chars ELSE 0 END) AS reply_chars,
			SUM(tool_call_count) AS tool_calls
		FROM ai_call_logs WHERE user_id = ? GROUP BY 1
	`).all(userId)
	const saveAi = db.prepare(`
		INSERT INTO privacy_ai_totals
		(kind, calls, successes, errors, aborted, fallbacks, cache_hits, latency_sum, latency_count,
		 first_token_sum, first_token_count, prompt_tokens, completion_tokens, total_tokens,
		 reasoning_chars, reply_chars, tool_calls)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(kind) DO UPDATE SET
		calls = calls + excluded.calls, successes = successes + excluded.successes,
		errors = errors + excluded.errors, aborted = aborted + excluded.aborted,
		fallbacks = fallbacks + excluded.fallbacks, cache_hits = cache_hits + excluded.cache_hits,
		latency_sum = latency_sum + excluded.latency_sum, latency_count = latency_count + excluded.latency_count,
		first_token_sum = first_token_sum + excluded.first_token_sum, first_token_count = first_token_count + excluded.first_token_count,
		prompt_tokens = prompt_tokens + excluded.prompt_tokens, completion_tokens = completion_tokens + excluded.completion_tokens,
		total_tokens = total_tokens + excluded.total_tokens, reasoning_chars = reasoning_chars + excluded.reasoning_chars,
		reply_chars = reply_chars + excluded.reply_chars, tool_calls = tool_calls + excluded.tool_calls
	`)
	for (const row of aiRows) saveAi.run(row.kind, ...['calls', 'successes', 'errors', 'aborted', 'fallbacks', 'cache_hits', 'latency_sum', 'latency_count', 'first_token_sum', 'first_token_count', 'prompt_tokens', 'completion_tokens', 'total_tokens', 'reasoning_chars', 'reply_chars', 'tool_calls'].map(key => Number(row[key]) || 0))

	db.prepare('DELETE FROM favorites WHERE user_id = ?').run(userId)
	db.prepare('DELETE FROM recognitions WHERE user_id = ?').run(userId)
	db.prepare('DELETE FROM feedbacks WHERE user_id = ?').run(userId)
	db.prepare('DELETE FROM ai_chat_logs WHERE user_id = ?').run(userId)
	db.prepare('DELETE FROM ai_call_logs WHERE user_id = ?').run(userId)
	db.prepare(`DELETE FROM checkins WHERE (user_id = ? AND actor_key IN ('', ?)) OR (user_id = '' AND actor_key = ?)`).run(userId, 'u:' + userId, 'u:' + userId)
	db.prepare(`DELETE FROM spot_favorites WHERE (user_id = ? AND actor_key IN ('', ?)) OR (user_id = '' AND actor_key = ?)`).run(userId, 'u:' + userId, 'u:' + userId)
	db.prepare('UPDATE invite_codes SET used_by = \'\', used_at = NULL WHERE used_by = ?').run(userId)
}

// 发现新增的用户外键时先检查引用，防止 RESTRICT 抛出 500 或 CASCADE 静默删除。
function countExtraReferences(db, userId) {
	const references = db.prepare(`
		SELECT m.name AS child, f."from" AS column_name, coalesce(f."to", 'id') AS parent_key
		FROM sqlite_schema m JOIN pragma_foreign_key_list(m.name) f
		WHERE m.type = 'table' AND f."table" = 'users' COLLATE NOCASE
	`).all()
	let count = 0
	for (const ref of references) {
		const quote = name => '"' + name.replaceAll('"', '""') + '"'
		const row = db.prepare(`
			SELECT count(*) AS n FROM ${quote(ref.child)} c JOIN users u
			ON u.${quote(ref.parent_key)} = c.${quote(ref.column_name)} WHERE u.id = ?
		`).get(userId)
		count += row.n
	}
	return count
}

function detachAccountOperations(db, userId) {
	const now = Date.now()
	const hidden = JSON.stringify({ accountDeleted: true })
	// 先通过作业编号找到另一方的审计摘要，再抹掉作业双方的标识和预览。
	db.prepare(`
		UPDATE admin_audit_logs
		SET target_user_id = NULL, summary_json = ?
		WHERE target_user_id = ? OR instr(summary_json, ?) > 0 OR operation_id IN (
			SELECT id FROM account_operation_jobs WHERE source_user_id = ? OR target_user_id = ?
				OR instr(choices_json, ?) > 0 OR instr(preview_json, ?) > 0
			UNION SELECT operation_id FROM admin_audit_logs WHERE target_user_id = ?
		)
	`).run(hidden, userId, userId, userId, userId, userId, userId, userId)
	db.prepare(`
		UPDATE account_operation_jobs
		SET status = CASE WHEN status = 'completed' THEN status ELSE 'cancelled' END,
			cancelled_at = CASE WHEN status = 'completed' THEN cancelled_at ELSE coalesce(cancelled_at, ?) END,
			source_user_id = NULL, target_user_id = NULL,
			choices_json = json_set(?, '$.previousStatus', status), preview_json = ?
		WHERE source_user_id = ? OR target_user_id = ?
		   OR instr(choices_json, ?) > 0 OR instr(preview_json, ?) > 0
	`).run(now, hidden, hidden, userId, userId, userId, userId)
	db.prepare('DELETE FROM user_group_members WHERE user_id = ?').run(userId)
	db.prepare('DELETE FROM user_tag_members WHERE user_id = ?').run(userId)
	db.prepare('DELETE FROM user_policy_overrides WHERE user_id = ?').run(userId)
	db.prepare('DELETE FROM user_account_controls WHERE user_id = ?').run(userId)
	db.prepare(`
		UPDATE user_account_controls
		SET merged_into = NULL, merge_target_deleted = (account_state = 'merged'),
		    merged_at = NULL, reason = '', updated_at = ?
		WHERE merged_into = ?
	`).run(now, userId)
}

function deleteUserRows(db, userId, expectedVersion) {
	const current = db.prepare('SELECT token_version FROM users WHERE id = ?').get(userId)
	if (!current || (expectedVersion !== undefined && current.token_version !== expectedVersion)) {
		throw new HttpError(CODES.UNAUTHORIZED, '登录已过期，请重新登录', 401)
	}
	const state = db.prepare(`
		SELECT account_state, banned_until FROM user_account_controls WHERE user_id = ?
	`).get(userId)
	if (state?.account_state === 'merged' ||
		(state?.account_state === 'banned' && (state.banned_until === null || state.banned_until > Date.now()))) {
		throw new HttpError(403, '当前账号状态不允许自行注销', 403)
	}
	const actorKey = 'u:' + userId
	const conflicts = db.prepare(`
		SELECT (
			SELECT count(*) FROM checkins
			WHERE (user_id = ? AND actor_key NOT IN ('', ?))
			   OR (actor_key = ? AND user_id NOT IN ('', ?))
		) + (
			SELECT count(*) FROM spot_favorites
			WHERE (user_id = ? AND actor_key NOT IN ('', ?))
			   OR (actor_key = ? AND user_id NOT IN ('', ?))
		) AS n
	`).get(userId, actorKey, actorKey, userId, userId, actorKey, actorKey, userId)
	if (conflicts.n) throw relationConflict(conflicts.n)

	detachAccountOperations(db, userId)
	archiveAndDeleteAccountData(db, userId)
	const remaining = countExtraReferences(db, userId)
	if (remaining) throw relationConflict(remaining)
	const deleted = db.prepare('DELETE FROM users WHERE id = ?').run(userId)
	if (deleted.changes !== 1) throw new Error('注销账号失败')
}

function deleteAccount(userId, expectedVersion) {
	transaction((db) => deleteUserRows(db, String(userId), expectedVersion))
	return true
}

function seedAccount(db, account, options = {}) {
	const now = Date.now()
	const { salt, hash } = hashPassword('cxk123456')
	const tokenVersion = Number(options.tokenVersion) || 0
	// 停用状态必须随重建保留，否则管理员停用的公开 demo 注销一次就会重新变成启用状态。
	const status = Number(options.status) === 0 ? 0 : 1
	db.prepare(`
		INSERT INTO users
			(id, username, nickname, student_id, avatar, bio, password_hash, password_salt, token_version, status, device_id, created_at, last_login_at)
		VALUES
			(?, ?, ?, ?, '', ?, ?, ?, ?, ?, '', ?, ?)
	`).run(
		account.id,
		account.username,
		account.nickname,
		account.studentId,
		account.bio,
		hash,
		salt,
		tokenVersion,
		status,
		now,
		now
	)
	logInfo('[db] seeded demo user: ' + account.username)
}

/**
 * 演示账号保护：删掉后立刻按同 id 重建，
 * token_version 用旧值 +1，保证注销前的旧 token 仍然失效；
 * 重建沿用旧 status，停用的 demo 不会因为注销而复活。
 */
function resetDemoAccount(user) {
	const nextVersion = Number((user && user.token_version) || 0) + 1
	const status = Number(user && user.status) === 0 ? 0 : 1
	transaction((db) => {
		deleteUserRows(db, String(user.id), user.token_version)
		seedAccount(db, DEMO_ACCOUNT, { tokenVersion: nextVersion, status })
	})
	return true
}

function cleanupLegacySeedAccounts(db) {
	const rows = db.prepare("SELECT id FROM users WHERE id GLOB 'u_seed_*' AND username <> ?")
		.all(DEMO_ACCOUNT.username)
	for (const row of rows) {
		deleteAccount(row.id)
	}
}

function ensureDemoAccounts() {
	const db = getDb()
	cleanupLegacySeedAccounts(db)

	const demo = db.prepare('SELECT id FROM users WHERE username = ?').get(DEMO_ACCOUNT.username)
	if (!demo) seedAccount(db, DEMO_ACCOUNT)

	db.prepare('UPDATE users SET nickname = ?, student_id = ?, bio = ? WHERE username = ?')
		.run(DEMO_ACCOUNT.nickname, DEMO_ACCOUNT.studentId, DEMO_ACCOUNT.bio, DEMO_ACCOUNT.username)
}

function isDemoUsername(username) {
	return String(username || '') === DEMO_ACCOUNT.username
}

/**
 * 从 DATA_DIR/invite-codes.json 同步邀请码种子。
 * INSERT OR IGNORE：线上已经核销过的码重启后绝不会被重置回未使用状态。
 */
function importInviteCodes() {
	const file = path.join(DATA_DIR, 'invite-codes.json')
	const list = readInviteSeed(file)
	if (!list.length) return

	const stmt = getDb().prepare(`
		INSERT OR IGNORE INTO invite_codes (code, batch, max_uses, used_count, created_at)
		VALUES (?, ?, ?, 0, ?)
	`)
	let inserted = 0
	transaction(() => {
		const now = Date.now()
		for (const item of list) {
			const result = stmt.run(item.code, item.batch, item.maxUses, now)
			if (Number(result.changes) === 1) inserted += 1
		}
	})
	if (inserted > 0) logInfo('[db] imported ' + inserted + ' invite codes')
}

/* ==================== 收藏与识别历史 ==================== */

function listFavorites(userId) {
	return getDb().prepare('SELECT species_id FROM favorites WHERE user_id = ? ORDER BY created_at ASC')
		.all(userId)
		.map((row) => String(row.species_id))
}

function listFavoriteItems(userId) {
	return getDb().prepare(`
		SELECT species_id, created_at FROM favorites
		WHERE user_id = ?
		ORDER BY created_at DESC
	`).all(userId).map((row) => ({
		speciesId: String(row.species_id),
		createdAt: row.created_at
	}))
}

function addFavorite(userId, speciesId) {
	getDb().prepare('INSERT OR IGNORE INTO favorites (user_id, species_id, created_at) VALUES (?, ?, ?)')
		.run(userId, String(speciesId), Date.now())
}

function removeFavorite(userId, speciesId) {
	getDb().prepare('DELETE FROM favorites WHERE user_id = ? AND species_id = ?')
		.run(userId, String(speciesId))
}

function clearFavorites(userId) {
	getDb().prepare('DELETE FROM favorites WHERE user_id = ?').run(userId)
}

function countFavorites(userId) {
	const row = getDb().prepare('SELECT COUNT(*) AS n FROM favorites WHERE user_id = ?').get(userId)
	return row ? Number(row.n) : 0
}

function toPublicRecognition(row) {
	if (!row) return null
	return {
		id: row.id,
		clientId: row.client_id || '',
		speciesId: row.species_id || '',
		speciesName: row.species_name,
		score: row.score || '',
		thumb: row.thumb || '',
		createdAt: row.created_at
	}
}

function findRecognition(userId, id) {
	return getDb().prepare('SELECT * FROM recognitions WHERE id = ? AND user_id = ?').get(id, userId)
}

function trimRecognitions(userId, max) {
	const db = getDb()
	const row = db.prepare('SELECT COUNT(*) AS n FROM recognitions WHERE user_id = ?').get(userId)
	const extra = (row ? Number(row.n) : 0) - max
	if (extra <= 0) return
	db.prepare(`
		DELETE FROM recognitions
		WHERE id IN (
			SELECT id FROM recognitions
			WHERE user_id = ?
			ORDER BY created_at ASC
			LIMIT ?
		)
	`).run(userId, extra)
}

function insertRecognition({ userId, clientId, speciesId, speciesName, score, thumb }) {
	const db = getDb()
	const cid = clientId ? String(clientId) : null
	if (cid) {
		const existing = db.prepare('SELECT * FROM recognitions WHERE user_id = ? AND client_id = ?')
			.get(userId, cid)
		if (existing) return existing
	}

	const id = 'r_' + crypto.randomUUID()
	try {
		db.prepare(`
			INSERT INTO recognitions (id, user_id, species_id, species_name, score, thumb, client_id, created_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		`).run(
			id,
			userId,
			speciesId ? String(speciesId) : null,
			speciesName,
			score || '',
			thumb || '',
			cid,
			Date.now()
		)
	} catch (e) {
		if (cid && /UNIQUE constraint failed/i.test(String(e && e.message))) {
			const existing = db.prepare('SELECT * FROM recognitions WHERE user_id = ? AND client_id = ?')
				.get(userId, cid)
			if (existing) return existing
		}
		throw e
	}

	trimRecognitions(userId, 50)
	return findRecognition(userId, id)
}

function listRecognitions(userId, limit = 20, before = null) {
	const db = getDb()
	const size = Math.min(50, Math.max(1, Number(limit) || 20))
	if (before) {
		return db.prepare(`
			SELECT * FROM recognitions
			WHERE user_id = ? AND created_at < ?
			ORDER BY created_at DESC
			LIMIT ?
		`).all(userId, Number(before), size)
	}
	return db.prepare(`
		SELECT * FROM recognitions
		WHERE user_id = ?
		ORDER BY created_at DESC
		LIMIT ?
	`).all(userId, size)
}

function countRecognitions(userId) {
	const row = getDb().prepare('SELECT COUNT(*) AS n FROM recognitions WHERE user_id = ?').get(userId)
	return row ? Number(row.n) : 0
}

function deleteRecognition(userId, id) {
	getDb().prepare('DELETE FROM recognitions WHERE id = ? AND user_id = ?').run(id, userId)
}

function clearRecognitions(userId) {
	getDb().prepare('DELETE FROM recognitions WHERE user_id = ?').run(userId)
}

/* ==================== 管理端查询 ==================== */

function listUsersAdmin(options = {}) {
	const db = getDb()
	const opts = typeof options === 'number' ? { pageSize: options, page: 1 } : (options || {})
	const keyword = String(opts.keyword || '').trim()
	const statusRaw = opts.status === undefined || opts.status === null ? '' : String(opts.status).trim()
	const page = Math.max(1, Number(opts.page) || 1)
	const pageSize = Math.min(200, Math.max(1, Number(opts.pageSize || opts.limit) || 20))
	const offset = (page - 1) * pageSize

	const where = []
	const params = []
	if (keyword) {
		const like = '%' + keyword + '%'
		where.push('(u.username LIKE ? OR u.nickname LIKE ? OR u.student_id LIKE ?)')
		params.push(like, like, like)
	}
	if (statusRaw === '0' || statusRaw === '1') {
		where.push('u.status = ?')
		params.push(Number(statusRaw))
	}

	const whereSql = where.length ? ' WHERE ' + where.join(' AND ') : ''
	const totalRow = db.prepare('SELECT COUNT(*) AS n FROM users u' + whereSql).get(...params)
	const total = totalRow ? Number(totalRow.n) : 0

	const rows = db.prepare(`
		SELECT u.id, u.username, u.nickname, u.student_id, u.status, u.device_id, u.created_at, u.last_login_at,
		       (SELECT COUNT(*) FROM recognitions r WHERE r.user_id = u.id) AS recognition_count,
		       (SELECT COUNT(*) FROM favorites f WHERE f.user_id = u.id) AS favorite_count
		FROM users u
		${whereSql}
		ORDER BY u.created_at DESC
		LIMIT ? OFFSET ?
	`).all(...params, pageSize, offset)

	// 只返回脱敏字段，绝不带 password_hash / password_salt / 明文 device_id
	const list = rows.map((row) => ({
		id: row.id,
		username: row.username,
		nickname: row.nickname,
		studentId: row.student_id,
		student_id: row.student_id,
		status: row.status === undefined || row.status === null ? 1 : Number(row.status),
		deviceIdMasked: maskDeviceId(row.device_id),
		createdAt: row.created_at,
		created_at: row.created_at,
		lastLoginAt: row.last_login_at || 0,
		last_login_at: row.last_login_at || 0,
		recognitionCount: Number(row.recognition_count) || 0,
		favoriteCount: Number(row.favorite_count) || 0
	}))

	return {
		list,
		total,
		page,
		pageSize,
		hasMore: offset + list.length < total
	}
}

function getUserDetailAdmin(id) {
	const row = getDb().prepare(`
		SELECT u.id, u.username, u.nickname, u.student_id, u.avatar, u.bio,
		       u.status, u.device_id, u.created_at, u.last_login_at,
		       (SELECT COUNT(*) FROM recognitions r WHERE r.user_id = u.id) AS recognition_count,
		       (SELECT COUNT(*) FROM favorites f WHERE f.user_id = u.id) AS favorite_count
		FROM users u
		WHERE u.id = ?
	`).get(String(id))
	if (!row) return null
	return {
		...toPublicUser(row),
		recognitionCount: Number(row.recognition_count) || 0,
		favoriteCount: Number(row.favorite_count) || 0
	}
}

function listInvitesAdmin() {
	const rows = getDb().prepare(`
		SELECT code, batch, max_uses, used_count, used_by, used_at, created_at
		FROM invite_codes
		ORDER BY created_at ASC, code ASC
	`).all()
	return rows.map((row) => ({
		code: row.code,
		batch: row.batch,
		maxUses: Number(row.max_uses),
		usedCount: Number(row.used_count),
		remaining: Math.max(0, Number(row.max_uses) - Number(row.used_count)),
		usedBy: row.used_by || '',
		usedAt: row.used_at || 0,
		createdAt: row.created_at
	}))
}

module.exports = {
	DEMO_ACCOUNT,
	DEMO_USERNAME,
	DEMO_USER_ID,
	isDemoUsername,
	maskDeviceId,
	toPublicUser,
	findById,
	findByUsername,
	createUser,
	createUserWithInvite,
	touchLogin,
	touchDeviceId,
	updateProfile,
	updateUserStatus,
	updatePassword,
	bumpTokenVersion,
	deleteAccount,
	resetDemoAccount,
	ensureDemoAccounts,
	importInviteCodes,
	listFavorites,
	listFavoriteItems,
	addFavorite,
	removeFavorite,
	clearFavorites,
	countFavorites,
	toPublicRecognition,
	findRecognition,
	insertRecognition,
	listRecognitions,
	countRecognitions,
	trimRecognitions,
	deleteRecognition,
	clearRecognitions,
	listUsersAdmin,
	getUserDetailAdmin,
	listInvitesAdmin
}
