/**
 * 科普专栏后台管理仓储（articles 表 CMS CRUD）。
 */
const {
	createHttpError,
	getDb,
	safeJsonParse,
	parseIntArrayJson,
	isUniqueError
} = require('./_shared')

function mapArticleRow(row) {
	if (!row) return null
	const sections = safeJsonParse(row.sections_json, [])
	const relatedIds = parseIntArrayJson(row.related_ids_json)
	return {
		id: Number(row.id),
		slug: String(row.slug || ''),
		title: String(row.title || ''),
		subtitle: String(row.subtitle || ''),
		category: String(row.category || '海洋科普'),
		readMinutes: Number(row.read_minutes) || 5,
		coverImage: String(row.cover_image || ''),
		summary: String(row.summary || ''),
		sections: Array.isArray(sections) ? sections : [],
		relatedIds,
		status: Number(row.status),
		sortOrder: Number(row.sort_order) || 0,
		createdAt: Number(row.created_at) || 0,
		updatedAt: Number(row.updated_at) || 0
	}
}

function listArticlesAdmin({ keyword = '', category = '', status = null, page = 1, pageSize = 20 } = {}) {
	const database = getDb()
	const clauses = []
	const params = []

	const kw = String(keyword || '').trim()
	if (kw) {
		const like = `%${kw}%`
		clauses.push('(title LIKE ? OR subtitle LIKE ? OR summary LIKE ? OR slug LIKE ?)')
		params.push(like, like, like, like)
	}
	const cat = String(category || '').trim()
	if (cat) {
		clauses.push('category = ?')
		params.push(cat)
	}
	if (status === 0 || status === 1) {
		clauses.push('status = ?')
		params.push(status)
	}

	const whereSql = clauses.length > 0 ? ' WHERE ' + clauses.join(' AND ') : ''
	const offset = (page - 1) * pageSize
	const totalRow = database.prepare('SELECT COUNT(*) AS n FROM articles' + whereSql).get(...params)
	const total = totalRow ? Number(totalRow.n) || 0 : 0

	const rows = database
		.prepare(
			`SELECT * FROM articles${whereSql}
			ORDER BY sort_order ASC, id ASC
			LIMIT ? OFFSET ?`
		)
		.all(...params, pageSize, offset)

	const list = rows.map(mapArticleRow)
	return {
		list,
		page,
		pageSize,
		total,
		hasMore: offset + list.length < total
	}
}

function getArticleAdminById(id) {
	const database = getDb()
	const row = database.prepare('SELECT * FROM articles WHERE id = ?').get(Number(id))
	return mapArticleRow(row)
}

/** 为留空 slug 生成稳定且不与其他文章冲突的标识（创建与更新共用）。 */
function generateUniqueArticleSlug(database, articleId, now = Date.now()) {
	const base = `article-${Number(articleId)}-${Number(now)}`
	let candidate = base
	let suffix = 1
	const existsStmt = database.prepare('SELECT 1 AS hit FROM articles WHERE slug = ? AND id <> ? LIMIT 1')
	while (existsStmt.get(candidate, Number(articleId))) {
		suffix += 1
		candidate = `${base}-${suffix}`
	}
	return candidate
}

