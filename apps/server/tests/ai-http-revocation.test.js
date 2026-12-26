const test = require('node:test')
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { randomUUID } = require('node:crypto')
const { setImmediate } = require('node:timers/promises')

process.env.DATA_DIR = __dirname
process.env.AUTH_SECRET = randomUUID()

const config = require('../config')
const db = require('../core/db')
const { signToken } = require('../core/token')
const { revokeAccountSessions } = require('../core/account-sessions')
const ai = require('../routes/ai')
const telemetry = require('../services/telemetry')
const baidu = require('../clients/baidu')
const tts = require('../clients/tts')

function setup(t, overrides = {}) {
	const previous = { ...config }
	t.after(() => Object.assign(config, previous))
	Object.assign(config, {
		BAIDU_API_KEY: '', BAIDU_SECRET_KEY: '',
		VISION_BASE_URL: 'https://vision.example', VISION_API_KEY: randomUUID(),
		LLM_BASE_URL: 'https://primary.example', LLM_API_KEY: randomUUID(),
		LLM_FALLBACK_BASE_URL: 'https://backup.example', LLM_FALLBACK_API_KEY: randomUUID(),
		...overrides
	})
	let deleted = false
	t.mock.method(db, 'findById', id => deleted && id === 'first' ? null : { id, token_version: 1 })
	const logs = []
	for (const method of ['logAiCall', 'logLlmCall']) t.mock.method(telemetry, method, row => logs.push(row.userId))
	// 故意忽略 signal，模拟服务已经收到请求，注销后才返回成功或失败。
	const pending = Promise.withResolvers()
	const calls = []
	t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
		calls.push({ url, signal })
		if (calls.length === 1) return pending.promise
		return new Response(null, { status: 400 })
	})
	return {
		calls, pending, logs,
		revoke() {
			deleted = true
			revokeAccountSessions('first')
		}
	}
}

function post(route, body, id = 'first') {
	const req = new EventEmitter()
	req.method = 'POST'
	req.headers = id ? { authorization: 'Bearer ' + signToken(id, 1).token } : {}
	req.socket = { remoteAddress: '127.0.0.1' }
	const result = route(req, { writeHead() {}, end() {} })
	req.emit('data', Buffer.from(JSON.stringify(body)))
	req.emit('end')
	return result
}

const provider = { baseUrl: 'https://models.example', apiKey: randomUUID() }
const photo = { image: Buffer.from('89504e470d0a1a0a00000000', 'hex').toString('base64') }
const baiduKeys = { BAIDU_API_KEY: randomUUID(), BAIDU_SECRET_KEY: randomUUID() }
function audio() {
	return new Response(Buffer.alloc(600), { headers: { 'Content-Type': 'audio/mpeg' } })
}

for (const [label, route, body, response, overrides] of [
	['模型查询不跟随重定向', ai.providerModels, provider, () => Response.redirect('https://models.example/next')],
	['自定义供应商不再发起探测', ai.providerTest, provider, () => Response.json({ data: ['model'] })],
	['指定模型的探测请求中断', ai.providerTest, { ...provider, model: 'custom' }, () => new Response(null, { status: 400 })],
	['默认供应商不再切换备用网关', ai.providerTest, {}, () => new Response(null, { status: 502 })],
	['默认供应商不再重试', ai.providerTest, {}, () => new Response(null, { status: 503 }), { LLM_FALLBACK_BASE_URL: '' }],
	['百度令牌不写缓存也不再发起识图', ai.identify, photo, () => Response.json({ access_token: randomUUID() }), baiduKeys],
	['视觉精认结果不写缓存', ai.identify, photo, () => Response.json({ choices: [{ message: { content: '[{"name":"海星","score":90}]' } }] })],
	['语音不再切换备用通道', ai.tts, { text: '取消切换' }, () => new Response(null, { status: 502 })],
	['语音结果不写缓存', ai.tts, { text: '取消缓存' }, audio]
]) {
	test('账号注销后' + label, async t => {
		const { calls, logs, revoke, pending } = setup(t, overrides)
		const before = [baidu.getRuntimeStatus().baiduTokenCached, baidu.imageCacheSize(), tts.cacheSize()]
		const task = post(route, body)
		await setImmediate()
		assert.equal(calls.length, 1)
		revoke()
		pending.resolve(response())
		await assert.rejects(task, { status: 401 })
		assert.equal(calls.length, 1)
		assert.deepEqual(logs, [])
		assert.deepEqual([baidu.getRuntimeStatus().baiduTokenCached, baidu.imageCacheSize(), tts.cacheSize()], before)
		assert.equal(calls[0].signal.aborted, true)
	})
}

