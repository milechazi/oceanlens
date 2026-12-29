/**
 * 应用级常量。
 * 页面、组件、接口层统一从这里取值，避免学号、版本、接口前缀散落各处。
 */
export const APP_INFO = {
	name: '观海识物',
	slogan: '潮间带至深海 · AI 生态图鉴',
	version: '3.1.0',
	author: '观海识物项目组',
	studentId: ''
}

/**
 * 认证实现：
 * - 'http' ：走 /api（默认，识别与对话由后端代调第三方接口）；
 * - 'local'：本地 mock，仅作为后端不可用时的离线兜底。
 */
export const AUTH_MODE = 'http'

/** HTTP 模式下所有接口的统一前缀（按端取值，见 config/env.js） */
export { API_BASE } from './env.js'

/** 登录态有效期（7 天），mock 与后端保持一致 */
export const TOKEN_TTL = 7 * 24 * 60 * 60 * 1000

/** 演示账号：首次启动自动写入本地用户表，方便课堂演示与截图 */
export const DEMO_ACCOUNT = {
	username: 'demo',
	password: 'cxk123456',
	nickname: '观海探索者'
}
