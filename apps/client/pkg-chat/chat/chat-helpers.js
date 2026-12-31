/**
 * AI 聊天页纯逻辑与常量配置模块（从 chat.vue 拆出，降低页面单文件复杂度）。
 * 包含：供应商预设、默认配置归一化、安全无 innerHTML Markdown 块解析与 URL 安全解码。
 */

export const STYLES = [
	{ id: 'plain', name: '原样复读' },
	{ id: 'emoji', name: '带表情' },
	{ id: 'double', name: '复读两遍' },
	{ id: 'question', name: '反问式' }
]

export const PRESET_PROVIDERS = [
	{
		id: 'deepseek',
		name: 'DeepSeek',
		baseUrl: 'https://api.deepseek.com/v1',
		protocol: 'openai',
		models: ['deepseek-chat', 'deepseek-reasoner']
	},
	{
		id: 'bailian',
		name: '阿里云百炼',
		baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
		protocol: 'openai',
		models: ['qwen-plus', 'qwen-turbo', 'qwen-max']
	},
	{
		id: 'siliconflow',
		name: '硅基流动',
		baseUrl: 'https://api.siliconflow.cn/v1',
		protocol: 'openai',
		models: ['Qwen/Qwen2.5-7B-Instruct', 'deepseek-ai/DeepSeek-V3']
	},
	{
		id: 'zhipu',
		name: '智谱清言',
		baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
		protocol: 'openai',
		models: ['glm-4-flash', 'glm-4-plus']
	},
	{
		id: 'kimi',
		name: '月之暗面 Kimi',
		baseUrl: 'https://api.moonshot.cn/v1',
		protocol: 'openai',
		models: ['moonshot-v1-8k']
	},
	{
		id: 'openai',
		name: 'OpenAI',
		baseUrl: 'https://api.openai.com/v1',
		protocol: 'openai',
		models: ['gpt-4o-mini', 'gpt-4o']
	},
	{
		id: 'opencode',
		name: 'Opencode Go',
		baseUrl: 'https://opencode.ai/inference/go/v1',
		protocol: 'openai',
		models: ['deepseek-v4.1-flash', 'glm-5.3']
	},
	{
		id: 'custom',
		name: '自定义网关',
		baseUrl: '',
		protocol: 'openai',
		models: []
	}
]

export const HOSTED_WHITELIST = ['glm-5.3', 'glm-5.3-flash', 'kimi-k3', 'deepseek-v4.1-flash']

export const DEFAULT_SYSTEM_PROMPT =
	'你是「观海识物」的海洋与滨海生态知识助手，精通从海岸潮间带、滨海湿地飞鸟、珊瑚礁群落到远洋深海的各类生物科普，用准确、生动、友好的中文回答问题。'

/** 单次最大回复可选档位（3.1.2 起整体 ×10）；默认取第二档，HTTP 与 WebSocket 共用 */
export const MAX_TOKENS_TIERS = [4000, 8000, 16000, 24000]
export const DEFAULT_MAX_TOKENS = 8000
/** 旧版档位迁移表：本机已保存的旧档位（400/800/1600/2400）升级后自动 ×10 */
const LEGACY_MAX_TOKENS_TIERS = { 400: 4000, 800: 8000, 1600: 16000, 2400: 24000 }

export const DEFAULT_CONFIG = {
	engine: 'llm',
	providerMode: 'hosted',
	providerPreset: 'deepseek',
	customProvider: {
		protocol: 'openai',
		baseUrl: 'https://api.deepseek.com/v1'
	},
	hostedModel: 'deepseek-v4.1-flash',
	customModel: 'deepseek-chat',
	customModelInput: '',
	enableRag: true,
	enableTools: true,
	temperature: 0.7,
	maxTokens: DEFAULT_MAX_TOKENS,
	systemPrompt: DEFAULT_SYSTEM_PROMPT,
	echo: { style: 'plain', delay: 600 }
}

export const QUICK_POOL = [
	'查一下平潭坛南湾现在天气和退潮时间，顺便给我打卡点入口',
	'联网查一下蓝眼泪（夜光藻）的权威资料，并给我外部百科链接',
	'藤壶为什么粘在礁石上不会掉？',
	'寄居蟹为什么要一直换壳？',
	'珊瑚到底是动物还是植物？',
	'珊瑚白化到底是怎么发生的？',
	'黑脸琵鹭为什么被列为濒危？',
	'中华白海豚主要分布在哪些海域？',
	'蓝环章鱼咬伤后该怎么急救？',
	'红树林为什么能在咸水里活？',
	'大白鲨和鲸鲨有什么区别？',
	'水母蜇伤后第一时间该怎么做？',
	'中国鲎为什么被称为活化石？',
	'海龟为什么会把塑料当成水母吃？',
	'潮间带的藤壶和牡蛎怎么抢地盘？',
	'鲸落为什么被称为深海绿洲？',
	'赶海时哪些螺和蟹不能随便抓？',
	'福建沿海常见的大黄鱼为什么越来越少？'
]

