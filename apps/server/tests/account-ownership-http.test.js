const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const { test } = require('node:test')
const { startServer, expectJson } = require('./02-security-8-redline.test')

function createSpot(db) {
	return db.prepare(`
		INSERT INTO coastal_spots (name, category, district, lng, lat, created_at, updated_at)
		VALUES (?, '沙滩', '测试区', 118, 24, ?, ?)
	`).run(randomUUID(), Date.now(), Date.now()).lastInsertRowid
}

function addHistory(db, actorKey, userId, spotId, note) {
	db.prepare(`
		INSERT INTO checkins (actor_key, user_id, spot_id, lat, lng, distance_m, radius_m, note, created_at)
		VALUES (?, ?, ?, 24, 118, 10, 100, ?, ?)
	`).run(actorKey, userId, spotId, note, Date.now())
	db.prepare(`
		INSERT INTO spot_favorites (actor_key, user_id, spot_id, created_at) VALUES (?, ?, ?, ?)
	`).run(actorKey, userId, spotId, Date.now())
}

function snapshot(db) {
	return {
		users: db.prepare('SELECT id, nickname, status, token_version FROM users ORDER BY id').all(),
		checkins: db.prepare('SELECT * FROM checkins ORDER BY id').all(),
		favorites: db.prepare('SELECT * FROM spot_favorites ORDER BY id').all(),
		counts: db.prepare('SELECT * FROM privacy_counts ORDER BY metric, category, bucket').all(),
		calls: db.prepare('SELECT * FROM privacy_ai_totals ORDER BY kind').all()
	}
}

async function expectConflict(response, relatedCount) {
	assert.equal(response.status, 409)
	const body = await response.json()
	assert.equal(body.code, 409)
	assert.deepEqual(body.data, { relatedCount })
}

async function checkHiddenFavorite(request, auth, spotId) {
	const path = '/api/spots/' + spotId
	const detail = await expectJson(await request('GET', path, auth), 200)
	assert.equal(detail.isFavorite, false)
	const removed = await expectJson(await request('DELETE', path + '/favorite', auth), 200)
	assert.deepEqual(removed, { favorited: false, spotId })
	await expectConflict(await request('POST', path + '/favorite', auth), 1)
}

async function checkFavoriteCycle(request, auth, spotId) {
	const path = '/api/spots/' + spotId
	for (const method of ['POST', 'POST', 'DELETE']) {
		const result = await expectJson(await request(method, path + '/favorite', auth), 200)
		assert.deepEqual(result, { favorited: method === 'POST', spotId })
		const detail = await expectJson(await request('GET', path, auth), 200)
		assert.equal(detail.isFavorite, result.favorited)
	}
}

test('双方注销均返回 409 且保留会话和明细，归属更正后分别归档一次', async t => {
	const { db, request, userLogin } = await startServer(t)
	const { trackAccountSession } = require('../core/account-sessions')
	const accounts = []
	for (const nickname of ['第一账号', '第二账号']) {
		const password = 'Qa9' + randomBytes(8).toString('hex')
		const { token, user } = await userLogin(nickname, password)
		const cancel = t.mock.fn()
		t.after(trackAccountSession(user.id, cancel))
		accounts.push({ id: user.id, token, cancel, remove: () => request('DELETE', '/api/user/account', {
			token, json: { password }
		}) })
	}
	const [first, second] = accounts
	const spotId = createSpot(db)
	addHistory(db, 'u:' + first.id, second.id, spotId, '第一方向冲突')
	addHistory(db, 'u:' + second.id, first.id, spotId, '第二方向冲突')
	const before = snapshot(db)
	for (const account of accounts) {
		await expectConflict(await account.remove(), 4)
		assert.deepEqual(snapshot(db), before)
		for (const { token, id, cancel } of accounts) {
			assert.equal(cancel.mock.callCount(), 0)
			const me = await expectJson(await request('GET', '/api/auth/me', { token }), 200)
			assert.equal(me.user.id, id)
		}
	}

	// 模拟核实归属后的修正，保留双方各自的一条记录。
	db.prepare('UPDATE checkins SET user_id = CASE actor_key WHEN ? THEN ? WHEN ? THEN ? END WHERE actor_key IN (?, ?)')
		.run('u:' + first.id, first.id, 'u:' + second.id, second.id, 'u:' + first.id, 'u:' + second.id)
	db.prepare('UPDATE spot_favorites SET user_id = CASE actor_key WHEN ? THEN ? WHEN ? THEN ? END WHERE actor_key IN (?, ?)')
		.run('u:' + first.id, first.id, 'u:' + second.id, second.id, 'u:' + first.id, 'u:' + second.id)
	for (const [index, account] of accounts.entries()) {
		assert.deepEqual(await expectJson(await account.remove(), 200), { deleted: true })
		assert.equal(account.cancel.mock.callCount(), 1)
		await expectJson(await account.remove(), 401)
		const { checkins, favorites, counts } = snapshot(db)
		assert.equal(checkins.length, 1 - index)
		assert.equal(favorites.length, 1 - index)
		assert.deepEqual(counts.map(row => ({ ...row })), [
			{ metric: 'checkin', category: spotId, bucket: '0-99', events: index + 1 }
		])
	}
})

