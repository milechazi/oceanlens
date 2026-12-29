const config = require('../config')
const { getDb } = require('../core/db-core')
const { hashPassword } = require('../core/password')
const { logInfo } = require('../core/http')

function toPublicAdmin(row) {
	if (!row) return null
	return {
		id: Number(row.id),
		username: row.username,
		name: row.name || '系统管理员',
		status: row.status === undefined || row.status === null ? 1 : Number(row.status),
		role: 'admin',
		lastLoginAt: row.last_login_at || 0,
		createdAt: Number(row.created_at) || 0,
		updatedAt: Number(row.updated_at) || 0
	}
}

function findById(id) {
	const numeric = Number(id)
	if (!Number.isInteger(numeric) || numeric <= 0) return null
	return getDb().prepare('SELECT * FROM admins WHERE id = ?').get(numeric) || null
}

function findByUsername(username) {
	const clean = String(username || '').trim()
	if (!clean) return null
	return getDb().prepare('SELECT * FROM admins WHERE username = ?').get(clean) || null
}

function countAdmins() {
	const row = getDb().prepare('SELECT COUNT(*) AS n FROM admins').get()
	return row ? Number(row.n) : 0
}

/**
 * 若 admins 表为空，使用已配置的 ADMIN_USER / ADMIN_PASS 以 scrypt 随机盐哈希创建管理员。缺少 ADMIN_PASS 时拒绝初始化。
 */
function ensureDefaultAdmin() {
	const db = getDb()
	if (countAdmins() > 0) return null

	const username = String(config.ADMIN_USER || 'admin').trim() || 'admin'
	const rawPass = String(config.ADMIN_PASS || '').trim()
	if (!rawPass) {
		throw new Error('ADMIN_PASS must be configured before creating the first administrator')
	}
	const { salt, hash } = hashPassword(rawPass)
	const now = Date.now()

	const info = db.prepare(`
		INSERT INTO admins (username, name, password_hash, password_salt, status, token_version, last_login_at, created_at, updated_at)
		VALUES (?, ?, ?, ?, 1, 1, NULL, ?, ?)
	`).run(username, '系统管理员', hash, salt, now, now)

	logInfo('[db] seeded default admin: ' + username)
	return findById(Number(info.lastInsertRowid))
}

function touchLogin(id) {
	const now = Date.now()
	getDb().prepare('UPDATE admins SET last_login_at = ?, updated_at = ? WHERE id = ?')
		.run(now, now, Number(id))
	return now
}

function updatePasswordAndBumpVersion(id, salt, hash) {
	const now = Date.now()
	getDb().prepare(`
		UPDATE admins
		SET password_salt = ?, password_hash = ?, token_version = token_version + 1, updated_at = ?
		WHERE id = ?
	`).run(salt, hash, now, Number(id))
	return findById(id)
}

function bumpTokenVersion(id) {
	const now = Date.now()
	getDb().prepare('UPDATE admins SET token_version = token_version + 1, updated_at = ? WHERE id = ?')
		.run(now, Number(id))
}

function updateAdminStatus(id, status) {
	const numeric = Number(id)
	const existing = findById(numeric)
	if (!existing) return null
	const targetStatus = Number(status) === 0 ? 0 : 1
	getDb().prepare('UPDATE admins SET status = ?, updated_at = ? WHERE id = ?')
		.run(targetStatus, Date.now(), numeric)
	return findById(numeric)
}

module.exports = {
	toPublicAdmin,
	findById,
	findByUsername,
	countAdmins,
	ensureDefaultAdmin,
	touchLogin,
	updatePasswordAndBumpVersion,
	bumpTokenVersion,
	updateAdminStatus
}
