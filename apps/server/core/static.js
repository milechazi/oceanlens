const fs = require('node:fs')
const path = require('node:path')
const zlib = require('node:zlib')
const config = require('../config')

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif',
	'.svg': 'image/svg+xml',
	'.mp4': 'video/mp4',
	'.webm': 'video/webm',
	'.json': 'application/json; charset=utf-8',
	'.ico': 'image/x-icon',
	'.woff': 'font/woff',
	'.woff2': 'font/woff2',
	'.ttf': 'font/ttf',
	// 物种三维模型（glTF 二进制包）
	'.glb': 'model/gltf-binary'
}

const MEDIA_PREFIX = '/media/'
const MEDIA_NAME_RE = /^[A-Za-z0-9._-]+$/
const MEDIA_CACHE = 'public, max-age=604800, immutable'
const MEDIA_MAX_DEPTH = 2
// 三维模型资源前缀与层级：/model-assets/species/3/v1/model.glb 共 4 段
const MODEL_ASSET_PREFIX = '/model-assets/'
const MODEL_ASSET_MAX_DEPTH = 4
const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.svg', '.json'])
const GZIP_MIN_SIZE = 1024

/** 弱 ETag：文件大小 + 修改时间，足够判断内容是否变化且无需读全文件 */
function weakEtag(stat) {
	return 'W/"' + stat.size + '-' + Math.floor(stat.mtimeMs) + '"'
}

function matchesEtag(req, etag) {
	const raw = String(req.headers['if-none-match'] || '').trim()
	if (!raw) return false
	return raw.split(',').some((item) => {
		const value = item.trim()
		return value === '*' || value === etag
	})
}

function acceptsGzip(req) {
	return /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
}

function pipeFile(target, res, gzip) {
	return new Promise((resolve) => {
		const source = fs.createReadStream(target)
		source.on('error', () => {
			if (!res.writableEnded) res.destroy()
			resolve()
		})
		if (!gzip) {
			source.on('end', resolve)
			source.pipe(res)
			return
		}
		const compressor = zlib.createGzip()
		compressor.on('error', () => {
			if (!res.writableEnded) res.destroy()
			resolve()
		})
		compressor.on('end', resolve)
		source.pipe(compressor).pipe(res)
	})
}

function sendPlain(res, status, text) {
	if (res.writableEnded) return
	res.writeHead(status, {
		'Content-Type': 'text/plain; charset=utf-8',
		'Content-Length': Buffer.byteLength(text),
		'Cache-Control': 'no-cache',
		'X-Content-Type-Options': 'nosniff'
	})
	res.end(text)
}

function send404(res) {
	sendPlain(res, 404, 'Not Found')
}

/** 只读资源（/model-assets/）不接受写方法 */
function send405(res) {
	if (res.writableEnded) return
	const text = 'Method Not Allowed'
	res.writeHead(405, {
		'Content-Type': 'text/plain; charset=utf-8',
		'Content-Length': Buffer.byteLength(text),
		'Allow': 'GET, HEAD',
		'Cache-Control': 'no-cache',
		'X-Content-Type-Options': 'nosniff'
	})
	res.end(text)
}

function send416(res, size, contentType) {
	if (res.writableEnded) return
	res.writeHead(416, {
		'Content-Type': contentType || 'text/plain; charset=utf-8',
		'Content-Range': 'bytes */' + size,
		'Content-Length': 0,
		'Accept-Ranges': 'bytes',
		'Cache-Control': MEDIA_CACHE,
		'Access-Control-Allow-Origin': '*',
		'X-Content-Type-Options': 'nosniff'
	})
	res.end()
}

/* ==================== 知识库媒体 /media ==================== */

function isMediaRequest(req, pathname) {
	if (pathname.indexOf(MEDIA_PREFIX) !== 0) return false
	return req.method === 'GET' || req.method === 'HEAD'
}

/**
 * 把 prefix 后面的路径拆成 1–maxDepth 段（如 1-1.jpg、videos/1.mp4、species/3/v1/model.glb）。
 * 每段只允许安全字符，禁止 . / .. 与任何 ".." 子串。
 */
function parseSafeRelative(pathname, prefix, maxDepth) {
	let decoded
	try {
		decoded = decodeURIComponent(pathname.slice(prefix.length))
	} catch (error) {
		return null
	}
	if (!decoded) return null

	const parts = decoded.split('/')
	if (parts.length < 1 || parts.length > maxDepth) return null
	for (const part of parts) {
		if (!part || !MEDIA_NAME_RE.test(part) || part === '.' || part === '..') return null
		if (part.indexOf('..') >= 0) return null
	}
	return parts.join('/')
}

