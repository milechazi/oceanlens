const db = require('../core/db')
const telemetryLib = require('../services/telemetry')
const rate = require('../core/rate-limit')
const tokenLib = require('../core/token')
const { requireAdmin } = require('../core/auth')
const { verifyPassword, hashPassword } = require('../core/password')
const { clientIp, readBody, sendOk } = require('../core/http')
const { CODES, HttpError } = require('../core/errors')
const { asString, hasLetterAndDigit } = require('../core/validate')

const RATE_WINDOW = 60 * 1000

function isValidAdminPassword(value) {
	const pwd = asString(value)
	return pwd.length >= 8 && pwd.length <= 64 && !/\s/.test(pwd) && hasLetterAndDigit(pwd)
}

function parsePositiveIntQuery(raw, fieldName, fallback, max) {
	if (raw === null || raw === '') return fallback
	if (!/^\d+$/.test(String(raw).trim())) {
		throw new HttpError(400, `${fieldName} 必须是正整数`, 400, {
			errors: [{ field: fieldName, message: `${fieldName} 必须是正整数` }]
		})
	}
	const num = Number(raw)
	if (num < 1 || (max && num > max)) {
		throw new HttpError(400, `${fieldName} 需在 1–${max} 之间`, 400, {
			errors: [{ field: fieldName, message: `${fieldName} 需在 1–${max} 之间` }]
		})
	}
	return num
}

async function login(req, res) {
	const ip = clientIp(req)
	const key = 'admin-login:' + ip
	if (rate.tooMany(key, 5, RATE_WINDOW)) {
		throw new HttpError(CODES.RATE_LIMIT, '登录尝试过多，请 1 分钟后再试', 429)
	}

	const body = await readBody(req)
	const username = asString(body.username).trim()
	const password = asString(body.password)

	const errors = []
	if (!username) errors.push({ field: 'username', message: '请输入管理员账号' })
	if (!password) errors.push({ field: 'password', message: '请输入管理员密码' })
	if (errors.length) {
		throw new HttpError(400, errors[0].message, 400, { errors })
	}

	const admin = db.findAdminByUsername(username)
	if (!admin || !verifyPassword(password, admin.password_salt, admin.password_hash)) {
		rate.record(key)
		throw new HttpError(CODES.BAD_CREDENTIALS, '管理员账号或密码错误', 401)
	}
	if (Number(admin.status) !== 1) {
		throw new HttpError(CODES.UNAUTHORIZED, '该管理员账号已被停用', 401)
	}

	rate.reset(key)
	const lastLoginAt = db.touchAdminLogin(admin.id)
	const { token, expiresAt } = tokenLib.signToken(`admin:${admin.id}`, Number(admin.token_version) || 1)
	const publicAdmin = db.toPublicAdmin(Object.assign({}, admin, { last_login_at: lastLoginAt }))

	sendOk(res, {
		token,
		tokenType: 'Bearer',
		expiresAt,
		admin: publicAdmin
	})
}

async function me(req, res) {
	const actor = requireAdmin(req)
	const admin = db.findAdminById(actor.id)
	if (!admin || Number(admin.status) !== 1) {
		throw new HttpError(CODES.UNAUTHORIZED, '管理员登录已过期，请重新登录', 401)
	}
	const publicAdmin = db.toPublicAdmin(admin)
	sendOk(res, Object.assign({}, publicAdmin, { admin: publicAdmin }))
}

async function logout(req, res) {
	const actor = requireAdmin(req)
	db.bumpAdminTokenVersion(actor.id)
	sendOk(res, { loggedOut: true })
}

async function changePassword(req, res) {
	const actor = requireAdmin(req)
	const key = 'admin-pwd:' + actor.id
	if (rate.tooMany(key, 5, RATE_WINDOW)) {
		throw new HttpError(CODES.RATE_LIMIT, '操作太频繁，请 1 分钟后再试', 429)
	}

	const body = await readBody(req)
	const currentPassword = asString(body.currentPassword)
	const newPassword = asString(body.newPassword)

	const errors = []
	if (!currentPassword) {
		errors.push({ field: 'currentPassword', message: '请输入当前密码' })
	}
	if (!isValidAdminPassword(newPassword)) {
		errors.push({ field: 'newPassword', message: '新密码需为 8–64 位不含空格，且同时包含字母和数字' })
	}
	if (currentPassword && newPassword && currentPassword === newPassword) {
		errors.push({ field: 'newPassword', message: '新密码不能与当前密码相同' })
	}
	if (errors.length) {
		throw new HttpError(400, errors[0].message, 400, { errors })
	}

	const admin = db.findAdminById(actor.id)
	if (!admin || Number(admin.status) !== 1) {
		throw new HttpError(CODES.UNAUTHORIZED, '管理员登录已过期，请重新登录', 401)
	}
	if (!verifyPassword(currentPassword, admin.password_salt, admin.password_hash)) {
		rate.record(key)
		throw new HttpError(400, '当前密码不正确', 400, {
			errors: [{ field: 'currentPassword', message: '当前密码不正确' }]
		})
	}

	rate.reset(key)
	const { salt, hash } = hashPassword(newPassword)
	db.updateAdminPasswordAndBumpVersion(admin.id, salt, hash)
	sendOk(res, { changed: true })
}

