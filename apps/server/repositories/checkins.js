const { getDb, maskDeviceId } = require('./spots')

const MAX_EXPORT_ROWS = 50000

function mapMyCheckinRow(row) {
	return {
		id: Number(row.id),
		spotId: Number(row.spot_id),
		spotName: String(row.spot_name || ''),
		district: String(row.district || ''),
		category: String(row.category || ''),
		spotImage: String(row.spot_image || ''),
		lat: Number(row.lat),
		lng: Number(row.lng),
		distance_m: Number(row.distance_m),
		radius_m: Number(row.radius_m),
		note: String(row.note || ''),
		createdAt: Number(row.created_at) || 0
	}
}

function mapAdminCheckinRow(row) {
	return {
		id: Number(row.id),
		actorKey: String(row.actor_key || ''),
		userId: String(row.user_id || ''),
		username: String(row.username || ''),
		nickname: String(row.user_nickname || row.nickname || '观海游客'),
		deviceIdMasked: maskDeviceId(row.device_id),
		spotId: Number(row.spot_id),
		spotName: String(row.spot_name || ''),
		district: String(row.district || ''),
		lat: Number(row.lat),
		lng: Number(row.lng),
		distance_m: Number(row.distance_m),
		radius_m: Number(row.radius_m),
		note: String(row.note || ''),
		createdAt: Number(row.created_at) || 0
	}
}

function createCheckin({
	actorKey,
	userId = '',
	deviceId = '',
	nickname = '观海游客',
	spotId,
	lat,
	lng,
	distanceM,
	radiusM,
	note = ''
}) {
	const database = getDb()
	const createdAt = Date.now()
	const info = database
		.prepare(
			`INSERT INTO checkins (
				actor_key, user_id, device_id, nickname, spot_id,
				lat, lng, distance_m, radius_m, note, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.run(
			String(actorKey),
			String(userId || ''),
			String(deviceId || ''),
			String(nickname || '观海游客').slice(0, 40),
			Number(spotId),
			Number(lat),
			Number(lng),
			Math.round(Number(distanceM)),
			Math.round(Number(radiusM)),
			String(note || '').slice(0, 200),
			createdAt
		)

	return {
		id: Number(info.lastInsertRowid),
		spotId: Number(spotId),
		lat: Number(lat),
		lng: Number(lng),
		distance_m: Math.round(Number(distanceM)),
		radius_m: Math.round(Number(radiusM)),
		note: String(note || '').slice(0, 200),
		createdAt
	}
}

function listMyCheckins({ actorKey, userId = '', page = 1, pageSize = 10 } = {}) {
	const database = getDb()
	const normalizedActorKey = String(actorKey || '')
	const normalizedUserId = String(userId || '')
	const offset = (page - 1) * pageSize
	const totalRow = database
		.prepare(`
			SELECT COUNT(*) AS n
			FROM checkins
			WHERE actor_key = ? AND (user_id = '' OR user_id = ?)
		`)
		.get(normalizedActorKey, normalizedUserId)
	const total = totalRow ? Number(totalRow.n) || 0 : 0

	const rows = database
		.prepare(
			`SELECT c.*, s.name AS spot_name, s.district, s.category, s.image AS spot_image
			FROM checkins c
			INNER JOIN coastal_spots s ON s.id = c.spot_id
			WHERE c.actor_key = ? AND (c.user_id = '' OR c.user_id = ?)
			ORDER BY c.created_at DESC, c.id DESC
			LIMIT ? OFFSET ?`
		)
		.all(normalizedActorKey, normalizedUserId, pageSize, offset)

	const list = rows.map(mapMyCheckinRow)
	return {
		list,
		page,
		pageSize,
		total,
		hasMore: offset + list.length < total
	}
}

function queryAdminCheckins({
	spotId = null,
	startMs = null,
	endMs = null,
	keyword = '',
	page = 1,
	pageSize = 20,
	paginate = true
} = {}) {
	const database = getDb()
	const clauses = []
	const params = []

	if (spotId !== null && spotId !== undefined) {
		clauses.push('c.spot_id = ?')
		params.push(Number(spotId))
	}
	if (Number.isFinite(startMs)) {
		clauses.push('c.created_at >= ?')
		params.push(Number(startMs))
	}
	if (Number.isFinite(endMs)) {
		clauses.push('c.created_at <= ?')
		params.push(Number(endMs))
	}
	const kw = String(keyword || '').trim()
	if (kw) {
		const like = `%${kw}%`
		clauses.push('(c.nickname LIKE ? OR c.note LIKE ? OR s.name LIKE ? OR u.username LIKE ? OR u.nickname LIKE ?)')
		params.push(like, like, like, like, like)
	}

	const whereSql = clauses.length > 0 ? ' WHERE ' + clauses.join(' AND ') : ''
	const baseFrom =
		' FROM checkins c' +
		' INNER JOIN coastal_spots s ON s.id = c.spot_id' +
		' LEFT JOIN users u ON u.id = c.user_id' +
		whereSql

	if (!paginate) {
		const rows = database
			.prepare(
				`SELECT c.*, s.name AS spot_name, s.district, u.username, u.nickname AS user_nickname
				${baseFrom}
				ORDER BY c.created_at DESC, c.id DESC
				LIMIT ?`
			)
			.all(...params, MAX_EXPORT_ROWS)
		return rows.map(mapAdminCheckinRow)
	}

	const offset = (page - 1) * pageSize
	const totalRow = database.prepare('SELECT COUNT(*) AS n' + baseFrom).get(...params)
	const total = totalRow ? Number(totalRow.n) || 0 : 0

	const rows = database
		.prepare(
			`SELECT c.*, s.name AS spot_name, s.district, u.username, u.nickname AS user_nickname
			${baseFrom}
			ORDER BY c.created_at DESC, c.id DESC
			LIMIT ? OFFSET ?`
		)
		.all(...params, pageSize, offset)

	const list = rows.map(mapAdminCheckinRow)
	return {
		list,
		page,
		pageSize,
		total,
		hasMore: offset + list.length < total
	}
}

module.exports = {
	createCheckin,
	listMyCheckins,
	queryAdminCheckins
}
