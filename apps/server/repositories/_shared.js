/**
 * 仓储层共享工具：事务包装、表结构自检、统一 409 冲突消息与行字段解析。
 */
const { CODES, HttpError } = require('../core/errors')
const legacyDb = require('../core/db')
const articlesData = require('../../../data/articles')
const speciesKb = require('../services/species-kb')

const initializedDbs = new WeakSet()
let localTxDepth = 0

function createHttpError(status, message, { code, data = null, errors = null } = {}) {
	const err = new HttpError(code || status, message, status)
	err.data = data
	if (errors) err.errors = errors
	return err
}

function loadDbCore() {
	try {
		return require('../core/db-core')
	} catch (error) {
		if (error && error.code === 'MODULE_NOT_FOUND') return null
		throw error
	}
}

function getTableColumns(database, tableName) {
	return database.prepare('SELECT name FROM pragma_table_info(?)').all(tableName).map((r) => r.name)
}

function tableExists(database, tableName) {
	const row = database
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
		.get(tableName)
	return Boolean(row)
}

/**
 * 幂等确保 v3.0 扩展表与列存在：
 * - 在未合流 WP18a 的 master 上可独立运行；
 * - 合流 WP18a 后自动复用 db-core.js 与已迁移表结构，绝不干扰 schema_migrations。
 */
