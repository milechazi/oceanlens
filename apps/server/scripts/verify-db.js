const fs = require('node:fs')
const path = require('node:path')
const { parseEnv } = require('node:util')

const serverDir = path.resolve(__dirname, '..')
const coreTables = [
	'schema_migrations', 'admins', 'users', 'species_groups', 'species', 'favorites',
	'recognitions', 'feedbacks', 'invite_codes', 'ai_call_logs', 'coastal_spots',
	'spot_guides', 'spot_favorites', 'checkins', 'articles', 'ai_chat_logs',
	'privacy_counts', 'privacy_ai_totals', 'user_groups', 'user_group_members', 'user_tags',
	'user_tag_members', 'user_policy_overrides', 'user_account_controls', 'admin_audit_logs',
	'account_operation_jobs'
]

function resolveDatabasePath(explicitPath) {
	if (explicitPath !== undefined && !explicitPath.trim()) throw new Error('--db 需要非空路径')
	if (explicitPath || process.env.DB_PATH) return path.resolve(explicitPath || process.env.DB_PATH)

	// 只读路径配置，避免加载服务配置时自动生成认证密钥。
	const envPath = path.join(serverDir, '.env')
	const env = fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, 'utf8')) : {}
	if (env.DB_PATH) return path.resolve(env.DB_PATH)
	const dataDir = process.env.DATA_DIR ?? env.DATA_DIR
	return path.resolve(dataDir || path.join(serverDir, 'data'), 'app.db')
}

function verifyDatabase(db) {
	db.exec('BEGIN')
	try {
		const exists = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
		const readCount = {
			schema_migrations: () => db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get().count,
			admins: () => db.prepare('SELECT COUNT(*) AS count FROM admins').get().count,
			species: () => db.prepare('SELECT COUNT(*) AS count FROM species').get().count,
			coastal_spots: () => db.prepare('SELECT COUNT(*) AS count FROM coastal_spots').get().count,
			spot_guides: () => db.prepare('SELECT COUNT(*) AS count FROM spot_guides').get().count,
			articles: () => db.prepare('SELECT COUNT(*) AS count FROM articles').get().count
		}
		const report = coreTables.map(name => {
			const present = Boolean(exists.get(name))
			const count = present ? (readCount[name]?.() ?? null) : null
			return { name, present, count }
		})
		db.exec('COMMIT')
		return report
	} catch (error) {
		if (db.isTransaction) db.exec('ROLLBACK')
		throw error
	}
}

function runCli(argv = process.argv.slice(2)) {
	if (argv.length && (argv.length !== 2 || argv[0] !== '--db' || !argv[1] || argv[1].startsWith('--'))) {
		throw new Error('用法：node server/scripts/verify-db.js [--db <文件>]')
	}
	const dbPath = resolveDatabasePath(argv[1])
	if (!fs.statSync(dbPath, { throwIfNoEntry: false })?.isFile()) {
		throw new Error(`数据库文件不存在：${dbPath}`)
	}
	const { DatabaseSync } = require('node:sqlite')
	const db = new DatabaseSync(dbPath, { readOnly: true })
	try {
		const report = verifyDatabase(db)
		process.stdout.write(`[verify-db] 数据库：${dbPath}\n`)
		for (const { name, present, count } of report) {
			const status = present ? '存在' : '缺失'
			const countText = count === null ? '' : `，行数 ${count}`
			process.stdout.write(`  ${name}：${status}${countText}\n`)
		}
		return report.every(table => table.present) ? 0 : 1
	} finally {
		db.close()
	}
}

if (require.main === module) {
	try {
		process.exitCode = runCli()
	} catch (error) {
		process.stderr.write(`[verify-db] ${error.message}\n`)
		process.exitCode = 1
	}
}

module.exports = { resolveDatabasePath, verifyDatabase }
