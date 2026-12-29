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
 * 断言里的 sha256/字节数直接抄自 assets/model-assets/species/3/v2/metadata.json 的登记值，
 * 任何一次误压缩或误用无效文件都会在这里被抓住。
 */

const MODEL_ROOT = resolve(__dirname, '..', '..', '..', 'assets', 'model-assets')
const V2 = '/model-assets/species/3/v2/'
const ASSETS = [
	{
		path: V2 + 'model.glb',
		fileName: 'model.glb',
		contentType: 'model/gltf-binary',
		size: 342228,
		sha256: 'ee6e83f238aecacff24e6ed6d12616b1475562f029aeaec03b70715aeaaab29c'
	},
	{
		path: V2 + 'preview.png',
		fileName: 'preview.png',
		contentType: 'image/png',
		size: 766522,
		sha256: '97f450bbcc1c1073668c759e3f837abd913a145d3ede68e47157b9f999f82a90'
	},
	{
		path: V2 + 'metadata.json',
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
		assert.equal(readFileSync(join(MODEL_ROOT, 'species', '3', 'v2', asset.fileName)).length > 0, true)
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
	const res = await rawRequest('GET', V2 + 'metadata.json')
	assert.equal(res.status, 200)
	const meta = JSON.parse(res.body.toString('utf8'))
	assert.equal(meta.speciesId, 3)
	assert.equal(Number(meta.fileSize), ASSETS[0].size)
	assert.equal(String(meta.sha256).toLowerCase(), ASSETS[0].sha256)
	assert.equal(String(meta.previewSha256).toLowerCase(), ASSETS[1].sha256)
	for (const asset of ASSETS) {
		const file = readFileSync(join(MODEL_ROOT, 'species', '3', 'v2', asset.fileName))
		if (asset.sha256) assert.equal(sha256Of(file), asset.sha256, asset.fileName + ' 入库字节被改动')
		if (asset.size !== undefined) assert.equal(file.length, asset.size, asset.fileName + ' 入库字节数被改动')
	}
})

test('M4 HEAD 返回同样的头但不带响应体，可作可达性探测', async () => {
	const res = await rawRequest('HEAD', V2 + 'model.glb')
	assert.equal(res.status, 200)
	assert.equal(res.headers['content-type'], 'model/gltf-binary')
	assert.equal(res.headers['content-length'], String(ASSETS[0].size))
	assert.equal(res.body.length, 0)
})

test('M5 ETag/If-None-Match 命中返回 304，Range 返回 206', async () => {
	const first = await rawRequest('GET', V2 + 'model.glb')
	const etag = first.headers.etag
	const cached = await rawRequest('GET', V2 + 'model.glb', { 'If-None-Match': etag })
	assert.equal(cached.status, 304)
	assert.equal(cached.body.length, 0)

	const partial = await rawRequest('GET', V2 + 'model.glb', { Range: 'bytes=0-9' })
	assert.equal(partial.status, 206)
	assert.equal(partial.headers['content-length'], '10')
	assert.equal(partial.headers['content-range'], 'bytes 0-9/' + ASSETS[0].size)
	assert.deepEqual(partial.body, first.body.subarray(0, 10))
})

test('M6 路径穿越、越层、缺文件一律 404', async () => {
	const cases = [
		'/model-assets/',
		'/model-assets/../package.json',
		'/model-assets/species/3/v2/../../../../../package.json',
		'/model-assets/species/3/v2/./model.glb',
		'/model-assets/%2e%2e/%2e%2e/config.js',
		'/model-assets/species/3/v2/..%2f..%2f..%2fpackage.json',
		'/model-assets/species/3/v2/missing.glb',
		'/model-assets/a/b/c/d/e.glb',
		'/model-assets/species/3/v2/',
		'/model-assets/species/3/v2/model.glb%00.txt'
	]
	for (const path of cases) {
		const res = await rawRequest('GET', path)
		assert.equal(res.status, 404, path + ' 应当 404，实际 ' + res.status)
		assert.equal(res.body.length <= 16, true, path + ' 不应泄漏文件内容')
	}
})

