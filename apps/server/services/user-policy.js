const { isProxy } = require('node:util/types')

const INPUT_KEYS = ['status', 'merged', 'bannedUntil', 'now', 'defaults', 'group', 'personal']
const FEATURES = ['chat', 'identify', 'checkin', 'feedback']
const POLICY_KEYS = [...FEATURES, 'chatDaily', 'identifyDaily']

function isNonNegativeInteger(value) {
	return Number.isSafeInteger(value) && value >= 0
}

// 只接受自有数据字段。按白名单复制到无原型对象，缺项不会从原型链取得权限。
function readRecord(input, keys, name) {
	if (input === null || typeof input !== 'object' || isProxy(input) || Array.isArray(input)) {
		throw new TypeError(`${name} 必须是普通对象`)
	}
	const prototype = Object.getPrototypeOf(input)
	if (prototype !== Object.prototype && prototype !== null) {
		throw new TypeError(`${name} 不允许自定义原型`)
	}
	const record = Object.create(null)
	for (const key of Reflect.ownKeys(input)) {
		const field = Object.getOwnPropertyDescriptor(input, key)
		if (!keys.includes(key) || !Object.hasOwn(field, 'value')) {
			throw new TypeError(`${name} 包含未知字段或访问器`)
		}
		record[key] = field.value
	}
	return record
}

function readPolicy(input, name) {
	const policy = readRecord(input, POLICY_KEYS, name)
	for (const [key, value] of Object.entries(policy)) {
		if (value === null) continue
		const valid = FEATURES.includes(key) ? typeof value === 'boolean' : isNonNegativeInteger(value)
		if (!valid) throw new TypeError(`${name}.${key} 的策略值无效`)
	}
	return policy
}

function accountStateOf({ status, merged, bannedUntil, now }) {
	if (status !== 0 && status !== 1) throw new TypeError('status 必须是整数 0 或 1')
	if (typeof merged !== 'boolean') throw new TypeError('merged 必须是布尔值')
	if (!isNonNegativeInteger(now)) throw new TypeError('now 必须是非负整数毫秒时间戳')
	if (bannedUntil !== null && !isNonNegativeInteger(bannedUntil)) {
		throw new TypeError('bannedUntil 必须是非负整数毫秒时间戳或 null')
	}
	if (merged) return 'merged'
	if (bannedUntil !== null && bannedUntil > now) return 'banned'
	return status === 0 ? 'disabled' : 'active'
}

/**
 * 仅解析服务端提供的普通用户策略。标签不参与授权，封禁到期后恢复原启停状态。
 * 四项能力均指发起业务写操作。日额度为上限，实际使用前还需校验开关并核算用量。
 * 结果只作账号状态预判。停用保留本人验密注销，封禁或合并期间预判拒绝。
 * 本人注销仍须由调用方核验当前会话、账号归属和密码。
 */
function resolveUserPolicy(input) {
	const data = readRecord(input, INPUT_KEYS, 'input')
	const accountState = accountStateOf(data)
	const canRead = accountState === 'active' || accountState === 'disabled'
	const canWrite = accountState === 'active'
	const layers = [
		['personal', readPolicy(data.personal ?? {}, 'personal')],
		['group', readPolicy(data.group ?? {}, 'group')],
		['defaults', readPolicy(data.defaults, 'defaults')]
	]

	const effective = {}
	for (const key of POLICY_KEYS) {
		// 逐项继承，明确的 false 和 0 不能被低优先级配置覆盖。
		const match = layers.find(([, policy]) => policy[key] !== null && policy[key] !== undefined)
		if (!match) throw new TypeError(`未配置 ${key} 的有效值`)
		const [source, policy] = match
		effective[key] = canWrite
			? { value: policy[key], source }
			: { value: FEATURES.includes(key) ? false : 0, source: 'security' }
	}
	return {
		accountState,
		canLogin: canRead,
		canRead,
		canWrite,
		canSelfDeleteWithPassword: canRead,
		effective
	}
}

module.exports = { resolveUserPolicy }
