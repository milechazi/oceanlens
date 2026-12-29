/**
 * 海岸生态观察点仓储（coastal_spots & spot_favorites 表 CRUD 与 409 关联保护）。
 * 讲解词、物种后台与专栏后台仓储已独立拆分至 guides.js / species-admin.js / articles-admin.js。
 */
const {
	createHttpError,
	ensureV3Tables,
	getDb,
	runInTransaction,
	maskDeviceId,
	mapSpotRow,
	isUniqueError,
	isForeignKeyError,
	buildRelationConflictMessage
} = require('./_shared')
const guidesRepo = require('./guides')
const speciesAdminRepo = require('./species-admin')
const articlesAdminRepo = require('./articles-admin')

function listSpots({
	keyword = '',
	district = '',
	category = '',
	recommend = null,
	status = null,
	onlyOnline = false,
	page = 1,
	pageSize = 10
} = {}) {
	const database = getDb()
	const clauses = []
	const params = []

	if (onlyOnline) {
		clauses.push('s.status = 1')
	} else if (status === 0 || status === 1) {
		clauses.push('s.status = ?')
		params.push(status)
	}

	const kw = String(keyword || '').trim()
	if (kw) {
		const like = `%${kw}%`
		clauses.push('(s.name LIKE ? OR s.district LIKE ? OR s.category LIKE ? OR s.address LIKE ? OR s.summary LIKE ?)')
		params.push(like, like, like, like, like)
	}

	const dist = String(district || '').trim()
	if (dist) {
		clauses.push('s.district = ?')
		params.push(dist)
	}

	const cat = String(category || '').trim()
	if (cat) {
		clauses.push('s.category = ?')
		params.push(cat)
	}

	if (recommend === 0 || recommend === 1) {
		clauses.push('s.is_recommend = ?')
		params.push(recommend)
	}

	const whereSql = clauses.length > 0 ? ' WHERE ' + clauses.join(' AND ') : ''
	const offset = (page - 1) * pageSize

	const totalRow = database
		.prepare('SELECT COUNT(*) AS n FROM coastal_spots s' + whereSql)
		.get(...params)
	const total = totalRow ? Number(totalRow.n) || 0 : 0

	const rows = database
		.prepare(
			`SELECT s.*,
				(SELECT COUNT(*) FROM spot_guides g WHERE g.spot_id = s.id) AS guide_count,
				(SELECT COUNT(*) FROM checkins c WHERE c.spot_id = s.id) AS checkin_count
			FROM coastal_spots s${whereSql}
			ORDER BY s.sort_order ASC, s.id ASC
			LIMIT ? OFFSET ?`
		)
		.all(...params, pageSize, offset)

	const list = rows.map(mapSpotRow)
	return {
		list,
		page,
		pageSize,
		total,
		hasMore: offset + list.length < total
	}
}

function getSpotById(id, { onlyOnline = false } = {}) {
	const database = getDb()
	const sql = onlyOnline
		? `SELECT s.*,
				(SELECT COUNT(*) FROM spot_guides g WHERE g.spot_id = s.id) AS guide_count,
				(SELECT COUNT(*) FROM checkins c WHERE c.spot_id = s.id) AS checkin_count
			FROM coastal_spots s WHERE s.id = ? AND s.status = 1`
		: `SELECT s.*,
				(SELECT COUNT(*) FROM spot_guides g WHERE g.spot_id = s.id) AS guide_count,
				(SELECT COUNT(*) FROM checkins c WHERE c.spot_id = s.id) AS checkin_count
			FROM coastal_spots s WHERE s.id = ?`
	const row = database.prepare(sql).get(Number(id))
	return mapSpotRow(row)
}

