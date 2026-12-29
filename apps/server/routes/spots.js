const authLib = require('../core/auth')
const { sendOk } = require('../core/http')
const geo = require('../services/geo')
const spotsRepo = require('../repositories/spots')

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function createError(status, message, { code, data = null, errors = null } = {}) {
	return spotsRepo.createHttpError(status, message, { code, data, errors })
}

function parsePositiveInt(raw, fieldName, notFoundMessage) {
	const text = String(raw === undefined || raw === null ? '' : raw).trim()
	if (!/^\d+$/.test(text)) {
		if (notFoundMessage) {
			throw createError(404, notFoundMessage, { code: 404 })
		}
		throw createError(400, `${fieldName} 必须为正整数`, {
			code: 400,
			errors: [{ field: fieldName, message: `${fieldName} 必须为正整数` }]
		})
	}
	const num = Number(text)
	if (!Number.isSafeInteger(num) || num <= 0) {
		if (notFoundMessage) {
			throw createError(404, notFoundMessage, { code: 404 })
		}
		throw createError(400, `${fieldName} 必须为正整数`, {
			code: 400,
			errors: [{ field: fieldName, message: `${fieldName} 必须为正整数` }]
		})
	}
	return num
}

function parsePagination(searchParams, { defaultPageSize = 10, maxPageSize = 100 } = {}) {
	const errors = []
	let page = 1
	let pageSize = defaultPageSize

	const rawPage = searchParams.get('page')
	if (rawPage !== null && rawPage.trim() !== '') {
		const trimmed = rawPage.trim()
		if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1) {
			errors.push({ field: 'page', message: 'page 必须为大于等于 1 的整数' })
		} else {
			page = Number(trimmed)
		}
	}

	const rawSize = searchParams.get('pageSize')
	if (rawSize !== null && rawSize.trim() !== '') {
		const trimmed = rawSize.trim()
		if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1 || Number(trimmed) > maxPageSize) {
			errors.push({ field: 'pageSize', message: `pageSize 必须为 1–${maxPageSize} 的整数` })
		} else {
			pageSize = Number(trimmed)
		}
	}

	if (errors.length > 0) {
		throw createError(400, errors[0].message, { code: 400, errors })
	}

	return { page, pageSize }
}

function parseOptionalBinaryFlag(raw, fieldName) {
	if (raw === null || raw === undefined) return null
	const val = String(raw).trim().toLowerCase()
	if (val === '') return null
	if (val === '1' || val === 'true') return 1
	if (val === '0' || val === 'false') return 0
	throw createError(400, `${fieldName} 参数只能为 0 或 1`, {
		code: 400,
		errors: [{ field: fieldName, message: '参数只能为 0 或 1' }]
	})
}

function normalizeUserActor(user, rawDeviceId) {
	const userId = String(user.id)
	return {
		actorKey: `u:${userId}`,
		userId,
		deviceId: rawDeviceId || String(user.device_id || ''),
		nickname: String(user.nickname || user.username || '观海探索者'),
		user
	}
}

/**
 * 解析当前请求的操作主体（登录用户或 UUID v4 游客设备）：
 * - 已登录停用用户（status === 0）：写接口返 403，读接口放行 200；
 * - 未登录且无有效 X-Device-Id：required=true 时返 400/401，required=false 返回 null。
 */