/** /media/ 后的相对路径：扁平图片 + videos/ 一层子目录 */
function parseMediaRelative(pathname) {
	return parseSafeRelative(pathname, MEDIA_PREFIX, MEDIA_MAX_DEPTH)
}

/** /model-assets/ 后的相对路径：species/<id>/<version>/<file> */
function parseModelAssetRelative(pathname) {
	return parseSafeRelative(pathname, MODEL_ASSET_PREFIX, MODEL_ASSET_MAX_DEPTH)
}

/** 解析 Range: bytes=start-end / bytes=start- / bytes=-suffix，返回 null 表示忽略。 */
function parseRangeHeader(header, size) {
	const match = /^bytes=(\d*)-(\d*)$/i.exec(String(header || '').trim())
	if (!match) return null
	const rawStart = match[1]
	const rawEnd = match[2]
	if (rawStart === '' && rawEnd === '') return null

	let start
	let end
	if (rawStart === '') {
		const suffix = Number(rawEnd)
		if (!Number.isInteger(suffix) || suffix <= 0) return { invalid: true }
		start = Math.max(0, size - suffix)
		end = size - 1
	} else {
		start = Number(rawStart)
		end = rawEnd === '' ? size - 1 : Number(rawEnd)
	}

	if (!Number.isInteger(start) || !Number.isInteger(end)) return { invalid: true }
	if (start < 0 || start >= size || start > end) return { invalid: true }
	if (end >= size) end = size - 1
	return { start: start, end: end }
}

/**
 * 托管 root 下一个已通过路径白名单校验的相对路径：resolve 后再做前缀校验兜底防穿越。
 * 统一给出 ETag/304 协商缓存、HEAD 与 Range 206（大二进制可边下边读/边播）。
 * cacheControl 默认按媒体资源长缓存，页面类资源需要传 no-cache，否则改版后 web-view 还是旧页。
 */
async function serveFromRoot(req, res, root, relative, cacheControl = MEDIA_CACHE) {
	const target = path.resolve(root, relative)
	if (!target.startsWith(root + path.sep)) {
		send404(res)
		return
	}

	const stat = await fs.promises.stat(target).catch(() => null)
	if (!stat || !stat.isFile()) {
		send404(res)
		return
	}

	const ext = path.extname(target).toLowerCase()
	const contentType = MIME_TYPES[ext] || 'application/octet-stream'
	const etag = weakEtag(stat)
	const common = {
		'Content-Type': contentType,
		'Accept-Ranges': 'bytes',
		'Cache-Control': cacheControl,
		'Access-Control-Allow-Origin': '*',
		'X-Content-Type-Options': 'nosniff',
		ETag: etag
	}

	// 协商缓存：内容没变直接 304，不传任何字节
	if (matchesEtag(req, etag)) {
		res.writeHead(304, {
			ETag: etag,
			'Cache-Control': cacheControl,
			'Access-Control-Allow-Origin': '*'
		})
		res.end()
		return
	}

	if (req.method === 'HEAD') {
		res.writeHead(200, Object.assign({ 'Content-Length': stat.size }, common))
		res.end()
		return
	}

	const range = parseRangeHeader(req.headers.range, stat.size)
	if (range && range.invalid) {
		send416(res, stat.size, contentType)
		return
	}

	if (range) {
		const length = range.end - range.start + 1
		res.writeHead(206, Object.assign({}, common, {
			'Content-Range': 'bytes ' + range.start + '-' + range.end + '/' + stat.size,
			'Content-Length': length
		}))
		await new Promise((resolve) => {
			const stream = fs.createReadStream(target, { start: range.start, end: range.end })
			stream.on('error', () => {
				if (!res.writableEnded) res.destroy()
				resolve()
			})
			stream.on('end', resolve)
			stream.pipe(res)
		})
		return
	}

	res.writeHead(200, Object.assign({ 'Content-Length': stat.size }, common))
	await new Promise((resolve) => {
		const stream = fs.createReadStream(target)
		stream.on('error', () => {
			if (!res.writableEnded) res.destroy()
			resolve()
		})
		stream.on('end', resolve)
		stream.pipe(res)
	})
}

/**
 * 托管 ${SEED_DIR}/media 下的图片与视频。
 * 允许 /media/<filename> 与 /media/videos/<filename>；文件名白名单 + resolve 后前缀校验防穿越。
 * 视频支持 HTTP 206 Partial Content（Range: bytes=start-end），供 <video> 拖动与边下边播。
 */
