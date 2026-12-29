const db = require('../core/db')
const { sendOk } = require('../core/http')
const { requireUser, requireActiveUser } = require('../core/auth')
const { CODES, HttpError } = require('../core/errors')
const { isSpeciesId } = require('../core/validate')
const { assertCurrentAccount } = require('../core/account-sessions')

async function list(req, res) {
	const row = requireUser(req)
	// items 带收藏时间（新→旧）；ids 保留给只关心 id 集合的旧前端。
	sendOk(res, {
		ids: db.listFavorites(row.id),
		items: db.listFavoriteItems(row.id)
	})
}

async function add(req, res, ctx) {
	const row = requireActiveUser(req)
	const speciesId = ctx.params.speciesId
	if (!isSpeciesId(speciesId)) throw new HttpError(CODES.PARAM, '物种 ID 不正确')
	assertCurrentAccount(row)
	db.addFavorite(row.id, speciesId)
	sendOk(res, { favorited: true, ids: db.listFavorites(row.id) })
}

async function remove(req, res, ctx) {
	const row = requireActiveUser(req)
	const speciesId = ctx.params.speciesId
	if (!isSpeciesId(speciesId)) throw new HttpError(CODES.PARAM, '物种 ID 不正确')
	assertCurrentAccount(row)
	db.removeFavorite(row.id, speciesId)
	sendOk(res, { favorited: false, ids: db.listFavorites(row.id) })
}

async function clear(req, res) {
	const row = requireActiveUser(req)
	assertCurrentAccount(row)
	db.clearFavorites(row.id)
	sendOk(res, { cleared: true })
}

module.exports = { list, add, remove, clear }
