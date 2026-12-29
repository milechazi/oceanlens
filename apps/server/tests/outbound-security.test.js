const assert = require('node:assert/strict')
const { test } = require('node:test')
const { Duplex } = require('node:stream')
const https = require('node:https')
const dns = require('node:dns').promises
process.env.AUTH_SECRET = require('node:crypto').randomBytes(32).toString('hex')
process.env.DATA_DIR = __dirname
const config = require('../config')
const llm = require('../clients/llm')
const web = require('../services/agent/web-tools')

const publicRecord = { address: '1.1.1.1', family: 4 }
const privateRecord = { address: '10.0.0.1', family: 4 }

function mockNetwork(t, reply, body = '{}') {
	const enabled = config.AGENT_WEB_SEARCH_ENABLED
	config.AGENT_WEB_SEARCH_ENABLED = true
	t.after(() => { config.AGENT_WEB_SEARCH_ENABLED = enabled })
	// 旧路径也保持离线。新路径走原生 fetch，直到 HTTPS 创建 socket 时才替换传输。
	const original = globalThis.fetch
	t.mock.method(globalThis, 'fetch', (url, options) => {
		if (!options.dispatcher) throw new Error('unbound request')
		return original(url, options)
	})
	const connections = []
	t.mock.method(https.Agent.prototype, 'createConnection', (options) => {
		connections.push(options)
		let sent = false
		return new Duplex({
			read() {},
			write(chunk, encoding, done) {
				if (!sent) {
					sent = true
					this.push(Buffer.from('HTTP/1.1 ' + reply(options) + '\r\nConnection: close\r\n\r\n' + body))
					this.push(null)
				}
				done()
			}
		})
	})
	return connections
}

test('模型与网页共享地址限制，覆盖完整 IPv6、映射、兼容、NAT64 和保留网段', () => {
	for (const host of ['[0:0:0:0:0:ffff:7f00:1]', '[::ffff:10.0.0.1]', '[::127.0.0.1]',
		'[64:ff9b::a00:1]', '[64:ff9b:1::1]', '[febf::1]', '[2001:db8::1]', '[2002:7f00:1::]',
		'localhost.', 'a.internal.', '100.127.255.255', '198.51.100.1', '203.0.113.9', '0x7f000001']) {
		assert.throws(() => llm.validateCustomBaseUrl('https://' + host), /内网|受限/)
		assert.equal(web.validatePublicHttpsUrlSyntax('https://' + host).ok, false)
	}
	assert.throws(() => llm.validateCustomBaseUrl('file:///etc/hosts'))
	assert.throws(() => llm.validateCustomBaseUrl('https://user@example.org'))
})

test('DNS 第二次返回私网时，首跳 socket 只使用一次已校验的解析并保留 SNI', async (t) => {
	const connections = mockNetwork(t, () => '200 OK')
	const lookup = t.mock.method(dns, 'lookup', async () => [lookup.mock.callCount() ? privateRecord : publicRecord])
	const result = await llm.listProviderModels({ baseUrl: 'https://model.example.', apiKey: 'fixture' })
	assert.deepEqual(result.models, [])
	assert.equal(lookup.mock.callCount(), 1)
	assert.equal(connections[0].host, publicRecord.address)
	assert.equal(connections[0].servername, 'model.example')
	await assert.rejects(llm.listProviderModels({ baseUrl: 'https://model.example', apiKey: 'fixture' }), /请求失败/)
	assert.equal(lookup.mock.callCount(), 2)
	assert.equal(connections.length, 1)
})