function resolveRequestActor(req, { requireWrite = false, required = true } = {}) {
	const rawDeviceId = String(req.headers['x-device-id'] || '').trim()
	const hasBearer = Boolean(authLib.getBearer(req))

	if (typeof authLib.resolveActor === 'function') {
		if (!required && !hasBearer && !UUID_V4_RE.test(rawDeviceId)) {
			return null
		}
		const resolved = authLib.resolveActor(req, { requireWrite })
		if (!resolved) return null
		const user = resolved.user || null
		if (requireWrite && user && user.status !== undefined && Number(user.status) !== 1) {
			throw createError(403, '账号已被停用，当前仅支持浏览', { code: 403 })
		}
		const userId = String(resolved.userId || (user && user.id) || '')
		const deviceId = String(resolved.deviceId || rawDeviceId || '')
		const actorKey =
			String(resolved.actorKey || '') ||
			(userId ? `u:${userId}` : deviceId ? `d:${deviceId.toLowerCase()}` : '')
		const nickname = String(
			resolved.nickname || (user && (user.nickname || user.username)) || '观海游客'
		)
		return { actorKey, userId, deviceId, nickname, user }
	}

	if (hasBearer) {
		const user = authLib.requireUser(req)
		if (requireWrite && user.status !== undefined && Number(user.status) !== 1) {
			throw createError(403, '账号已被停用，当前仅支持浏览', { code: 403 })
		}
		return normalizeUserActor(user, rawDeviceId)
	}

	if (UUID_V4_RE.test(rawDeviceId)) {
		const cleanDeviceId = rawDeviceId.toLowerCase()
		return {
			actorKey: `d:${cleanDeviceId}`,
			userId: '',
			deviceId: cleanDeviceId,
			nickname: '观海游客',
			user: null
		}
	}

	if (!required) return null

	throw createError(400, '请先登录或提供合法的 X-Device-Id（UUID v4）', {
		code: 400,
		errors: [{ field: 'X-Device-Id', message: '缺少有效登录态或 UUID v4 设备标识' }]
	})
}

async function list(req, res, ctx) {
	const params = ctx.url.searchParams
	const { page, pageSize } = parsePagination(params, { defaultPageSize: 10, maxPageSize: 100 })
	const recommend = parseOptionalBinaryFlag(params.get('recommend'), 'recommend')

	const result = spotsRepo.listSpots({
		keyword: params.get('keyword') || '',
		district: params.get('district') || '',
		category: params.get('category') || '',
		recommend,
		onlyOnline: true,
		page,
		pageSize
	})

	sendOk(res, result)
}

async function detail(req, res, ctx) {
	const spotId = parsePositiveInt(ctx.params.id, 'id', '观察点不存在')
	const spot = spotsRepo.getSpotById(spotId, { onlyOnline: true })
	if (!spot) {
		throw createError(404, '观察点不存在或已下架', { code: 404 })
	}

	const actor = resolveRequestActor(req, { requireWrite: false, required: false })
	const guides = spotsRepo.listAllGuidesBySpot(spotId)
	const relatedSpecies = spotsRepo.getOnlineSpeciesSummariesByIds(spot.relatedSpeciesIds)
	const isFavorite = actor ? spotsRepo.isSpotFavorited(actor.actorKey, spotId, actor.userId) : false
	const checkinCount = spotsRepo.countSpotCheckins(spotId)

	sendOk(
		res,
		Object.assign({}, spot, {
			guides,
			relatedSpecies,
			isFavorite,
			checkinCount,
			checkinRadiusM: geo.getCheckinRadiusM()
		})
	)
}

async function guides(req, res, ctx) {
	const spotId = parsePositiveInt(ctx.params.id, 'id', '观察点不存在')
	const spot = spotsRepo.getSpotById(spotId, { onlyOnline: true })
	if (!spot) {
		throw createError(404, '观察点不存在或已下架', { code: 404 })
	}

	const { page, pageSize } = parsePagination(ctx.url.searchParams, {
		defaultPageSize: 20,
		maxPageSize: 100
	})
	const result = spotsRepo.listGuides({
		spotId,
		onlyOnlineSpot: true,
		page,
		pageSize
	})

	sendOk(res, result)
}

async function addFavorite(req, res, ctx) {
	const actor = resolveRequestActor(req, { requireWrite: true, required: true })
	const spotId = parsePositiveInt(ctx.params.id, 'id', '观察点不存在')
	const result = spotsRepo.addSpotFavorite({
		actorKey: actor.actorKey,
		userId: actor.userId,
		deviceId: actor.deviceId,
		spotId
	})
	sendOk(res, result)
}

async function removeFavorite(req, res, ctx) {
	const actor = resolveRequestActor(req, { requireWrite: true, required: true })
	const spotId = parsePositiveInt(ctx.params.id, 'id', '观察点不存在')
	const result = spotsRepo.removeSpotFavorite(actor.actorKey, spotId, actor.userId)
	sendOk(res, result)
}

module.exports = {
	createError,
	parsePositiveInt,
	parsePagination,
	parseOptionalBinaryFlag,
	resolveRequestActor,
	list,
	detail,
	guides,
	addFavorite,
	removeFavorite
}
