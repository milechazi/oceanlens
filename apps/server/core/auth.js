const { verifyToken } = require('./token')
const { HttpError, CODES } = require('./errors')
const db = require('./db')

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function getBearer(req) {
	const header = String((req && req.headers && req.headers.authorization) || '')
	const match = header.match(/^Bearer\s+(.+)$/i)
	return match ? match[1].trim() : ''
}

function isValidUuidV4(value) {
	return UUID_V4_RE.test(String(value || '').trim())
}

function getDeviceId(req) {
	const raw = String((req && req.headers && req.headers['x-device-id']) || '').trim()
	return raw
}

/**
 * 校验普通用户 Bearer token + 数据库里的 token_version。
 * 退出登录 / 改密码后 version++，旧 token 立即失效。
 * 注意：允许 status === 0 的已停用用户通过认证，以便只读接口返回 200（写接口由 requireActiveUser 拦 403）。
 */
function requireUser(req, { trackDevice = true } = {}) {
	const token = getBearer(req)
	if (!token) {
		throw new HttpError(CODES.UNAUTHORIZED, '请先登录', 401)
	}

	const payload = verifyToken(token)
	if (String(payload.uid || '').indexOf('admin:') === 0) {
		throw new HttpError(CODES.UNAUTHORIZED, '登录状态无效，请使用普通用户账号登录', 401)
	}

	const user = db.findById(payload.uid)
	if (!user || user.account_state === 'merged' || Number(user.token_version) !== payload.version) {
		throw new HttpError(CODES.UNAUTHORIZED, '登录已过期，请重新登录', 401)
	}

	const deviceId = getDeviceId(req)
	if (trackDevice && deviceId && isValidUuidV4(deviceId) && String(user.device_id || '') !== deviceId) {
		try {
			db.touchDeviceId(user.id, deviceId)
			user.device_id = deviceId
		} catch (error) {}
	}
	return user
}

/**
 * 写操作风控门禁：停用用户（status !== 1）严格返回 403，禁止写操作但不清会话。
 */
function requireActiveUser(req) {
	const user = requireUser(req)
	const status = user.status === undefined || user.status === null ? 1 : Number(user.status)
	if (status !== 1) {
		throw new HttpError(403, '账号已被停用，当前仅支持浏览', 403)
	}
	return user
}

/**
 * 游客接口用：没带 token 返回 null；带了 token 就按登录态严格校验。
 */
function optionalUser(req) {
	if (!getBearer(req)) return null
	return requireUser(req)
}

/**
 * 可选登录写接口（如意见反馈）：游客可放行，已登录但被停用用户返回 403。
 */
function optionalActiveUser(req) {
	if (!getBearer(req)) return null
	return requireActiveUser(req)
}

/**
 * 统一解析请求操作者身份（供观察点收藏、GPS 打卡等同时支持登录用户与 UUIDv4 设备游客的接口复用）：
 * - 携带 Bearer 时按登录态校验（requireWrite=true 时停用用户抛 403）；
 * - 未携带 Bearer 时校验 X-Device-Id（须为合法 UUID v4，缺失或非法抛 400；optional=true 时返回 null）。
 */
function resolveActor(req, options = {}) {
	const requireWrite = Boolean(options && options.requireWrite)
	const optional = Boolean(options && options.optional)
	const bearer = getBearer(req)
	const deviceId = getDeviceId(req)
	const validDeviceId = isValidUuidV4(deviceId) ? deviceId.toLowerCase() : ''

	if (bearer) {
		const user = requireWrite ? requireActiveUser(req) : requireUser(req)
		return {
			type: 'user',
			actorKey: `u:${user.id}`,
			userId: user.id,
			deviceId: validDeviceId || String(user.device_id || ''),
			nickname: user.nickname || user.username || '观海用户',
			user
		}
	}

	if (!deviceId) {
		if (optional) return null
		throw new HttpError(400, '请先登录或提供有效的设备标识 X-Device-Id', 400, {
			errors: [{ field: 'X-Device-Id', message: '缺少设备标识 X-Device-Id' }]
		})
	}
	if (!validDeviceId) {
		if (optional) return null
		throw new HttpError(400, '设备标识 X-Device-Id 格式不正确，需为 UUID v4', 400, {
			errors: [{ field: 'X-Device-Id', message: 'X-Device-Id 必须是合法的 UUID v4' }]
		})
	}

	return {
		type: 'device',
		actorKey: `d:${validDeviceId}`,
		userId: '',
		deviceId: validDeviceId,
		nickname: '观海游客',
		user: null
	}
}

/**
 * 管理员鉴权中间件：
 * - 缺 Token / 过期 / 篡改 → 401；
 * - 普通用户 Token 访问管理接口 → 403；
 * - 管理员 Token 回查 admins 表：不存在、已停用(status!==1)或 token_version 不一致 → 401。
 */
function requireAdmin(req) {
	const token = getBearer(req)
	if (!token) {
		throw new HttpError(CODES.UNAUTHORIZED, '请先登录管理后台', 401)
	}

	let payload
	try {
		payload = verifyToken(token)
	} catch (error) {
		throw new HttpError(CODES.UNAUTHORIZED, '管理员登录已过期，请重新登录', 401)
	}

	const rawUid = String(payload.uid || '')
	if (rawUid.indexOf('admin:') !== 0) {
		throw new HttpError(403, '当前账号没有管理后台权限', 403)
	}

	const adminId = Number(rawUid.slice('admin:'.length))
	if (!Number.isInteger(adminId) || adminId <= 0) {
		throw new HttpError(CODES.UNAUTHORIZED, '管理员登录状态无效，请重新登录', 401)
	}

	const admin = db.findAdminById(adminId)
	if (
		!admin ||
		Number(admin.status) !== 1 ||
		Number(admin.token_version) !== Number(payload.version)
	) {
		throw new HttpError(CODES.UNAUTHORIZED, '管理员登录已过期或账号已停用，请重新登录', 401)
	}

	return {
		id: Number(admin.id),
		uid: `admin:${admin.id}`,
		username: admin.username,
		name: admin.name || '系统管理员',
		status: Number(admin.status),
		role: 'admin',
		version: Number(admin.token_version)
	}
}

module.exports = {
	getBearer,
	getDeviceId,
	isValidUuidV4,
	requireUser,
	requireActiveUser,
	optionalUser,
	optionalActiveUser,
	resolveActor,
	requireAdmin
}
