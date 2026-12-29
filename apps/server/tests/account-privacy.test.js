const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { startServer, expectJson } = require('./02-security-8-redline.test')

const accountPath = '/api/user/account'

async function setup(t, { demo = false } = {}) {
	const { db, request, userLogin, adminLogin } = await startServer(t)
	const password = 'Qa9' + randomBytes(8).toString('hex')
	let session
	if (demo) {
		// 给隔离库中的演示账号设置本轮随机密码，确保重建后个人凭据也已清除。
		const users = require('../repositories/users')
		const { salt, hash } = require('../core/password').hashPassword(password)
		users.updatePassword(users.DEMO_USER_ID, salt, hash)
		session = await expectJson(await request('POST', '/api/auth/login', {
			json: { username: users.DEMO_USERNAME, password }
		}), 200)
	} else {
		session = await userLogin('注销测试', password)
	}
	const { token, user } = session
	const admin = await adminLogin()
	const device = randomUUID()
	const spot = db.prepare(`
		INSERT INTO coastal_spots (name, category, district, lng, lat, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`).run('回归观察点', '沙滩', '测试区', 118, 24, Date.now(), Date.now())

	function seedActivity(userId, actorOnly = false) {
		const now = Date.now()
		const marker = randomUUID()
		const inviteCode = randomUUID()
		const actor = userId ? 'u:' + userId : 'd:' + device
		const owner = actorOnly ? '' : userId
		if (userId) {
			db.prepare('UPDATE users SET device_id = ? WHERE id = ?').run(device, userId)
			db.prepare('INSERT INTO favorites (user_id, species_id, created_at) VALUES (?, ?, ?)')
				.run(userId, '1', now)
			db.prepare(`
				INSERT INTO recognitions (id, user_id, species_id, species_name, thumb, client_id, created_at)
				VALUES (?, ?, ?, ?, ?, ?, ?)
			`).run(randomUUID(), userId, '1', '海星', marker, randomUUID(), now)
			db.prepare(`
				INSERT INTO invite_codes (code, used_by, used_at, used_count, created_at)
				VALUES (?, ?, ?, 1, ?)
			`).run(inviteCode, userId, now, now)
		}
		db.prepare(`
			INSERT INTO spot_favorites (actor_key, user_id, device_id, spot_id, created_at)
			VALUES (?, ?, ?, ?, ?)
		`).run(actor, owner, device, spot.lastInsertRowid, now)
		db.prepare(`
			INSERT INTO checkins (actor_key, user_id, device_id, spot_id, lat, lng, distance_m, radius_m, note, created_at)
			VALUES (?, ?, ?, ?, 24, 118, 10, 100, ?, ?)
		`).run(actor, owner, device, spot.lastInsertRowid, marker, now)
		db.prepare(`
			INSERT INTO ai_chat_logs (user_id, device_id, conversation_id, req_id, question, answer, is_bad, bad_reason, created_at)
			VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
		`).run(userId, device, randomUUID(), randomUUID(), marker, marker, marker, now)
		db.prepare(`
			INSERT INTO ai_call_logs (user_id, kind, model, summary, tool_trace_json, total_tokens, created_at)
			VALUES (?, 'chat_http', ?, ?, ?, 37, ?)
		`).run(userId, marker, marker, JSON.stringify([{ summary: marker }]), now)
		db.prepare(`
			INSERT INTO feedbacks (user_id, content, contact, client_ip, created_at)
			VALUES (?, ?, ?, ?, ?)
		`).run(userId || null, marker, marker, '192.0.2.1', now)
		return { marker, inviteCode }
	}

	async function adminGet(path) {
		return expectJson(await request('GET', '/api/admin/' + path, { token: admin.token }), 200)
	}

	async function counts() {
		const { totalFeedbackCount, checkinCount, badChatCount, pendingFeedbackCount } = await adminGet('overview')
		const { summary } = await adminGet('telemetry')
		return { totalFeedbackCount, checkinCount, badChatCount, pendingFeedbackCount, totalCalls: summary.totalCalls }
	}

	async function remove(status = 200, json = { password }) {
		const response = await request('DELETE', accountPath, { token, json })
		const data = await expectJson(response, status)
		if (status === 200) assert.equal(data.deleted, true)
		return data
	}

	return { db, request, userLogin, token, user, password, admin, seedActivity, adminGet, counts, remove }
}

