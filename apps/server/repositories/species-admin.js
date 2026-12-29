/**
 * 物种后台管理仓储（species 表 CMS CRUD 与 409 关联删除保护）。
 */
const {
	createHttpError,
	getDb,
	runInTransaction,
	safeJsonParse,
	isUniqueError,
	isForeignKeyError,
	buildRelationConflictMessage
} = require('./_shared')
const speciesKb = require('../services/species-kb')

function refreshSpeciesCache() {
	try {
		if (typeof speciesKb.refreshIndex === 'function') {
			speciesKb.refreshIndex()
		}
	} catch (e) {}
}

function mapSpeciesAdminRow(row) {
	if (!row) return null
	const aliases = safeJsonParse(row.aliases_json, [])
	const detail = safeJsonParse(row.detail_json, {})
	let image = String((detail && (detail.coverImage || detail.image)) || '')
	if (!image && detail && Array.isArray(detail.images) && detail.images[0]) {
		const first = detail.images[0]
		const candidate = first.large || first.thumb || ''
		if (candidate) {
			image = /^(?:https?:)?\/\/|^\//.test(candidate) ? candidate : `/media/${candidate}`
		}
	}
	return {
		id: Number(row.id),
		name: String(row.name || ''),
		aliases: Array.isArray(aliases) ? aliases.map(String) : [],
		latinName: String(row.latin_name || ''),
		enName: String(row.en_name || ''),
		group: String(row.group_key || ''),
		groupKey: String(row.group_key || ''),
		groupName: String(row.group_name || ''),
		local: Number(row.is_local) === 1,
		isLocal: Number(row.is_local) === 1,
		iucnCode: String(row.iucn_code || 'NE'),
		iucnLabel: String(row.iucn_label || '未评估'),
		summary: String(row.summary || ''),
		image,
		status: row.status !== undefined ? Number(row.status) : 1,
		sortOrder: row.sort_order !== undefined ? Number(row.sort_order) || 0 : 0,
		isRecommend: row.is_recommend !== undefined ? Number(row.is_recommend) === 1 : false,
		updatedAt: String(row.updated_at || '')
	}
}

function getOnlineSpeciesSummariesByIds(ids) {
	const cleanIds = Array.from(
		new Set((ids || []).map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0))
	)
	if (cleanIds.length === 0) return []
	const database = getDb()
	const placeholders = cleanIds.map(() => '?').join(',')
	const rows = database
		.prepare(`SELECT * FROM species WHERE id IN (${placeholders}) AND status = 1`)
		.all(...cleanIds)
	const byId = new Map()
	for (const row of rows) {
		const mapped = mapSpeciesAdminRow(row)
		let summaryObj = null
		if (typeof speciesKb.getSpeciesById === 'function' && typeof speciesKb.toSummary === 'function') {
			const kbItem = speciesKb.getSpeciesById(mapped.id)
			if (kbItem) {
				summaryObj = speciesKb.toSummary(kbItem)
			}
		}
		if (!summaryObj) {
			summaryObj = {
				id: mapped.id,
				name: mapped.name,
				latinName: mapped.latinName,
				enName: mapped.enName,
				group: mapped.groupKey,
				groupName: mapped.groupName,
				local: mapped.isLocal,
				iucn: { code: mapped.iucnCode, label: mapped.iucnLabel },
				summary: mapped.summary,
				thumb: mapped.image || '/static/species/placeholder-1.png',
				heroImage: mapped.image || '/static/species/placeholder-1.png'
			}
		}
		byId.set(mapped.id, summaryObj)
	}
	return cleanIds.map((id) => byId.get(id)).filter(Boolean)
}

function listSpeciesAdmin({ keyword = '', group = '', status = null, local = null, page = 1, pageSize = 20 } = {}) {
	const database = getDb()
	const clauses = []
	const params = []

	const kw = String(keyword || '').trim()
	if (kw) {
		const like = `%${kw}%`
		clauses.push('(name LIKE ? OR latin_name LIKE ? OR en_name LIKE ? OR aliases_json LIKE ? OR summary LIKE ?)')
		params.push(like, like, like, like, like)
	}
	const grp = String(group || '').trim()
	if (grp) {
		clauses.push('group_key = ?')
		params.push(grp)
	}
	if (status === 0 || status === 1) {
		clauses.push('status = ?')
		params.push(status)
	}
	if (local === 0 || local === 1) {
		clauses.push('is_local = ?')
		params.push(local)
	}

	const whereSql = clauses.length > 0 ? ' WHERE ' + clauses.join(' AND ') : ''
	const offset = (page - 1) * pageSize
	const totalRow = database.prepare('SELECT COUNT(*) AS n FROM species' + whereSql).get(...params)
	const total = totalRow ? Number(totalRow.n) || 0 : 0

	const rows = database
		.prepare(
			`SELECT * FROM species${whereSql}
			ORDER BY sort_order ASC, id ASC
			LIMIT ? OFFSET ?`
		)
		.all(...params, pageSize, offset)

	const list = rows.map(mapSpeciesAdminRow)
	return {
		list,
		page,
		pageSize,
		total,
		hasMore: offset + list.length < total
	}
}

