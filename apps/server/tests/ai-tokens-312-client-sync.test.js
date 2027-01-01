const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')

// 3.1.2 单次输出档位整体 ×10（4000/8000/16000/24000）：客户端档位、默认值与版本号
// 必须和服务端 24000 上限同批上线，否则客户端发出的 8000/16000/24000 会被旧路由以 400 拒绝。

const repoRoot = resolve(__dirname, '../../..')
const clientRoot = join(repoRoot, 'apps', 'client')
const readClient = rel => readFileSync(join(clientRoot, rel), 'utf8')

test('客户端档位：聊天页、默认配置与直连回退统一为 4000/8000/16000/24000，默认 8000', () => {
	const helpers = readClient('pkg-chat/chat/chat-helpers.js')
	assert.match(helpers, /export const MAX_TOKENS_TIERS = \[4000, 8000, 16000, 24000\]/)
	assert.match(helpers, /export const DEFAULT_MAX_TOKENS = 8000/)
	assert.match(helpers, /\tmaxTokens: DEFAULT_MAX_TOKENS,/)
	assert.doesNotMatch(helpers, /\tmaxTokens: 800,/)

	const page = readClient('pkg-chat/chat/chat.vue')
	assert.match(page, /v-for="tk in maxTokensTiers"/)
	assert.match(page, /maxTokensTiers: MAX_TOKENS_TIERS,/)
	assert.doesNotMatch(page, /\[400, 800, 1600, 2400\]/, '旧档位不得残留在 UI 中')

	const api = readClient('api/ai.js')
	assert.match(api, /const DIRECT_DEFAULT_MAX_TOKENS = 8000/)
	assert.doesNotMatch(api, /opt\.maxTokens \|\| 800\b/, '直连回退不得继续使用旧默认 800')
})

test('客户端配置归一化：旧版档位 ×10 迁移，非法值回落 8000', async () => {
	const helpers = await import(pathToFileURL(join(clientRoot, 'pkg-chat/chat/chat-helpers.js')).href)
	assert.deepEqual(helpers.MAX_TOKENS_TIERS, [4000, 8000, 16000, 24000])
	assert.equal(helpers.DEFAULT_CONFIG.maxTokens, 8000)
	for (const [legacy, expected] of [[400, 4000], [800, 8000], [1600, 16000], [2400, 24000]]) {
		assert.equal(helpers.normalizeConfig({ maxTokens: legacy }).maxTokens, expected, '旧档位 ' + legacy + ' 应迁移到 ' + expected)
	}
	for (const tier of helpers.MAX_TOKENS_TIERS) {
		assert.equal(helpers.normalizeConfig({ maxTokens: tier }).maxTokens, tier)
	}
	assert.equal(helpers.normalizeConfig({ maxTokens: 99999 }).maxTokens, 8000, '越界值回落默认档')
	assert.equal(helpers.normalizeConfig({ maxTokens: 'not-a-number' }).maxTokens, 8000)
	assert.equal(helpers.normalizeConfig(null).maxTokens, 8000)
})

test('客户端版本同步：manifest.json 3.1.2 / 312 与 config/app.js 显示版本一致', () => {
	const manifest = readClient('manifest.json')
	const name = /^[\t ]*"versionName"[\t ]*:[\t ]*"([^"]+)"/m.exec(manifest)
	const code = /^[\t ]*"versionCode"[\t ]*:[\t ]*"([^"]+)"/m.exec(manifest)
	assert.ok(name && code, 'manifest.json 应能解析出版本名与版本码')
	assert.equal(name[1], '3.1.2')
	assert.equal(code[1], '312')
	const app = /version: '([^']+)'/.exec(readClient('config/app.js'))
	assert.ok(app, 'config/app.js 应声明 APP_INFO.version')
	assert.equal(app[1], name[1], 'config/app.js 显示版本需与 manifest versionName 同步')
})
