const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')

// 设置页「测试本地网关 / 拉取模型」两处请求的离线回归（不需要网络、不需要 uni 运行时）。
// 背景：fetchProviderModels 与 testProviderConnection 曾硬编码 auth: false，请求不带
// Authorization，被后端 guardProvider 以 401/1004 拒绝，request.js 随即清会话并跳登录页，
// 重新登录后再点测试仍不带 token，形成登录循环。
const repoRoot = resolve(__dirname, '../../..')
const aiSourcePath = join(repoRoot, 'apps', 'client', 'api', 'ai.js')

let injectedSource = ''
let importSeq = 0

// 把 ai.js 的两条 @/ 别名 import 换成注入桩，再用 data: URL 动态加载，验证真实调用参数。
// 每次调用都重新 import 一份模块，避免上一个用例的 mock 闭包串到下一个用例。
function loadClientAi(mock) {
	if (!injectedSource) {
		const source = readFileSync(aiSourcePath, 'utf8')
		const lines = source.split(/\r?\n/)
		assert.match(lines[0], /^import \{ request, requestExternal, createAiSocketClient \} from '@\/utils\/request\.js'$/)
		assert.match(lines[1], /^import \{ SERVER_ORIGIN \} from '@\/config\/env\.js'$/)
		injectedSource = [
			'const { request, requestExternal, createAiSocketClient, SERVER_ORIGIN } = globalThis.__aiClientMocks',
			...lines.slice(2),
		].join('\n')
	}
	globalThis.__aiClientMocks = mock
	// data: URL 相同的模块会被 ESM 缓存复用，追加注释让每个用例拿到独立模块实例
	const unique = injectedSource + '\n// mock-' + (++importSeq)
	return import('data:text/javascript;base64,' + Buffer.from(unique, 'utf8').toString('base64'))
}

// 模拟 request.js：auth 默认为 true；auth === false 时不带 Authorization，
// 后端 guardProvider 返回 401/1004，request.js 会清会话并触发 auth:expired。
function makeMock() {
	const calls = []
	const state = { expired: 0 }
	const request = async (options = {}) => {
		calls.push(options)
		// 后端 guardProvider 只保护供应商接口；公开的 /ai/models 不要求登录
		if (options.auth === false && String(options.url || '').indexOf('/ai/provider-') === 0) {
			state.expired += 1
			const err = new Error('登录已过期，请重新登录')
			err.code = 1004
			throw err
		}
		return { ok: true, default: 'mock-default', models: ['mock-model'], latencyMs: 12 }
	}
	const requestExternal = async () => { throw new Error('不应走外部直连回退') }
	const createAiSocketClient = () => { throw new Error('本用例不应建立 WebSocket') }
	return { request, requestExternal, createAiSocketClient, SERVER_ORIGIN: 'http://mock', calls, state }
}

test('AI 设置页：拉取供应商模型携带登录态，不再触发 401/1004 登出', async () => {
	const mock = makeMock()
	const ai = await loadClientAi(mock)
	const res = await ai.fetchProviderModels({ baseUrl: '', apiKey: '', protocol: 'openai' })
	assert.equal(mock.calls.length, 1)
	assert.equal(mock.calls[0].url, '/ai/provider-models')
	assert.notEqual(mock.calls[0].auth, false, '不能用 auth: false 绕开登录态')
	assert.equal(mock.state.expired, 0, '不应触发登录过期处理')
	assert.deepEqual(res.models, ['mock-model'])
})

test('AI 设置页：测试供应商连通性携带登录态，不再触发 401/1004 登出', async () => {
	const mock = makeMock()
	const ai = await loadClientAi(mock)
	const res = await ai.testProviderConnection({ baseUrl: 'https://gateway.test/v1', apiKey: '', protocol: 'openai', model: 'm' })
	assert.equal(mock.calls.length, 1)
	assert.equal(mock.calls[0].url, '/ai/provider-test')
	assert.notEqual(mock.calls[0].auth, false, '不能用 auth: false 绕开登录态')
	assert.equal(mock.state.expired, 0, '不应触发登录过期处理')
	assert.equal(res.ok, true)
})

test('AI 设置页：公开的 /ai/models 仍保持 auth: false（未登录也能读取模型列表）', async () => {
	const mock = makeMock()
	const ai = await loadClientAi(mock)
	await ai.fetchModels()
	assert.equal(mock.calls.length, 1)
	assert.equal(mock.calls[0].url, '/ai/models')
	assert.equal(mock.calls[0].auth, false)
})