function ensureV3Tables(database) {
	database.exec('PRAGMA foreign_keys = ON')

	const articlesExisted = tableExists(database, 'articles')

	database.exec(`
		CREATE TABLE IF NOT EXISTS admins (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			username TEXT NOT NULL COLLATE NOCASE UNIQUE,
			name TEXT NOT NULL DEFAULT '系统管理员',
			password_hash TEXT NOT NULL,
			password_salt TEXT NOT NULL,
			status INTEGER NOT NULL DEFAULT 1,
			token_version INTEGER NOT NULL DEFAULT 1,
			last_login_at INTEGER,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);

		CREATE TABLE IF NOT EXISTS coastal_spots (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL UNIQUE,
			category TEXT NOT NULL,
			district TEXT NOT NULL,
			lng REAL NOT NULL,
			lat REAL NOT NULL,
			address TEXT NOT NULL DEFAULT '',
			open_time TEXT NOT NULL DEFAULT '',
			tide_tip TEXT NOT NULL DEFAULT '',
			image TEXT NOT NULL DEFAULT '',
			summary TEXT NOT NULL DEFAULT '',
			description TEXT NOT NULL DEFAULT '',
			biome_key TEXT NOT NULL DEFAULT 'intertidal',
			related_species_json TEXT NOT NULL DEFAULT '[]',
			status INTEGER NOT NULL DEFAULT 1,
			is_recommend INTEGER NOT NULL DEFAULT 0,
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);

		CREATE INDEX IF NOT EXISTS idx_coastal_spots_status_sort
			ON coastal_spots(status, sort_order, id);
		CREATE INDEX IF NOT EXISTS idx_coastal_spots_district
			ON coastal_spots(district);

		CREATE TABLE IF NOT EXISTS spot_guides (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			spot_id INTEGER NOT NULL REFERENCES coastal_spots(id) ON DELETE RESTRICT ON UPDATE CASCADE,
			title TEXT NOT NULL,
			content TEXT NOT NULL,
			source TEXT NOT NULL DEFAULT '',
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);

		CREATE UNIQUE INDEX IF NOT EXISTS idx_spot_guides_spot_title
			ON spot_guides(spot_id, title);

		CREATE TABLE IF NOT EXISTS spot_favorites (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			actor_key TEXT NOT NULL,
			user_id TEXT NOT NULL DEFAULT '',
			device_id TEXT NOT NULL DEFAULT '',
			spot_id INTEGER NOT NULL REFERENCES coastal_spots(id) ON DELETE RESTRICT ON UPDATE CASCADE,
			created_at INTEGER NOT NULL,
			UNIQUE(actor_key, spot_id)
		);

		CREATE INDEX IF NOT EXISTS idx_spot_favorites_spot
			ON spot_favorites(spot_id);

		CREATE TABLE IF NOT EXISTS checkins (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			actor_key TEXT NOT NULL,
			user_id TEXT NOT NULL DEFAULT '',
			device_id TEXT NOT NULL DEFAULT '',
			nickname TEXT NOT NULL DEFAULT '观海游客',
			spot_id INTEGER NOT NULL REFERENCES coastal_spots(id) ON DELETE RESTRICT ON UPDATE CASCADE,
			lat REAL NOT NULL,
			lng REAL NOT NULL,
			distance_m INTEGER NOT NULL,
			radius_m INTEGER NOT NULL,
			note TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL
		);

		CREATE INDEX IF NOT EXISTS idx_checkins_actor_created
			ON checkins(actor_key, created_at DESC);
		CREATE INDEX IF NOT EXISTS idx_checkins_spot_created
			ON checkins(spot_id, created_at DESC);

		CREATE TABLE IF NOT EXISTS articles (
			id INTEGER PRIMARY KEY,
			slug TEXT NOT NULL UNIQUE,
			title TEXT NOT NULL,
			subtitle TEXT NOT NULL DEFAULT '',
			category TEXT NOT NULL DEFAULT '海洋科普',
			read_minutes INTEGER NOT NULL DEFAULT 5,
			cover_image TEXT NOT NULL DEFAULT '',
			summary TEXT NOT NULL DEFAULT '',
			sections_json TEXT NOT NULL DEFAULT '[]',
			related_ids_json TEXT NOT NULL DEFAULT '[]',
			status INTEGER NOT NULL DEFAULT 1,
			sort_order INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL,
			updated_at INTEGER NOT NULL
		);

		CREATE TABLE IF NOT EXISTS ai_chat_logs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			conversation_id TEXT NOT NULL DEFAULT '',
			user_id TEXT NOT NULL DEFAULT '',
			device_id TEXT NOT NULL DEFAULT '',
			spot_id INTEGER,
			species_id INTEGER,
			question TEXT NOT NULL,
			answer TEXT NOT NULL DEFAULT '',
			provider TEXT NOT NULL DEFAULT '',
			model TEXT NOT NULL DEFAULT '',
			is_bad INTEGER NOT NULL DEFAULT 0,
			bad_reason TEXT NOT NULL DEFAULT '',
			error_msg TEXT NOT NULL DEFAULT '',
			created_at INTEGER NOT NULL
		);

		CREATE INDEX IF NOT EXISTS idx_ai_chat_logs_created
			ON ai_chat_logs(created_at DESC);
		CREATE INDEX IF NOT EXISTS idx_ai_chat_logs_bad
			ON ai_chat_logs(is_bad, created_at DESC);
	`)

	const userCols = getTableColumns(database, 'users')
	if (userCols.length > 0) {
		if (!userCols.includes('status')) {
			database.exec('ALTER TABLE users ADD COLUMN status INTEGER NOT NULL DEFAULT 1')
		}
		if (!userCols.includes('device_id')) {
			database.exec("ALTER TABLE users ADD COLUMN device_id TEXT NOT NULL DEFAULT ''")
		}
	}

	const speciesCols = getTableColumns(database, 'species')
	if (speciesCols.length > 0) {
		if (!speciesCols.includes('status')) {
			database.exec('ALTER TABLE species ADD COLUMN status INTEGER NOT NULL DEFAULT 1')
		}
		if (!speciesCols.includes('sort_order')) {
			database.exec('ALTER TABLE species ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0')
		}
		if (!speciesCols.includes('is_recommend')) {
			database.exec('ALTER TABLE species ADD COLUMN is_recommend INTEGER NOT NULL DEFAULT 0')
		}
	}

	const chatLogCols = getTableColumns(database, 'ai_chat_logs')
	if (chatLogCols.length > 0 && !chatLogCols.includes('req_id')) {
		database.exec("ALTER TABLE ai_chat_logs ADD COLUMN req_id TEXT NOT NULL DEFAULT ''")
		database.exec('CREATE INDEX IF NOT EXISTS idx_ai_chat_logs_req_id ON ai_chat_logs(req_id)')
	}

	const aiLogCols = getTableColumns(database, 'ai_call_logs')
	if (aiLogCols.length > 0) {
		if (!aiLogCols.includes('tool_call_count')) {
			database.exec('ALTER TABLE ai_call_logs ADD COLUMN tool_call_count INTEGER NOT NULL DEFAULT 0')
		}
		if (!aiLogCols.includes('tool_trace_json')) {
			database.exec("ALTER TABLE ai_call_logs ADD COLUMN tool_trace_json TEXT NOT NULL DEFAULT '[]'")
		}
	}

	// 仅在独立运行尚未创建 articles 表时初始化种子数据，避免覆盖已存在的运维状态
	if (!articlesExisted && Array.isArray(articlesData.ARTICLES) && articlesData.ARTICLES.length > 0) {
		const countRow = database.prepare('SELECT COUNT(*) AS n FROM articles').get()
		if (!countRow || Number(countRow.n) === 0) {
			const now = Date.now()
			const insertArticle = database.prepare(`
				INSERT OR IGNORE INTO articles (
					id, slug, title, subtitle, category, read_minutes, cover_image,
					summary, sections_json, related_ids_json, status, sort_order, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
			`)
			database.exec('BEGIN')
			try {
				articlesData.ARTICLES.forEach((art, idx) => {
					insertArticle.run(
						Number(art.id),
						String(art.slug || `article-${art.id}`),
						String(art.title || ''),
						String(art.subtitle || ''),
						String(art.category || '海洋科普'),
						Number(art.readMinutes) || 5,
						String(art.coverImage || ''),
						String(art.summary || ''),
						JSON.stringify(Array.isArray(art.sections) ? art.sections : []),
						JSON.stringify(Array.isArray(art.relatedIds) ? art.relatedIds : []),
						idx + 1,
						now,
						now
					)
				})
				database.exec('COMMIT')
			} catch (err) {
				try {
					database.exec('ROLLBACK')
				} catch (rollbackErr) {}
				throw err
			}
		}
	}
}