/** 单次最大回复归一化：合法档位原样保留；旧版档位 ×10 迁移；其余非法值回落默认档 */
export function normalizeMaxTokens(value) {
	const num = Number(value)
	if (MAX_TOKENS_TIERS.includes(num)) return num
	if (Object.prototype.hasOwnProperty.call(LEGACY_MAX_TOKENS_TIERS, num)) return LEGACY_MAX_TOKENS_TIERS[num]
	return DEFAULT_MAX_TOKENS
}

export function normalizeConfig(saved) {
	const base = JSON.parse(JSON.stringify(DEFAULT_CONFIG))
	if (!saved || typeof saved !== 'object') return base
	if (saved.engine === 'llm' || saved.engine === 'echo') base.engine = saved.engine
	if (saved.providerMode === 'hosted' || saved.providerMode === 'custom') base.providerMode = saved.providerMode
	if (saved.providerPreset) base.providerPreset = String(saved.providerPreset)

	if (saved.customProvider && typeof saved.customProvider === 'object') {
		if (saved.customProvider.protocol) base.customProvider.protocol = saved.customProvider.protocol
		if (saved.customProvider.baseUrl !== undefined) base.customProvider.baseUrl = String(saved.customProvider.baseUrl)
	}

	if (saved.hostedModel) {
		base.hostedModel = HOSTED_WHITELIST.includes(saved.hostedModel) ? saved.hostedModel : 'deepseek-v4.1-flash'
	} else if (saved.model && HOSTED_WHITELIST.includes(saved.model)) {
		base.hostedModel = saved.model
	} else {
		base.hostedModel = 'glm-5.3'
	}

	if (saved.customModel) {
		base.customModel = String(saved.customModel)
	} else if (saved.customModelInput) {
		base.customModel = String(saved.customModelInput)
	} else if (saved.model && !HOSTED_WHITELIST.includes(saved.model)) {
		base.customModel = String(saved.model)
	}

	if (saved.customModelInput !== undefined) base.customModelInput = String(saved.customModelInput)
	if (typeof saved.enableRag === 'boolean') base.enableRag = saved.enableRag
	if (typeof saved.enableTools === 'boolean') base.enableTools = saved.enableTools
	if (typeof saved.temperature === 'number') base.temperature = Math.max(0, Math.min(1.5, saved.temperature))
	if (saved.maxTokens !== undefined && saved.maxTokens !== null) base.maxTokens = normalizeMaxTokens(saved.maxTokens)
	if (saved.systemPrompt !== undefined) base.systemPrompt = String(saved.systemPrompt)

	if (saved.echo && typeof saved.echo === 'object') {
		if (saved.echo.style) base.echo.style = saved.echo.style
		if (saved.echo.delay !== undefined) base.echo.delay = saved.echo.delay
	}
	return base
}

/** 行内加粗与斜体清洗：支持 `**粗体 *拉丁学名***` 嵌套，杜绝残留星号 */
export function parseInline(line) {
	const text = String(line || '')
	const segments = []
	const cleanItalic = (s) => String(s || '').replace(/\*([^*\n]+)\*/g, '$1')
	const regex = /\*\*((?:[^*]|\*(?!\*))+)\*\*/g
	let last = 0
	let match = regex.exec(text)
	while (match) {
		if (match.index > last) segments.push({ text: cleanItalic(text.slice(last, match.index)), bold: false })
		segments.push({ text: cleanItalic(match[1]), bold: true })
		last = match.index + match[0].length
		match = regex.exec(text)
	}
	if (last < text.length) segments.push({ text: cleanItalic(text.slice(last)), bold: false })
	return segments.length ? segments : [{ text: cleanItalic(text), bold: false }]
}

/** 轻量安全 Markdown 解析（零 innerHTML，杜绝 XSS） */
export function parseMarkdown(text) {
	const source = String(text || '')
	if (!source) return []
	const lines = source.split('\n')
	const blocks = []
	lines.forEach((rawLine) => {
		const line = rawLine.replace(/\r$/, '').trim()
		if (!line) return
		if (/^#{2,4}\s+/.test(line)) {
			blocks.push({ type: 'h', segments: parseInline(line.replace(/^#{2,4}\s+/, '')) })
			return
		}
		if (/^[-*]\s+/.test(line)) {
			blocks.push({ type: 'li', segments: parseInline(line.replace(/^[-*]\s+/, '')) })
			return
		}
		blocks.push({ type: 'p', segments: parseInline(line) })
	})
	return blocks
}

export function safeDecode(value) {
	let text = String(value || '')
	for (let i = 0; i < 3 && text.indexOf('%') >= 0; i++) {
		try {
			const next = decodeURIComponent(text)
			if (next === text) break
			text = next
		} catch (e) {
			break
		}
	}
	return text
}
