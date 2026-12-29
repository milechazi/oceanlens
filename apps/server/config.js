const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const { publicUrl, PublicUrlError } = require('./core/public-request')

const ROOT = __dirname

// 配置写在 server/.env（已被 .gitignore 忽略），用 Node 内置 loadEnvFile 读取，不引入 dotenv。
const ENV_FILE = path.join(ROOT, '.env')
if (fs.existsSync(ENV_FILE)) {
	try {
		process.loadEnvFile(ENV_FILE)
	} catch (error) {
		process.stderr.write('[config] 读取 server/.env 失败：' + ((error && error.message) || error) + '\n')
		throw error
	}
}

const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data')
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true })

const SECRET_FILE = path.join(DATA_DIR, 'secret.key')

function loadSecret() {
	if (process.env.AUTH_SECRET) return process.env.AUTH_SECRET
	if (fs.existsSync(SECRET_FILE)) {
		const saved = fs.readFileSync(SECRET_FILE, 'utf8').trim()
		if (saved) return saved
	}
	const secret = crypto.randomBytes(32).toString('hex')
	fs.writeFileSync(SECRET_FILE, secret, { mode: 0o600 })
	return secret
}

/** 布尔开关：1 / true / yes / on 视为开启，其余（含空）视为关闭。 */
function readFlag(name) {
	const raw = String(process.env[name] || '').trim().toLowerCase()
	return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on'
}

/** 逗号分隔的列表，去空白、去空项。 */
function splitList(value) {
	return String(value || '')
		.split(',')
		.map((item) => item.trim())
		.filter(Boolean)
}

const originList = splitList(
	process.env.CORS_ORIGINS ||
	'http://127.0.0.1:5180,http://localhost:5180,http://127.0.0.1:8080,http://localhost:8080,http://127.0.0.1:5173,http://localhost:5173'
)

const defaultModel = String(process.env.LLM_MODEL || 'deepseek-v4.1-flash').trim()
const modelList = splitList(
	process.env.LLM_MODELS || 'deepseek-v4.1-flash,glm-5.3,glm-5.3-flash,kimi-k3'
)
// 默认模型必须可用，否则前端拿到的 default 会被后端判成"不在白名单"。
if (defaultModel && modelList.indexOf(defaultModel) < 0) modelList.unshift(defaultModel)

const appEnv = String(process.env.APP_ENV || process.env.NODE_ENV || 'development').trim() || 'development'
const resolvedSecret = loadSecret()
if (
	appEnv.toLowerCase() === 'production' &&
	(resolvedSecret.length < 32 || /^(dev-only|change[_-]?me)/i.test(resolvedSecret))
) {
	throw new Error('生产环境必须设置不少于 32 位的强随机 AUTH_SECRET')
}

