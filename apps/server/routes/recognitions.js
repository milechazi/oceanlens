const { assertCurrentAccount } = require('../core/account-sessions')
const db = require('../core/db')
const { readBody, sendOk } = require('../core/http')
const { requireUser, requireActiveUser } = require('../core/auth')
const { CODES, HttpError } = require('../core/errors')
const {
	asString,
	isSpeciesId,
	isSpeciesName,
	isScore,
	isThumb,
	isClientId
} = require('../core/validate')

const BODY_LIMIT = 128 * 1024

async function create(req, res) {
	const user = requireActiveUser(req)
	const body = await readBody(req, BODY_LIMIT)

	const speciesName = asString(body.speciesName).trim()
	if (!isSpeciesName(speciesName)) {
		throw new HttpError(CODES.PARAM, '物种名称需为 1–40 个字')
	}

	const speciesId = asString(body.speciesId).trim()
	if (speciesId && !isSpeciesId(speciesId)) {
		throw new HttpError(CODES.PARAM, '物种 ID 不正确')
	}

	const score = asString(body.score)
	if (!isScore(score)) {
		throw new HttpError(CODES.PARAM, '置信度格式不正确')
	}

	const thumb = asString(body.thumb)
	if (!isThumb(thumb)) {
		throw new HttpError(CODES.PARAM, '缩略图格式不正确或超过 48KB')
	}

	const clientId = asString(body.clientId).trim()
	if (!isClientId(clientId)) {
		throw new HttpError(CODES.PARAM, 'clientId 过长')
	}

	assertCurrentAccount(user)
	const row = db.insertRecognition({
		userId: user.id,
		clientId: clientId || null,
		speciesId: speciesId || null,
		speciesName,
		score,
		thumb
	})

	sendOk(res, { item: db.toPublicRecognition(row) })
}

async function list(req, res, ctx) {
	const user = requireUser(req)
	const limit = Number(ctx.url.searchParams.get('limit')) || 20
	const before = Number(ctx.url.searchParams.get('before')) || null
	const rows = db.listRecognitions(user.id, limit, before)
	sendOk(res, {
		items: rows.map((row) => db.toPublicRecognition(row)),
		total: db.countRecognitions(user.id)
	})
}

async function remove(req, res, ctx) {
	const user = requireActiveUser(req)
	const id = String(ctx.params.id || '')
	if (id) db.deleteRecognition(user.id, id)
	sendOk(res, { deleted: true })
}

async function clear(req, res) {
	const user = requireActiveUser(req)
	db.clearRecognitions(user.id)
	sendOk(res, { cleared: true })
}

module.exports = { create, list, remove, clear }
