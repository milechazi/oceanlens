const { readBody, sendOk } = require('../core/http')
const csvLib = require('../core/csv')
const checkinsRepo = require('../repositories/checkins')
const chatLogsRepo = require('../repositories/chat-logs')
const { requireAdminGuard } = require('./admin-cms')
const {
	createError,
	parsePositiveInt,
	parsePagination,
	parseOptionalBinaryFlag
} = require('./spots')

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

function parseDateBoundaryMs(raw, fieldName, endOfDay = false) {
	if (raw === null || raw === undefined) return null
	const text = String(raw).trim()
	if (!text) return null
	if (!DATE_RE.test(text)) {
		throw createError(400, `${fieldName} 日期格式须为 YYYY-MM-DD`, {
			code: 400,
			errors: [{ field: fieldName, message: '日期格式须为 YYYY-MM-DD' }]
		})
	}
	const [year, month, day] = text.split('-').map(Number)
	const dt = endOfDay
		? new Date(year, month - 1, day, 23, 59, 59, 999)
		: new Date(year, month - 1, day, 0, 0, 0, 0)
	if (
		Number.isNaN(dt.getTime()) ||
		dt.getFullYear() !== year ||
		dt.getMonth() !== month - 1 ||
		dt.getDate() !== day
	) {
		throw createError(400, `${fieldName} 不是合法日期`, {
			code: 400,
			errors: [{ field: fieldName, message: '不是合法日期' }]
		})
	}
	return dt.getTime()
}

function parseCheckinFilterParams(searchParams) {
	const rawSpotId = searchParams.get('spotId')
	let spotId = null
	if (rawSpotId !== null && rawSpotId.trim() !== '') {
		spotId = parsePositiveInt(rawSpotId, 'spotId')
	}

	const startMs = parseDateBoundaryMs(searchParams.get('startDate'), 'startDate', false)
	const endMs = parseDateBoundaryMs(searchParams.get('endDate'), 'endDate', true)
	if (startMs !== null && endMs !== null && startMs > endMs) {
		throw createError(400, 'startDate 不能晚于 endDate', {
			code: 400,
			errors: [{ field: 'startDate', message: '开始日期不能晚于结束日期' }]
		})
	}

	return {
		spotId,
		startMs,
		endMs,
		keyword: String(searchParams.get('keyword') || '').trim()
	}
}

/* ==================== 1. 打卡查询与 CSV 防注入导出 ==================== */

async function listCheckins(req, res, ctx) {
	requireAdminGuard(req)
	const params = ctx.url.searchParams
	const filter = parseCheckinFilterParams(params)
	const { page, pageSize } = parsePagination(params, { defaultPageSize: 20, maxPageSize: 100 })

	const result = checkinsRepo.queryAdminCheckins(
		Object.assign({}, filter, { page, pageSize, paginate: true })
	)
	sendOk(res, result)
}

async function exportCheckins(req, res, ctx) {
	requireAdminGuard(req)
	const filter = parseCheckinFilterParams(ctx.url.searchParams)
	const list = checkinsRepo.queryAdminCheckins(
		Object.assign({}, filter, { paginate: false })
	)

	const headers = [
		'打卡ID',
		'观察点ID',
		'观察点名称',
		'所属区域',
		'用户昵称',
		'账号名',
		'脱敏设备号',
		'打卡纬度',
		'打卡经度',
		'实算距离(米)',
		'允许半径(米)',
		'打卡备注',
		'打卡时间'
	]

	const rows = list.map((item) => [
		item.id,
		item.spotId,
		item.spotName,
		item.district,
		item.nickname,
		item.username || '游客',
		item.deviceIdMasked || '',
		item.lat,
		item.lng,
		item.distance_m,
		item.radius_m,
		item.note,
		csvLib.formatTimestamp(item.createdAt)
	])

	csvLib.sendCsv(req, res, {
		asciiFilename: 'checkins.csv',
		filename: '海岸生态打卡记录.csv',
		headers,
		rows
	})
}

/* ==================== 2. AI 完整问答质检与差评标定 ==================== */

async function listChatLogs(req, res, ctx) {
	requireAdminGuard(req)
	const params = ctx.url.searchParams
	const { page, pageSize } = parsePagination(params, { defaultPageSize: 20, maxPageSize: 100 })
	const isBad = parseOptionalBinaryFlag(params.get('isBad'), 'isBad')
	const hasError = parseOptionalBinaryFlag(params.get('hasError'), 'hasError')

	const startMs = parseDateBoundaryMs(params.get('startDate'), 'startDate', false)
	const endMs = parseDateBoundaryMs(params.get('endDate'), 'endDate', true)
	if (startMs !== null && endMs !== null && startMs > endMs) {
		throw createError(400, 'startDate 不能晚于 endDate', {
			code: 400,
			errors: [{ field: 'startDate', message: '开始日期不能晚于结束日期' }]
		})
	}

	const rawSpotId = params.get('spotId')
	const spotId = rawSpotId !== null && rawSpotId.trim() !== ''
		? parsePositiveInt(rawSpotId, 'spotId')
		: null

	const rawSpeciesId = params.get('speciesId')
	const speciesId = rawSpeciesId !== null && rawSpeciesId.trim() !== ''
		? parsePositiveInt(rawSpeciesId, 'speciesId')
		: null

	const result = chatLogsRepo.listChatLogs({
		keyword: params.get('keyword') || '',
		isBad,
		hasError,
		startMs,
		endMs,
		spotId,
		speciesId,
		page,
		pageSize
	})
	sendOk(res, result)
}