function createSpot(data) {
	const database = getDb()
	const now = Date.now()
	try {
		const info = database
			.prepare(
				`INSERT INTO coastal_spots (
					name, category, district, lng, lat, address, open_time, tide_tip,
					image, summary, description, biome_key, related_species_json,
					status, is_recommend, sort_order, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				data.name,
				data.category,
				data.district,
				data.lng,
				data.lat,
				data.address || '',
				data.openTime || '',
				data.tideTip || '',
				data.image || '',
				data.summary || '',
				data.description || '',
				data.biomeKey || 'intertidal',
				JSON.stringify(data.relatedSpeciesIds || []),
				data.status === 0 ? 0 : 1,
				data.isRecommend ? 1 : 0,
				Number.isInteger(data.sortOrder) ? data.sortOrder : 0,
				now,
				now
			)
		return getSpotById(Number(info.lastInsertRowid))
	} catch (error) {
		if (isUniqueError(error)) {
			throw createHttpError(409, '观察点名称已存在', { code: 409 })
		}
		throw error
	}
}

function updateSpot(id, patch) {
	const database = getDb()
	const existing = getSpotById(id)
	if (!existing) {
		throw createHttpError(404, '观察点不存在', { code: 404 })
	}

	const next = {
		name: patch.name !== undefined ? patch.name : existing.name,
		category: patch.category !== undefined ? patch.category : existing.category,
		district: patch.district !== undefined ? patch.district : existing.district,
		lng: patch.lng !== undefined ? patch.lng : existing.lng,
		lat: patch.lat !== undefined ? patch.lat : existing.lat,
		address: patch.address !== undefined ? patch.address : existing.address,
		openTime: patch.openTime !== undefined ? patch.openTime : existing.openTime,
		tideTip: patch.tideTip !== undefined ? patch.tideTip : existing.tideTip,
		image: patch.image !== undefined ? patch.image : existing.image,
		summary: patch.summary !== undefined ? patch.summary : existing.summary,
		description: patch.description !== undefined ? patch.description : existing.description,
		biomeKey: patch.biomeKey !== undefined ? patch.biomeKey : existing.biomeKey,
		relatedSpeciesIds:
			patch.relatedSpeciesIds !== undefined ? patch.relatedSpeciesIds : existing.relatedSpeciesIds,
		status: patch.status !== undefined ? (patch.status === 0 ? 0 : 1) : existing.status,
		isRecommend: patch.isRecommend !== undefined ? (patch.isRecommend ? 1 : 0) : existing.isRecommend ? 1 : 0,
		sortOrder: patch.sortOrder !== undefined ? patch.sortOrder : existing.sortOrder
	}

	try {
		database
			.prepare(
				`UPDATE coastal_spots SET
					name = ?, category = ?, district = ?, lng = ?, lat = ?,
					address = ?, open_time = ?, tide_tip = ?, image = ?,
					summary = ?, description = ?, biome_key = ?, related_species_json = ?,
					status = ?, is_recommend = ?, sort_order = ?, updated_at = ?
				WHERE id = ?`
			)
			.run(
				next.name,
				next.category,
				next.district,
				next.lng,
				next.lat,
				next.address,
				next.openTime,
				next.tideTip,
				next.image,
				next.summary,
				next.description,
				next.biomeKey,
				JSON.stringify(next.relatedSpeciesIds),
				next.status,
				next.isRecommend,
				next.sortOrder,
				Date.now(),
				Number(id)
			)
		return getSpotById(id)
	} catch (error) {
		if (isUniqueError(error)) {
			throw createHttpError(409, '观察点名称已存在', { code: 409 })
		}
		throw error
	}
}

function updateSpotStatus(id, status) {
	const database = getDb()
	const existing = getSpotById(id)
	if (!existing) {
		throw createHttpError(404, '观察点不存在', { code: 404 })
	}
	const val = Number(status) === 1 ? 1 : 0
	database
		.prepare('UPDATE coastal_spots SET status = ?, updated_at = ? WHERE id = ?')
		.run(val, Date.now(), Number(id))
	return getSpotById(id)
}

function updateSpotSort(id, sortOrder) {
	const database = getDb()
	const existing = getSpotById(id)
	if (!existing) {
		throw createHttpError(404, '观察点不存在', { code: 404 })
	}
	database
		.prepare('UPDATE coastal_spots SET sort_order = ?, updated_at = ? WHERE id = ?')
		.run(Number(sortOrder), Date.now(), Number(id))
	return getSpotById(id)
}

function getSpotRelations(database, spotId) {
	const sid = Number(spotId)
	const guidesRow = database.prepare('SELECT COUNT(*) AS n FROM spot_guides WHERE spot_id = ?').get(sid)
	const favoritesRow = database.prepare('SELECT COUNT(*) AS n FROM spot_favorites WHERE spot_id = ?').get(sid)
	const checkinsRow = database.prepare('SELECT COUNT(*) AS n FROM checkins WHERE spot_id = ?').get(sid)
	const chatsRow = database.prepare('SELECT COUNT(*) AS n FROM ai_chat_logs WHERE spot_id = ?').get(sid)

	return {
		guides: Number(guidesRow && guidesRow.n) || 0,
		favorites: Number(favoritesRow && favoritesRow.n) || 0,
		checkins: Number(checkinsRow && checkinsRow.n) || 0,
		chats: Number(chatsRow && chatsRow.n) || 0
	}
}


function deleteSpotProtected(id) {
	return runInTransaction((database) => {
		const spotId = Number(id)
		const existing = database.prepare('SELECT id, name FROM coastal_spots WHERE id = ?').get(spotId)
		if (!existing) {
			throw createHttpError(404, '观察点不存在', { code: 404 })
		}

		const counts = getSpotRelations(database, spotId)
		const totalRefs = counts.guides + counts.favorites + counts.checkins + counts.chats
		if (totalRefs > 0) {
			throw createHttpError(
				409,
				buildRelationConflictMessage('观察点', [
					{ label: '讲解词', count: counts.guides },
					{ label: '收藏', count: counts.favorites },
					{ label: '打卡记录', count: counts.checkins },
					{ label: 'AI 问答记录', count: counts.chats }
				]),
				{ code: 409, data: counts }
			)
		}

		try {
			database.prepare('DELETE FROM coastal_spots WHERE id = ?').run(spotId)
		} catch (error) {
			if (isForeignKeyError(error)) {
				const latestCounts = getSpotRelations(database, spotId)
				throw createHttpError(409, '该观察点仍存在外键关联数据，禁止删除', {
					code: 409,
					data: latestCounts
				})
			}
			throw error
		}

		return { deleted: true, id: spotId }
	})
}

/* ==================== 观察点讲解词（spot_guides） ==================== */


function isSpotFavorited(actorKey, spotId, userId = '') {
	if (!actorKey) return false
	const database = getDb()
	const row = database
		.prepare(`
			SELECT id
			FROM spot_favorites
			WHERE actor_key = ? AND spot_id = ? AND (user_id = '' OR user_id = ?)
		`)
		.get(String(actorKey), Number(spotId), String(userId || ''))
	return Boolean(row)
}

function addSpotFavorite({ actorKey, userId = '', deviceId = '', spotId }) {
	const normalizedActorKey = String(actorKey || '')
	const normalizedUserId = String(userId || '')
	const normalizedSpotId = Number(spotId)
	const spot = getSpotById(normalizedSpotId, { onlyOnline: true })
	if (!spot) {
		throw createHttpError(404, '观察点不存在或已下架', { code: 404 })
	}

	return runInTransaction((database) => {
		const inserted = database
			.prepare(`
				INSERT INTO spot_favorites (actor_key, user_id, device_id, spot_id, created_at)
				VALUES (?, ?, ?, ?, ?)
				ON CONFLICT(actor_key, spot_id) DO NOTHING
			`)
			.run(normalizedActorKey, normalizedUserId, String(deviceId || ''), normalizedSpotId, Date.now())
		if (inserted.changes === 0) {
			const existing = database
				.prepare('SELECT user_id FROM spot_favorites WHERE actor_key = ? AND spot_id = ?')
				.get(normalizedActorKey, normalizedSpotId)
			if (!existing || (existing.user_id !== '' && existing.user_id !== normalizedUserId)) {
				throw createHttpError(409, '观察点收藏记录归属异常，请联系管理员处理', {
					code: 409,
					data: { relatedCount: 1 }
				})
			}
		}
		return { favorited: true, spotId: normalizedSpotId }
	})
}

function removeSpotFavorite(actorKey, spotId, userId = '') {
	const database = getDb()
	const normalizedActorKey = String(actorKey || '')
	const normalizedUserId = String(userId || '')
	const normalizedSpotId = Number(spotId)
	const spot = getSpotById(normalizedSpotId)
	if (!spot) {
		throw createHttpError(404, '观察点不存在', { code: 404 })
	}
	database
		.prepare(`
			DELETE FROM spot_favorites
			WHERE actor_key = ? AND spot_id = ? AND (user_id = '' OR user_id = ?)
		`)
		.run(normalizedActorKey, normalizedSpotId, normalizedUserId)
	return { favorited: false, spotId: normalizedSpotId }
}

function countSpotCheckins(spotId) {
	const database = getDb()
	const row = database.prepare('SELECT COUNT(*) AS n FROM checkins WHERE spot_id = ?').get(Number(spotId))
	return row ? Number(row.n) || 0 : 0
}

/* ==================== 物种管理（CMS CRUD + 409 保护） ==================== */


module.exports = Object.assign(
	{
		getDb,
		runInTransaction,
		ensureV3Tables,
		createHttpError,
		maskDeviceId,
		listSpots,
		getSpotById,
		createSpot,
		updateSpot,
		updateSpotStatus,
		updateSpotSort,
		deleteSpotProtected,
		isSpotFavorited,
		addSpotFavorite,
		removeSpotFavorite,
		countSpotCheckins
	},
	guidesRepo,
	speciesAdminRepo,
	articlesAdminRepo
)
