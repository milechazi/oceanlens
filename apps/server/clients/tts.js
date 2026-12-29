const crypto = require('node:crypto')
const { getAccessToken, isBaiduConfigured } = require('./baidu')
const { CODES, HttpError } = require('../core/errors')

/**
 * 中文语音合成（MP3）。
 * 主通道：百度短文本在线语音合成（复用识别应用的 access_token）；
 * 回退：免 Key 在线中文 TTS（有道 dictvoice / 百度翻译 gettts）。
 * 最近 60 条音频 Buffer 走内存 LRU，命中直接返回。
 */

const CACHE_LIMIT = 60
const TIMEOUT = 12000
const BAIDU_TTS_URL = 'https://tsn.baidu.com/text2audio'
const YOUDAO_TTS_URL = 'https://dict.youdao.com/dictvoice'
const BAIDU_FANYI_TTS_URL = 'https://fanyi.baidu.com/gettts'

const cache = new Map()

function cacheKey(text) {
	return crypto.createHash('sha1').update(text).digest('hex')
}

function cacheGet(key) {
	if (!cache.has(key)) return null
	const buffer = cache.get(key)
	// LRU：命中后挪到队尾
	cache.delete(key)
	cache.set(key, buffer)
	return buffer
}

function cacheSet(key, buffer) {
	cache.set(key, buffer)
	while (cache.size > CACHE_LIMIT) {
		const oldest = cache.keys().next().value
		cache.delete(oldest)
	}
}

async function fetchAudio(url, signal, options = {}) {
	signal?.throwIfAborted()
	const timeout = AbortSignal.timeout(TIMEOUT)
	const res = await fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
	const type = String(res.headers.get('content-type') || '')
	const buffer = Buffer.from(await res.arrayBuffer())
	if (!res.ok) throw new Error('HTTP ' + res.status)
	if (type.indexOf('audio/') !== 0) throw new Error('返回的不是音频：' + type.slice(0, 80))
	if (buffer.length <= 500) throw new Error('音频过短')
	return buffer
}

async function baiduTts(text, signal) {
	const token = await getAccessToken(signal)
	const form = new URLSearchParams({
		tex: text,
		tok: token,
		cuid: 'cxk-ocean-tts',
		ctp: '1',
		lan: 'zh',
		spd: '5',
		pit: '5',
		vol: '5',
		per: '0',
		aue: '3'
	})
	return fetchAudio(BAIDU_TTS_URL, signal, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body: form.toString()
	})
}

async function youdaoFallback(text, signal) {
	return fetchAudio(YOUDAO_TTS_URL + '?le=zh&audio=' + encodeURIComponent(text), signal)
}

async function baiduFanyiFallback(text, signal) {
	return fetchAudio(
		BAIDU_FANYI_TTS_URL + '?lan=zh&spd=5&source=web&text=' + encodeURIComponent(text), signal
	)
}

async function synthesizeWithMeta(text, signal) {
	signal?.throwIfAborted()
	const startedAt = Date.now()
	const key = cacheKey(text)
	const cached = cacheGet(key)
	if (cached) {
		return {
			buffer: cached,
			meta: {
				channel: 'cache',
				model: 'tts-lru-cache',
				cacheHit: true,
				fallbackUsed: false,
				latencyMs: Date.now() - startedAt
			}
		}
	}

	const channels = []
	if (isBaiduConfigured()) channels.push(['baidu', baiduTts])
	channels.push(['youdao', youdaoFallback])
	channels.push(['baidu-fanyi', baiduFanyiFallback])

	let buffer = null
	let usedChannel = ''
	let channelIndex = -1
	for (let i = 0; i < channels.length; i += 1) {
		signal?.throwIfAborted()
		const [name, run] = channels[i]
		try {
			buffer = await run(text, signal)
			signal?.throwIfAborted()
			if (buffer) {
				usedChannel = name
				channelIndex = i
				console.log('[tts] ' + name + ' ok ' + buffer.length + 'B')
				break
			}
		} catch (error) {
			signal?.throwIfAborted()
			console.log('[tts] ' + name + ' failed: ' + ((error && error.message) || error))
		}
	}

	if (!buffer) {
		throw new HttpError(CODES.UPSTREAM, '语音合成失败，请稍后再试', 502)
	}
	signal?.throwIfAborted()
	cacheSet(key, buffer)
	return {
		buffer,
		meta: {
			channel: usedChannel,
			model: usedChannel === 'baidu' ? 'baidu-tts' : usedChannel + '-tts',
			cacheHit: false,
			fallbackUsed: channelIndex > 0,
			latencyMs: Date.now() - startedAt
		}
	}
}

async function synthesize(text) {
	const out = await synthesizeWithMeta(text)
	return out.buffer
}

function getRuntimeStatus() {
	return {
		cacheSize: cache.size,
		cacheLimit: CACHE_LIMIT
	}
}

module.exports = {
	synthesize,
	synthesizeWithMeta,
	getRuntimeStatus,
	cacheSize: () => cache.size
}
