/**
 * 进程内滑动窗口限流。
 * 课程作业单进程足够；重启后计数归零。
 */
const buckets = new Map()

function prune(key, windowMs) {
	const now = Date.now()
	const list = (buckets.get(key) || []).filter((time) => now - time < windowMs)
	if (list.length) buckets.set(key, list)
	else buckets.delete(key)
	return list
}

function tooMany(key, limit, windowMs) {
	return prune(key, windowMs).length >= limit
}

function record(key) {
	const list = buckets.get(key) || []
	list.push(Date.now())
	buckets.set(key, list)
}

function reset(key) {
	buckets.delete(key)
}

function resetAccount(userId) {
	for (const prefix of ['pwd', 'del-account', 'feedback', 'ai-chat', 'ai-identify', 'provider', 'ws-chat', 'tts']) {
		reset(prefix + ':' + userId)
	}
}

const timer = setInterval(() => {
	const now = Date.now()
	for (const [key, list] of buckets.entries()) {
		if (!list.length || now - list[list.length - 1] > 10 * 60 * 1000) buckets.delete(key)
	}
}, 5 * 60 * 1000)
if (typeof timer.unref === 'function') timer.unref()

module.exports = { tooMany, record, reset, resetAccount }
