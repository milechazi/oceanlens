import { AUTH_MODE } from '@/config/app.js'
import { KEYS, readJSON, remove, writeJSON } from '@/utils/storage.js'
import { fetchFavorites, addFavorite, removeFavorite, clearFavorites as clearRemoteFavorites } from '@/api/user.js'
import { toast } from '@/utils/toast.js'
import { logWarn } from '@/utils/logger.js'

/**
 * 每个 (uid, id) 的远端同步状态：同一时刻最多一个请求在飞，
 * desired 始终记录用户最后一次点击后的本地状态。
 */
const favoriteSyncStates = {}

function syncKey(uid, id) {
	return String(uid) + ':' + String(id)
}

/** 把失败的那一次操作回滚到相反状态；若之后本地已被改成别的状态则不覆盖 */
function rollbackFavorite(uid, id, attemptedState) {
	const key = KEYS.favorites(uid)
	const target = String(id)
	const current = listFavoriteItems(uid)
	const index = current.findIndex((item) => item.id === target)
	const stillFavorite = index >= 0
	if (stillFavorite !== attemptedState) return
	if (attemptedState) current.splice(index, 1)
	else current.unshift({ id: target, createdAt: Date.now() })
	writeJSON(key, current)
}

/**
 * 串行对齐某一收藏条目的远端状态：
 * 快速连点时，第一个请求返回后若发现用户已再次点击，就按最新本地状态再补发一次；
 * 这样即使先发的请求后到，服务端最终也会落在最后一次点击的结果上。
 */
async function runFavoriteSync(uid, id, key, state) {
	try {
		while (state.desired !== null) {
			const want = state.desired
			let failed = null
			try {
				if (want) await addFavorite(id)
				else await removeFavorite(id)
			} catch (e) {
				failed = e
			}
			if (failed) {
				if (state.desired === want) {
					rollbackFavorite(uid, id, want)
					state.desired = null
					toast((failed && failed.message) || '收藏同步失败')
				}
				// 若期间已有新的点击，继续循环，把最新意图同步到服务端
			} else if (state.desired === want) {
				state.desired = null
			}
		}
	} finally {
		state.syncing = false
		const settledFavorite = isFavorite(uid, id)
		const listeners = state.listeners.splice(0)
		listeners.forEach((listener) => {
			try {
				listener(settledFavorite)
			} catch (e) {
				logWarn('[favorites] 收藏状态回调异常', e)
			}
		})
		if (state.desired === null) delete favoriteSyncStates[key]
	}
}

function queueFavoriteSync(uid, id, onSettled) {
	const key = syncKey(uid, id)
	let state = favoriteSyncStates[key]
	if (!state) {
		state = { syncing: false, desired: null, listeners: [] }
		favoriteSyncStates[key] = state
	}
	if (typeof onSettled === 'function') state.listeners.push(onSettled)
	state.desired = isFavorite(uid, id)
	if (!state.syncing) {
		state.syncing = true
		runFavoriteSync(uid, id, key, state).catch((e) => {
			logWarn('[favorites] 收藏同步异常', e)
		})
	}
}

/**
 * 收藏按用户隔离，本地存 [{ id, createdAt }]。
 * - local 模式：只读写 favorites:<uid>；
 * - http 模式：本地缓存先更新（页面立即响应），再异步同步服务端，失败回滚。
 *
 * 旧格式是纯字符串数组 ['1','2']，读的时候自动升级成新结构，写回一次即成新格式。
 */
function normalizeItems(raw) {
	if (!Array.isArray(raw)) return { items: [], changed: false }
	let changed = false
	const items = []
	raw.forEach((entry) => {
		if (entry === undefined || entry === null || entry === '') {
			changed = true
			return
		}
		if (typeof entry === 'object') {
			if (!entry.id && entry.id !== 0) {
				changed = true
				return
			}
			items.push({
				id: String(entry.id),
				createdAt: Number(entry.createdAt) || Date.now()
			})
			return
		}
		// 旧的纯字符串数组
		changed = true
		items.push({ id: String(entry), createdAt: Date.now() })
	})
	return { items, changed }
}

/** 收藏明细 [{ id, createdAt }]，按收藏时间新→旧 */
export function listFavoriteItems(uid) {
	if (!uid) return []
	const key = KEYS.favorites(uid)
	const { items, changed } = normalizeItems(readJSON(key, []))
	if (changed) writeJSON(key, items)
	return items.sort((a, b) => b.createdAt - a.createdAt)
}