test('商业搜索失败后保留公开源结果与降级原因', async (t) => {
	const previous = { BOCHA_API_KEY: config.BOCHA_API_KEY, TAVILY_API_KEY: config.TAVILY_API_KEY }
	t.after(() => Object.assign(config, previous))
	Object.assign(config, { BOCHA_API_KEY: 'fixture', TAVILY_API_KEY: '' })
	mockNetwork(t, options => options.servername === 'baike.baidu.com' ? '200 OK' : '503 Unavailable',
		JSON.stringify({ title: '海星', abstract: '棘皮动物' }))
	t.mock.method(dns, 'lookup', async () => [publicRecord])
	const result = await web.webSearch('海星')
	assert.equal(result.ok, true)
	assert.equal(result.degraded, true)
	assert.match(result.reason, /商业.*公开/)
	assert.equal(result.results[0].title, '海星')
})

test('逐跳复核相对跳转和跨域目标，混合 DNS 记录禁止连接', async (t) => {
	const connections = mockNetwork(t, () => '302 Found\r\nLocation: ' +
		(connections.length === 1 ? '/second' : 'https://third.example/'))
	const hosts = []
	const result = await web.fetchWebpageSummary('https://first.example/', {
		lookupFn: async (host, options) => {
			assert.equal(options.all, true)
			hosts.push(host)
			return hosts.length < 3 ? [publicRecord] : [publicRecord, privateRecord]
		}
	})
	assert.deepEqual(hosts, ['first.example', 'first.example', 'third.example'])
	assert.equal(connections.length, 2)
	assert.match(result.reason, /SSRF/)
})

test('同源重定向重新解析到私网时，模型请求在第二次连接前终止', async (t) => {
	const connections = mockNetwork(t, () => '307 Temporary Redirect\r\nLocation: /next')
	const lookup = t.mock.method(dns, 'lookup', async () => [lookup.mock.callCount() ? privateRecord : publicRecord])
	await assert.rejects(llm.testProvider({
		baseUrl: 'https://model.example', apiKey: 'fixture', model: 'sample'
	}), /请求失败/)
	assert.equal(lookup.mock.callCount(), 2)
	assert.equal(connections.length, 1)
})

test('绑定 IPv6 后仍可流式读取模型增量', async (t) => {
	const address = '2606:4700:4700::1111'
	const connections = mockNetwork(t, () => '200 OK\r\nContent-Type: text/event-stream',
		'data: {"choices":[{"delta":{"content":"海星"}}]}\n\ndata: [DONE]\n\n')
	t.mock.method(dns, 'lookup', async () => [{ address, family: 6 }])
	const pieces = []
	const result = await llm.streamChat({
		customProvider: { baseUrl: 'https://model.example', apiKey: 'fixture' },
		messages: [],
		onDelta: piece => pieces.push(piece)
	})
	assert.equal(result.reply, '海星')
	assert.deepEqual(pieces, ['海星'])
	assert.equal(connections[0].host, address)
})

test('带密钥的模型请求拒绝跨源重定向', async (t) => {
	const connections = mockNetwork(t, () => '307 Temporary Redirect\r\nLocation: https://other.example/')
	t.mock.method(dns, 'lookup', async () => [publicRecord])
	await assert.rejects(llm.streamChat({
		customProvider: { baseUrl: 'https://model.example', apiKey: 'fixture' }, messages: []
	}), /请求失败/)
	assert.equal(connections.length, 1)
})

test('商业与公开搜索均失败时返回可解释的降级结果', async (t) => {
	const previous = { BOCHA_API_KEY: config.BOCHA_API_KEY, TAVILY_API_KEY: config.TAVILY_API_KEY }
	t.after(() => Object.assign(config, previous))
	Object.assign(config, { BOCHA_API_KEY: 'fixture', TAVILY_API_KEY: 'fixture' })
	const connections = mockNetwork(t, () => '503 Unavailable')
	t.mock.method(dns, 'lookup', async () => [publicRecord])
	const result = await web.webSearch('潮间带')
	assert.equal(result.ok, false)
	assert.equal(result.degraded, true)
	assert.match(result.reason, /商业.*公开/)
	assert.deepEqual(connections.slice(0, 2).map(c => c.servername), ['api.bochaai.com', 'api.tavily.com'])
})
