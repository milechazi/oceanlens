// identity 包含账号档案与凭据，access 包含分组、标签、权限覆盖和会话。
// inviteLinks 仅计核销归属，不删除邀请码或重置核销次数。
const ACCOUNT_CATEGORIES = Object.freeze([
	'identity', 'devices', 'access', 'inviteLinks', 'favorites', 'spotFavorites',
	'recognitions', 'checkins', 'feedbacks', 'chatLogs', 'aiCallLogs'
])
const HISTORY_ONLY = new Set(['identity', 'devices', 'access', 'inviteLinks'])
const AGGREGATABLE = new Set(['recognitions', 'checkins', 'feedbacks', 'chatLogs', 'aiCallLogs'])
const SENSITIVE = new Set(['recognitions', 'checkins'])

function reject(code, category) {
	const error = new Error(code)
	error.code = code
	if (category) error.category = category
	throw error
}

function isRecord(value) {
	if (!value || typeof value !== 'object') return false
	const prototype = Object.getPrototypeOf(value)
	return prototype === null || prototype === Object.prototype
}

function checkMap(map, keys, code) {
	if (!isRecord(map) || Object.keys(map).some(key => !keys.includes(key))) reject(code)
}

function checkAccount(account) {
	if (!isRecord(account) || !Object.hasOwn(account, 'id') || !Object.hasOwn(account, 'state') ||
		typeof account.id !== 'string' || !account.id || account.id.trim() !== account.id) {
		reject('INVALID_ACCOUNT')
	}
	if (account.state === 'merged') reject('ACCOUNT_ALREADY_MERGED')
	if (!['active', 'disabled', 'banned'].includes(account.state)) reject('INVALID_ACCOUNT_STATE')
}

function readCount(map, category) {
	if (!Object.hasOwn(map, category) || !Number.isSafeInteger(map[category]) || map[category] < 0) {
		reject('INVALID_COUNT', category)
	}
	return map[category]
}

function previewMerge(category, count, duplicateCount, choice) {
	// 只读历史始终完整保留。去重只影响目标新增数，已有记录不被覆盖。
	if (choice === 'history') return 0
	if (HISTORY_ONLY.has(category)) reject('HISTORY_ONLY', category)
	if (choice !== (duplicateCount ? 'deduplicate' : 'copy')) reject('INVALID_MERGE_CHOICE', category)
	return count - duplicateCount
}

function checkDeletion(category, choice, fullDeletion, count) {
	if (choice === 'keep') {
		if (fullDeletion && count > 0) reject('DETAILS_WOULD_REMAIN', category)
		return
	}
	// aggregate 只保留 0004 支持的匿名汇总，原始明细仍全部清理。
	if (choice === 'aggregate' && AGGREGATABLE.has(category)) return
	if (choice !== 'delete') reject('INVALID_DELETE_CHOICE', category)
}

function previewDelay(merge, fullDeletion, selected, affectedCount, threshold, requested) {
	const reasons = []
	if (merge) reasons.push('merge')
	if (fullDeletion) reasons.push('full_deletion')
	if (selected.length > 1) reasons.push('multiple_categories')
	if (selected.some(category => SENSITIVE.has(category))) reasons.push('sensitive_records')
	if (!Number.isSafeInteger(threshold) || threshold <= 0) reasons.push('unknown_batch_threshold')
	else if (affectedCount >= threshold) reasons.push('large_batch')

	const minimumDelayMinutes = reasons.length ? 24 * 60 : 5
	const delayMinutes = requested === undefined ? minimumDelayMinutes : requested
	if (!Number.isSafeInteger(delayMinutes * 60000) || !Number.isSafeInteger(delayMinutes) || delayMinutes < minimumDelayMinutes) {
		reject('INVALID_DELAY')
	}
	return { risk: reasons.length ? 'high' : 'normal', reasons, minimumDelayMinutes, delayMinutes }
}

/**
 * facts 由服务端生成，禁止从请求体合并。source 和合并时的 target 均为 { id, state }。
 * relationsConfirmed 必须覆盖双方归属、actor_key、未知外键与历史合并链。
 * counts 为每类来源明细数，合并另传 duplicates（命中目标的来源条数），零也要显式传入。
 * largeBatchThreshold 为服务端定义的大批量起始条数，未配置时按高风险处理。
 * request = { operation: 'delete' | 'merge', choices: { [category]: choice }, delayMinutes? }。
 * 删除未选项默认 keep，删除 identity 即完整删除。合并每个非空类别都要显式决定。
 * 失败抛出带 code 和可选 category 的错误。摘要仅供展示，无授权或执行效力。
 */
function previewAccountOperation(facts, request) {
	checkMap(request, ['operation', 'choices', 'delayMinutes'], 'INVALID_REQUEST')
	if (!Object.hasOwn(request, 'operation') || !['merge', 'delete'].includes(request.operation)) reject('INVALID_OPERATION')
	if (!Object.hasOwn(request, 'choices')) reject('INVALID_SCOPE')
	const { operation, choices } = request
	checkMap(choices, ACCOUNT_CATEGORIES, 'INVALID_SCOPE')
	if (!Object.keys(choices).length) reject('EMPTY_SCOPE')
	const merge = operation === 'merge'
	const fullDeletion = !merge && Object.hasOwn(choices, 'identity') && choices.identity === 'delete'

	if (!isRecord(facts) || !Object.hasOwn(facts, 'relationsConfirmed') || facts.relationsConfirmed !== true) {
		reject('UNCONFIRMED_RELATIONS')
	}
	checkAccount(facts.source)
	checkMap(facts.counts, ACCOUNT_CATEGORIES, 'INVALID_COUNTS')
	if (merge) {
		checkAccount(facts.target)
		if (facts.source.id === facts.target.id) reject('SELF_MERGE')
		checkMap(facts.duplicates, ACCOUNT_CATEGORIES, 'INVALID_DUPLICATES')
	} else if (facts.target !== undefined || facts.duplicates !== undefined) {
		reject('UNEXPECTED_MERGE_DATA')
	}

	const items = []
	const selected = []
	let affectedCount = 0
	for (const category of ACCOUNT_CATEGORIES) {
		const count = readCount(facts.counts, category)
		if (category === 'identity' && count !== 1) reject('INVALID_COUNT', category)
		const duplicateCount = merge ? readCount(facts.duplicates, category) : 0
		if (duplicateCount > count) reject('INVALID_DUPLICATES', category)
		const specified = Object.hasOwn(choices, category)
		if (merge && count > 0 && !specified) reject('MISSING_MERGE_CHOICE', category)
		const choice = specified ? choices[category] : (merge ? 'history' : 'keep')
		const item = { category, count, duplicateCount, choice }
		if (merge) item.targetAdditions = previewMerge(category, count, duplicateCount, choice)
		else checkDeletion(category, choice, fullDeletion, count)
		items.push(item)
		if (choice !== 'keep' && choice !== 'history') {
			selected.push(category)
			affectedCount += count
			if (!Number.isSafeInteger(affectedCount)) reject('COUNT_OVERFLOW')
		}
	}
	if (!merge && !affectedCount) reject('EMPTY_SCOPE')

	const delay = previewDelay(merge, fullDeletion, selected, affectedCount, facts.largeBatchThreshold, request.delayMinutes)
	const summary = { previewOnly: true, operation, fullDeletion, items, ...delay }
	if (merge) {
		summary.sourceAfterMerge = { state: 'merged', readOnly: true, canLogin: false, canReassign: false }
		summary.transferAccess = false
	}
	return summary
}

module.exports = { ACCOUNT_CATEGORIES, previewAccountOperation }
