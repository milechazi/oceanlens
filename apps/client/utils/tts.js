import { buildTtsUrl } from '@/api/ai.js'

/**
 * 跨端语音播报控制器（全局单例）。
 *
 * 为什么要有这一层：首页、详情页、专栏页、识别页、对话页都有朗读按钮，
 * 如果每个页面各自 new 一个音频实例，会出现好几段声音叠在一起。
 * 这里统一维护"当前在播的是谁 / 播到第几段"，全应用同一时刻只允许一个语音。
 *
 * 发声策略：
 *   1. 后端语音（uni.createInnerAudioContext 播放 /api/ai/tts?text=...）——
 *      App / 小程序端唯一可用的通道，也是 H5 在有后端时音质更好的通道；
 *   2. H5 浏览器原生 speechSynthesis —— 后端语音不可用（404、断网、未授权）时
 *      立即无缝回退，保证任何情况下点了都能出声、绝不抛错中断。
 *
 * 状态机（供 TtsButton / TtsFloatBar 订阅）：
 *   { activeId, title, playing, paused, loading, chunkIndex, totalChunks }
 *   - loading：已发起、还没出声（后端在合成 / 浏览器还没 onstart）
 *   - playing：正在播
 *   - paused：用户按了暂停（可 resume）
 *   - chunkIndex / totalChunks：长文分段进度，悬浮条上显示「第 2/5 段」
 */
const TTS_REMOTE_READY = true

/** 单次朗读的最大字数：长文由 splitSentences 分段，这里只兜底防止极端超长 */
const SPEAK_LIMIT = 8000

let activeId = ''
let playing = false
let paused = false
let loading = false
let audio = null
let utterance = null
/** 浏览器语音 onstart 缺失时的 400ms 状态补偿定时器（绑定当前 utterance） */
let browserCompTimer = null

/** 播报标题（悬浮条左侧展示），如物种名 / 文章标题 */
let activeTitle = ''
/** 当前文本切出来的段落数组与播放到的下标 */
let chunks = []
let chunkIndex = 0
/** 完整清洗后的文本，浏览器通道回退时要用 */
let fullText = ''
/** 当前生效的通道：'audio' | 'browser' | '' */
let channel = ''

const listeners = new Set()

// H5 下 uni 的 InnerAudioContext 底层是 <audio>：快速切歌/暂停会让 play() 的 Promise
// 以 AbortError 拒绝。这是"用户操作太快"的正常现象，不是故障，
// 但未捕获的 rejection 会污染控制台，所以这里只吞掉 AbortError 这一类。
// #ifdef H5
if (typeof window !== 'undefined' && !window.__cxkTtsAbortGuard) {
	window.__cxkTtsAbortGuard = true
	window.addEventListener('unhandledrejection', (event) => {
		const reason = event && event.reason
		if (reason && reason.name === 'AbortError') event.preventDefault()
	})
}
// #endif

function snapshot() {
	return {
		activeId: activeId,
		title: activeTitle,
		playing: playing,
		paused: paused,
		loading: loading,
		chunkIndex: chunkIndex,
		totalChunks: chunks.length
	}
}

function notify() {
	const state = snapshot()
	listeners.forEach((fn) => {
		try {
			fn(state)
		} catch (e) {
			// 单个订阅者出错不影响其他页面
		}
	})
}

/** 供组件判断按钮该显示"播放"还是"停止" */
export function getState() {
	return snapshot()
}

/** 订阅状态变化，返回取消订阅函数 */
export function subscribe(fn) {
	if (typeof fn !== 'function') return () => {}
	listeners.add(fn)
	fn(snapshot())
	return () => {
		listeners.delete(fn)
	}
}

/** 播报文本清洗：去多余空白；上限放到 8000 字，长文由 splitSentences 分段播报 */
export function cleanSpeakText(text) {
	return String(text || '')
		.replace(/[\s\u3000]+/g, ' ')
		.trim()
		.slice(0, SPEAK_LIMIT)
}