async function serveMedia(req, res, pathname) {
	const relative = parseMediaRelative(pathname)
	if (!relative) {
		send404(res)
		return
	}
	await serveFromRoot(req, res, path.join(config.SEED_DIR, 'media'), relative)
}

/* ==================== 物种三维模型资源 /model-assets ==================== */

/**
 * 托管 ${MODEL_ASSET_DIR} 下的物种三维模型样片（glb / 预览图 / metadata）与独立查看器页
 * （viewer/viewer.html + viewer/vendor/*）。只读、公开、不需要登录：同一份资源既要给 H5 页面取，
 * 也要给真机 App 的 web-view 打开、给 App 下载。
 * 查看器页是 HTML，不走长缓存：改版后 web-view 必须能立刻拿到新页，否则用户卡在旧版本。
 */
async function serveModelAsset(req, res, pathname) {
	const relative = parseModelAssetRelative(pathname)
	if (!relative) {
		send404(res)
		return
	}
	const cacheControl = path.extname(relative).toLowerCase() === '.html' ? 'no-cache' : MEDIA_CACHE
	await serveFromRoot(req, res, config.MODEL_ASSET_DIR, relative, cacheControl)
}

/* ==================== H5 构建产物 ==================== */

function shouldHandle(req) {
	if (!config.PUBLIC_DIR) return false
	if (req.method !== 'GET' && req.method !== 'HEAD') return false
	const pathname = String(req.url || '/').split('?')[0]
	return !(pathname === '/api' || pathname.indexOf('/api/') === 0)
}

/** 带 hash 的构建产物长缓存，index.html 不缓存，其余按天缓存。 */
function cacheControlFor(relative, ext) {
	if (ext === '.html') return 'no-cache'
	if (relative.indexOf('assets/') === 0) return 'public, max-age=31536000, immutable'
	return 'public, max-age=86400'
}

async function serve(req, res) {
	const pathname = String(req.url || '/').split('?')[0]
	let decoded
	try {
		decoded = decodeURIComponent(pathname)
	} catch (error) {
		send404(res)
		return
	}

	const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '')
	const root = config.PUBLIC_DIR.endsWith(path.sep) ? config.PUBLIC_DIR : config.PUBLIC_DIR + path.sep
	let target = path.resolve(config.PUBLIC_DIR, relative)
	// 解析后必须仍在 PUBLIC_DIR 内，挡掉 ../ 与绝对路径穿越。
	if (target !== config.PUBLIC_DIR && !target.startsWith(root)) {
		send404(res)
		return
	}

	let stat = await fs.promises.stat(target).catch(() => null)
	if (stat && stat.isDirectory()) {
		target = path.join(target, 'index.html')
		stat = await fs.promises.stat(target).catch(() => null)
	}
	if (!stat || !stat.isFile()) {
		// SPA History 路由兜底：无扩展名的前端路径刷新时回退 index.html；
		// 带扩展名的缺失资源（/assets/x.js）仍然 404，避免掩盖真实静态资源错误。
		const canFallback =
			(req.method === 'GET' || req.method === 'HEAD') &&
			decoded !== '/api' &&
			decoded.indexOf('/api/') !== 0 &&
			decoded.indexOf('/media/') !== 0 &&
			!path.extname(decoded)

		if (!canFallback) {
			send404(res)
			return
		}
		target = path.join(config.PUBLIC_DIR, 'index.html')
		stat = await fs.promises.stat(target).catch(() => null)
		if (!stat || !stat.isFile()) {
			send404(res)
			return
		}
	}

	const ext = path.extname(target).toLowerCase()
	const etag = weakEtag(stat)
	const cacheControl = cacheControlFor(relative, ext)
	const compressible = COMPRESSIBLE_EXTS.has(ext) && stat.size > GZIP_MIN_SIZE
	const useGzip = compressible && acceptsGzip(req) && !req.headers.range

	// ETag / If-None-Match → 304，浏览器与 CDN 可直接复用本地缓存
	if (matchesEtag(req, etag)) {
		const headers = {
			ETag: etag,
			'Cache-Control': cacheControl,
			'X-Content-Type-Options': 'nosniff'
		}
		if (compressible) headers.Vary = 'Accept-Encoding'
		res.writeHead(304, headers)
		res.end()
		return
	}

	const headers = {
		'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
		'Cache-Control': cacheControl,
		ETag: etag,
		'X-Content-Type-Options': 'nosniff'
	}
	if (compressible) headers.Vary = 'Accept-Encoding'
	if (useGzip) {
		headers['Content-Encoding'] = 'gzip'
	} else {
		headers['Content-Length'] = stat.size
	}

	res.writeHead(200, headers)
	if (req.method === 'HEAD') {
		res.end()
		return
	}

	await pipeFile(target, res, useGzip)
}

