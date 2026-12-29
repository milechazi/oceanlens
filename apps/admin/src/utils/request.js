/**
 * 管理端 Axios 请求封装：
 * - 自动注入 Bearer Token（仅存 sessionStorage，关闭标签页即失效）；
 * - 统一解包 { code, message, data, errors }；
 * - 401 统一清会话并触发外部跳转回调；
 * - responseType='blob' 报错先解包 JSON 文本再抛可读 Error；
 * - downloadResponse 解析 RFC 5987 中文文件名并触发安全下载。
 */
import axios from 'axios'
import { ElMessage } from '@/utils/element-plus'

export const TOKEN_KEY = 'oceanlens_admin_token'
export const ADMIN_KEY = 'oceanlens_admin_profile'

let unauthorizedHandler = null

/**
 * 注册 401 回调（由 main.js 注入 Pinia 清理与路由跳转，避免循环依赖）。
 * @param {() => void} handler
 */
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler
}

const ERROR_MESSAGES = {
  400: '请求参数有误，请检查输入项',
  401: '管理员登录已失效，请重新登录',
  403: '没有权限执行该操作',
  404: '请求的资源不存在',
  409: '数据存在关联或名称冲突',
  413: '上传文件超出体积上限',
  415: '文件类型或内容格式不支持',
  429: '操作过于频繁，请稍后重试',
  500: '服务器内部错误',
  503: '服务暂不可用，请稍后重试'
}

const request = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api',
  timeout: 30000
})

request.interceptors.request.use((config) => {
  const token = sessionStorage.getItem(TOKEN_KEY)
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

function buildError({ code, message, data, errors, status, requestId }) {
  const error = new Error(message || ERROR_MESSAGES[code] || ERROR_MESSAGES[status] || '请求失败')
  error.code = code
  error.status = status
  error.data = data ?? null
  error.errors = errors || null
  if (requestId) error.requestId = requestId
  return error
}

function clearSession() {
  sessionStorage.removeItem(TOKEN_KEY)
  sessionStorage.removeItem(ADMIN_KEY)
  // 清理旧版本遗留在 localStorage 中的凭据，避免长期驻留
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(ADMIN_KEY)
}

function handleUnauthorized(config) {
  clearSession()
  if (config?.url && String(config.url).includes('/admin/login')) return
  ElMessage.error('登录状态已失效，请重新登录')
  if (unauthorizedHandler) unauthorizedHandler()
}

/**
 * 解析 Blob 响应体为 JSON 对象；非合法 JSON 时返回 null。
 * 解决 responseType='blob' 下后端返回 4xx/5xx JSON 时页面拿到 [object Blob] 的坑。
 * @param {unknown} data
 * @returns {Promise<object|null>}
 */
export async function readBlobPayload(data) {
  if (data instanceof Blob) {
    try {
      const text = await data.text()
      return text ? JSON.parse(text) : null
    } catch {
      return null
    }
  }
  return data && typeof data === 'object' ? data : null
}

function getHeader(headers, name) {
  if (!headers) return ''
  if (typeof headers.get === 'function') {
    const value = headers.get(name)
    if (value != null) return String(value)
  }
  const target = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target && value != null) return String(value)
  }
  return ''
}

request.interceptors.response.use(
  async (response) => {
    const requestId = getHeader(response.headers, 'x-request-id')

    if (response.config.responseType === 'blob') {
      const contentType = (getHeader(response.headers, 'content-type') || response.data?.type || '').toLowerCase()
      if (contentType.includes('application/json')) {
        const body = await readBlobPayload(response.data)
        if (body && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, 'code') && body.code !== 0) {
          const error = buildError({
            code: body.code,
            message: body.message,
            data: body.data,
            errors: body.errors,
            status: response.status,
            requestId
          })
          if (body.code === 401) {
            handleUnauthorized(response.config)
          } else if (!response.config.suppressError) {
            ElMessage.error(error.message)
          }
          return Promise.reject(error)
        }
      }
      return response
    }

    const body = response.data
    if (body && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, 'code')) {
      if (body.code === 0) return body.data
      const error = buildError({
        code: body.code,
        message: body.message,
        data: body.data,
        errors: body.errors,
        status: response.status,
        requestId
      })
      if (body.code === 401) {
        handleUnauthorized(response.config)
      } else if (!response.config.suppressError) {
        ElMessage.error(error.message)
      }
      return Promise.reject(error)
    }

    return body
  },
  async (error) => {
    const status = error.response?.status
    const requestId = getHeader(error.response?.headers, 'x-request-id')
    const body = await readBlobPayload(error.response?.data)
    const code = body?.code ?? status ?? -1
    const message =
      body?.message ||
      ERROR_MESSAGES[status] ||
      ERROR_MESSAGES[code] ||
      (error.code === 'ECONNABORTED' ? '请求超时，请检查后端服务状态' : error.message) ||
      '网络请求失败'

    if (status === 401 || code === 401) {
      handleUnauthorized(error.config)
    } else if (!error.config?.suppressError) {
      ElMessage.error(message)
    }

    return Promise.reject(
      buildError({
        code,
        message,
        data: body?.data,
        errors: body?.errors,
        status,
        requestId
      })
    )
  }
)

/**
 * 触发浏览器下载 Blob 响应，按 RFC 5987 还原 UTF-8 中文文件名。
 * @param {import('axios').AxiosResponse} response
 * @param {string} [fallbackName='download.csv']
 * @returns {string}
 */
export function downloadResponse(response, fallbackName = 'download.csv') {
  const disposition = getHeader(response.headers, 'content-disposition')
  let filename = fallbackName

  const utf8Match = /filename\*=UTF-8'[^']*'([^;]+)/i.exec(disposition)
  const asciiMatch = /filename="?([^";]+)"?/i.exec(disposition)
  const asciiName = asciiMatch ? asciiMatch[1].trim() : ''
  if (utf8Match) {
    try {
      const cleaned = utf8Match[1].trim().replace(/^"|"$/g, '')
      filename = decodeURIComponent(cleaned) || asciiName || fallbackName
    } catch {
      filename = asciiName || fallbackName
    }
  } else if (asciiName) {
    filename = asciiName
  }

  const blob = response.data instanceof Blob ? response.data : new Blob([response.data])
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
  return filename
}

export default request
