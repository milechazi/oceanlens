const { test } = require('node:test')
const assert = require('node:assert/strict')
const { Readable } = require('node:stream')
const { randomBytes } = require('node:crypto')

process.env.AUTH_SECRET = randomBytes(32).toString('hex')
process.env.DATA_DIR = __dirname
process.env.DB_PATH = ':memory:'
process.env.TRUST_PROXY = '1'

const config = require('../config')
const { clientIp } = require('../core/http')
const { CODES } = require('../core/errors')
const db = require('../core/db')
const auth = require('../routes/auth')
const admin = require('../routes/admin')

function request(remoteAddress, forwarded) {
	return { socket: { remoteAddress }, headers: { 'x-forwarded-for': forwarded } }
}

test('关闭代理信任时只取直连地址', (t) => {
	const original = config.TRUST_PROXY
	t.after(() => { config.TRUST_PROXY = original })
	config.TRUST_PROXY = false
	assert.equal(clientIp(request('::ffff:127.0.0.1', '192.0.2.1')), '127.0.0.1')
})

test('开启代理信任也忽略非受信直连方提供的单段转发头', () => {
	for (const peer of ['198.51.100.20', '10.0.0.1', '2001:db8::5']) {
		assert.equal(clientIp(request(peer, '192.0.2.1')), peer)
	}
})

test('逐跳越过本机代理，在首个非受信地址停止并统一 IP 写法', () => {
	assert.equal(clientIp(request('::1', '192.0.2.1, 198.51.100.2, 127.0.0.1')), '198.51.100.2')
	assert.equal(clientIp(request('::ffff:127.0.0.1', '0:0:0:0:0:FFFF:C000:201')), '192.0.2.1')
	assert.equal(clientIp(request('127.0.0.1', '2001:0DB8:0:0::5')), '2001:db8::5')
})

test('转发链缺失或遇到无效跳点时回退到直连地址', () => {
	for (const header of [undefined, '192.0.2.1, ', '192.0.2.1, unknown, ::1', 'fe80::1%eth0']) {
		assert.equal(clientIp(request('127.0.0.1', header)), '127.0.0.1')
	}
})

for (const [name, login, lookup] of [
	['用户', auth.login, 'findByUsername'],
	['管理员', admin.login, 'findAdminByUsername']
]) {
	test(name + '登录的限流计数不会因伪造转发前缀而分散', async (t) => {
		t.mock.method(db, lookup, () => null)
		const body = JSON.stringify({ username: 'proxy_test', password: randomBytes(8).toString('hex') })
		for (let attempt = 1; attempt <= 6; attempt++) {
			const req = Readable.from([Buffer.from(body)])
			Object.assign(req, request('127.0.0.1', '192.0.2.' + attempt + ', 198.51.100.9'))
			const expected = attempt <= 5 ? { code: CODES.BAD_CREDENTIALS } : { status: 429, code: CODES.RATE_LIMIT }
			await assert.rejects(login(req), expected)
		}
	})
}