async function getChatLog(req, res, ctx) {
	requireAdminGuard(req)
	const id = parsePositiveInt(ctx.params.id, 'id', '问答记录不存在')
	const item = chatLogsRepo.getChatLogById(id)
	if (!item) {
		throw createError(404, '问答记录不存在', { code: 404 })
	}
	sendOk(res, item)
}

async function markChatLogBad(req, res, ctx) {
	requireAdminGuard(req)
	const id = parsePositiveInt(ctx.params.id, 'id', '问答记录不存在')
	const body = await readBody(req)

	const rawIsBad = body.isBad !== undefined ? body.isBad : body.is_bad
	let isBad
	if (rawIsBad === true || rawIsBad === 1 || rawIsBad === '1') {
		isBad = true
	} else if (rawIsBad === false || rawIsBad === 0 || rawIsBad === '0') {
		isBad = false
	} else {
		throw createError(400, 'isBad 必须为布尔值或 0/1', {
			code: 400,
			errors: [{ field: 'isBad', message: '必须为 true 或 false' }]
		})
	}

	const rawReason = body.badReason !== undefined ? body.badReason : body.bad_reason
	if (rawReason !== undefined && rawReason !== null && typeof rawReason !== 'string') {
		throw createError(400, 'badReason 必须为字符串', {
			code: 400,
			errors: [{ field: 'badReason', message: '必须为字符串' }]
		})
	}
	const badReason = String(rawReason || '').trim()
	if (Array.from(badReason).length > 500) {
		throw createError(400, 'badReason 不能超过 500 字', {
			code: 400,
			errors: [{ field: 'badReason', message: '不能超过 500 字' }]
		})
	}

	const updated = chatLogsRepo.markChatLogBad(id, { isBad, badReason })
	if (!updated) {
		throw createError(404, '问答记录不存在', { code: 404 })
	}
	sendOk(res, updated)
}

/* ==================== 3. AI 遥测日志 CSV 安全导出 ==================== */

async function exportAiLogs(req, res, ctx) {
	requireAdminGuard(req)
	const params = ctx.url.searchParams
	const startMs = parseDateBoundaryMs(params.get('startDate'), 'startDate', false)
	const endMs = parseDateBoundaryMs(params.get('endDate'), 'endDate', true)
	if (startMs !== null && endMs !== null && startMs > endMs) {
		throw createError(400, 'startDate 不能晚于 endDate', {
			code: 400,
			errors: [{ field: 'startDate', message: '开始日期不能晚于结束日期' }]
		})
	}

	const list = chatLogsRepo.queryAiCallLogsForExport({
		kind: String(params.get('kind') || '').trim(),
		status: String(params.get('status') || '').trim(),
		model: String(params.get('model') || '').trim(),
		startMs,
		endMs
	})

	const headers = [
		'日志ID',
		'调用类型',
		'用户账号',
		'用户昵称',
		'供应商',
		'请求模型',
		'实际模型',
		'状态',
		'耗时(ms)',
		'首字延迟(ms)',
		'PromptTokens',
		'CompletionTokens',
		'TotalTokens',
		'RAG命中数',
		'工具调用次数',
		'调用工具',
		'是否降级',
		'命中缓存',
		'摘要',
		'错误信息',
		'调用时间'
	]

	const rows = list.map((item) => [
		item.id,
		item.kind,
		item.username,
		item.nickname,
		item.provider,
		item.requestedModel,
		item.model,
		item.status,
		item.latencyMs,
		item.firstTokenMs,
		item.promptTokens,
		item.completionTokens,
		item.totalTokens,
		item.ragHits,
		item.toolCallCount,
		item.toolNames,
		item.fallbackUsed ? '是' : '否',
		item.cacheHit ? '是' : '否',
		item.summary,
		item.errorMessage,
		csvLib.formatTimestamp(item.createdAt)
	])

	csvLib.sendCsv(req, res, {
		asciiFilename: 'ai-logs.csv',
		filename: 'AI模型调用遥测日志.csv',
		headers,
		rows
	})
}

module.exports = {
	listCheckins,
	exportCheckins,
	listChatLogs,
	getChatLog,
	markChatLogBad,
	exportAiLogs
}
