const crypto = require('node:crypto')
const { isIP, SocketAddress } = require('node:net')
const zlib = require('node:zlib')
const config = require('../config')
const { CODES, HttpError } = require('./errors')

const BODY_LIMIT = 64 * 1024
const GZIP_MIN_BYTES = 1024
const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/

const SECURITY_HEADERS = Object.freeze({
	'X-Content-Type-Options': 'nosniff',
	'X-Frame-Options': 'DENY',
	'Referrer-Policy': 'strict-origin-when-cross-origin'
})

/**
 * 统一日志脱敏：遮蔽 Authorization / Bearer / sk-* 与常见敏感字段键值，并剥离换行防日志注入。
 */
function redactLogText(value) {
	return String(value === undefined || value === null ? '' : value)
		.replace(/[\r\n]+/g, ' ')
		.replace(/(Authorization\s*:\s*)(?:Bearer\s+)?[^\s,;]+/gi, '$1***')
		.replace(/\bBearer\s+[A-Za-z0-9._:-]+/gi, 'Bearer ***')
		.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, 'sk-***')
		.replace(
			/("?(?:password|passwd|currentPassword|newPassword|oldPassword|api_?key|apikey|access_token|refresh_token|secret|token|authorization)"?\s*[:=]\s*)"?([^"&,\s}]+)"?/gi,
			'$1***'
		)
		.trim()
}

function logInfo(message) {
	process.stdout.write(redactLogText(message) + '\n')
}

function logError(message, error) {
	const prefix = redactLogText(message)
	if (!error) {
		process.stderr.write(prefix + '\n')
		return
	}
	const errMsg = redactLogText((error && error.message) || error)
	process.stderr.write(`${prefix} ${errMsg}\n`)
	if (error && error.stack && config.APP_ENV !== 'production') {
		const stackLines = String(error.stack).split(/\r?\n/).slice(1, 5).map(redactLogText).join(' | ')
		if (stackLines) process.stderr.write(`${prefix} stack: ${stackLines}\n`)
	}
}

function acceptsGzip(res) {
	const req = res.req
	if (!req) return false
	return /\bgzip\b/i.test(String(req.headers['accept-encoding'] || ''))
}

function appendVary(res, value) {
	const current = String(res.getHeader('Vary') || '')
	const parts = current.split(',').map((item) => item.trim()).filter(Boolean)
	if (!parts.some((item) => item.toLowerCase() === value.toLowerCase())) parts.push(value)
	res.setHeader('Vary', parts.join(', '))
}

/**
 * 生成或透传 X-Request-Id，并为所有 HTTP 响应预设安全响应头三件套。
 */
function attachRequestContext(req, res) {
	const incoming = String((req && req.headers && req.headers['x-request-id']) || '').trim()
	const requestId = REQUEST_ID_RE.test(incoming) ? incoming : crypto.randomUUID()
	req.requestId = requestId
	res.requestId = requestId
	res.setHeader('X-Request-Id', requestId)
	for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
		res.setHeader(key, value)
	}
	return requestId
}

function logAccess(req, res, startedAt) {
	const reqId = (req && req.requestId) || '-'
	const rawUrl = String((req && req.url) || '/')
	const qIndex = rawUrl.indexOf('?')
	const pathname = qIndex >= 0 ? rawUrl.slice(0, qIndex) : rawUrl
	const elapsed = Math.max(0, Date.now() - (Number(startedAt) || Date.now()))
	logInfo(`[http] reqId=${reqId} ${req.method} ${pathname} ${res.statusCode} ${elapsed}ms`)
}

function applyCors(req, res) {
	const origin = req.headers.origin
	if (origin && config.CORS_ORIGINS.includes(origin)) {
		res.setHeader('Access-Control-Allow-Origin', origin)
		appendVary(res, 'Origin')
	}
	res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Device-Id, X-Request-Id, If-None-Match')
	res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS')
	res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, Content-Disposition, ETag')
	res.setHeader('Access-Control-Max-Age', '86400')
}