function getSpeciesAdminById(id) {
	const database = getDb()
	const row = database.prepare('SELECT * FROM species WHERE id = ?').get(Number(id))
	return mapSpeciesAdminRow(row)
}

function resolveGroupName(database, groupKey, fallbackName) {
	if (fallbackName) return fallbackName
	const row = database.prepare('SELECT name FROM species_groups WHERE key = ?').get(groupKey)
	return row ? String(row.name || groupKey) : groupKey
}

function createSpeciesAdmin(data) {
	const database = getDb()
	const nowIso = new Date().toISOString().slice(0, 10)
	const maxRow = database.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM species').get()
	const nextId = data.id ? Number(data.id) : Number(maxRow && maxRow.m ? maxRow.m : 0) + 1
	const groupKey = String(data.groupKey || 'other')
	const groupName = resolveGroupName(database, groupKey, data.groupName)
	const aliases = Array.isArray(data.aliases) ? data.aliases : []
	const detail = Object.assign({}, data.detail && typeof data.detail === 'object' ? data.detail : {}, {
		id: nextId,
		name: data.name,
		aliases,
		latinName: data.latinName || '',
		enName: data.enName || '',
		group: groupKey,
		groupName,
		local: Boolean(data.isLocal),
		iucn: { code: data.iucnCode || 'NE', label: data.iucnLabel || '未评估' },
		summary: data.summary || '',
		coverImage: data.image || ''
	})

	try {
		database
			.prepare(
				`INSERT INTO species (
					id, name, aliases_json, latin_name, en_name, group_key, group_name,
					is_local, iucn_code, iucn_label, summary, detail_json, updated_at,
					status, sort_order, is_recommend
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				nextId,
				data.name,
				JSON.stringify(aliases),
				data.latinName || '',
				data.enName || '',
				groupKey,
				groupName,
				data.isLocal ? 1 : 0,
				data.iucnCode || 'NE',
				data.iucnLabel || '未评估',
				data.summary || '',
				JSON.stringify(detail),
				nowIso,
				data.status === 0 ? 0 : 1,
				Number.isInteger(data.sortOrder) ? data.sortOrder : 0,
				data.isRecommend ? 1 : 0
			)
	} catch (error) {
		if (isUniqueError(error)) {
			throw createHttpError(409, '物种 ID 已存在', { code: 409 })
		}
		throw error
	}

	refreshSpeciesCache()
	return getSpeciesAdminById(nextId)
}

function updateSpeciesAdmin(id, patch) {
	const database = getDb()
	const rawRow = database.prepare('SELECT * FROM species WHERE id = ?').get(Number(id))
	if (!rawRow) {
		throw createHttpError(404, '物种不存在', { code: 404 })
	}
	const existing = mapSpeciesAdminRow(rawRow)
	const oldDetail = safeJsonParse(rawRow.detail_json, {})

	const groupKey = patch.groupKey !== undefined ? patch.groupKey : existing.groupKey
	const groupName =
		patch.groupName !== undefined
			? patch.groupName
			: patch.groupKey !== undefined
				? resolveGroupName(database, groupKey, '')
				: existing.groupName

	const next = {
		name: patch.name !== undefined ? patch.name : existing.name,
		aliases: patch.aliases !== undefined ? patch.aliases : existing.aliases,
		latinName: patch.latinName !== undefined ? patch.latinName : existing.latinName,
		enName: patch.enName !== undefined ? patch.enName : existing.enName,
		groupKey,
		groupName,
		isLocal: patch.isLocal !== undefined ? Boolean(patch.isLocal) : existing.isLocal,
		iucnCode: patch.iucnCode !== undefined ? patch.iucnCode : existing.iucnCode,
		iucnLabel: patch.iucnLabel !== undefined ? patch.iucnLabel : existing.iucnLabel,
		summary: patch.summary !== undefined ? patch.summary : existing.summary,
		image: patch.image !== undefined ? patch.image : existing.image,
		status: patch.status !== undefined ? (patch.status === 0 ? 0 : 1) : existing.status,
		sortOrder: patch.sortOrder !== undefined ? patch.sortOrder : existing.sortOrder,
		isRecommend: patch.isRecommend !== undefined ? (patch.isRecommend ? 1 : 0) : existing.isRecommend ? 1 : 0
	}

	const nextDetail = Object.assign({}, oldDetail, {
		id: Number(id),
		name: next.name,
		aliases: next.aliases,
		latinName: next.latinName,
		enName: next.enName,
		group: next.groupKey,
		groupName: next.groupName,
		local: next.isLocal,
		iucn: { code: next.iucnCode, label: next.iucnLabel },
		summary: next.summary
	})
	if (patch.image !== undefined) {
		nextDetail.coverImage = patch.image
	}

	database
		.prepare(
			`UPDATE species SET
				name = ?, aliases_json = ?, latin_name = ?, en_name = ?,
				group_key = ?, group_name = ?, is_local = ?,
				iucn_code = ?, iucn_label = ?, summary = ?, detail_json = ?,
				updated_at = ?, status = ?, sort_order = ?, is_recommend = ?
			WHERE id = ?`
		)
		.run(
			next.name,
			JSON.stringify(next.aliases),
			next.latinName,
			next.enName,
			next.groupKey,
			next.groupName,
			next.isLocal ? 1 : 0,
			next.iucnCode,
			next.iucnLabel,
			next.summary,
			JSON.stringify(nextDetail),
			new Date().toISOString().slice(0, 10),
			next.status,
			next.sortOrder,
			next.isRecommend,
			Number(id)
		)

	refreshSpeciesCache()
	return getSpeciesAdminById(id)
}

function updateSpeciesStatus(id, status) {
	const database = getDb()
	const existing = getSpeciesAdminById(id)
	if (!existing) {
		throw createHttpError(404, '物种不存在', { code: 404 })
	}
	const val = Number(status) === 1 ? 1 : 0
	database
		.prepare('UPDATE species SET status = ?, updated_at = ? WHERE id = ?')
		.run(val, new Date().toISOString().slice(0, 10), Number(id))
	refreshSpeciesCache()
	return getSpeciesAdminById(id)
}

function updateSpeciesSort(id, sortOrder) {
	const database = getDb()
	const existing = getSpeciesAdminById(id)
	if (!existing) {
		throw createHttpError(404, '物种不存在', { code: 404 })
	}
	database
		.prepare('UPDATE species SET sort_order = ?, updated_at = ? WHERE id = ?')
		.run(Number(sortOrder), new Date().toISOString().slice(0, 10), Number(id))
	refreshSpeciesCache()
	return getSpeciesAdminById(id)
}

function getSpeciesRelations(database, speciesId) {
	const sidNum = Number(speciesId)
	const sidText = String(sidNum)
	const favRow = database.prepare('SELECT COUNT(*) AS n FROM favorites WHERE species_id = ?').get(sidText)
	const recRow = database.prepare('SELECT COUNT(*) AS n FROM recognitions WHERE species_id = ?').get(sidText)
	const chatRow = database.prepare('SELECT COUNT(*) AS n FROM ai_chat_logs WHERE species_id = ?').get(sidNum)
	return {
		favorites: Number(favRow && favRow.n) || 0,
		recognitions: Number(recRow && recRow.n) || 0,
		chats: Number(chatRow && chatRow.n) || 0
	}
}

function deleteSpeciesProtected(id) {
	const res = runInTransaction((database) => {
		const sid = Number(id)
		const existing = database.prepare('SELECT id, name FROM species WHERE id = ?').get(sid)
		if (!existing) {
			throw createHttpError(404, '物种不存在', { code: 404 })
		}

		const counts = getSpeciesRelations(database, sid)
		if (counts.favorites + counts.recognitions + counts.chats > 0) {
			throw createHttpError(
				409,
				buildRelationConflictMessage('物种', [
					{ label: '用户收藏', count: counts.favorites },
					{ label: '识别记录', count: counts.recognitions },
					{ label: 'AI 问答记录', count: counts.chats }
				]),
				{ code: 409, data: counts }
			)
		}

		database.prepare('DELETE FROM species WHERE id = ?').run(sid)
		return { deleted: true, id: sid }
	})
	refreshSpeciesCache()
	return res
}

/* ==================== 科普专栏管理（articles） ==================== */


module.exports = {
	getOnlineSpeciesSummariesByIds,
	listSpeciesAdmin,
	getSpeciesAdminById,
	createSpeciesAdmin,
	updateSpeciesAdmin,
	updateSpeciesStatus,
	updateSpeciesSort,
	deleteSpeciesProtected
}
