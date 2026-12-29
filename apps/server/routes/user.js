const db = require('../core/db')
const { assertCurrentAccount, revokeAccountSessions, clearAccountRateLimits } = require('../core/account-sessions')
const rate = require('../core/rate-limit')
const { readBody, sendOk } = require('../core/http')
const { requireUser, requireActiveUser } = require('../core/auth')
const { CODES, HttpError } = require('../core/errors')
const { hashPassword, verifyPassword } = require('../core/password')
const {
	asString,
	isNickname,
	isBio,
	isPassword,
	hasLetterAndDigit
} = require('../core/validate')

async function profile(req, res) {
	const row = requireActiveUser(req)
	const body = await readBody(req)
	assertCurrentAccount(row)
	// 严格白名单只读取允许用户自行修改的 3 个字段，显式忽略 status 等敏感字段防越权
	const patch = {}
	const errors = []

	if (body.nickname !== undefined) {
		const nickname = asString(body.nickname).trim()
		if (!isNickname(nickname)) {
			errors.push({ field: 'nickname', message: '昵称为 2–12 个字' })
		} else {
			patch.nickname = nickname
		}
	}

	if (body.avatar !== undefined) {
		const avatar = asString(body.avatar)
		if (avatar.length > 500) {
			errors.push({ field: 'avatar', message: '头像地址过长' })
		} else {
			patch.avatar = avatar
		}
	}

	if (body.bio !== undefined) {
		const bio = asString(body.bio)
		if (!isBio(bio)) {
			errors.push({ field: 'bio', message: '个性签名最多 60 个字' })
		} else {
			patch.bio = bio
		}
	}

	if (errors.length) {
		throw new HttpError(CODES.PARAM, errors[0].message, 400, { errors })
	}

	const updated = db.updateProfile(row.id, patch)
	sendOk(res, { user: db.toPublicUser(updated) })
}

async function stats(req, res) {
	const row = requireUser(req)
	const joinDays = Math.max(1, Math.ceil((Date.now() - Number(row.created_at)) / 86400000))
	sendOk(res, {
		favoriteCount: db.countFavorites(row.id),
		joinDays,
		lastLoginAt: row.last_login_at || 0,
		recognizeCount: db.countRecognitions(row.id)
	})
}

async function password(req, res) {
	const row = requireActiveUser(req)
	const body = await readBody(req)
	assertCurrentAccount(row)
	const oldPassword = asString(body.oldPassword)
	const newPassword = asString(body.newPassword)

	if (!oldPassword) {
		throw new HttpError(CODES.PARAM, '请输入当前密码', 400, {
			errors: [{ field: 'oldPassword', message: '请输入当前密码' }]
		})
	}
	if (!isPassword(newPassword) || !hasLetterAndDigit(newPassword)) {
		throw new HttpError(CODES.PARAM, '新密码为 6–20 位，且同时包含字母和数字', 400, {
			errors: [{ field: 'newPassword', message: '新密码为 6–20 位，且同时包含字母和数字' }]
		})
	}
	if (oldPassword === newPassword) {
		throw new HttpError(CODES.PARAM, '新密码不能与当前密码相同', 400, {
			errors: [{ field: 'newPassword', message: '新密码不能与当前密码相同' }]
		})
	}

	const key = 'pwd:' + row.id
	if (rate.tooMany(key, 5, 60 * 1000)) {
		throw new HttpError(CODES.RATE_LIMIT, '操作太频繁，请稍后再试', 429)
	}

	if (!verifyPassword(oldPassword, row.password_salt, row.password_hash)) {
		rate.record(key)
		throw new HttpError(CODES.BAD_CREDENTIALS, '当前密码不正确', 400)
	}

	rate.reset(key)
	const { salt, hash } = hashPassword(newPassword)
	db.updatePassword(row.id, salt, hash)
	db.bumpTokenVersion(row.id)
	sendOk(res, { changed: true })
}

// 停用账号也可本人验密注销。读取请求体期间会话可能已被撤销。
async function deleteAccount(req, res) {
	requireUser(req, { trackDevice: false })
	const body = await readBody(req)
	const row = requireUser(req, { trackDevice: false })
	const key = 'del-account:' + row.id
	if (rate.tooMany(key, 5, 60 * 1000)) {
		throw new HttpError(CODES.RATE_LIMIT, '操作太频繁，请稍后再试', 429)
	}
	const password = asString(body.password)
	if (!password) {
		throw new HttpError(CODES.PARAM, '请输入密码', 400)
	}
	if (!verifyPassword(password, row.password_salt, row.password_hash)) {
		rate.record(key)
		throw new HttpError(CODES.BAD_CREDENTIALS, '密码不正确', 400)
	}

	if (db.isDemoUsername(row.username)) {
		// demo 注销后按同 id 重建：沿用旧 status（停用不会复活），且不得清空账号限流桶。
		db.resetDemoAccount(row)
	} else {
		db.deleteAccount(row.id, row.token_version)
		// 真实账号 id 不再复用，才清理该账号的限流桶。
		clearAccountRateLimits(row.id)
	}
	revokeAccountSessions(row.id)
	sendOk(res, { deleted: true })
}

module.exports = { profile, stats, password, deleteAccount }
