const { assertCurrentAccount } = require('../core/account-sessions')
const { readBody, sendOk } = require('../core/http')
const geo = require('../services/geo')
const spotsRepo = require('../repositories/spots')
const checkinsRepo = require('../repositories/checkins')
const { createError, parsePagination, resolveRequestActor } = require('./spots')

function parseSpotIdField(raw) {
	if (typeof raw === 'boolean' || typeof raw === 'object' || raw === null || raw === undefined) {
		return null
	}
	const num = Number(raw)
	if (!Number.isInteger(num) || num <= 0) return null
	return num
}

/**
 * POST /api/checkins
 * 零信任 GPS 实地打卡：
 * - 彻底忽略请求体里的 distance / distance_m / radius_m 字段；
 * - 严格按后端 Haversine 公式重算 (lat, lng) 与观察点坐标距离；
 * - 半径读取 .env CHECKIN_RADIUS_M 并在打卡记录中留存快照。
 */
async function create(req, res) {
	const actor = resolveRequestActor(req, { requireWrite: true, required: true })
	const body = await readBody(req)

	const spotId = parseSpotIdField(body.spotId !== undefined ? body.spotId : body.spot_id)
	const coordCheck = geo.validateCoords(body.lat, body.lng)
	const errors = []

	if (!spotId) {
		errors.push({ field: 'spotId', message: 'spotId 必须为有效的正整数' })
	}
	if (!coordCheck.valid) {
		errors.push(...coordCheck.errors)
	}

	let note = ''
	if (body.note !== undefined && body.note !== null) {
		if (typeof body.note !== 'string') {
			errors.push({ field: 'note', message: '打卡备注必须为字符串' })
		} else {
			note = body.note.trim()
			if (Array.from(note).length > 200) {
				errors.push({ field: 'note', message: '打卡备注不能超过 200 字' })
			}
		}
	}

	if (errors.length > 0) {
		throw createError(400, errors[0].message, { code: 400, errors })
	}

	const spot = spotsRepo.getSpotById(spotId, { onlyOnline: true })
	if (!spot) {
		throw createError(404, '观察点不存在或已下架', { code: 404 })
	}

	// 严格以数据库中的观察点坐标与实时环境变量半径为准，彻底忽略前端传来的任何 distance
	const distanceM = geo.haversineDistanceMeters(coordCheck.lat, coordCheck.lng, spot.lat, spot.lng)
	const radiusM = geo.getCheckinRadiusM()

	if (distanceM > radiusM) {
		throw createError(400, `距离观察点 ${distanceM} 米，超出打卡半径 ${radiusM} 米`, {
			code: 400,
			data: {
				distance_m: distanceM,
				radius_m: radiusM,
				within_radius: false
			}
		})
	}

	assertCurrentAccount(actor.user)
	const saved = checkinsRepo.createCheckin({
		actorKey: actor.actorKey,
		userId: actor.userId,
		deviceId: actor.deviceId,
		nickname: actor.nickname,
		spotId: spot.id,
		lat: coordCheck.lat,
		lng: coordCheck.lng,
		distanceM,
		radiusM,
		note
	})

	sendOk(res, {
		id: saved.id,
		spotId: spot.id,
		spotName: spot.name,
		distance_m: saved.distance_m,
		radius_m: saved.radius_m,
		within_radius: true,
		note: saved.note,
		createdAt: saved.createdAt
	})
}

/**
 * GET /api/checkins/mine
 * 分页查询当前用户/设备的打卡足迹（停用用户读接口允许返回 200）。
 */
async function mine(req, res, ctx) {
	const actor = resolveRequestActor(req, { requireWrite: false, required: true })
	const { page, pageSize } = parsePagination(ctx.url.searchParams, {
		defaultPageSize: 10,
		maxPageSize: 100
	})

	const result = checkinsRepo.listMyCheckins({
		actorKey: actor.actorKey,
		userId: actor.userId,
		page,
		pageSize
	})
	sendOk(res, result)
}

module.exports = {
	create,
	mine
}