/**
 * 按句子切分长文本。
 *
 * 后端语音接口走 URL 传参，单次塞几百字会被截断（历史 Bug：600 字的专栏「听全文」
 * 只读前 280 字）。这里按「。！？；换行」切成自然句，再把相邻短句合并到不超过
 * maxChunk（默认 180 字）的块里，确保每一块都能完整合成、连起来读就是全文。
 * 单句本身超过 maxChunk 时按标点/逗号硬切，保证不会出现超长块。
 */
export function splitSentences(text, maxChunk = 180) {
	const raw = String(text || '').replace(/[\s\u3000]+/g, ' ').trim()
	if (!raw) return []
	const limit = Math.max(40, Number(maxChunk) || 180)

	// 先在句末标点处切开，保留标点
	const sentences = raw
		.replace(/([。！？；!?;])/g, '$1\u0001')
		.split('\u0001')
		.map((item) => item.trim())
		.filter(Boolean)

	const result = []
	let current = ''
	const push = (piece) => {
		if (!piece) return
		if ((current + piece).length <= limit) {
			current += piece
			return
		}
		if (current) {
			result.push(current)
			current = ''
		}
		// 单句仍然超长：按逗号再切，仍超长就按字数硬切
		if (piece.length <= limit) {
			current = piece
			return
		}
		const parts = piece
			.replace(/([，,、])/g, '$1\u0002')
			.split('\u0002')
			.map((item) => item.trim())
			.filter(Boolean)
		let buffer = ''
		parts.forEach((part) => {
			if ((buffer + part).length <= limit) {
				buffer += part
				return
			}
			if (buffer) result.push(buffer)
			let rest = part
			while (rest.length > limit) {
				result.push(rest.slice(0, limit))
				rest = rest.slice(limit)
			}
			buffer = rest
		})
		current = buffer
	}

	sentences.forEach(push)
	if (current) result.push(current)
	return result.filter((item) => item.length > 0)
}

/** 清空所有状态（不发声音） */
function reset() {
	clearBrowserCompTimer()
	utterance = null
	activeId = ''
	playing = false
	paused = false
	loading = false
	activeTitle = ''
	chunks = []
	chunkIndex = 0
	fullText = ''
	channel = ''
	notify()
}

function destroyAudio() {
	if (!audio) return
	// 先摘下当前句柄：uni H5 的 stop()/destroy() 会同步触发 onStop，
	// 回调中若再进来必须是无操作，不能递归销毁，也不能误把当前播报 reset 掉。
	const ctx = audio
	audio = null
	try {
		ctx.stop()
	} catch (e) {}
	try {
		ctx.destroy()
	} catch (e) {}
}

function clearBrowserCompTimer() {
	if (browserCompTimer) {
		clearTimeout(browserCompTimer)
		browserCompTimer = null
	}
}

function cancelSpeech() {
	// 先摘掉旧 utterance 引用，再 cancel：旧 onend/onerror 回调据此识别"已不是当前朗读"
	utterance = null
	clearBrowserCompTimer()
	// #ifdef H5
	if (typeof window !== 'undefined' && window.speechSynthesis) {
		try {
			window.speechSynthesis.cancel()
		} catch (e) {}
	}
	// #endif
}

/** 停止当前播报（任何渠道），并广播状态 */
export function stop() {
	destroyAudio()
	cancelSpeech()
	reset()
}

/**
 * 暂停：声音保留在当前段的位置，可 resume 继续。
 * 后端音频走 InnerAudioContext.pause()，浏览器走 speechSynthesis.pause()。
 */
