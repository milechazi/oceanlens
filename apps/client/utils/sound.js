import { useSettingsStore } from '@/stores/settings.js'

// #ifdef APP-PLUS
// App-Plus 仅打包 3 个小 WAV（合计 14.5 KB）；H5 分支条件编译后不会带上这些资源。
import rippleSound from '@/assets/sounds/ripple.wav'
import dropSound from '@/assets/sounds/drop.wav'
import sonarSound from '@/assets/sounds/sonar.wav'
// #endif

/** 默认音量克制在 20%–35%，不抢 TTS 与视频原声 */
const MASTER_VOLUME = 0.28

let h5AudioContext = null
let appAudioPool = null

function settingsStore() {
	try {
		return useSettingsStore()
	} catch (e) {
		return null
	}
}

function feedbackEnabled(key) {
	const store = settingsStore()
	return !store || store[key] !== false
}

// #ifdef H5
function ensureH5AudioContext() {
	if (typeof window === 'undefined') return null
	const Ctor = window.AudioContext || window.webkitAudioContext
	if (!Ctor) return null
	if (!h5AudioContext || h5AudioContext.state === 'closed') {
		h5AudioContext = new Ctor()
	}
	if (h5AudioContext.state === 'suspended') {
		try {
			const resumed = h5AudioContext.resume()
			if (resumed && typeof resumed.catch === 'function') resumed.catch(() => {})
		} catch (e) {}
	}
	return h5AudioContext
}

function scheduleH5Tone(ctx, dest, now, options) {
	const {
		type = 'sine',
		from = 440,
		to = from,
		start = 0,
		duration = 0.2,
		attack = 0.014,
		gain = 0.5
	} = options || {}
	try {
		const osc = ctx.createOscillator()
		const env = ctx.createGain()
		const t0 = now + start
		osc.type = type
		osc.frequency.setValueAtTime(from, t0)
		if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, t0 + duration)
		env.gain.setValueAtTime(0.0001, t0)
		env.gain.linearRampToValueAtTime(gain, t0 + Math.min(attack, duration * 0.4))
		env.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
		osc.connect(env)
		env.connect(dest)
		osc.start(t0)
		osc.stop(t0 + duration + 0.04)
	} catch (e) {}
}

/** H5：0 KB 静态资源，全部用 Web Audio API 实时合成 */
function playH5Feedback(kind) {
	const ctx = ensureH5AudioContext()
	if (!ctx) return
	const now = ctx.currentTime + 0.012
	const master = ctx.createGain()
	master.gain.value = MASTER_VOLUME
	master.connect(ctx.destination)
	if (kind === 'drop') {
		scheduleH5Tone(ctx, master, now, { type: 'sine', from: 760, to: 1380, duration: 0.24, attack: 0.006, gain: 0.56 })
		scheduleH5Tone(ctx, master, now, { type: 'triangle', from: 1520, to: 1960, start: 0.012, duration: 0.17, attack: 0.006, gain: 0.18 })
		setTimeout(() => { try { master.disconnect() } catch (e) {} }, 650)
		return
	}
	if (kind === 'sonar') {
		scheduleH5Tone(ctx, master, now, { type: 'sine', from: 660, to: 600, duration: 0.3, attack: 0.025, gain: 0.48 })
		scheduleH5Tone(ctx, master, now, { type: 'sine', from: 600, to: 560, start: 0.11, duration: 0.24, attack: 0.02, gain: 0.21 })
		scheduleH5Tone(ctx, master, now, { type: 'sine', from: 540, to: 510, start: 0.22, duration: 0.2, attack: 0.02, gain: 0.1 })
		setTimeout(() => { try { master.disconnect() } catch (e) {} }, 850)
		return
	}
	if (kind === 'error') {
		scheduleH5Tone(ctx, master, now, { type: 'triangle', from: 190, to: 118, duration: 0.18, attack: 0.006, gain: 0.56 })
		scheduleH5Tone(ctx, master, now, { type: 'sine', from: 110, to: 88, start: 0.015, duration: 0.2, attack: 0.01, gain: 0.22 })
		setTimeout(() => { try { master.disconnect() } catch (e) {} }, 650)
		return
	}
	// 默认 ripple：轻水波
	scheduleH5Tone(ctx, master, now, { type: 'sine', from: 520, to: 370, duration: 0.22, attack: 0.03, gain: 0.48 })
	scheduleH5Tone(ctx, master, now, { type: 'triangle', from: 780, to: 600, start: 0.02, duration: 0.18, attack: 0.025, gain: 0.21 })
	setTimeout(() => { try { master.disconnect() } catch (e) {} }, 700)
}
// #endif

