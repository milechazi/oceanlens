const db = require('../core/db')
const rate = require('../core/rate-limit')
const { clientIp, readBody, sendOk } = require('../core/http')
const { requireUser } = require('../core/auth')
const { signToken } = require('../core/token')
const { CODES, HttpError } = require('../core/errors')
const { verifyPassword } = require('../core/password')
const {
	asString,
	isUsername,
	isPassword,
	hasLetterAndDigit,
	isNickname
} = require('../core/validate')

function userDto(row) {
	return db.toPublicUser(row)
}

async function register(req, res) {
	const ip = clientIp(req)
	const key = 'register:' + ip
	if (rate.tooMany(key, 10, 60 * 1000)) {
		throw new HttpError(CODES.RATE_LIMIT, '注册太频繁，请稍后再试', 429)
	}
	rate.record(key)

	const body = await readBody(req)
	const username = asString(body.username).trim()
	const password = asString(body.password)
	const nicknameInput = asString(body.nickname).trim()

	if (!isUsername(username)) {
		throw new HttpError(CODES.PARAM, '账号为 3–20 位数字 / 字母 / 下划线')
	}
	if (!isPassword(password)) {
		throw new HttpError(CODES.PARAM, '密码为 6–20 位且不含空格')
	}
	if (!hasLetterAndDigit(password)) {
		throw new HttpError(CODES.PARAM, '密码需同时包含字母和数字')
	}

	const nickname = nicknameInput || '海洋探索者'
	if (!isNickname(nickname)) {
		throw new HttpError(CODES.PARAM, '昵称为 2–12 个字')
	}

	if (db.findByUsername(username)) {
		throw new HttpError(CODES.EXISTS, '该账号已被注册')
	}

	const studentId = asString(body.studentId).trim() || username
	const inviteCode = asString(body.inviteCode).trim()
	if (!inviteCode) {
		throw new HttpError(CODES.PARAM, '请输入内测邀请码', 400)
	}

	let row
	try {
		row = db.createUserWithInvite({
			username,
			password,
			nickname,
			studentId: studentId.slice(0, 20),
			bio: '热爱海洋的探索者',
			inviteCode
		})
	} catch (e) {
		if (/UNIQUE constraint failed/i.test(String(e && e.message))) {
			throw new HttpError(CODES.EXISTS, '该账号已被注册')
		}
		throw e
	}

	sendOk(res, { user: userDto(row) })
}

async function login(req, res) {
	const ip = clientIp(req)
	const body = await readBody(req)
	const username = asString(body.username).trim()
	const password = asString(body.password)

	if (!username || !password) {
		throw new HttpError(CODES.PARAM, '请输入账号和密码')
	}

	const key = 'login:' + ip + ':' + username.toLowerCase()
	if (rate.tooMany(key, 5, 60 * 1000)) {
		throw new HttpError(CODES.RATE_LIMIT, '尝试次数过多，请 1 分钟后再试', 429)
	}

	const row = db.findByUsername(username)
	if (!row || row.account_state === 'merged' || !verifyPassword(password, row.password_salt, row.password_hash)) {
		rate.record(key)
		throw new HttpError(CODES.BAD_CREDENTIALS, '账号或密码错误')
	}

	rate.reset(key)
	const lastLoginAt = db.touchLogin(row.id)
	const { token, expiresAt } = signToken(row.id, Number(row.token_version) || 0)
	const user = userDto(Object.assign({}, row, { last_login_at: lastLoginAt }))
	sendOk(res, { token, expiresAt, user })
}

async function me(req, res) {
	const row = requireUser(req)
	sendOk(res, { user: userDto(row) })
}

async function logout(req, res) {
	const row = requireUser(req)
	db.bumpTokenVersion(row.id)
	sendOk(res, {})
}

async function checkUsername(req, res, ctx) {
	const username = asString(ctx.url.searchParams.get('username')).trim()
	if (!isUsername(username)) {
		throw new HttpError(CODES.PARAM, '账号格式不正确')
	}
	sendOk(res, { available: !db.findByUsername(username) })
}

module.exports = {
	register,
	login,
	me,
	logout,
	checkUsername
}