function createArticleAdmin(data) {
	const database = getDb()
	const now = Date.now()
	const maxRow = database.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM articles').get()
	const nextId = data.id ? Number(data.id) : Number(maxRow && maxRow.m ? maxRow.m : 0) + 1
	const slug = String(data.slug || '').trim() || generateUniqueArticleSlug(database, nextId, now)

	try {
		database
			.prepare(
				`INSERT INTO articles (
					id, slug, title, subtitle, category, read_minutes, cover_image,
					summary, sections_json, related_ids_json, status, sort_order, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
			)
			.run(
				nextId,
				slug,
				data.title,
				data.subtitle || '',
				data.category || '海洋科普',
				Number.isInteger(data.readMinutes) && data.readMinutes > 0 ? data.readMinutes : 5,
				data.coverImage || '',
				data.summary || '',
				JSON.stringify(Array.isArray(data.sections) ? data.sections : []),
				JSON.stringify(Array.isArray(data.relatedIds) ? data.relatedIds : []),
				data.status === 0 ? 0 : 1,
				Number.isInteger(data.sortOrder) ? data.sortOrder : nextId,
				now,
				now
			)
		return getArticleAdminById(nextId)
	} catch (error) {
		if (isUniqueError(error)) {
			throw createHttpError(409, '专栏文章标识 slug 已存在', { code: 409 })
		}
		throw error
	}
}

function updateArticleAdmin(id, patch) {
	const database = getDb()
	const existing = getArticleAdminById(id)
	if (!existing) {
		throw createHttpError(404, '科普专栏文章不存在', { code: 404 })
	}
	const now = Date.now()
	const requestedSlug = String(patch.slug !== undefined ? patch.slug : existing.slug || '').trim()
	const nextSlug = requestedSlug || generateUniqueArticleSlug(database, existing.id, now)

	const next = {
		slug: nextSlug,
		title: patch.title !== undefined ? patch.title : existing.title,
		subtitle: patch.subtitle !== undefined ? patch.subtitle : existing.subtitle,
		category: patch.category !== undefined ? patch.category : existing.category,
		readMinutes: patch.readMinutes !== undefined ? patch.readMinutes : existing.readMinutes,
		coverImage: patch.coverImage !== undefined ? patch.coverImage : existing.coverImage,
		summary: patch.summary !== undefined ? patch.summary : existing.summary,
		sections: patch.sections !== undefined ? patch.sections : existing.sections,
		relatedIds: patch.relatedIds !== undefined ? patch.relatedIds : existing.relatedIds,
		status: patch.status !== undefined ? (patch.status === 0 ? 0 : 1) : existing.status,
		sortOrder: patch.sortOrder !== undefined ? patch.sortOrder : existing.sortOrder
	}

	try {
		database
			.prepare(
				`UPDATE articles SET
					slug = ?, title = ?, subtitle = ?, category = ?, read_minutes = ?,
					cover_image = ?, summary = ?, sections_json = ?, related_ids_json = ?,
					status = ?, sort_order = ?, updated_at = ?
				WHERE id = ?`
			)
			.run(
				next.slug,
				next.title,
				next.subtitle,
				next.category,
				next.readMinutes,
				next.coverImage,
				next.summary,
				JSON.stringify(next.sections),
				JSON.stringify(next.relatedIds),
				next.status,
				next.sortOrder,
				now,
				Number(id)
			)
		return getArticleAdminById(id)
	} catch (error) {
		if (isUniqueError(error)) {
			throw createHttpError(409, '专栏文章标识 slug 已存在', { code: 409 })
		}
		throw error
	}
}

function updateArticleStatus(id, status) {
	const database = getDb()
	const existing = getArticleAdminById(id)
	if (!existing) {
		throw createHttpError(404, '科普专栏文章不存在', { code: 404 })
	}
	const val = Number(status) === 1 ? 1 : 0
	database
		.prepare('UPDATE articles SET status = ?, updated_at = ? WHERE id = ?')
		.run(val, Date.now(), Number(id))
	return getArticleAdminById(id)
}

function deleteArticleAdmin(id) {
	const database = getDb()
	const existing = getArticleAdminById(id)
	if (!existing) {
		throw createHttpError(404, '科普专栏文章不存在', { code: 404 })
	}
	database.prepare('DELETE FROM articles WHERE id = ?').run(Number(id))
	return { deleted: true, id: Number(id) }
}


module.exports = {
	listArticlesAdmin,
	getArticleAdminById,
	createArticleAdmin,
	updateArticleAdmin,
	updateArticleStatus,
	deleteArticleAdmin
}
