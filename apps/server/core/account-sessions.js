const db = require('./db')
const rate = require('./rate-limit')
const { CODES, HttpError } = require('./errors')

const sessions = new Map()

// 异步等待后再次核对版本，避免旧请求写入同 ID 重建的演示账号。
function assertCurrentAccount(user) {
	if (!user) return
	const current = db.findById(user.id)
	if (!current || current.account_state === 'merged' || Number(current.token_version) !== Number(user.token_version)) {
		throw new HttpError(CODES.UNAUTHORIZED, '登录已过期，请重新登录', 401)
	}
	if (Number(current.status ?? 1) !== 1) {
		throw new HttpError(403, '账号已被停用，当前仅支持浏览', 403)
	}
}

function trackAccountSession(userId, cancel) {
	const active = sessions.get(userId) || new Set()
	active.add(cancel)
	sessions.set(userId, active)
	return () => {
		active.delete(cancel)
		if (!active.size && sessions.get(userId) === active) sessions.delete(userId)
	}
}

// 仅在注销事务提交后调用。旧连接的清理回调可能晚于新会话注册。
// 会话撤销不负责清除账号限流桶：demo 账号注销后会按同 id 重建，
// 在这里清桶等于把 pwd / del-account / feedback / ai-chat 等额度一并归零。
function revokeAccountSessions(userId) {
	const active = sessions.get(userId)
	if (!active) return
	sessions.delete(userId)
	for (const cancel of [...active]) {
		try {
			cancel()
		} catch {
			// 事务已经提交，单个失效连接不能阻止其余会话撤销。
			require('./http').logError('[account] 会话中止回调失败')
		}
	}
}

// 只有账号真正被删除（id 不再复用）时才清理限流桶，仅供注销路由在非 demo 分支调用。
function clearAccountRateLimits(userId) {
	rate.resetAccount(userId)
}

module.exports = { assertCurrentAccount, trackAccountSession, revokeAccountSessions, clearAccountRateLimits }