/** 只关心 id 集合时用它（isFavorite / 列表标记） */
export function listFavorites(uid) {
	return listFavoriteItems(uid).map((item) => item.id)
}

export function isFavorite(uid, id) {
	if (!uid || id === undefined || id === null) return false
	return listFavorites(uid).indexOf(String(id)) >= 0
}

/**
 * 返回操作后的乐观状态：true = 已收藏，false = 已取消。
 * onSettled(optional) 会在该条目的远端同步/失败回滚全部落定后收到最终本地状态。
 */
export function toggleFavorite(uid, id, onSettled) {
	if (!uid || id === undefined || id === null) return false
	const key = KEYS.favorites(uid)
	const items = listFavoriteItems(uid)
	const target = String(id)
	const index = items.findIndex((item) => item.id === target)
	const nextFavorite = index < 0

	if (nextFavorite) items.unshift({ id: target, createdAt: Date.now() })
	else items.splice(index, 1)
	writeJSON(key, items)

	if (AUTH_MODE === 'http') {
		queueFavoriteSync(uid, id, onSettled)
	} else if (typeof onSettled === 'function') {
		onSettled(nextFavorite)
	}

	return nextFavorite
}

export function countFavorites(uid) {
	return listFavoriteItems(uid).length
}

/** 退出登录时用：整条键删掉，不是写成空数组 */
export function dropLocalFavorites(uid) {
	if (!uid) return
	remove(KEYS.favorites(uid))
}

/**
 * 删掉远端全部收藏并清本地。
 * local 模式只清本地；http 模式先清服务端，失败直接抛给调用方。
 */
export async function clearFavorites(uid) {
	if (!uid) return
	if (AUTH_MODE === 'http') await clearRemoteFavorites()
	writeJSON(KEYS.favorites(uid), [])
}

/**
 * 登录后把服务端收藏并回本地（并集，不删用户数据）。
 * local 模式直接返回；失败由调用方兜底。
 */
export async function syncFavorites(uid) {
	if (AUTH_MODE !== 'http' || !uid) return []
	const local = listFavorites(uid)
	const result = await fetchFavorites()
	const remote = remoteItems(result)
	const serverIds = remote.map((item) => item.id)

	// 服务端有时间的用服务端时间，本地独有的保留本地时间
	const byId = {}
	remote.forEach((item) => {
		byId[item.id] = item.createdAt
	})
	const localItems = listFavoriteItems(uid)
	localItems.forEach((item) => {
		if (!byId[item.id]) byId[item.id] = item.createdAt
	})
	const merged = Object.keys(byId)
		.map((id) => ({ id: id, createdAt: byId[id] }))
		.sort((a, b) => b.createdAt - a.createdAt)
	writeJSON(KEYS.favorites(uid), merged)

	// 本地有、服务端没有的，补传一次，完成 local -> http 的迁移
	const missing = local.filter((id) => serverIds.indexOf(id) < 0)
	for (const id of missing) {
		try {
			await addFavorite(id)
		} catch (e) {
			logWarn('[favorites] 补传失败 ' + id, e)
		}
	}
	return merged.map((item) => item.id)
}

/**
 * 进收藏 Tab 时用服务端数据覆盖本地缓存。
 * 与 syncFavorites 的区别：这里以服务端为准（真的解除收藏会消失），
 * 浏览器里残留的本地缓存不会复活已经删掉的收藏。
 */
export async function refreshFavoritesFromServer(uid) {
	if (AUTH_MODE !== 'http' || !uid) return listFavorites(uid)
	const result = await fetchFavorites()
	const items = remoteItems(result)
	writeJSON(KEYS.favorites(uid), items)
	return items.map((item) => item.id)
}

/** 服务端可能给 items（带时间）也可能只给 ids（老接口） */
function remoteItems(result) {
	if (result && Array.isArray(result.items)) {
		return result.items
			.map((item) => ({
				id: String(item && item.speciesId),
				createdAt: Number(item && item.createdAt) || Date.now()
			}))
			.filter((item) => item.id && item.id !== 'undefined')
			.sort((a, b) => b.createdAt - a.createdAt)
	}
	const ids = result && Array.isArray(result.ids) ? result.ids : []
	return ids.map((id) => ({ id: String(id), createdAt: Date.now() }))
}
