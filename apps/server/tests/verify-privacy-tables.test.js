const { test } = require('node:test')
const assert = require('node:assert/strict')
const { DatabaseSync } = require('node:sqlite')
const { randomUUID } = require('node:crypto')

process.env.DB_PATH = ':memory:'
process.env.DATA_DIR = __dirname
process.env.AUTH_SECRET = randomUUID()

const { runMigrations } = require('../scripts/migrate')
const { verifyDatabase } = require('../scripts/verify-db')

for (const missing of [null, 'privacy_counts', 'privacy_ai_totals']) {
	test(`只读核验 0004 归档表（${missing ? '缺少 ' + missing : '完整迁移'}）`, t => {
		const db = new DatabaseSync(':memory:')
		t.after(() => db.close())
		runMigrations(db)
		if (missing === 'privacy_counts') db.exec('DROP TABLE privacy_counts')
		if (missing === 'privacy_ai_totals') db.exec('DROP TABLE privacy_ai_totals')

		// 模拟迁移记录仍在但表丢失的情况，验收阶段只允许查询。
		db.exec('PRAGMA query_only = ON')
		const report = verifyDatabase(db)
		for (const name of ['privacy_counts', 'privacy_ai_totals']) {
			assert.deepEqual(report.find(row => row.name === name), { name, present: name !== missing, count: null })
		}
		assert.deepEqual(report.filter(row => !row.present).map(row => row.name), missing ? [missing] : [])
	})
}
