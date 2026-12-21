const assert = require('node:assert/strict')
const { copyFileSync, mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { test } = require('node:test')

test('0005 升级 0006 保留活跃作业、审计、合并关系和索引，重复迁移幂等', (t) => {
	const migrationsDir = mkdtempSync(join(tmpdir(), 'oceanlens-operations-'))
	t.after(() => rmSync(migrationsDir, { recursive: true, force: true }))
	process.env.DATA_DIR = migrationsDir
	process.env.DB_PATH = ':memory:'
	const { listMigrationFiles, runMigrations } = require('../scripts/migrate')
	const db = new DatabaseSync(':memory:')
	t.after(() => db.close())
	db.exec('PRAGMA foreign_keys = ON')

	// 分两次提供真实迁移文件，让迁移入口建立并核验旧库的版本记录。
	const files = listMigrationFiles()
	for (const file of files.filter(file => file.numericVersion <= 5)) {
		copyFileSync(file.filePath, join(migrationsDir, file.file))
	}
	const migrate = () => runMigrations(db, { migrationsDir })
	assert.equal(migrate().applied.at(-1).version, '0005')
	db.exec(`
		INSERT INTO admins (id, username, password_hash, password_salt, created_at, updated_at)
		VALUES (1, 'operator', '', '', 1, 1);
		INSERT INTO users (id, username, nickname, password_hash, password_salt, created_at)
		VALUES ('a','a','A','','',1), ('b','b','B','','',1), ('c','c','C','','',1);
		INSERT INTO user_account_controls (user_id, account_state, merged_into, merged_at, updated_at)
		VALUES ('c', 'merged', 'b', 2, 2);
		INSERT INTO account_operation_jobs (id, operation, source_user_id, target_user_id,
			choices_json, preview_json, status, execute_after, created_by, created_at)
		VALUES ('j1','merge','a','b','{"keep":true}','{"count":2}','pending',10,1,3),
		       ('j2','delete','c',NULL,'{}','{"count":1}','executing',4,1,3);
		INSERT INTO admin_audit_logs (id, admin_id, action, target_user_id, operation_id, summary_json, created_at)
		VALUES ('audit',1,'merge','a','j1','{"count":2}',3);
	`)
	const snapshot = () => ({
		jobs: db.prepare('SELECT * FROM account_operation_jobs ORDER BY id').all(),
		audit: db.prepare('SELECT * FROM admin_audit_logs ORDER BY id').all(),
		controls: db.prepare(`
			SELECT user_id, account_state, banned_until, merged_into, merged_at, reason, updated_by, updated_at
			FROM user_account_controls ORDER BY user_id
		`).all()
	})
	const indexes = () => db.prepare(`
		SELECT name, sql FROM sqlite_schema WHERE type = 'index' AND sql IS NOT NULL
		AND tbl_name IN ('account_operation_jobs','admin_audit_logs','user_account_controls')
		ORDER BY name
	`).all()
	const foreignKeys = () => db.prepare(`
		SELECT s.name, fk."from", fk."table", fk."to", fk.on_delete
		FROM sqlite_schema s JOIN pragma_foreign_key_list(s.name) fk
		WHERE s.type = 'table' AND s.name IN ('account_operation_jobs','admin_audit_logs','user_account_controls')
		ORDER BY s.name, fk."from"
	`).all()
	const before = snapshot()
	const orphan = 'u_01234567-1234-4123-9234-0123456789ab'
	db.prepare(`INSERT INTO feedbacks (user_id, content, created_at)
		VALUES (?, 'private', 1), (NULL, 'guest', 1), ('b', 'active', 1)`).run(orphan)
	db.prepare(`INSERT INTO ai_call_logs (kind, user_id, total_tokens, created_at)
		VALUES ('chat_http', ?, 30, 1), (?, ?, 5, 1)`).run(orphan, orphan, orphan)
	db.prepare(`INSERT INTO ai_chat_logs (user_id, question, error_msg, created_at)
		VALUES (?, 'private', 'private', 1)`).run(orphan)
	db.prepare(`INSERT INTO invite_codes (code, used_by, used_count, used_at, created_at)
		VALUES ('sample', ?, 1, 2, 1)`).run(orphan)
	db.exec(`INSERT INTO coastal_spots (id,name,category,district,lng,lat,created_at,updated_at)
		VALUES (1,'A','B','C',118,24,1,1)`)
	db.prepare(`INSERT INTO checkins (actor_key,user_id,spot_id,lat,lng,distance_m,radius_m,created_at)
		VALUES (?, '', 1,24,118,20,500,1), ('d:guest','',1,24,118,20,500,1),
		       ('u:b',?,1,24,118,20,500,1)`).run('u:' + orphan, orphan)
	db.prepare(`INSERT INTO spot_favorites (user_id,actor_key,spot_id,created_at)
		VALUES (?,?,1,1)`).run(orphan, 'u:' + orphan)
	const originalIndexes = indexes()
	const originalKeys = foreignKeys()
	const upgrade = files.find(file => file.version === '0006')
	copyFileSync(upgrade.filePath, join(migrationsDir, upgrade.file))
	assert.deepEqual(migrate().applied.map(file => file.version), ['0006'])
	assert.deepEqual(snapshot(), before)
	assert.deepEqual(db.prepare('SELECT content FROM feedbacks ORDER BY id').all().map(r => r.content), ['guest', 'active'])
	assert.deepEqual(db.prepare('SELECT actor_key FROM checkins ORDER BY id').all().map(r => r.actor_key), ['d:guest', 'u:b'])
	assert.equal(db.prepare('SELECT * FROM spot_favorites').get(), undefined)
	assert.equal(db.prepare('SELECT * FROM ai_call_logs').get(), undefined)
	assert.equal(db.prepare('SELECT * FROM ai_chat_logs').get(), undefined)
	assert.deepEqual({ ...db.prepare('SELECT used_by, used_at, used_count FROM invite_codes').get() },
		{ used_by: '', used_at: null, used_count: 1 })
	const archived = () => db.prepare('SELECT * FROM privacy_ai_totals ORDER BY kind').all()
	assert.deepEqual(archived().map(r => [r.kind, r.total_tokens]), [['chat_http', 30], ['other', 5]])
	assert.deepEqual(db.prepare('SELECT metric, events FROM privacy_counts ORDER BY metric').all()
		.map(r => [r.metric, r.events]), [['chat', 1], ['chat_error', 1], ['checkin', 1], ['feedback', 1]])
	const totals = archived()

	assert.equal(db.prepare('SELECT merge_target_deleted FROM user_account_controls').get().merge_target_deleted, 0)
	assert.deepEqual(foreignKeys(), originalKeys)
	assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
	const upgradedIndexes = indexes()
	for (const index of originalIndexes) assert.deepEqual(upgradedIndexes.find(row => row.name === index.name), index)
	const columns = db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno')
	assert.deepEqual(columns.all('idx_account_operation_jobs_target').map(row => row.name), ['target_user_id'])
	assert.deepEqual(columns.all('idx_admin_audit_logs_operation').map(row => row.name), ['operation_id'])
	const history = () => db.prepare('SELECT * FROM schema_migrations ORDER BY version').all()
	const recorded = history()
	assert.deepEqual(migrate(), { applied: [], skipped: 6, total: 6 })
	assert.deepEqual(history(), recorded)
	assert.deepEqual(archived(), totals)
	assert.deepEqual(indexes(), upgradedIndexes)
	assert.deepEqual(foreignKeys(), originalKeys)
	assert.deepEqual(snapshot(), before)
})