/**
 * 独立管理后台静态页：托管新版 Vue 3 构建产物（apps/admin/dist 或 server/admin-dist），
 * 严格 resolve 前缀校验，绝不越界读取。
 */
function resolveAdminRoot() {
	const candidates = [
		path.resolve(config.ROOT, '..', 'admin', 'dist'),
		path.join(config.ROOT, 'admin-dist')
	]
	for (const dir of candidates) {
		if (fs.existsSync(path.join(dir, 'index.html'))) return dir
	}
	return candidates[0]
}

function isAdminRequest(req, pathname) {
	if (req.method !== 'GET' && req.method !== 'HEAD') return false
	return pathname === '/admin' || pathname.indexOf('/admin/') === 0
}

async function serveAdmin(req, res, pathname) {
	let decoded
	try {
		decoded = decodeURIComponent(pathname)
	} catch (error) {
		send404(res)
		return
	}

	const adminRoot = resolveAdminRoot()
	let relative = decoded.slice('/admin'.length).replace(/^\/+/, '')
	if (!relative || relative.endsWith('/')) relative += 'index.html'

	const target = path.resolve(adminRoot, relative)
	const rootPrefix = adminRoot + path.sep
	if (target !== adminRoot && !target.startsWith(rootPrefix)) {
		send404(res)
		return
	}

	const stat = await fs.promises.stat(target).catch(() => null)
	if (!stat || !stat.isFile()) {
		send404(res)
		return
	}

	const ext = path.extname(target).toLowerCase()
	const etag = weakEtag(stat)
	const isHashedAsset = relative.indexOf('assets/') === 0
	const cacheControl = isHashedAsset
		? 'public, max-age=31536000, immutable'
		: ((ext === '.html' || ext === '.js' || ext === '.css') ? 'no-cache' : 'public, max-age=3600')
	if (matchesEtag(req, etag)) {
		res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl })
		res.end()
		return
	}

	const compressible = COMPRESSIBLE_EXTS.has(ext) && stat.size > GZIP_MIN_SIZE
	const useGzip = compressible && acceptsGzip(req) && !req.headers.range
	const headers = {
		'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
		'Cache-Control': cacheControl,
		ETag: etag,
		'X-Content-Type-Options': 'nosniff',
		'X-Frame-Options': 'DENY',
		'Referrer-Policy': 'strict-origin-when-cross-origin'
	}
	if (compressible) headers.Vary = 'Accept-Encoding'
	if (useGzip) headers['Content-Encoding'] = 'gzip'
	else headers['Content-Length'] = stat.size

	res.writeHead(200, headers)
	if (req.method === 'HEAD') {
		res.end()
		return
	}
	await pipeFile(target, res, useGzip)
}

/**
 * 静态托管入口：返回 true 表示请求已被本模块接管（含 404），
 * false 表示不归它管，交给接口路由。
 */
function handle(req, res) {
	const pathname = String(req.url || '/').split('?')[0]

	// /model-assets/ 是物种三维模型等只读公开资源，与 PUBLIC_DIR 无关，永远优先处理
	if (pathname.indexOf(MODEL_ASSET_PREFIX) === 0) {
		if (req.method !== 'GET' && req.method !== 'HEAD') {
			send405(res)
			return true
		}
		serveModelAsset(req, res, pathname).catch((error) => {
			console.error('[static]', error)
			if (!res.writableEnded) sendPlain(res, 500, 'Internal Server Error')
		})
		return true
	}

	// /media/ 与 PUBLIC_DIR 无关，永远优先处理
	if (isMediaRequest(req, pathname)) {
		serveMedia(req, res, pathname).catch((error) => {
			console.error('[static]', error)
			if (!res.writableEnded) sendPlain(res, 500, 'Internal Server Error')
		})
		return true
	}

	// 独立管理后台静态页与 PUBLIC_DIR 无关
	if (isAdminRequest(req, pathname)) {
		serveAdmin(req, res, pathname).catch((error) => {
			console.error('[static]', error)
			if (!res.writableEnded) sendPlain(res, 500, 'Internal Server Error')
		})
		return true
	}

	if (!shouldHandle(req)) return false
	serve(req, res).catch((error) => {
		console.error('[static]', error)
		if (!res.writableEnded) sendPlain(res, 500, 'Internal Server Error')
	})
	return true
}

module.exports = { handle }