// 比较完整明细，连同一设备上游客和其他账号的原始字段也要逐项一致。
function details(db) {
	return {
		favorites: db.prepare('SELECT * FROM favorites ORDER BY rowid').all(),
		recognitions: db.prepare('SELECT * FROM recognitions ORDER BY rowid').all(),
		spots: db.prepare('SELECT * FROM spot_favorites ORDER BY id').all(),
		checkins: db.prepare('SELECT * FROM checkins ORDER BY id').all(),
		chats: db.prepare('SELECT * FROM ai_chat_logs ORDER BY id').all(),
		calls: db.prepare('SELECT * FROM ai_call_logs ORDER BY id').all(),
		feedback: db.prepare('SELECT * FROM feedbacks ORDER BY id').all()
	}
}

test('普通账号注销清空关联明细，同设备游客和其他账号保留，重复注销不重复累计', async (t) => {
	const { db, request, userLogin, user, token, seedActivity, adminGet, counts, remove } = await setup(t)
	const other = await userLogin('同设备用户')
	seedActivity('')
	const otherActivity = seedActivity(other.user.id)
	const before = details(db)
	const { marker, inviteCode } = seedActivity(user.id)
	const expected = { totalFeedbackCount: 3, checkinCount: 3, badChatCount: 3, totalCalls: 3, pendingFeedbackCount: 3 }
	assert.deepEqual(await counts(), expected)
	await remove()
	assert.equal(db.prepare('SELECT id FROM users WHERE id = ?').get(user.id), undefined)
	assert.deepEqual(details(db), before)
	assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
	const invite = db.prepare('SELECT * FROM invite_codes WHERE code = ?')
	const used = invite.get(inviteCode)
	assert.equal(used.used_by, '')
	assert.equal(used.used_at, null)
	assert.equal(used.used_count, 1)
	assert.equal(used.max_uses, 1)
	assert.equal(invite.get(otherActivity.inviteCode).used_by, other.user.id)
	await expectJson(await request('GET', '/api/auth/me', { token }), 401)
	await expectJson(await request('GET', '/api/auth/me', { token: other.token }), 200)
	const retained = { ...expected, pendingFeedbackCount: 2 }
	assert.deepEqual(await counts(), retained)
	await remove(401)
	assert.deepEqual(await counts(), retained)
	const { counts: metrics, calls } = transactionState(db)
	assert.deepEqual(metrics.map(row => [row.metric, row.events]), [
		['chat', 1], ['checkin', 1], ['feedback', 1], ['recognition', 1]
	])
	assert.deepEqual(calls.map(row => [row.kind, row.calls, row.total_tokens]), [['chat_http', 1, 37]])
	const aggregates = JSON.stringify([metrics, calls])
	assert.ok(!aggregates.includes(marker))
	assert.ok(!aggregates.includes(user.id))
	for (const path of ['feedbacks', 'checkins', 'chat-logs', 'ai-logs']) {
		const result = await adminGet(path)
		assert.equal(result.total, 2, path)
		assert.ok(!JSON.stringify(result).includes(marker), path)
	}
})

test('停用账号可读、其他写入被拒，验密后可注销，按账号身份键清理缺失 user_id 的记录', async (t) => {
	const { db, request, token, user, admin, seedActivity, remove } = await setup(t)
	const before = details(db)
	seedActivity(user.id, true)
	await expectJson(await request('PATCH', '/api/admin/users/' + user.id + '/status', {
		token: admin.token, json: { status: 0 }
	}), 200)
	await expectJson(await request('GET', '/api/auth/me', { token }), 200)
	await expectJson(await request('PATCH', '/api/user/profile', { token, json: { nickname: '被拒绝' } }), 403)
	await expectJson(await request('POST', '/api/feedback', { token, json: { content: '被拒绝的反馈' } }), 403)
	await remove(400, { password: randomUUID() })
	await remove()
	assert.deepEqual(details(db), before)
	assert.equal(db.prepare('SELECT id FROM users WHERE id = ?').get(user.id), undefined)
	await expectJson(await request('GET', '/api/auth/me', { token }), 401)
})