export function pause() {
	if (!activeId || paused) return false
	paused = true
	playing = false

	// 还没真正出声就点暂停：直接销毁音频句柄，恢复时从当前段重播。
	// 不要在 play() 尚未完成时调 pause()——底层 <audio> 会抛
	// AbortError: The play() request was interrupted by a call to pause()
	if (channel === 'audio' && audio && loading) {
		destroyAudio()
		loading = false
		notify()
		return true
	}

	try {
		if (channel === 'audio' && audio) {
			audio.pause()
		} else {
			// #ifdef H5
			if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.pause()
			// #endif
		}
	} catch (e) {
		loading = false
		notify()
		return true
	}
	loading = false
	notify()
	return true
}

/** 继续播放（从暂停位置接着播） */
export function resume() {
	if (!activeId || !paused) return false
	paused = false

	// 暂停时若已销毁句柄（见 pause 的 loading 分支），从当前段重新起播
	if (channel === 'audio' && !audio) {
		startAudioAt(chunkIndex)
		return true
	}

	try {
		if (channel === 'audio' && audio) {
			const maybePromise = audio.play()
			if (maybePromise && typeof maybePromise.catch === 'function') maybePromise.catch(() => {})
		} else {
			// #ifdef H5
			if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.resume()
			// #endif
		}
	} catch (e) {
		return false
	}
	playing = true
	notify()
	return true
}

/* ============================ 两条发声通道 ============================ */

/** H5 原生语音合成；不可用时返回 false 让上层收尾 */
function speakByBrowser(id, text) {
	// #ifdef H5
	if (typeof window === 'undefined' || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== 'function') {
		return false
	}
	try {
		clearBrowserCompTimer()
		utterance = null
		window.speechSynthesis.cancel()
		const item = new window.SpeechSynthesisUtterance(text)
		item.lang = 'zh-CN'
		item.rate = 1.0
		item.pitch = 1.0
		item.onstart = () => {
			if (activeId !== id || utterance !== item) return
			clearBrowserCompTimer()
			loading = false
			// 加载期间用户已点暂停：迟到 onstart 只能结束 loading，必须保留 paused 状态
			if (paused) {
				playing = false
				notify()
				return
			}
			playing = true
			paused = false
			notify()
		}
		item.onend = () => {
			if (activeId !== id || utterance !== item) return
			reset()
		}
		item.onerror = () => {
			if (activeId !== id || utterance !== item) return
			reset()
		}
		utterance = item
		channel = 'browser'
		window.speechSynthesis.speak(item)
		// 有些浏览器不触发 onstart，这里补一次状态；定时器绑定当前 utterance，旧朗读不得污染新朗读
		browserCompTimer = setTimeout(() => {
			browserCompTimer = null
			if (activeId !== id || utterance !== item || paused || !loading) return
			loading = false
			playing = true
			notify()
		}, 400)
		return true
	} catch (e) {
		return false
	}
	// #endif
	// #ifndef H5
	return false
	// #endif
}

/** 后端音频不可用时，从当前段起改用浏览器合成 */
function fallbackToBrowser() {
	if (!activeId) return
	const text = chunks.length ? chunks.slice(chunkIndex).join('') : fullText
	if (!text) {
		reset()
		return
	}
	const ok = speakByBrowser(activeId, text)
	if (!ok) {
		reset()
		return
	}
}

/**
 * 从第 index 段开始播（后端音频通道）。
 * 段与段之间靠 onEnded 接力：index+1 越界就说明整篇播完，收尾。
 */