// #ifdef APP-PLUS
const APP_CUES = {
	ripple: { file: rippleSound, volume: 0.28, rate: 1 },
	drop: { file: dropSound, volume: 0.30, rate: 1 },
	sonar: { file: sonarSound, volume: 0.26, rate: 1 },
	// 3 个文件额度内，错误低音复用 ripple 文件并降速播放
	error: { file: rippleSound, volume: 0.34, rate: 0.62 }
}

/** App-Plus：单实例池化，避免每次播放都新建 InnerAudioContext */
function ensureAppAudioPool() {
	if (appAudioPool) return appAudioPool
	appAudioPool = {}
	Object.keys(APP_CUES).forEach((kind) => {
		try {
			const ctx = uni.createInnerAudioContext()
			ctx.src = APP_CUES[kind].file
			ctx.autoplay = false
			ctx.loop = false
			ctx.onError(() => {})
			appAudioPool[kind] = ctx
		} catch (e) {}
	})
	return appAudioPool
}

function playAppFeedback(kind) {
	const pool = ensureAppAudioPool()
	const cue = APP_CUES[kind] || APP_CUES.ripple
	const ctx = pool && pool[kind]
	if (!ctx) return
	try {
		ctx.stop()
		ctx.volume = cue.volume
		ctx.playbackRate = cue.rate
		const played = ctx.play()
		if (played && typeof played.catch === 'function') played.catch(() => {})
	} catch (e) {}
}
// #endif

/**
 * 播放反馈音。`haptic` 为 true 时同时触发轻震；
 * 轻音效和轻震各自受设置页开关控制，互不连带。
 */
export function playFeedback(kind = 'ripple', options = {}) {
	if (feedbackEnabled('soundEnabled')) {
		// #ifdef H5
		playH5Feedback(kind)
		// #endif
		// #ifdef APP-PLUS
		playAppFeedback(kind)
		// #endif
	}
	if (options && options.haptic) hapticFeedback()
}

/** 轻震颤：App-Plus 使用 uni.vibrateShort，H5 在支持时使用浏览器轻震 */
export function hapticFeedback() {
	if (!feedbackEnabled('hapticEnabled')) return
	// #ifdef APP-PLUS
	try {
		const ret = uni.vibrateShort({ type: 'light' })
		if (ret && typeof ret.catch === 'function') ret.catch(() => {})
	} catch (e) {}
	// #endif
	// #ifdef H5
	try {
		if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
			navigator.vibrate(12)
		}
	} catch (e) {}
	// #endif
}

/** 应用退到后台时释放音频上下文与 App-Plus 音频池，避免长期持有造成泄漏 */
export function releaseFeedbackAudio() {
	// #ifdef H5
	if (h5AudioContext) {
		try {
			h5AudioContext.close()
		} catch (e) {}
		h5AudioContext = null
	}
	// #endif
	// #ifdef APP-PLUS
	if (appAudioPool) {
		Object.keys(appAudioPool).forEach((kind) => {
			try {
				const ctx = appAudioPool[kind]
				if (ctx) {
					ctx.stop()
					ctx.destroy()
				}
			} catch (e) {}
		})
		appAudioPool = null
	}
	// #endif
}
