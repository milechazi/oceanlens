const dns = require('node:dns').promises
const net = require('node:net')
const http = require('node:http')
const https = require('node:https')

const restricted = new net.BlockList()
for (const subnet of [
	'0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
	'172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
	'198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
	'2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20'
]) {
	const [address, bits] = subnet.split('/')
	restricted.addSubnet(address, Number(bits), net.isIPv6(address) ? 'ipv6' : 'ipv4')
}

// 只接受全球单播前缀，排除映射、兼容、NAT64、链路本地等 IPv6 地址。
const globalV6 = new net.BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')

function isPrivateIp(raw) {
	const ip = String(raw || '').replace(/^\[|\]$/g, '')
	if (net.isIPv4(ip)) return restricted.check(ip)
	return !net.isIPv6(ip) || ip.includes('%') || !globalV6.check(ip, 'ipv6') || restricted.check(ip, 'ipv6')
}

class PublicUrlError extends Error {}

function publicUrl(raw, webOnly = true, base) {
	let url
	try {
		url = new URL(raw, base)
	} catch {
		throw new PublicUrlError('URL 格式非法')
	}
	if (url.protocol !== 'https:' && (webOnly || url.protocol !== 'http:')) {
		throw new PublicUrlError(webOnly ? '仅允许访问 HTTPS 外部链接' : '自定义接口地址只支持 http/https')
	}
	if (url.username || url.password) throw new PublicUrlError('不允许携带内嵌凭据的 URL')
	if (webOnly && url.port) throw new PublicUrlError('仅允许访问标准 HTTPS 443 端口')
	if (webOnly && url.href.length > 1024) throw new PublicUrlError('URL 超出长度限制')
	const host = url.hostname.replace(/\.+$/, '')
	if (!host || /(^|\.)(localhost|local|internal|home\.arpa)$/.test(host)) {
		throw new PublicUrlError('禁止访问本地或内网域名')
	}
	url.hostname = host
	const domain = url.hostname.replace(/^\[|\]$/g, '')
	if (net.isIP(domain) && isPrivateIp(domain)) {
		throw new PublicUrlError('禁止访问内网、环回或保留 IP 地址')
	}
	return { url, domain }
}

async function resolvePublic(domain, lookup = dns.lookup) {
	if (net.isIP(domain)) return domain
	let records
	try {
		records = await lookup(domain, { all: true })
	} catch {
		throw new PublicUrlError('目标域名 DNS 解析失败')
	}
	if (!Array.isArray(records) || !records.length || records.some(record =>
		!record || !net.isIP(record.address) || isPrivateIp(record.address))) {
		throw new PublicUrlError('目标域名解析至受限地址，已拦截（SSRF 防护）')
	}
	return records.find(record => net.isIPv4(record.address))?.address || records[0].address
}

// Node 内置 fetch 在 dispatch 时才发起连接。直接传入已审查的数字地址，
// 禁止复用其他请求的连接，原域名仅用于 Host、TLS SNI 和证书验证。
function pinnedDispatcher({ url, domain }, options, lookup) {
	return {
		dispatch(_, handler) {
			let request
			let aborted = false
			handler.onConnect(() => {
				aborted = true
				request?.destroy()
			})
			resolvePublic(domain, lookup).then(address => {
				if (aborted || options.signal?.aborted) return
				const transport = url.protocol === 'https:' ? https : http
				request = transport.request({
					hostname: address,
					servername: net.isIP(domain) ? '' : domain,
					port: url.port || undefined,
					path: url.pathname + url.search,
					method: options.method,
					headers: { ...options.headers, Host: url.host, 'Accept-Encoding': 'identity' },
					agent: false,
					signal: options.signal
				}, response => {
					const resume = () => response.resume()
					response.on('error', error => handler.onError(error))
					const ready = handler.onHeaders(response.statusCode, response.rawHeaders, resume, response.statusMessage)
					response.on('data', chunk => {
						if (!handler.onData(chunk)) response.pause()
					})
					if (!ready) response.pause()
					response.on('end', () => handler.onComplete(response.rawTrailers))
				})
				request.on('error', error => handler.onError(error))
				request.end(options.body)
			}).catch(error => handler.onError(error))
			return true
		}
	}
}

async function publicRequest(raw, options, { webOnly = true, lookup, allowCrossOrigin = false } = {}) {
	let target = publicUrl(raw, webOnly)
	for (let hop = 0; ; hop++) {
		options.signal?.throwIfAborted()
		const response = await fetch(target.url.href, {
			...options,
			redirect: 'manual',
			dispatcher: pinnedDispatcher(target, options, lookup)
		})
		if (![301, 302, 303, 307, 308].includes(response.status)) return { response, target }
		await response.body?.cancel()
		const location = response.headers.get('location')
		if (!location || hop >= 2) throw new PublicUrlError('外部重定向无效或次数过多')
		const next = publicUrl(location, webOnly, target.url)
		if (!allowCrossOrigin && next.url.origin !== target.url.origin) {
			throw new PublicUrlError('禁止跨源转发上游请求')
		}
		if (options.method === 'POST' && [301, 302, 303].includes(response.status)) {
			const headers = { ...options.headers }
			delete headers['Content-Type']
			options = { ...options, method: 'GET', headers, body: undefined }
		}
		target = next
	}
}

module.exports = { isPrivateIp, publicUrl, resolvePublic, publicRequest, PublicUrlError }