function startAudioAt(index) {
	const id = activeId
	if (!id) return
	if (index >= chunks.length) {
		destroyAudio()
		reset()
		return
	}

	chunkIndex = index
	paused = false
	loading = true
	playing = false
	notify()

	let ctx = null
	try {
		ctx = uni.createInnerAudioContext()
	} catch (e) {
		fallbackToBrowser()
		return
	}

	audio = ctx
	channel = 'audio'
	ctx.autoplay = false
	ctx.src = buildTtsUrl(chunks[index])

	ctx.onCanplay(() => {
		if (audio !== ctx || activeId !== id) return
		loading = false
		notify()
	})
	ctx.onPlay(() => {
		if (audio !== ctx || activeId !== id) return
		loading = false
		playing = true
		paused = false
		notify()
	})
	ctx.onEnded(() => {
		if (audio !== ctx || activeId !== id) return
		destroyAudio()
		startAudioAt(index + 1)
	})
	ctx.onStop(() => {
		if (audio !== ctx || activeId !== id) return
		destroyAudio()
		reset()
	})
	ctx.onError(() => {
		if (audio !== ctx || activeId !== id) return
		// 后端语音不可用：立刻换浏览器合成，不向页面抛错
		destroyAudio()
		fallbackToBrowser()
	})

	try {
		const maybePromise = ctx.play()
		// H5 下 InnerAudioContext 底层是 <audio>，play() 返回 Promise；
		// 用户快速点暂停会打断它并抛 AbortError，这里必须接住，否则控制台会报错
		if (maybePromise && typeof maybePromise.catch === 'function') {
			maybePromise.catch(() => {})
		}
	} catch (e) {
		destroyAudio()
		fallbackToBrowser()
	}
}

/**
 * 回退重听上一段。
 * chunkIndex > 0 时退回上一段；已经在第 0 段就从头重播本段。
 */
export function replayPrev() {
	if (!activeId || !chunks.length) return false
	const target = chunkIndex > 0 ? chunkIndex - 1 : 0
	destroyAudio()
	cancelSpeech()
	chunkIndex = target
	paused = false

	if (channel === 'browser') {
		// 浏览器通道一次读一段：从目标段起重新合成
		const text = chunks.slice(target).join('')
		const ok = speakByBrowser(activeId, text)
		if (!ok) reset()
		return ok
	}

	startAudioAt(target)
	return true
}

/** 设备是否具备浏览器语音合成能力（H5 才有） */
function canUseBrowserSpeech() {
	// #ifdef H5
	return typeof window !== 'undefined' && !!window.speechSynthesis
	// #endif
	// #ifndef H5
	return false
	// #endif
}

/**
 * 播放指定文本。
 * @param {string} id    业务侧唯一标识（如 'detail-12'），用于判断"这条是不是正在播"
 * @param {string} text  要朗读的文本
 * @param {string} title 可选标题，悬浮控制条上展示（物种名 / 文章标题 / "AI 回答"）
 * @returns {boolean}    是否成功发起播报（false 表示既没有后端音频也没有浏览器语音）
 */
export function speak(id, text, title) {
	const key = String(id || '')
	const content = cleanSpeakText(text)
	if (!key || !content) return false

	// 同一段内容再次点击 = 停止，交互上最符合直觉
	if (activeId === key && (playing || loading || paused)) {
		stop()
		return false
	}

	destroyAudio()
	cancelSpeech()

	activeId = key
	activeTitle = String(title || '')
	fullText = content
	chunks = splitSentences(content, 180)
	chunkIndex = 0
	paused = false
	loading = true
	playing = false
	channel = ''
	notify()

	// 策略顺序：能走后端且允许时优先后端；否则浏览器合成；两者都不行就收尾
	const tryBrowser = () => {
		if (activeId !== key) return
		const ok = speakByBrowser(key, content)
		if (!ok) {
			reset()
			return
		}
	}

	const remoteAllowed = !canUseBrowserSpeech() || TTS_REMOTE_READY
	if (remoteAllowed) {
		// 长文分段：每段不超过 180 字，逐段接力播完，不再被 280 字截断
		startAudioAt(0)
	} else {
		tryBrowser()
	}

	return true
}

/** 同一个按钮在"播放/停止"之间切换 */
export function toggle(id, text, title) {
	if (activeId === String(id || '') && (playing || loading || paused)) {
		stop()
		return false
	}
	return speak(id, text, title)
}

export default { speak, stop, toggle, pause, resume, replayPrev, getState, subscribe, cleanSpeakText, splitSentences }
