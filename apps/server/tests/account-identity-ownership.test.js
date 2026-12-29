const assert = require('node:assert/strict')
const { test } = require('node:test')
const { startServer } = require('./02-security-8-redline.test')

function seedConflictRows(db, userId, otherId, spotId) {
	const actorKey = 'u:' + userId
	const now = Date.now()
	db.prepare(`
		INSERT INTO checkins (
			actor_key, user_id, device_id, nickname, spot_id,
			lat, lng, distance_m, radius_m, note, created_at
		) VALUES (?, ?, '', '异常归属', ?, 24, 118, 10, 100, '冲突记录', ?)
	`).run(actorKey, otherId, spotId, now)
	db.prepare(`
		INSERT INTO spot_favorites (actor_key, user_id, device_id, spot_id, created_at)
		VALUES (?, ?, '', ?, ?)
	`).run(actorKey, otherId, spotId, now)
}

test('双向身份冲突阻止注销，并隔离异常打卡与观察点收藏读写', async t => {
	const { db, userLogin } = await startServer(t)
	const first = await userLogin('第一账号')
	const second = await userLogin('第二账号')
	const spot = db.prepare(`
		INSERT INTO coastal_spots (name, category, district, lng, lat, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?)
	`).run('归属冲突测试点', '沙滩', '测试区', 118, 24, Date.now(), Date.now())
	seedConflictRows(db, first.user.id, second.user.id, spot.lastInsertRowid)

	const checkins = require('../repositories/checkins')
	const spots = require('../repositories/spots')
	const users = require('../repositories/users')
	assert.equal(checkins.listMyCheckins({
		actorKey: 'u:' + first.user.id,
		userId: first.user.id
	}).total, 0)
	assert.equal(spots.isSpotFavorited('u:' + first.user.id, spot.lastInsertRowid, first.user.id), false)
	assert.equal(spots.removeSpotFavorite('u:' + first.user.id, spot.lastInsertRowid, first.user.id).favorited, false)
	assert.equal(db.prepare('SELECT COUNT(*) AS n FROM spot_favorites').get().n, 1)
	assert.throws(
		() => spots.addSpotFavorite({
			actorKey: 'u:' + first.user.id,
			userId: first.user.id,
			spotId: spot.lastInsertRowid
		}),
		error => error.status === 409 && error.data?.relatedCount === 1
	)

	const tokenVersion = db.prepare('SELECT token_version FROM users WHERE id = ?').get(first.user.id).token_version
	assert.throws(
		() => users.deleteAccount(first.user.id, tokenVersion),
		error => error.status === 409 && error.data?.relatedCount === 2
	)
	assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(first.user.id))
	assert.equal(db.prepare('SELECT COUNT(*) AS n FROM checkins').get().n, 1)
	assert.equal(db.prepare('SELECT COUNT(*) AS n FROM spot_favorites').get().n, 1)
	assert.ok(second.user.id)
})
