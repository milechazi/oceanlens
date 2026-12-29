const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate } = require('node:timers/promises')

process.env.DATA_DIR = __dirname
process.env.AUTH_SECRET = require('node:crypto').randomBytes(32).toString('hex')

const db = require('../core/db')
const { signToken } = require('../core/token')
const { revokeAccountSessions } = require('../core/account-sessions')
const ws = require('../routes/ai-ws')
const llm = require('../clients/llm')
const telemetry = require('../services/telemetry')
const chatLogs = require('../repositories/chat-logs')

function openGuest(t, versions = new Map()) {
	const sent = []
	const streams = []
	const calls = []
	const logs = []
	t.mock.method(db, 'findById', id => ({ id, token_version: versions.get(id) ?? 1 }))
	t.mock.method(telemetry, 'logLlmCall', row => calls.push(row.userId))
	t.mock.method(chatLogs, 'insertChatLog', row => logs.push(row.userId))
	t.mock.method(llm, 'streamChat', options => {
		const result = Promise.withResolvers()
		streams.push({ ...options, ...result })
		return result.promise
	})
	const conn = {
		sendJson(message) { sent.push(message) },
		onMessage(handler) { this.receive = handler },
		onClose(handler) { this.close = handler },
		chat(reqId, id) {
			this.receive(JSON.stringify({
				type: 'chat', reqId, token: signToken(id, 1).token,
				enableRag: false, messages: [{ role: 'user', content: '海星' }]
			}))
		},
		abort(reqId) { this.receive(JSON.stringify({ type: 'abort', reqId })) }
	}
	ws.onConnection(conn, { url: '/' })
	t.after(() => conn.close())
	return { conn, sent, streams, calls, logs }
}

test('游客连接按消息鉴权，注销只结束目标请求一次，迟到成功不写库', async t => {
	const { conn, sent, streams, calls, logs } = openGuest(t)
	conn.chat('first', 'alice')
	conn.chat('second', 'bob')
	await setImmediate()
	const [first, second] = streams
	const before = sent.length
	revokeAccountSessions('alice')
	assert.equal(first.signal.aborted, true)
	assert.equal(second.signal.aborted, false)
	assert.deepEqual(sent.slice(before), [{ type: 'aborted', reqId: 'first' }])
	first.onDelta('迟到内容')
	first.onReasoning('迟到推理')
	first.resolve({ reply: '迟到结果' })
	second.resolve({ reply: '正常结果' })
	await setImmediate()
	assert.deepEqual(sent.slice(before).map(m => [m.reqId, m.type]), [['first', 'aborted'], ['second', 'done']])
	assert.deepEqual(calls, ['bob'])
	assert.deepEqual(logs, ['bob'])
})

test('撤销后复用 reqId，旧请求迟到失败不移除新请求，手动取消与注销不重复通知', async t => {
	const { conn, sent, streams, calls, logs } = openGuest(t)
	conn.chat('same', 'alice')
	await setImmediate()
	revokeAccountSessions('alice')
	conn.abort('same')
	conn.chat('same', 'bob')
	await setImmediate()
	assert.equal(streams.length, 2)
	streams[0].reject(new Error('迟到的上游失败'))
	await setImmediate()
	conn.abort('same')
	assert.equal(streams[1].signal.aborted, true)
	revokeAccountSessions('bob')
	streams[1].resolve({ reply: '已中止' })
	await setImmediate()
	assert.deepEqual(sent.filter(m => m.reqId).map(m => m.type), [
		'refs', 'status', 'aborted', 'refs', 'status', 'aborted'
	])
	assert.deepEqual(calls, [])
	assert.deepEqual(logs, [])
})

test('消息鉴权刚完成即注销，尚未启动模型也要返回唯一终态', async t => {
	const { conn, sent, streams } = openGuest(t)
	conn.chat('early', 'alice')
	revokeAccountSessions('alice')
	assert.deepEqual(sent.filter(m => m.reqId), [{ type: 'aborted', reqId: 'early' }])
	await setImmediate()
	conn.abort('early')
	assert.deepEqual(sent.filter(m => m.reqId), [{ type: 'aborted', reqId: 'early' }])
	assert.equal(streams.length, 0)
})

for (const outcome of ['成功', '失败']) {
	test(`手动取消后令牌版本变化，旧请求迟到${outcome}不向复用的 reqId 补发错误`, async t => {
		const versions = new Map()
		const { conn, sent, streams, calls, logs } = openGuest(t, versions)
		conn.chat('reuse', 'alice')
		await setImmediate()
		conn.abort('reuse')
		versions.set('alice', 2)
		conn.chat('reuse', 'bob')
		await setImmediate()
		if (outcome === '成功') streams[0].resolve({ reply: '旧结果' })
		else streams[0].reject(new Error('上游中断'))
		await setImmediate()
		assert.equal(streams[1].signal.aborted, false)
		assert.deepEqual(calls, [])
		assert.deepEqual(logs, [])
		conn.abort('reuse')
		streams[1].reject(new Error('已取消'))
		await setImmediate()
		assert.deepEqual(sent.filter(m => m.reqId).map(m => m.type), [
			'refs', 'status', 'aborted', 'refs', 'status', 'aborted'
		])
		assert.deepEqual(calls, ['bob'])
		assert.deepEqual(logs, ['bob'])
	})
}

test('游客断开再注销，迟到失败不补发消息或写库', async t => {
	const { conn, sent, streams, calls, logs } = openGuest(t)
	conn.chat('closed', 'alice')
	await setImmediate()
	const before = sent.length
	conn.close()
	revokeAccountSessions('alice')
	assert.equal(streams[0].signal.aborted, true)
	streams[0].reject(new Error('迟到的上游失败'))
	await setImmediate()
	assert.equal(sent.length, before)
	assert.deepEqual(calls, [])
	assert.deepEqual(logs, [])
})
