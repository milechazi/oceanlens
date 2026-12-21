const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')

process.env.DB_PATH = ':memory:'
process.env.DATA_DIR = __dirname
process.env.AUTH_SECRET = randomUUID()

const db = require('../core/db-core')
const { createUser, deleteAccount } = require('../repositories/users')
const { insertAiCallLog, getAiCallTelemetry, listAiCallLogsAdmin } = require('../repositories/ai-logs')

beforeEach(() => db.init(':memory:'))
afterEach(() => db.close())

function newAccount(username) {
	return createUser({ username, nickname: username, studentId: '', password: randomUUID() }).id
}

test('注销后累计耗时按各自正值样本合并，字符与 token 保持完整', () => {
	const userId = newAccount('archive')
	insertAiCallLog({
		userId, kind: 'chat_ws', model: 'old', provider: 'old', latencyMs: 400, firstTokenMs: 61,
		promptTokens: 7, completionTokens: 9, totalTokens: 16, reasoningChars: 11, replyChars: 13
	})
	insertAiCallLog({ userId, kind: 'identify', status: 'error', replyChars: 500 })
	insertAiCallLog({
		kind: 'chat_ws', model: 'live', provider: 'live', latencyMs: 100, firstTokenMs: 20,
		promptTokens: 2, completionTokens: 3, totalTokens: 5, reasoningChars: 4, replyChars: 5
	})
	insertAiCallLog({ kind: 'chat_ws', model: 'live', provider: 'live', latencyMs: 101, status: 'aborted' })
	insertAiCallLog({ kind: 'tts', model: 'live', provider: 'live', replyChars: 300, createdAt: 1 })

	deleteAccount(userId)
	const { summary, byModel, byProvider } = getAiCallTelemetry()
	// 正耗时 601 / 3，首 token 81 / 2。现存耗时均值 100.5 提前取整会让结果变成 201。
	assert.deepEqual(summary, {
		totalCalls: 5, calls24h: 2, successCalls: 3, errorCalls: 1, abortedCalls: 1,
		fallbackCalls: 0, cacheHitCalls: 0, successRate: 75, avgLatencyMs: 200, avgFirstTokenMs: 41,
		totalPromptTokens: 9, totalCompletionTokens: 12, totalTokens: 21, totalReasoningChars: 15, totalReplyChars: 18
	})
	assert.deepEqual(byModel.map(row => [row.model, row.calls]), [['live', 3]])
	assert.deepEqual(byProvider.map(row => [row.provider, row.calls]), [['live', 3]])
	const logs = listAiCallLogsAdmin()
	assert.equal(logs.total, 3)
	assert.ok(logs.list.every(row => row.model === 'live'))
})

test('分批注销直至全部归档，按能力通道累计调用和正耗时，明细与模型维度清空', () => {
	const first = newAccount('first')
	const second = newAccount('second')
	insertAiCallLog({ userId: first, kind: 'chat_http', latencyMs: 500, firstTokenMs: 30, status: 'error' })
	insertAiCallLog({ userId: first, kind: 'provider_test', replyChars: 9, totalTokens: 10 })
	insertAiCallLog({ userId: second, kind: 'chat_http', latencyMs: 101, firstTokenMs: 21, status: 'cache_hit', cacheHit: true })
	insertAiCallLog({ userId: second, kind: 'chat_http', latencyMs: 100, status: 'fallback_ok', fallbackUsed: true, replyChars: 3, totalTokens: 5 })
	const expectedKinds = [
		{ kind: 'chat_http', calls: 3, successCalls: 2, errorCalls: 1, cacheHitCalls: 1, avgLatencyMs: 234 },
		{ kind: 'provider_test', calls: 1, successCalls: 1, errorCalls: 0, cacheHitCalls: 0, avgLatencyMs: 0 }
	]
	deleteAccount(first)
	assert.deepEqual(getAiCallTelemetry().byKind, expectedKinds)
	deleteAccount(second)
	const { summary, byKind, byModel, byProvider } = getAiCallTelemetry()
	assert.deepEqual(byKind, expectedKinds)
	assert.deepEqual(summary, {
		totalCalls: 4, calls24h: 0, successCalls: 3, errorCalls: 1, abortedCalls: 0,
		fallbackCalls: 1, cacheHitCalls: 1, successRate: 75, avgLatencyMs: 234, avgFirstTokenMs: 26,
		totalPromptTokens: 0, totalCompletionTokens: 0, totalTokens: 15, totalReasoningChars: 0, totalReplyChars: 12
	})
	assert.deepEqual(byModel, [])
	assert.deepEqual(byProvider, [])
	assert.deepEqual(listAiCallLogsAdmin(), { total: 0, list: [] })
})

test('没有正耗时样本时均值为零，未计时的归档调用仍计入通道', () => {
	const empty = getAiCallTelemetry()
	assert.equal(empty.summary.avgLatencyMs, 0)
	assert.equal(empty.summary.avgFirstTokenMs, 0)
	assert.deepEqual(empty.byKind, [])
	const userId = newAccount('untimed')
	insertAiCallLog({ userId, kind: 'tts', replyChars: 100 })
	deleteAccount(userId)
	const { summary, byKind } = getAiCallTelemetry()
	assert.equal(summary.avgLatencyMs, 0)
	assert.equal(summary.avgFirstTokenMs, 0)
	assert.equal(summary.totalReplyChars, 0)
	assert.deepEqual(byKind, [
		{ kind: 'tts', calls: 1, successCalls: 1, errorCalls: 0, cacheHitCalls: 0, avgLatencyMs: 0 }
	])
})