test('登录账号打卡分页与总数隔离冲突，兼容空归属，收藏冲突不误删或误报成功', async t => {
	const { db, request, userLogin } = await startServer(t)
	const first = await userLogin('第一账号')
	const second = await userLogin('第二账号')
	const actor = 'u:' + first.user.id
	const conflict = createSpot(db)
	const legacy = createSpot(db)
	const own = createSpot(db)
	addHistory(db, actor, first.user.id, own, '本人')
	addHistory(db, actor, '', legacy, '旧记录')
	addHistory(db, actor, second.user.id, conflict, '冲突')
	const before = snapshot(db)
	for (const [page, note] of [[1, '旧记录'], [2, '本人']]) {
		const result = await expectJson(await request('GET', '/api/checkins/mine?pageSize=1&page=' + page, first), 200)
		assert.deepEqual(result.list.map(item => item.note), [note])
		assert.equal(result.total, 2)
		assert.equal(result.hasMore, page === 1)
	}
	const other = await expectJson(await request('GET', '/api/checkins/mine', second), 200)
	assert.deepEqual(other.list, [])
	assert.equal(other.total, 0)
	await checkHiddenFavorite(request, first, conflict)
	assert.deepEqual(snapshot(db), before)
	for (const id of [own, legacy]) {
		const detail = await expectJson(await request('GET', '/api/spots/' + id, first), 200)
		assert.equal(detail.isFavorite, true)
		await checkFavoriteCycle(request, first, id)
	}
	await checkFavoriteCycle(request, second, conflict)
	assert.deepEqual(snapshot(db).favorites, before.favorites.filter(row => row.spot_id === conflict))
})

test('游客可打卡和重复收藏，同一设备键下非空账号归属的异常行不可见且保持原样', async t => {
	const { db, request, userLogin } = await startServer(t)
	const { user } = await userLogin()
	const device = randomUUID()
	const guest = { headers: { 'X-Device-Id': device } }
	const spotId = createSpot(db)
	const conflict = createSpot(db)
	await expectJson(await request('POST', '/api/checkins', {
		...guest, json: { spotId, lat: 24, lng: 118, note: '游客记录' }
	}), 200)
	await checkFavoriteCycle(request, guest, spotId)
	addHistory(db, 'd:' + device, user.id, conflict, '冲突')
	const before = snapshot(db)
	const mine = await expectJson(await request('GET', '/api/checkins/mine', guest), 200)
	assert.deepEqual(mine.list.map(item => item.note), ['游客记录'])
	assert.equal(mine.total, 1)
	await checkHiddenFavorite(request, guest, conflict)
	assert.deepEqual(snapshot(db), before)
})

test('收藏插入时才出现相同唯一键的异主记录，返回 409 并回滚本次写入', async t => {
	const { db, request, userLogin } = await startServer(t)
	const session = await userLogin()
	const path = '/api/spots/' + createSpot(db) + '/favorite'
	// 用临时触发器固定冲突时点，避免依赖两个请求的调度顺序。
	db.exec(`
		CREATE TEMP TRIGGER occupy_spot BEFORE INSERT ON spot_favorites
		WHEN NEW.user_id <> 'other'
		BEGIN
			INSERT INTO spot_favorites (actor_key, user_id, spot_id, created_at)
			VALUES (NEW.actor_key, 'other', NEW.spot_id, NEW.created_at);
		END
	`)
	await expectConflict(await request('POST', path, session), 1)
	assert.deepEqual(snapshot(db).favorites, [])
	db.exec('DROP TRIGGER occupy_spot')
	await expectJson(await request('POST', path, session), 200)
	assert.equal(snapshot(db).favorites[0].user_id, session.user.id)
})

test('演示账号归属冲突时不重建，旧种子清理遇冲突保留当前账号和历史', async t => {
	const { db, request, userLogin } = await startServer(t)
	const users = require('../repositories/users')
	const password = 'Qa9' + randomBytes(8).toString('hex')
	const { salt, hash } = require('../core/password').hashPassword(password)
	users.updatePassword(users.DEMO_USER_ID, salt, hash)
	const { token } = await expectJson(await request('POST', '/api/auth/login', {
		json: { username: users.DEMO_USERNAME, password }
	}), 200)
	const legacyId = 'u_seed_legacy'
	const legacy = users.createUser({ username: 'legacy_seed', password: 'Qa9' + randomBytes(8).toString('hex'), nickname: '旧种子', studentId: legacyId })
	db.prepare('UPDATE users SET id = ? WHERE id = ?').run(legacyId, legacy.id)
	addHistory(db, 'u:' + users.DEMO_USER_ID, legacyId, createSpot(db), '冲突')
	addHistory(db, 'u:' + legacyId, legacyId, createSpot(db), '旧种子记录')
	const before = snapshot(db)
	await expectConflict(await request('DELETE', '/api/user/account', { token, json: { password } }), 2)
	assert.deepEqual(snapshot(db), before)
	await expectJson(await request('GET', '/api/auth/me', { token }), 200)
	assert.throws(() => users.ensureDemoAccounts(), { status: 409, data: { relatedCount: 2 } })
	assert.deepEqual(snapshot(db), before)
})
