const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { setImmediate } = require('node:timers/promises')

process.env.DATA_DIR = __dirname
process.env.AUTH_SECRET = require('node:crypto').randomBytes(32).toString('hex')

const db = require('../core/db')
const rate = require('../core/rate-limit')
const { signToken } = require('../core/token')
const { revokeAccountSessions, trackAccountSession } = require('../core/account-sessions')
const ai = require('../routes/ai')
const ws = require('../routes/ai-ws')
const llm = require('../clients/llm')
const telemetry = require('../services/telemetry')
const chatLogs = require('../repositories/chat-logs')
const feedback = require('../routes/feedback')

const id = db.DEMO_USER_ID
const token = signToken(id, 1).token
const chat = { type: 'chat', enableRag: false, messages: [{ role: 'user', content: '海星' }] }

function request() {
	const req = new EventEmitter()
	req.headers = { authorization: 'Bearer ' + token }
	req.socket = { remoteAddress: '127.0.0.1' }
	return req
}

function finishBody(req, body) {
	req.emit('data', Buffer.from(JSON.stringify(body)))
	req.emit('end')
}

test('注销只撤销目标会话与账号限流，旧回调不影响同 ID 的新会话', () => {
	const buckets = ['ai-chat:', 'ai-identify:', 'provider:', 'ws-chat:', 'tts:', 'feedback:', 'pwd:', 'del-account:']
	const keep = ['feedback:other', 'tts-ip:127.0.0.1', 'feedback-ip:127.0.0.1']
	for (const key of [...buckets.map(prefix => prefix + id), ...keep]) rate.record(key)
	const cancelled = []
	const release = trackAccountSession(id, () => cancelled.push('old'))
	const other = trackAccountSession('other', () => cancelled.push('other'))
	revokeAccountSessions(id)
	for (const prefix of buckets) assert.equal(rate.tooMany(prefix + id, 1, 60000), false)
	for (const key of keep) assert.equal(rate.tooMany(key, 1, 60000), true)
	trackAccountSession(id, () => cancelled.push('new'))
	release()
	revokeAccountSessions(id)
	assert.deepEqual(cancelled, ['old', 'new'])
	other()
})

test('读取反馈正文期间 demo 重建，旧请求不能写入或恢复限流计数', async t => {
	let current = { id, token_version: 1 }
	t.mock.method(db, 'findById', () => current)
	const insert = t.mock.method(db, 'insertFeedback', () => ({}))
	const req = request()
	const pending = feedback.create(req, {})
	current = { id, token_version: 2 }
	revokeAccountSessions(id)
	finishBody(req, { content: '旧版本提交的意见' })
	await assert.rejects(pending, { status: 401 })
	assert.equal(insert.mock.callCount(), 0)
	assert.equal(rate.tooMany('feedback:' + id, 1, 60000), false)
})

test('注销中止 HTTP 与 WS，迟到的成功与失败均不产生遥测或问答明细', async t => {
	let current = { id, token_version: 1 }
	t.mock.method(db, 'findById', () => current)
	const calls = t.mock.method(telemetry, 'logLlmCall', () => {})
	const logs = t.mock.method(chatLogs, 'insertChatLog', () => {})
	const httpResult = Promise.withResolvers()
	const wsResult = Promise.withResolvers()
	const httpCall = t.mock.method(llm, 'chat', () => httpResult.promise)
	const wsCall = t.mock.method(llm, 'streamChat', () => wsResult.promise)
	const req = request()
	const pending = ai.chat(req, new EventEmitter())
	finishBody(req, chat)
	const sent = []
	const conn = {
		sendJson(message) { sent.push(message.type) },
		onMessage(handler) { this.receive = handler },
		onClose(handler) { this.cleanup = handler },
		close(code) { this.code = code; this.cleanup() }
	}
	ws.onConnection(conn, { url: '/?token=' + token })
	conn.receive(JSON.stringify(chat))
	await setImmediate()
	current = null
	revokeAccountSessions(id)
	assert.equal(conn.code, 1008)
	assert.equal(httpCall.mock.calls[0].arguments[0].signal.aborted, true)
	const stream = wsCall.mock.calls[0].arguments[0]
	assert.equal(stream.signal.aborted, true)
	stream.onDelta('迟到的内容')
	wsResult.reject(new Error('上游中断'))
	httpResult.resolve({ reply: '迟到的内容' })
	await assert.rejects(pending, { status: 401 })
	await setImmediate()
	assert.equal(sent.includes('delta'), false)
	assert.equal(calls.mock.callCount(), 0)
	assert.equal(logs.mock.callCount(), 0)
})