test('M7 只读：非 GET/HEAD 返回 405 且带 Allow 头', async () => {
	for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
		const res = await rawRequest(method, V2 + 'model.glb')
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

test('M9 独立查看器页 200 + text/html，且不写死域名、不引 CDN', async () => {
	const res = await rawRequest('GET', '/model-assets/viewer/viewer.html')
	assert.equal(res.status, 200)
	assert.equal(res.headers['content-type'], 'text/html; charset=utf-8')
	// 查看器页是 HTML：不能长缓存，否则改版后 web-view 还停在旧页
	assert.equal(res.headers['cache-control'], 'no-cache')

	const html = res.body.toString('utf8')
	// importmap 把 bare 的 three 指到本目录 vendor，浏览器原生 ESM 才能解析 GLTFLoader 的 import 'three'
	assert.match(html, /<script type="importmap">/)
	assert.match(html, /"three":\s*"\.\/vendor\/three\.module\.js"/)
	// 页面不得联网取本服务之外的任何资源：不出现任何绝对 http(s) 地址
	assert.equal(/https?:\/\//i.test(html), false, '查看器页出现了绝对地址，会请求到本服务之外')
	assert.equal(/\/\/cdn|unpkg|jsdelivr/i.test(html), false, '查看器页引用了 CDN')
	// 三件套资源走查询参数，缺省地址指向已入库的物种 3 v1
	assert.match(html, /query\.get\('model'\)\s*\|\|\s*'\/model-assets\/species\/3\/v1\/model\.glb'/)
	assert.match(html, /query\.get\('preview'\)\s*\|\|\s*'\/model-assets\/species\/3\/v1\/preview\.png'/)
})

test('M10 viewer 用到的 three / GLTFLoader / OrbitControls / BufferGeometryUtils 全部 200 且是 js MIME', async () => {
	// vendor 目录是扁平的（3 段），所以这些文件都在层数上限 4 以内
	const files = [
		'three.module.js',
		'three.core.js',
		'GLTFLoader.js',
		'OrbitControls.js',
		'BufferGeometryUtils.js',
		'SkeletonUtils.js'
	]
	for (const file of files) {
		const res = await rawRequest('GET', '/model-assets/viewer/vendor/' + file)
		assert.equal(res.status, 200, file + ' 应当 200，实际 ' + res.status)
		assert.equal(res.headers['content-type'], 'text/javascript; charset=utf-8', file + ' MIME 不对')
		assert.ok(res.body.length > 1024, file + ' 内容为空')
	}

	// MIT 许可证随 vendor 一起入库
	const license = await rawRequest('GET', '/model-assets/viewer/vendor/LICENSE')
	assert.equal(license.status, 200)
	assert.match(license.body.toString('utf8'), /The MIT License/)

	// GLTFLoader 的每条相对导入都必须能在同一个目录里取到，否则浏览器原生 ESM 直接白屏
	const loader = (await rawRequest('GET', '/model-assets/viewer/vendor/GLTFLoader.js')).body.toString('utf8')
	const relativeImports = [...loader.matchAll(/from '(\.[^']+)'/g)].map((match) => match[1])
	assert.equal(relativeImports.length > 0, true, 'GLTFLoader 应当有相对导入')
	for (const spec of relativeImports) {
		assert.equal(spec.indexOf('..') < 0, true, 'GLTFLoader 还在引上级目录：' + spec)
		const res = await rawRequest('GET', '/model-assets/viewer/vendor/' + spec.replace(/^\.\//, ''))
		assert.equal(res.status, 200, 'GLTFLoader 导入的 ' + spec + ' 取不到')
	}
	// three.module.js 依赖 three.core.js（0.188 起拆成两份构建）
	const threeModule = (await rawRequest('GET', '/model-assets/viewer/vendor/three.module.js')).body.toString('utf8')
	assert.match(threeModule, /from '\.\/three\.core\.js'/)
})

test('M11 层数上限仍是 4：既有 v1 三件套照旧 200，5 段路径仍被挡住', async () => {
	// viewer 加进来后不能把 species/3/v1/* 这类 4 段路径挤掉
	for (const file of ['model.glb', 'preview.png', 'metadata.json']) {
		const res = await rawRequest('GET', '/model-assets/species/3/v1/' + file)
		assert.equal(res.status, 200, 'v1 ' + file + ' 应当 200，实际 ' + res.status)
	}
	// 为了不突破 4 段限制，vendor 才做成扁平目录：子目录形式必须仍然 404
	const deep = await rawRequest('GET', '/model-assets/viewer/vendor/utils/BufferGeometryUtils.js')
	assert.equal(deep.status, 404)
})