test('无凭证和管理员均无法代注销，缺少密码或验密限流时保留账号与管理员会话', async (t) => {
	const { request, token, password, admin, user, remove } = await setup(t)
	for (const bearer of [undefined, admin.token]) {
		await expectJson(await request('DELETE', accountPath, {
			token: bearer, json: { password, userId: user.id }
		}), 401)
	}
	await remove(400, {})
	for (let attempt = 0; attempt < 6; attempt += 1) {
		const limited = attempt === 5
		const response = await request('DELETE', accountPath, {
			token, json: { password: limited ? password : randomUUID() }
		})
		assert.equal(response.status, limited ? 429 : 400)
		assert.equal((await response.json()).code, limited ? 1009 : 1003)
	}
	await expectJson(await request('GET', '/api/auth/me', { token }), 200)
	await expectJson(await request('GET', '/api/admin/me', { token: admin.token }), 200)
})

test('demo 同 ID 重建后凭据与个人资料重置，旧会话和在途写入失效', async (t) => {
	const { db, request, token, user, password, seedActivity, remove } = await setup(t, { demo: true })
	const { assertCurrentAccount } = require('../core/account-sessions')
	const before = details(db)
	seedActivity(user.id)
	db.prepare('UPDATE users SET nickname = ? WHERE id = ?').run('私人昵称', user.id)
	const query = db.prepare('SELECT id, username, nickname, device_id, token_version FROM users WHERE id = ?')
	const original = query.get(user.id)
	await remove()
	const fresh = query.get(user.id)
	assert.equal(fresh.username, user.username)
	assert.equal(fresh.nickname, user.nickname)
	assert.equal(fresh.device_id, '')
	assert.equal(fresh.token_version, original.token_version + 1)
	assert.deepEqual(details(db), before)
	assert.throws(() => assertCurrentAccount(original), { status: 401 })
	assertCurrentAccount(fresh)
	await expectJson(await request('GET', '/api/auth/me', { token }), 401)
	await expectJson(await request('POST', '/api/auth/login', {
		json: { username: user.username, password }
	}), 400)
	await remove(401)
	assert.deepEqual(query.get(user.id), fresh)
})

function transactionState(db) {
	return {
		details: details(db),
		users: db.prepare('SELECT id, status, token_version FROM users ORDER BY id').all(),
		invites: db.prepare('SELECT * FROM invite_codes ORDER BY code').all(),
		counts: db.prepare('SELECT * FROM privacy_counts ORDER BY metric, category, bucket').all(),
		calls: db.prepare('SELECT * FROM privacy_ai_totals ORDER BY kind').all()
	}
}

test('删除主记录后注入故障，明细、核销和汇总整体回滚，重试提交后才撤销会话', async (t) => {
	const { db, request, token, user, seedActivity, counts, remove } = await setup(t)
	const { trackAccountSession } = require('../core/account-sessions')
	const cancel = t.mock.fn()
	t.after(trackAccountSession(user.id, cancel))
	seedActivity(user.id)
	const before = transactionState(db)
	const totals = await counts()
	db.exec(`
		CREATE TEMP TRIGGER abort_account_delete AFTER DELETE ON users
		BEGIN
			SELECT RAISE(ABORT, 'account rollback fixture');
		END
	`)
	await remove(500)
	assert.deepEqual(transactionState(db), before)
	assert.deepEqual(await counts(), totals)
	assert.equal(cancel.mock.callCount(), 0)
	await expectJson(await request('GET', '/api/auth/me', { token }), 200)
	db.exec('DROP TRIGGER abort_account_delete')
	await remove()
	assert.equal(cancel.mock.callCount(), 1)
	assert.deepEqual(await counts(), { ...totals, pendingFeedbackCount: 0 })
})

test('未覆盖的限制外键返回 409 与脱敏计数，解除阻塞后原会话可重试', async (t) => {
	const { db, user, seedActivity, remove } = await setup(t)
	seedActivity(user.id)
	db.exec('CREATE TABLE privacy_blockers (user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT)')
	db.prepare('INSERT INTO privacy_blockers (user_id) VALUES (?), (?)').run(user.id, user.id)
	const before = transactionState(db)
	const conflict = await remove(409)
	assert.deepEqual(conflict, { relatedCount: 2 })
	assert.deepEqual(transactionState(db), before)
	assert.equal(db.prepare('SELECT COUNT(*) AS n FROM privacy_blockers').get().n, 2)
	db.prepare('DELETE FROM privacy_blockers WHERE user_id = ?').run(user.id)
	await remove()
	assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
})