test('等待共享场景时注销，预取完成后不再提交图片', async t => {
	const { calls, pending, logs, revoke } = setup(t)
	const prepare = t.mock.method(require('../services/eco-scene'), 'prepareIdentifyScene', () => pending.promise)
	const task = post(ai.identify, photo)
	await setImmediate()
	assert.equal(prepare.mock.callCount(), 1)
	revoke()
	pending.resolve(null)
	await assert.rejects(task, { status: 401 })
	assert.deepEqual(calls, [])
	assert.deepEqual(logs, [])
})

test('读取语音正文后复核版本，注销账号不能以游客身份提交文本', async t => {
	const { calls, logs, revoke } = setup(t)
	const task = post(ai.tts, { text: '未提交' })
	revoke()
	await assert.rejects(task, { status: 401 })
	assert.deepEqual(calls, [])
	assert.deepEqual(logs, [])
})

test('动物识别迟到的低分结果不再触发辅助分类或视觉精认', async t => {
	const { calls, revoke, pending, logs } = setup(t, baiduKeys)
	globalThis.fetch.mock.mockImplementation(async (url, { signal }) => {
		if (url.includes('/oauth/')) return Response.json({ access_token: randomUUID() })
		calls.push({ url, signal })
		return calls.length === 1 ? pending.promise : Response.json({ result: [] })
	})
	const task = post(ai.identify, { image: photo.image + 'AAAA' })
	await setImmediate()
	assert.match(calls[0].url, /\/animal\?/)
	revoke()
	pending.resolve(Response.json({ result: [] }))
	await assert.rejects(task, { status: 401 })
	assert.equal(calls.length, 1)
	assert.equal(calls[0].signal.aborted, true)
	assert.deepEqual(logs, [])
})

test('正常账号首通道超时仍可用备用通道合成并缓存音频', async t => {
	const { calls, pending, logs } = setup(t)
	const task = post(ai.tts, { text: '普通超时' })
	await setImmediate()
	globalThis.fetch.mock.mockImplementation(async (url, { signal }) => {
		calls.push({ url, signal })
		return audio()
	})
	pending.reject(new DOMException('上游超时', 'TimeoutError'))
	await task
	await post(ai.tts, { text: '普通超时' })
	assert.deepEqual(calls.map(call => new URL(call.url).hostname), ['dict.youdao.com', 'fanyi.baidu.com'])
	assert.deepEqual(logs, ['first', 'first'])
})

test('注销只取消本账号，其他账号和游客语音可继续，已结束的会话释放回调', async t => {
	const { calls, logs, revoke, pending } = setup(t)
	const task = post(ai.tts, { text: '第一条' })
	await setImmediate()
	const others = Promise.withResolvers()
	globalThis.fetch.mock.mockImplementation(async (url, { signal }) => {
		calls.push({ url, signal })
		await others.promise
		return audio()
	})
	const second = post(ai.tts, { text: '第二条' }, 'second')
	const guest = post(ai.tts, { text: '游客' }, '')
	await setImmediate()
	revoke()
	pending.reject(new Error('已中断'))
	others.resolve()
	await Promise.all([assert.rejects(task, { status: 401 }), second, guest])
	revokeAccountSessions('second')
	assert.deepEqual(calls.map(call => call.signal.aborted), [true, false, false])
	assert.deepEqual(logs.sort(), ['', 'second'])
})
