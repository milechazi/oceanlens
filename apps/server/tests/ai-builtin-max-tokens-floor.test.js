const assert = require('node:assert/strict')
const { test } = require('node:test')
const { randomUUID } = require('node:crypto')

// 内置通道单次输出额度下限回归：
// 思考型模型（deepseek-v4.1-flash 等）的推理内容与正文共用 max_tokens，
// APP 默认档位 400/800 会把额度全耗在思考上、正文为空被判「空内容」。
// 因此内置主备通道按 4096 保底；用户自带 Key（customProvider）不受影响。

function stubUpstream(t, onCall) {
	const calls = []
	const realFetch = globalThis.fetch
	t.mock.method(globalThis, 'fetch', async (url, options) => {
		const target = new URL(url)
		if (target.hostname === '127.0.0.1') return realFetch(url, options)
		calls.push({ url: target.href, body: JSON.parse(options.body) })
		if (onCall) onCall(calls[calls.length - 1])
		return Response.json({
			model: 'deepseek-v4.1-flash',
			choices: [{ message: { content: '潮间带观察样例' }, finish_reason: 'stop' }],
			usage: { prompt_tokens: 10, completion_tokens: 20 }
		})
	})
	return calls
}

test('内置通道 chat()：客户端传 800 时按 4096 保底', async (t) => {
	const config = require('../config')
	const llm = require('../clients/llm')
	const upstreamBase = 'https://qa-floor.invalid/v1'
	const previous = { LLM_BASE_URL: config.LLM_BASE_URL, LLM_API_KEY: config.LLM_API_KEY }
	t.after(() => Object.assign(config, previous))
	Object.assign(config, { LLM_BASE_URL: upstreamBase, LLM_API_KEY: randomUUID() })

	const calls = stubUpstream(t)
	const result = await llm.chat({
		messages: [{ role: 'user', content: '珊瑚礁有什么特点' }],
		options: { maxTokens: 800 }
	})
	assert.equal(calls.length, 1)
	assert.equal(calls[0].url, upstreamBase + '/chat/completions')
	assert.equal(calls[0].body.max_tokens, 4096, '内置通道不得被客户端的小额度压低')
	assert.ok(String(result.reply).length > 0)
})

test('内置通道 streamChat()：客户端传 400 时按 4096 保底', async (t) => {
	const config = require('../config')
	const llm = require('../clients/llm')
	const upstreamBase = 'https://qa-floor.invalid/v1'
	const previous = { LLM_BASE_URL: config.LLM_BASE_URL, LLM_API_KEY: config.LLM_API_KEY }
	t.after(() => Object.assign(config, previous))
	Object.assign(config, { LLM_BASE_URL: upstreamBase, LLM_API_KEY: randomUUID() })

	const calls = stubUpstream(t)
	const result = await llm.streamChat({
		messages: [{ role: 'user', content: '珊瑚礁有什么特点' }],
		options: { maxTokens: 400 }
	})
	assert.equal(calls.length, 1)
	assert.equal(calls[0].url, upstreamBase + '/chat/completions')
	assert.equal(calls[0].body.max_tokens, 4096)
	assert.equal(calls[0].body.stream, true)
	assert.ok(String(result.reply).length > 0)
})

test('BYOK 自定义通道：仍按客户端传入的 maxTokens，不被保底抬高', async (t) => {
	const llm = require('../clients/llm')
	const calls = stubUpstream(t)
	await llm.chat({
		messages: [{ role: 'user', content: '珊瑚礁有什么特点' }],
		model: 'demo-model',
		options: { maxTokens: 800 },
		customProvider: { baseUrl: 'https://api.example.com/v1', apiKey: 'user-own-key', protocol: 'openai' }
	})
	assert.equal(calls.length, 1)
	assert.equal(calls[0].body.max_tokens, 800)
})
