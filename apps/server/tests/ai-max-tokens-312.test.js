const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')
const { setImmediate } = require('node:timers/promises')

// 3.1.2 单次输出上限放开到 24000：HTTP 与 WebSocket 两个入口共用 llm.MAX_TOKENS_LIMIT，
// 24000 通过校验并原样下发，24001 仍按 400 / PARAM 拒绝。

process.env.DATA_DIR = __dirname
process.env.AUTH_SECRET = randomUUID()

const config = require('../config')
const db = require('../core/db')
const { signToken } = require('../core/token')
const telemetry = require('../services/telemetry')
const chatLogs = require('../repositories/chat-logs')
const llm = require('../clients/llm')
const ai = require('../routes/ai')
const aiWs = require('../routes/ai-ws')

const customProvider = { baseUrl: 'https://api.example.com/v1', apiKey: randomUUID(), protocol: 'openai' }

function pushChat(body) {
	const req = new EventEmitter()
	req.method = 'POST'
	req.headers = { authorization: 'Bearer ' + signToken('first', 1).token }
	req.socket = { remoteAddress: '127.0.0.1' }
	const res = new EventEmitter()
	res.writableEnded = false
	res.writeHead = () => {}
	res.getHeader = () => undefined
	res.setHeader = () => {}
	res.end = () => { res.writableEnded = true }
	const task = ai.chat(req, res)
	req.emit('data', Buffer.from(JSON.stringify(body)))
	req.emit('end')
	return task
}

function setupHttp(t) {
	const previous = { ...config }
	t.after(() => Object.assign(config, previous))
	Object.assign(config, { LLM_MAX_TOKENS: 1600 })
	t.mock.method(db, 'findById', id => ({ id, token_version: 1 }))
	t.mock.method(telemetry, 'logLlmCall', () => {})
	t.mock.method(chatLogs, 'insertChatLog', () => {})
	const calls = []
	const realFetch = globalThis.fetch
	t.mock.method(globalThis, 'fetch', async (url, options) => {
		const target = new URL(url)
		if (target.hostname === '127.0.0.1') return realFetch(url, options)
		calls.push({ url: target.href, body: JSON.parse(options.body) })
		return Response.json({
			model: 'demo-model',
			choices: [{ message: { content: '潮间带观察样例' }, finish_reason: 'stop' }],
			usage: { prompt_tokens: 10, completion_tokens: 20 }
		})
	})
	return calls
}

function chatBody(maxTokens) {
	return {
		messages: [{ role: 'user', content: '珊瑚礁有什么特点' }],
		model: 'demo-model',
		customProvider,
		enableRag: false,
		options: { maxTokens }
	}
}

test('HTTP /ai/chat：options.maxTokens=24000 通过校验并原样下发', async t => {
	const calls = setupHttp(t)
	await pushChat(chatBody(llm.MAX_TOKENS_LIMIT))
	assert.equal(calls.length, 1)
	assert.equal(calls[0].body.max_tokens, 24000)
})

test('HTTP /ai/chat：options.maxTokens=24001 仍以 400 拒绝', async t => {
	const calls = setupHttp(t)
	await assert.rejects(pushChat(chatBody(llm.MAX_TOKENS_LIMIT + 1)), error => {
		assert.equal(error.status, 400)
		assert.match(error.message, /1–24000/)
		return true
	})
	assert.equal(calls.length, 0)
})

function openConn(t) {
	const sent = []
	const streams = []
	t.mock.method(db, 'findById', id => ({ id, token_version: 1 }))
	t.mock.method(telemetry, 'logLlmCall', () => {})
	t.mock.method(chatLogs, 'insertChatLog', () => {})
	t.mock.method(llm, 'streamChat', options => {
		const result = Promise.withResolvers()
		streams.push(Object.assign({ options: options.options }, result))
		return result.promise
	})
	const conn = {
		sendJson(message) { sent.push(message) },
		onMessage(handler) { this.receive = handler },
		onClose(handler) { this.close = handler },
		chat(reqId, options) {
			this.receive(JSON.stringify({
				type: 'chat', reqId, token: signToken('first', 1).token,
				enableRag: false, customProvider, model: 'demo-model',
				messages: [{ role: 'user', content: '海星' }], options: options
			}))
		}
	}
	aiWs.onConnection(conn, { url: '/' })
	t.after(() => conn.close())
	return { conn, sent, streams }
}

test('WebSocket 对话：options.maxTokens=24000 通过校验并传给 streamChat', async t => {
	const { conn, streams } = openConn(t)
	conn.chat('req-max', { maxTokens: llm.MAX_TOKENS_LIMIT })
	await setImmediate()
	assert.equal(streams.length, 1)
	assert.equal(streams[0].options.maxTokens, 24000)
	streams[0].resolve({ reply: 'ok', model: 'demo-model', provider: 'custom' })
})

test('WebSocket 对话：options.maxTokens=24001 回 error 且不调用上游', async t => {
	const { conn, sent, streams } = openConn(t)
	conn.chat('req-over', { maxTokens: llm.MAX_TOKENS_LIMIT + 1 })
	await setImmediate()
	assert.equal(streams.length, 0)
	const error = sent.find(item => item.type === 'error')
	assert.ok(error, '应回传 error 消息')
	assert.match(error.message, /1–24000/)
})