module.exports = {
	ROOT,
	DATA_DIR,
	DB_PATH: process.env.DB_PATH || path.join(DATA_DIR, 'app.db'),
	HOST: process.env.HOST || '127.0.0.1',
	PORT: Number(process.env.PORT) || 3000,
	TRUST_PROXY: readFlag('TRUST_PROXY'),
	TOKEN_TTL: Number(process.env.AUTH_TTL) || 7 * 24 * 60 * 60 * 1000,
	SECRET: resolvedSecret,
	CORS_ORIGINS: originList,
	// 设了就托管该目录下的 H5 构建产物；相对路径按 server/ 目录解析。
	PUBLIC_DIR: process.env.PUBLIC_DIR ? path.resolve(ROOT, process.env.PUBLIC_DIR) : '',
	// 知识库与 CSV 种子目录：默认读取 Monorepo 顶层 data/（兼容独立部署时回落 server/seed）
	SEED_DIR: process.env.SEED_DIR
		? path.resolve(ROOT, process.env.SEED_DIR)
		: (fs.existsSync(path.resolve(ROOT, '..', '..', 'data', 'species.json'))
			? path.resolve(ROOT, '..', '..', 'data')
			: path.join(ROOT, 'seed')),
	// 物种三维模型等静态资源目录：默认读 Monorepo 顶层 assets/model-assets（不进 client/static，避免撞 2 MiB 红线）
	MODEL_ASSET_DIR: process.env.MODEL_ASSET_DIR
		? path.resolve(ROOT, process.env.MODEL_ASSET_DIR)
		: path.resolve(ROOT, '..', '..', 'assets', 'model-assets'),
	BAIDU_API_KEY: String(process.env.BAIDU_API_KEY || '').trim(),
	BAIDU_SECRET_KEY: String(process.env.BAIDU_SECRET_KEY || '').trim(),
	LLM_BASE_URL: String(process.env.LLM_BASE_URL || 'https://opencode.ai/inference/go/v1')
		.trim()
		.replace(/\/+$/, ''),
	LLM_API_KEY: String(process.env.LLM_API_KEY || '').trim(),
	LLM_MODEL: defaultModel || 'deepseek-v4.1-flash',
	LLM_MODELS: modelList,
	LLM_SYSTEM_PROMPT:
		process.env.LLM_SYSTEM_PROMPT ||
		'你是「海洋生物知识助手」，用简洁友好的中文回答海洋生物相关问题。',
	LLM_TIMEOUT: Number(process.env.LLM_TIMEOUT) || 60000,
	LLM_MAX_TOKENS: Number(process.env.LLM_MAX_TOKENS) || 1600,
	// 备用大模型网关（热备容灾）：主网关超时/5xx/网络重置时自动无缝切换
	LLM_FALLBACK_BASE_URL: String(process.env.LLM_FALLBACK_BASE_URL || '').trim().replace(/\/+$/, ''),
	LLM_FALLBACK_API_KEY: String(process.env.LLM_FALLBACK_API_KEY || '').trim(),
	LLM_FALLBACK_MODEL: String(process.env.LLM_FALLBACK_MODEL || 'qwen3.6-plus').trim(),
	// 多模态视觉识图增强（百炼 VL / OpenAI Vision 兼容）；未单独配置时复用备用网关
	VISION_BASE_URL: String(process.env.VISION_BASE_URL || process.env.LLM_FALLBACK_BASE_URL || '')
		.trim()
		.replace(/\/+$/, ''),
	VISION_API_KEY: String(process.env.VISION_API_KEY || process.env.LLM_FALLBACK_API_KEY || '').trim(),
	VISION_MODEL: String(process.env.VISION_MODEL || 'qwen3.6-plus').trim(),
	// 游客（未登录）AI 调用的全站每日总上限，防刷
	AI_GUEST_DAILY_LIMIT: Number(process.env.AI_GUEST_DAILY_LIMIT) || 300,
	// 独立管理后台账号（仅服务端校验，密钥不进入前端/仓库）
	ADMIN_USER: String(process.env.ADMIN_USER || 'admin').trim(),
	ADMIN_PASS: String(process.env.ADMIN_PASS || '').trim(),
	// v3.0 GPS 打卡默认半径（米）、上传目录与大小上限、运行环境
	CHECKIN_RADIUS_M: Number(process.env.CHECKIN_RADIUS_M) > 0
		? Math.round(Number(process.env.CHECKIN_RADIUS_M))
		: 500,
	UPLOAD_DIR: process.env.UPLOAD_DIR
		? path.resolve(ROOT, process.env.UPLOAD_DIR)
		: path.join(ROOT, 'uploads'),
	UPLOAD_MAX_MB: Number(process.env.UPLOAD_MAX_MB) > 0
		? Number(process.env.UPLOAD_MAX_MB)
		: 5,
	// WP19 地理定位、高德地图与和风天气/海洋潮汐配置（密钥只存 server/.env，绝不暴露给前端）
	AMAP_API_KEY: String(process.env.AMAP_API_KEY || '').trim(),
	AMAP_JS_KEY: String(process.env.AMAP_JS_KEY || '').trim(),
	AMAP_JS_SECURITY_CODE: String(process.env.AMAP_JS_SECURITY_CODE || '').trim(),
	QWEATHER_API_HOST: String(process.env.QWEATHER_API_HOST || '')
		.trim()
		.replace(/^https?:\/\//i, '')
		.replace(/\/+$/, ''),
	QWEATHER_API_KEY: String(process.env.QWEATHER_API_KEY || '').trim(),
	GEO_TIMEOUT_MS: Number(process.env.GEO_TIMEOUT_MS) > 0
		? Math.round(Number(process.env.GEO_TIMEOUT_MS))
		: 8000,
	// WP20/21 AI Agent 联网搜索与工具调用配置（免 Key 公开百科默认可用，填商业 Key 自动升级）
	AGENT_WEB_SEARCH_ENABLED: String(process.env.AGENT_WEB_SEARCH_ENABLED || 'true').trim().toLowerCase() !== 'false',
	TAVILY_API_KEY: String(process.env.TAVILY_API_KEY || '').trim(),
	BOCHA_API_KEY: String(process.env.BOCHA_API_KEY || '').trim(),
	AGENT_TOOL_TIMEOUT_MS: Number(process.env.AGENT_TOOL_TIMEOUT_MS) > 0
		? Math.round(Number(process.env.AGENT_TOOL_TIMEOUT_MS))
		: 8000,
	APP_ENV: String(process.env.APP_ENV || process.env.NODE_ENV || 'development').trim() || 'development',
	VERSION: '3.0.0',
	gatewayWarnings: []
}

// 只做离线检查。统一日志模块依赖本配置，由启动入口输出固定提示，避免回显地址或凭据。
for (const name of ['LLM_BASE_URL', 'LLM_FALLBACK_BASE_URL']) {
	const address = module.exports[name]
	if (!address && name === 'LLM_FALLBACK_BASE_URL') continue
	try {
		publicUrl(address, false)
	} catch (error) {
		if (!(error instanceof PublicUrlError)) throw error
		module.exports.gatewayWarnings.push(`[config] ${name} 地址无效或受限，请配置不含内嵌凭据的公网 HTTP(S) 网关`)
	}
}
