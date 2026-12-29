const { getDb, transaction } = require('../core/db-core')
const articlesData = require('../../../data/articles')
const { logInfo } = require('../core/http')

function safeParseJsonArray(raw) {
	try {
		const parsed = JSON.parse(String(raw || '[]'))
		return Array.isArray(parsed) ? parsed : []
	} catch (error) {
		return []
	}
}

function toArticleModel(row) {
	if (!row) return null
	return {
		id: Number(row.id),
		slug: String(row.slug || ''),
		title: String(row.title || ''),
		subtitle: String(row.subtitle || ''),
		category: String(row.category || '海洋科普'),
		readMinutes: Number(row.read_minutes) || 5,
		coverImage: String(row.cover_image || ''),
		summary: String(row.summary || ''),
		sections: safeParseJsonArray(row.sections_json),
		relatedIds: safeParseJsonArray(row.related_ids_json)
			.map((item) => Number(item))
			.filter((id) => Number.isInteger(id) && id > 0),
		status: row.status === undefined || row.status === null ? 1 : Number(row.status),
		sortOrder: Number(row.sort_order) || 0,
		createdAt: Number(row.created_at) || 0,
		updatedAt: Number(row.updated_at) || 0
	}
}

function countArticles(options = {}) {
	const sql = options.includeInactive
		? 'SELECT COUNT(*) AS n FROM articles'
		: 'SELECT COUNT(*) AS n FROM articles WHERE status = 1'
	const row = getDb().prepare(sql).get()
	return row ? Number(row.n) : 0
}

/**
 * 启动时若 articles 表为空，则从 server/lib/articles-data.js 幂等种子化全部科普文章。
 */
function seedArticlesIfEmpty() {
	if (countArticles({ includeInactive: true }) > 0) return 0
	const list = Array.isArray(articlesData.ARTICLES) ? articlesData.ARTICLES : []
	if (!list.length) return 0

	const stmt = getDb().prepare(`
		INSERT OR IGNORE INTO articles (
			id, slug, title, subtitle, category, read_minutes, cover_image,
			summary, sections_json, related_ids_json, status, sort_order, created_at, updated_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
	`)

	let inserted = 0
	transaction(() => {
		const now = Date.now()
		list.forEach((article, idx) => {
			const res = stmt.run(
				Number(article.id),
				String(article.slug || `article-${article.id}`),
				String(article.title || ''),
				String(article.subtitle || ''),
				String(article.category || '海洋科普'),
				Number(article.readMinutes) || 5,
				String(article.coverImage || ''),
				String(article.summary || ''),
				JSON.stringify(Array.isArray(article.sections) ? article.sections : []),
				JSON.stringify(Array.isArray(article.relatedIds) ? article.relatedIds : []),
				idx,
				now,
				now
			)
			if (Number(res.changes) === 1) inserted += 1
		})
	})

	if (inserted > 0) logInfo('[db] seeded ' + inserted + ' articles from articles-data')
	return inserted
}

function listPublishedArticles() {
	return getDb()
		.prepare('SELECT * FROM articles WHERE status = 1 ORDER BY sort_order ASC, id ASC')
		.all()
		.map(toArticleModel)
}

function getPublishedArticleById(id) {
	const numeric = Number(id)
	if (!Number.isInteger(numeric) || numeric <= 0) return null
	const row = getDb()
		.prepare('SELECT * FROM articles WHERE id = ? AND status = 1')
		.get(numeric)
	return toArticleModel(row)
}

function getPublishedArticlesByIds(ids) {
	const unique = Array.from(
		new Set((ids || []).map((item) => Number(item)).filter((item) => Number.isInteger(item) && item > 0))
	)
	if (!unique.length) return []
	const placeholders = unique.map(() => '?').join(',')
	const rows = getDb()
		.prepare(`SELECT * FROM articles WHERE id IN (${placeholders}) AND status = 1`)
		.all(...unique)
	const byId = new Map(rows.map((row) => [Number(row.id), toArticleModel(row)]))
	return unique.map((id) => byId.get(id)).filter(Boolean)
}

function getArticleById(id) {
	const numeric = Number(id)
	if (!Number.isInteger(numeric) || numeric <= 0) return null
	const row = getDb().prepare('SELECT * FROM articles WHERE id = ?').get(numeric)
	return toArticleModel(row)
}

/**
 * 轻量发布专栏指纹：感知管理端文章增删改/上下架/排序变化，驱动首页与瀑布流缓存精准失效。
 */
function getPublishedArticlesSignature() {
	const row = getDb().prepare(`
		SELECT COUNT(*) AS n,
		       COALESCE(SUM(id), 0) AS sum_id,
		       COALESCE(SUM(sort_order), 0) AS sum_sort,
		       COALESCE(MAX(updated_at), 0) AS max_updated
		FROM articles
		WHERE status = 1
	`).get()
	if (!row) return '0:0:0:0'
	return `${Number(row.n)}:${Number(row.sum_id)}:${Number(row.sum_sort)}:${Number(row.max_updated) || 0}`
}

module.exports = {
	toArticleModel,
	countArticles,
	seedArticlesIfEmpty,
	listPublishedArticles,
	getPublishedArticleById,
	getPublishedArticlesByIds,
	getArticleById,
	getPublishedArticlesSignature
}