function sendJSON(res, status, payload) {
	if (res.writableEnded) return
	const raw = JSON.stringify(payload)
	let body = Buffer.from(raw, 'utf8')
	const headers = {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		'X-Content-Type-Options': SECURITY_HEADERS['X-Content-Type-Options'],
		'X-Frame-Options': SECURITY_HEADERS['X-Frame-Options'],
		'Referrer-Policy': SECURITY_HEADERS['Referrer-Policy']
	}
	const reqId = res.requestId || res.getHeader('X-Request-Id')
	if (reqId) headers['X-Request-Id'] = String(reqId)

	// JSON 大于 1KB 且客户端支持时启用 gzip，减少移动网络传输体积
	if (body.length > GZIP_MIN_BYTES && acceptsGzip(res)) {
		body = zlib.gzipSync(body)
		headers['Content-Encoding'] = 'gzip'
		appendVary(res, 'Accept-Encoding')
	}
	headers['Content-Length'] = body.length

	res.writeHead(status, headers)
	res.end(body)
}

function matchesIfNoneMatch(req, etag) {
	const raw = String((req && req.headers && req.headers['if-none-match']) || '').trim()
	if (!raw || !etag) return false
	return raw.split(',').some((item) => {
		const token = item.trim()
		return token === '*' || token === etag || token.replace(/^W\//, '') === etag.replace(/^W\//, '')
	})
}

function sendOk(res, data) {
	sendJSON(res, 200, {
		code: CODES.OK,
		message: 'ok',
		data: data === undefined ? null : data
	})
}

/**
 * 面向公开只读目录接口（首页/瀑布流/群系）的条件缓存出口：
 * - 返回弱 ETag 与短周期 Cache-Control，客户端带 If-None-Match 命中时直返 304 零响应体；
 * - 完整保留 X-Request-Id 与安全响应头三件套，不改动私密/鉴权接口的 no-store 策略。
 */
function sendOkCached(req, res, dataOrFactory, options = {}) {
	if (res.writableEnded) return
	const cacheControl = options.cacheControl || 'public, max-age=30, must-revalidate'
	const reqId = res.requestId || res.getHeader('X-Request-Id')
	let etag = options.etag || ''

	if (etag && matchesIfNoneMatch(req, etag)) {
		const headers = {
			ETag: etag,
			'Cache-Control': cacheControl,
			'X-Content-Type-Options': SECURITY_HEADERS['X-Content-Type-Options'],
			'X-Frame-Options': SECURITY_HEADERS['X-Frame-Options'],
			'Referrer-Policy': SECURITY_HEADERS['Referrer-Policy']
		}
		if (reqId) headers['X-Request-Id'] = String(reqId)
		appendVary(res, 'Accept-Encoding')
		res.writeHead(304, headers)
		res.end()
		return
	}

	const data = typeof dataOrFactory === 'function' ? dataOrFactory() : dataOrFactory
	const raw = JSON.stringify({
		code: CODES.OK,
		message: 'ok',
		data: data === undefined ? null : data
	})
	if (!etag) {
		etag = 'W/"' + crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16) + '"'
		if (matchesIfNoneMatch(req, etag)) {
			const headers = {
				ETag: etag,
				'Cache-Control': cacheControl,
				'X-Content-Type-Options': SECURITY_HEADERS['X-Content-Type-Options'],
				'X-Frame-Options': SECURITY_HEADERS['X-Frame-Options'],
				'Referrer-Policy': SECURITY_HEADERS['Referrer-Policy']
			}
			if (reqId) headers['X-Request-Id'] = String(reqId)
			appendVary(res, 'Accept-Encoding')
			res.writeHead(304, headers)
			res.end()
			return
		}
	}

	let body = Buffer.from(raw, 'utf8')
	const headers = {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': cacheControl,
		ETag: etag,
		'X-Content-Type-Options': SECURITY_HEADERS['X-Content-Type-Options'],
		'X-Frame-Options': SECURITY_HEADERS['X-Frame-Options'],
		'Referrer-Policy': SECURITY_HEADERS['Referrer-Policy']
	}
	if (reqId) headers['X-Request-Id'] = String(reqId)
	if (body.length > GZIP_MIN_BYTES && acceptsGzip(res)) {
		body = zlib.gzipSync(body)
		headers['Content-Encoding'] = 'gzip'
		appendVary(res, 'Accept-Encoding')
	}
	headers['Content-Length'] = body.length
	res.writeHead(200, headers)
	res.end(body)
}

