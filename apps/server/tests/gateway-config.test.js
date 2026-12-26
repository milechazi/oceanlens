const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const dns = require('node:dns').promises

function loadWarnings(t, addresses) {
	const previous = process.env
	const configPath = require.resolve('../config')
	const cached = require.cache[configPath]
	// 隔离本机配置和签名密钥，禁止读取真实环境文件或发起解析。
	t.mock.method(process, 'loadEnvFile', () => {})
	const lookup = t.mock.method(dns, 'lookup', () => assert.fail('配置加载不得解析域名'))
	try {
		process.env = { DATA_DIR: __dirname, AUTH_SECRET: randomUUID(), ...addresses }
		delete require.cache[configPath]
		const { gatewayWarnings } = require('../config')
		assert.equal(lookup.mock.callCount(), 0)
		return gatewayWarnings
	} finally {
		process.env = previous
		if (cached) require.cache[configPath] = cached
		else delete require.cache[configPath]
	}
}

test('主备地址分别告警，提示不含内嵌凭据、主机、路径或查询参数', t => {
	const marker = randomUUID()
	const warnings = loadWarnings(t, {
		LLM_BASE_URL: `https://user:${marker}@gateway.example/v1`,
		LLM_FALLBACK_BASE_URL: `http://192.168.1.2/${marker}?token=${marker}`
	})
	assert.equal(warnings.length, 2)
	assert.match(warnings[0], /^\[config\] LLM_BASE_URL /)
	assert.match(warnings[1], /^\[config\] LLM_FALLBACK_BASE_URL /)
	assert.ok(!warnings.join('').includes(marker))
	assert.doesNotMatch(warnings.join(''), /user|gateway\.example|192\.168|token/)
})

test('本地域名被标记，未启用的备用网关无告警', t => {
	const warnings = loadWarnings(t, { LLM_BASE_URL: 'http://localhost:8080/v1' })
	assert.equal(warnings.length, 1)
	assert.match(warnings[0], /LLM_BASE_URL/)
})

test('主备公网形式的域名只做离线校验，允许非标准端口', t => {
	assert.deepEqual(loadWarnings(t, {
		LLM_BASE_URL: 'https://primary.example/v1',
		LLM_FALLBACK_BASE_URL: 'https://backup.example:8443/v1'
	}), [])
})