async function overview(req, res) {
	requireAdmin(req)
	sendOk(res, db.getAdminOverview())
}

async function feedbacks(req, res, ctx) {
	requireAdmin(req)
	const params = ctx.url.searchParams
	const status = String(params.get('status') || '').trim()
	const page = Math.max(1, Number(params.get('page')) || 1)
	const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize')) || 20))
	const result = db.listFeedbacksAdmin({
		status,
		limit: pageSize,
		offset: (page - 1) * pageSize
	})
	sendOk(res, {
		list: result.list,
		total: result.total,
		page,
		pageSize,
		hasMore: (page - 1) * pageSize + result.list.length < result.total
	})
}

async function updateFeedback(req, res, ctx) {
	requireAdmin(req)
	const rawId = String(ctx.params.id || '')
	if (!/^\d+$/.test(rawId)) {
		throw new HttpError(CODES.USER_NOT_FOUND, '未找到该反馈', 404)
	}
	const body = await readBody(req)
	const patch = {}
	if (body.status !== undefined) patch.status = asString(body.status).trim()
	if (body.adminReply !== undefined) patch.adminReply = asString(body.adminReply)
	const updated = db.updateFeedbackAdmin(Number(rawId), patch)
	if (!updated) {
		throw new HttpError(CODES.USER_NOT_FOUND, '未找到该反馈', 404)
	}
	sendOk(res, { feedback: updated })
}

async function users(req, res, ctx) {
	requireAdmin(req)
	const params = ctx.url.searchParams
	const keyword = String(params.get('keyword') || '').trim()
	const rawStatus = params.get('status')
	let statusFilter = ''
	if (rawStatus !== null && rawStatus !== '') {
		const trimmed = String(rawStatus).trim()
		if (trimmed !== '0' && trimmed !== '1') {
			throw new HttpError(400, 'status 只能是 0 或 1', 400, {
				errors: [{ field: 'status', message: 'status 只能是 0 或 1' }]
			})
		}
		statusFilter = trimmed
	}

	const page = parsePositiveIntQuery(params.get('page'), 'page', 1, 10000)
	const rawPageSize = params.get('pageSize') !== null ? params.get('pageSize') : params.get('limit')
	const pageSize = parsePositiveIntQuery(rawPageSize, 'pageSize', 20, 200)

	const result = db.listUsersAdmin({
		keyword,
		status: statusFilter,
		page,
		pageSize
	})
	sendOk(res, result)
}

async function userDetail(req, res, ctx) {
	requireAdmin(req)
	const userId = String(ctx.params.id || '').trim()
	const user = userId ? db.usersRepo.getUserDetailAdmin(userId) : null
	if (!user) {
		throw new HttpError(404, '未找到该用户', 404)
	}
	sendOk(res, { user })
}

async function updateUserStatus(req, res, ctx) {
	requireAdmin(req)
	const userId = String(ctx.params.id || '').trim()
	if (!userId) {
		throw new HttpError(404, '未找到该用户', 404)
	}

	const body = await readBody(req)
	const rawStatus = body.status
	if (rawStatus !== 0 && rawStatus !== 1 && rawStatus !== '0' && rawStatus !== '1') {
		throw new HttpError(400, 'status 只能是 0 或 1', 400, {
			errors: [{ field: 'status', message: 'status 只能是 0（停用）或 1（启用）' }]
		})
	}
	const nextStatus = Number(rawStatus) === 0 ? 0 : 1
	const updated = db.updateUserStatus(userId, nextStatus)
	if (!updated) {
		throw new HttpError(404, '未找到该用户', 404)
	}
	sendOk(res, updated)
}

async function invites(req, res) {
	requireAdmin(req)
	const list = db.listInvitesAdmin()
	sendOk(res, { list, total: list.length })
}

async function telemetry(req, res) {
	requireAdmin(req)
	sendOk(res, telemetryLib.getSystemTelemetry())
}

async function aiLogs(req, res, ctx) {
	requireAdmin(req)
	const params = ctx.url.searchParams
	const kind = String(params.get('kind') || '').trim()
	const status = String(params.get('status') || '').trim()
	const model = String(params.get('model') || '').trim()
	const page = Math.max(1, Number(params.get('page')) || 1)
	const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize')) || 20))
	const result = db.listAiCallLogsAdmin({
		kind,
		status,
		model,
		limit: pageSize,
		offset: (page - 1) * pageSize
	})
	sendOk(res, {
		list: result.list,
		total: result.total,
		page,
		pageSize,
		hasMore: (page - 1) * pageSize + result.list.length < result.total
	})
}

module.exports = {
	login,
	me,
	logout,
	changePassword,
	overview,
	feedbacks,
	updateFeedback,
	users,
	userDetail,
	updateUserStatus,
	invites,
	telemetry,
	aiLogs,
	requireAdmin
}
