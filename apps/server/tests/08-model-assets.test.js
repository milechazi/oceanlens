const assert = require('node:assert/strict')
const { test, before, after } = require('node:test')
const { createHash } = require('node:crypto')
const { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { once } = require('node:events')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const http = require('node:http')

/**
 * /model-assets/ 只读托管的离线测试。
 *
 * 只挂 apps/server/core/static.js 一个模块，不初始化数据库与业务路由：
 * 这样跑得快，也能证明「三维模型资源不需要登录、不需要 PUBLIC_DIR」。
 * 断言里的 sha256/字节数直接抄自 assets/model-assets/species/3/v1/metadata.json 的登记值，
 * 任何一次误压缩或误用占位文件都会在这里被抓住。
 */

const MODEL_ROOT = resolve(__dirname, '..', '..', '..', 'assets', 'model-assets')
const V1 = '/model-assets/species/3/v1/'
const ASSETS = [
	{
		path: V1 + 'model.glb',
		fileName: 'model.glb',
		contentType: 'model/gltf-binary',
		size: 225048,
		sha256: '46aee9b1b1532343f9fb41c1ca511719692de757c15eb3ef82f714fc6f86a3c5'
	},
	{
		path: V1 + 'preview.png',
		fileName: 'preview.png',
		contentType: 'image/png',
		size: 763451,
		sha256: '7b7ee08ef23ee8da5a0c6476e30da1fe240315f25dec215ac0c5bfc1c47490f9'
	},
	{
		path: V1 + 'metadata.json',
		fileName: 'metadata.json',
		contentType: 'application/json; charset=utf-8'
	}
]

let server
let port
let directory
let config
let staticFiles
let previousEnv

/** 原始路径请求：绕开 fetch 对 URL 里 .. 的归一化，才能真的把穿越样本发给服务端 */
function rawRequest(method, rawPath, headers = {}) {
	return new Promise((resolvePromise, rejectPromise) => {
		const req = http.request({ host: '127.0.0.1', port, path: rawPath, method, headers }, (res) => {
			const chunks = []
			res.on('data', (chunk) => chunks.push(chunk))
			res.on('end', () => resolvePromise({
				status: res.statusCode,
				headers: res.headers,
				body: Buffer.concat(chunks)
			}))
		})
		req.on('error', rejectPromise)
		req.end()
	})
}

function sha256Of(buffer) {
	return createHash('sha256').update(buffer).digest('hex')
}

before(async () => {
	directory = mkdtempSync(join(tmpdir(), 'oceanlens-model-assets-'))
	const env = {
		DATA_DIR: directory,
		DB_PATH: join(directory, 'app.db'),
		AUTH_SECRET: 'f'.repeat(64),
		PUBLIC_DIR: ''
	}
	previousEnv = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
	Object.assign(process.env, env)

	config = require('../config')
	staticFiles = require('../core/static')
	server = http.createServer((req, res) => {
		if (staticFiles.handle(req, res)) return
		// 业务路由不在本套件的覆盖范围内，未被静态层接管的一律按 404 处理
		res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' })
		res.end(JSON.stringify({ code: 404, message: 'not found', data: null }))
	})
	server.listen(0, '127.0.0.1')
	await once(server, 'listening')
	port = server.address().port
})

after(async () => {
	try {
		if (server?.listening) {
			await new Promise((resolvePromise, rejectPromise) => {
				server.close((error) => error ? rejectPromise(error) : resolvePromise())
				server.closeAllConnections()
			})
		}
	} finally {
		for (const [key, value] of Object.entries(previousEnv || {})) {
			if (value === undefined) delete process.env[key]
			else process.env[key] = value
		}
		rmSync(directory, { recursive: true, force: true })
	}
})

test('M1 模型资源目录默认指向仓库顶层 assets/model-assets', () => {
	assert.equal(config.MODEL_ASSET_DIR, MODEL_ROOT)
	for (const asset of ASSETS) {
		assert.equal(readFileSync(join(MODEL_ROOT, 'species', '3', 'v1', asset.fileName)).length > 0, true)
	}
})

test('M2 GET 三个真实资源返回 200 与正确 Content-Type，字节与登记哈希一致', async () => {
	for (const asset of ASSETS) {
		const res = await rawRequest('GET', asset.path)
		assert.equal(res.status, 200, asset.path)
		assert.equal(res.headers['content-type'], asset.contentType, asset.path)
		assert.equal(res.headers['x-content-type-options'], 'nosniff')
		assert.equal(res.headers['cache-control'], 'public, max-age=604800, immutable')
		assert.equal(res.headers['access-control-allow-origin'], '*')
		assert.ok(res.headers.etag, asset.path + ' 缺少 ETag')
		if (asset.size !== undefined) assert.equal(res.headers['content-length'], String(asset.size), asset.path)
		if (asset.sha256) assert.equal(sha256Of(res.body), asset.sha256, asset.path + ' 哈希与登记值不符')
	}
})

test('M3 metadata.json 登记的文件大小与哈希与仓库内资源互相吻合', async () => {
	const res = await rawRequest('GET', V1 + 'metadata.json')
	assert.equal(res.status, 200)
	const meta = JSON.parse(res.body.toString('utf8'))
	assert.equal(meta.speciesId, 3)
	assert.equal(Number(meta.fileSize), ASSETS[0].size)
	assert.equal(String(meta.sha256).toLowerCase(), ASSETS[0].sha256)
	assert.equal(String(meta.previewSha256).toLowerCase(), ASSETS[1].sha256)
	for (const asset of ASSETS) {
		const file = readFileSync(join(MODEL_ROOT, 'species', '3', 'v1', asset.fileName))
		if (asset.sha256) assert.equal(sha256Of(file), asset.sha256, asset.fileName + ' 入库字节被改动')
		if (asset.size !== undefined) assert.equal(file.length, asset.size, asset.fileName + ' 入库字节数被改动')
	}
})

test('M4 HEAD 返回同样的头但不带响应体，可作可达性探测', async () => {
	const res = await rawRequest('HEAD', V1 + 'model.glb')
	assert.equal(res.status, 200)
	assert.equal(res.headers['content-type'], 'model/gltf-binary')
	assert.equal(res.headers['content-length'], String(ASSETS[0].size))
	assert.equal(res.body.length, 0)
})

test('M5 ETag/If-None-Match 命中返回 304，Range 返回 206', async () => {
	const first = await rawRequest('GET', V1 + 'model.glb')
	const etag = first.headers.etag
	const cached = await rawRequest('GET', V1 + 'model.glb', { 'If-None-Match': etag })
	assert.equal(cached.status, 304)
	assert.equal(cached.body.length, 0)

	const partial = await rawRequest('GET', V1 + 'model.glb', { Range: 'bytes=0-9' })
	assert.equal(partial.status, 206)
	assert.equal(partial.headers['content-length'], '10')
	assert.equal(partial.headers['content-range'], 'bytes 0-9/' + ASSETS[0].size)
	assert.deepEqual(partial.body, first.body.subarray(0, 10))
})

test('M6 路径穿越、越层、缺文件一律 404', async () => {
	const cases = [
		'/model-assets/',
		'/model-assets/../package.json',
		'/model-assets/species/3/v1/../../../../../package.json',
		'/model-assets/species/3/v1/./model.glb',
		'/model-assets/%2e%2e/%2e%2e/config.js',
		'/model-assets/species/3/v1/..%2f..%2f..%2fpackage.json',
		'/model-assets/species/3/v1/missing.glb',
		'/model-assets/a/b/c/d/e.glb',
		'/model-assets/species/3/v1/',
		'/model-assets/species/3/v1/model.glb%00.txt'
	]
	for (const path of cases) {
		const res = await rawRequest('GET', path)
		assert.equal(res.status, 404, path + ' 应当 404，实际 ' + res.status)
		assert.equal(res.body.length <= 16, true, path + ' 不应泄漏文件内容')
	}
})

test('M7 只读：非 GET/HEAD 返回 405 且带 Allow 头', async () => {
	for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
		const res = await rawRequest(method, V1 + 'model.glb')
		assert.equal(res.status, 405, method + ' 应当 405，实际 ' + res.status)
		assert.equal(res.headers.allow, 'GET, HEAD')
		assert.equal(res.headers['x-content-type-options'], 'nosniff')
	}
})

test('M8 /media/ 既有行为不变：正常取文件、不支持的方法与非白名单路径仍按原样处理', async (t) => {
	const seedDirectory = join(directory, 'seed')
	mkdirSync(join(seedDirectory, 'media'), { recursive: true })
	writeFileSync(join(seedDirectory, 'media', '1-1.png'), Buffer.from('fake-png-bytes'))
	const previousSeed = config.SEED_DIR
	config.SEED_DIR = seedDirectory
	t.after(() => { config.SEED_DIR = previousSeed })

	const ok = await rawRequest('GET', '/media/1-1.png')
	assert.equal(ok.status, 200)
	assert.equal(ok.headers['content-type'], 'image/png')
	assert.equal(ok.headers['cache-control'], 'public, max-age=604800, immutable')

	const traversal = await rawRequest('GET', '/media/../app.db')
	assert.equal(traversal.status, 404)

	const notFound = await rawRequest('GET', '/media/missing.png')
	assert.equal(notFound.status, 404)

	// /media/ 只认 GET/HEAD，POST 不被静态层接管（这里落到本套件的 404 兜底，但不能是 200/405）
	const post = await rawRequest('POST', '/media/1-1.png')
	assert.equal(post.status, 404)
})