function sendError(res, error) {
	if (res.writableEnded) return
	const known = error instanceof HttpError
	if (!known) {
		const reqId = res.requestId || '-'
		logError(`[server] reqId=${reqId}`, error)
	}
	const status = known ? error.status : 500
	const code = known ? error.code : CODES.SERVER
	const message = known ? error.message : '服务开小差了，请稍后再试'
	const payload = {
		code,
		message,
		data: known && error.data !== undefined ? error.data : null
	}
	if (known && Array.isArray(error.errors) && error.errors.length) {
		payload.errors = error.errors
	}
	sendJSON(res, status, payload)
}

function sendOptions(req, res) {
	res.writeHead(204)
	res.end()
}

const LOCAL_PROXIES = new Set(['127.0.0.1', '::1'])

// 统一 IPv6 等价写法和 IPv4 映射地址，避免同一来源分散到多个限流桶。
function normalizeIp(address) {
	if (!address || address.includes('%')) return ''
	const family = isIP(address)
	if (family === 4) return address
	if (family !== 6) return ''
	const ip = new SocketAddress({ address, family: 'ipv6' }).address
	return ip.replace(/^::ffff:(?=\d+\.)/, '')
}

// TRUST_PROXY 开启时仅信任本机反代。每个代理必须覆盖 XFF 或在右侧追加实际对端。
function clientIp(req) {
	const peer = normalizeIp(req.socket.remoteAddress)
	if (!config.TRUST_PROXY || !LOCAL_PROXIES.has(peer)) return peer

	const forwarded = req.headers['x-forwarded-for']
	if (typeof forwarded !== 'string') return peer
	const hops = forwarded.split(',')
	for (let i = hops.length - 1; i >= 0; i--) {
		const ip = normalizeIp(hops[i].trim())
		if (!ip) return peer
		if (!LOCAL_PROXIES.has(ip)) return ip
	}
	return peer
}

/**
 * 把 Node fetch 的网络错误翻译成好读的原因，供上游 1011 的错误消息使用。
 */
function describeNetworkError(error) {
	const cause = error && error.cause
	const code = String((cause && (cause.code || cause.errno)) || '')
	if (code === 'ECONNREFUSED') return '连接被拒绝'
	if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '域名解析失败'
	if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT') return '连接超时'
	if (code === 'ECONNRESET') return '连接被重置'
	if (code) return code
	const causeMessage = String((cause && cause.message) || '')
	if (/bad port/i.test(causeMessage)) return '端口被禁用'
	if (causeMessage) return causeMessage
	return String((error && error.message) || '网络异常')
}

function readBody(req, limit = BODY_LIMIT) {
	return new Promise((resolve, reject) => {
		const declared = Number(req.headers['content-length'] || 0)
		if (declared > limit) {
			reject(new HttpError(CODES.PARAM, '请求体过大', 413))
			return
		}

		let size = 0
		let done = false
		const chunks = []

		req.on('data', (chunk) => {
			if (done) return
			size += chunk.length
			if (size > limit) {
				done = true
				reject(new HttpError(CODES.PARAM, '请求体过大', 413))
				req.destroy()
				return
			}
			chunks.push(chunk)
		})
		req.on('end', () => {
			if (done) return
			const raw = Buffer.concat(chunks).toString('utf8').trim()
			if (!raw) {
				resolve({})
				return
			}
			try {
				const parsed = JSON.parse(raw)
				if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
					reject(new HttpError(CODES.PARAM, '请求体必须是 JSON 对象', 400))
					return
				}
				resolve(parsed)
			} catch (e) {
				reject(new HttpError(CODES.PARAM, '请求体不是合法 JSON', 400))
			}
		})
		req.on('error', (e) => {
			if (!done) reject(e)
		})
	})
}

module.exports = {
	applyCors,
	attachRequestContext,
	sendJSON,
	sendOk,
	sendOkCached,
	sendError,
	sendOptions,
	clientIp,
	describeNetworkError,
	readBody,
	acceptsGzip,
	appendVary,
	redactLogText,
	logInfo,
	logError,
	logAccess
}
