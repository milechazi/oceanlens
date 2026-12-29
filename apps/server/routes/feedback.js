const { assertCurrentAccount } = require('../core/account-sessions')
const db = require('../core/db')
const rate = require('../core/rate-limit')
const { clientIp, readBody, sendOk } = require('../core/http')
const { optionalActiveUser } = require('../core/auth')
const { CODES, HttpError } = require('../core/errors')
const { asString } = require('../core/validate')

const FEEDBACK_TYPES = ['bug', 'suggestion', 'data', 'other']
const RATE_LIMIT = 5
const RATE_WINDOW = 10 * 60 * 1000

/**
 * 意见反馈：游客与登录用户都能提交。
 * 按用户 id 或客户端 IP 限流（10 分钟 5 次），只对校验通过的提交计数。
 */
async function create(req, res) {
	const user = optionalActiveUser(req)
	const ip = clientIp(req)
	const key = user ? 'feedback:' + user.id : 'feedback-ip:' + ip

	if (rate.tooMany(key, RATE_LIMIT, RATE_WINDOW)) {
		throw new HttpError(CODES.RATE_LIMIT, '反馈太频繁，请稍后再试', 429)
	}

	const body = await readBody(req)
	const content = asString(body.content).trim()
	const length = Array.from(content).length
	if (length < 5 || length > 500) {
		throw new HttpError(CODES.PARAM, '反馈内容需为 5–500 字', 400)
	}

	const contact = asString(body.contact).trim()
	if (Array.from(contact).length > 100) {
		throw new HttpError(CODES.PARAM, '联系方式最多 100 字', 400)
	}

	const type = asString(body.type).trim() || 'other'
	if (FEEDBACK_TYPES.indexOf(type) < 0) {
		throw new HttpError(CODES.PARAM, '反馈类型不正确', 400)
	}

	assertCurrentAccount(user)
	rate.record(key)
	const row = db.insertFeedback({
		userId: user ? user.id : null,
		type: type,
		content: content,
		contact: contact,
		clientIp: ip
	})
	sendOk(res, { id: row.id, createdAt: row.createdAt })
}

module.exports = { create }