function getDb() {
	const dbCore = loadDbCore()
	let database = null
	if (dbCore) {
		if (typeof dbCore.getDb === 'function') {
			try {
				database = dbCore.getDb()
			} catch (e) {
				database = null
			}
		}
		if (!database && typeof dbCore.init === 'function') {
			database = dbCore.init()
		}
	}
	if (!database) {
		database = legacyDb.init()
	}
	if (!initializedDbs.has(database)) {
		ensureV3Tables(database)
		initializedDbs.add(database)
	}
	return database
}

function runInTransaction(fn) {
	const dbCore = loadDbCore()
	const database = getDb()
	if (dbCore && typeof dbCore.transaction === 'function') {
		return dbCore.transaction(() => fn(database))
	}
	if (localTxDepth > 0) {
		throw new Error('不允许嵌套数据库事务')
	}
	localTxDepth += 1
	database.exec('BEGIN')
	try {
		const result = fn(database)
		database.exec('COMMIT')
		return result
	} catch (error) {
		try {
			database.exec('ROLLBACK')
		} catch (rollbackErr) {}
		throw error
	} finally {
		localTxDepth -= 1
	}
}

function maskDeviceId(deviceId) {
	const raw = String(deviceId || '').trim()
	if (!raw) return ''
	if (raw.length <= 10) return raw.slice(0, 2) + '***' + raw.slice(-2)
	return raw.slice(0, 8) + '****' + raw.slice(-4)
}

function safeJsonParse(raw, fallback) {
	try {
		const parsed = JSON.parse(raw)
		return parsed === undefined || parsed === null ? fallback : parsed
	} catch (e) {
		return fallback
	}
}

function parseIntArrayJson(raw) {
	const arr = safeJsonParse(raw, [])
	if (!Array.isArray(arr)) return []
	return Array.from(
		new Set(
			arr
				.map((item) => Number(item))
				.filter((n) => Number.isInteger(n) && n > 0)
		)
	)
}

function mapSpotRow(row) {
	if (!row) return null
	const relatedSpeciesIds = parseIntArrayJson(row.related_species_json)
	return {
		id: Number(row.id),
		name: String(row.name || ''),
		category: String(row.category || ''),
		district: String(row.district || ''),
		lng: Number(row.lng),
		lat: Number(row.lat),
		address: String(row.address || ''),
		openTime: String(row.open_time || ''),
		tideTip: String(row.tide_tip || ''),
		image: String(row.image || ''),
		summary: String(row.summary || ''),
		description: String(row.description || ''),
		biomeKey: String(row.biome_key || 'intertidal'),
		relatedSpeciesIds,
		status: Number(row.status),
		isRecommend: Number(row.is_recommend) === 1,
		sortOrder: Number(row.sort_order) || 0,
		guideCount: row.guide_count !== undefined ? Number(row.guide_count) || 0 : undefined,
		checkinCount: row.checkin_count !== undefined ? Number(row.checkin_count) || 0 : undefined,
		createdAt: Number(row.created_at) || 0,
		updatedAt: Number(row.updated_at) || 0
	}
}

function mapGuideRow(row) {
	if (!row) return null
	return {
		id: Number(row.id),
		spotId: Number(row.spot_id),
		spotName: row.spot_name !== undefined ? String(row.spot_name || '') : undefined,
		title: String(row.title || ''),
		content: String(row.content || ''),
		source: String(row.source || ''),
		sortOrder: Number(row.sort_order) || 0,
		createdAt: Number(row.created_at) || 0,
		updatedAt: Number(row.updated_at) || 0
	}
}

function isUniqueError(error) {
	return /UNIQUE constraint failed/i.test(String(error && error.message))
}

function isForeignKeyError(error) {
	return /FOREIGN KEY constraint failed/i.test(String(error && error.message))
}

/* ==================== 海岸观察点（coastal_spots） ==================== */


function buildRelationConflictMessage(entityLabel, parts) {
	const items = parts.filter((item) => item.count > 0).map((item) => `${item.label} ${item.count} 条`)
	return `该${entityLabel}尚有关联数据（${items.join('、')}），请先下架或清理关联记录后再删除`
}


module.exports = {
	createHttpError,
	ensureV3Tables,
	getDb,
	runInTransaction,
	maskDeviceId,
	safeJsonParse,
	parseIntArrayJson,
	mapSpotRow,
	mapGuideRow,
	isUniqueError,
	isForeignKeyError,
	buildRelationConflictMessage
}
