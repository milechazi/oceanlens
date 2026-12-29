/**
 * AI 智能体监控指标聚合（纯函数，便于复算与复用）。
 *
 * 数据来源为 /api/admin/ai-logs 返回的调用记录（createdAt / status / firstTokenMs /
 * totalTokens / fallbackUsed / ragHits 等既有只读字段），不包含任何额外后端依赖。
 */

const DAY_MS = 24 * 60 * 60 * 1000

const STATUS_LABELS = {
  ok: '正常',
  fallback_ok: '热备容灾',
  cache_hit: '缓存命中',
  aborted: '已中断',
  error: '异常'
}

const KIND_LABELS = {
  chat_ws: 'WS 流式问答',
  chat_http: 'HTTP 问答',
  identify: 'AI 多模态识图',
  tts: '语音合成 TTS',
  provider_test: '网关连通测试'
}

export function startOfLocalDay(ms) {
  const date = new Date(ms)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function toTimestamp(value) {
  const num = Number(value)
  if (!Number.isFinite(num) || num <= 0) return 0
  return num < 1e12 ? num * 1000 : num
}

function formatMonthDay(ms) {
  const date = new Date(ms)
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${m}-${d}`
}

function formatDateKey(ms) {
  const date = new Date(ms)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function ratio(part, total) {
  if (!total) return 0
  return Math.round((part / total) * 1000) / 10
}

function avg(sum, count) {
  if (!count) return 0
  return Math.round(sum / count)
}

function rowTokens(row) {
  const total = Number(row?.totalTokens) || 0
  if (total > 0) return total
  return (Number(row?.promptTokens) || 0) + (Number(row?.completionTokens) || 0)
}

function rowToolCalls(row) {
  if (Array.isArray(row?.toolTrace)) return row.toolTrace.length
  if (Array.isArray(row?.toolCalls)) return row.toolCalls.length
  const count = Number(row?.toolCallCount)
  return Number.isFinite(count) && count > 0 ? count : 0
}

function hasToolField(row) {
  return Boolean(
    row &&
      (Object.prototype.hasOwnProperty.call(row, 'toolCallCount') ||
        Object.prototype.hasOwnProperty.call(row, 'toolTrace') ||
        Object.prototype.hasOwnProperty.call(row, 'toolCalls'))
  )
}

/**
 * @param {Array<object>} logs AI 调用日志
 * @param {number} [nowMs=Date.now()] 基准时间
 * @param {number} [windowDays=7] 统计窗口天数（含今天）
 */
export function buildAgentMetrics(logs, nowMs = Date.now(), windowDays = 7) {
  const rows = Array.isArray(logs) ? logs : []
  const days = Math.max(1, Math.floor(windowDays))
  const todayStart = startOfLocalDay(nowMs)
  const windowStartMs = todayStart - (days - 1) * DAY_MS
  const windowEndMs = todayStart + DAY_MS - 1

  const dayBuckets = []
  for (let i = 0; i < days; i += 1) {
    const startMs = windowStartMs + i * DAY_MS
    dayBuckets.push({
      dateKey: formatDateKey(startMs),
      label: formatMonthDay(startMs),
      startMs,
      calls: 0,
      errorCalls: 0,
      degradedCalls: 0,
      cacheHitCalls: 0,
      tokens: 0,
      ttftSum: 0,
      ttftCount: 0
    })
  }
  const dayIndexByKey = new Map(dayBuckets.map((bucket, index) => [bucket.dateKey, index]))

  const kindMap = new Map()
  const statusMap = new Map()
  const toolMap = new Map()
  let totalCalls = 0
  let errorCalls = 0
  let degradedCalls = 0
  let cacheHitCalls = 0
  let abortedCalls = 0
  let ttftSum = 0
  let ttftCount = 0
  let tokensEstimated = 0
  let tokenSamples = 0
  let ragHits = 0
  let toolCalls = 0
  let toolFieldSeen = false

  for (const row of rows) {
    if (!row) continue
    const createdMs = toTimestamp(row.createdAt)
    if (!createdMs || createdMs < windowStartMs || createdMs > windowEndMs) continue

    totalCalls += 1
    const status = String(row.status || '')
    const isError = status === 'error'
    const isAborted = !isError && status === 'aborted'
    const isCacheHit = !isError && !isAborted && (status === 'cache_hit' || row.cacheHit === true)
    const isDegraded = !isError && !isAborted && !isCacheHit && (status === 'fallback_ok' || row.fallbackUsed === true)
    if (isError) errorCalls += 1
    else if (isDegraded) degradedCalls += 1
    else if (isCacheHit) cacheHitCalls += 1
    else if (isAborted) abortedCalls += 1

    const tokens = rowTokens(row)
    if (tokens > 0) {
      tokensEstimated += tokens
      tokenSamples += 1
    }

    const ttft = Number(row.firstTokenMs) || 0
    if (ttft > 0) {
      ttftSum += ttft
      ttftCount += 1
    }

    ragHits += Number(row.ragHits) || 0
    if (hasToolField(row)) toolFieldSeen = true
    toolCalls += rowToolCalls(row)
    if (Array.isArray(row.toolTrace)) {
      for (const step of row.toolTrace) {
        if (!step) continue
        const toolKey = String(step.tool || '').trim() || 'unknown'
        let toolItem = toolMap.get(toolKey)
        if (!toolItem) {
          toolItem = {
            tool: toolKey,
            label: String(step.label || '').trim() || toolKey,
            calls: 0,
            okCalls: 0,
            cachedCalls: 0,
            durationSum: 0,
            durationSamples: 0
          }
          toolMap.set(toolKey, toolItem)
        }
        if (!toolItem.label || toolItem.label === toolItem.tool) {
          const label = String(step.label || '').trim()
          if (label) toolItem.label = label
        }
        toolItem.calls += 1
        if (step.ok !== false) toolItem.okCalls += 1
        if (step.cached) toolItem.cachedCalls += 1
        const duration = Number(step.durationMs) || 0
        if (duration > 0) {
          toolItem.durationSum += duration
          toolItem.durationSamples += 1
        }
      }
    }

    const kind = String(row.kind || 'other')
    let kindItem = kindMap.get(kind)
    if (!kindItem) {
      kindItem = {
        kind,
        label: KIND_LABELS[kind] || kind,
        calls: 0,
        errorCalls: 0,
        degradedCalls: 0,
        cacheHitCalls: 0,
        tokens: 0,
        ttftSum: 0,
        ttftCount: 0
      }
      kindMap.set(kind, kindItem)
    }
    kindItem.calls += 1
    if (isError) kindItem.errorCalls += 1
    else if (isDegraded) kindItem.degradedCalls += 1
    else if (isCacheHit) kindItem.cacheHitCalls += 1
    kindItem.tokens += tokens
    if (ttft > 0) {
      kindItem.ttftSum += ttft
      kindItem.ttftCount += 1
    }

    const statusKey = status || 'unknown'
    statusMap.set(statusKey, (statusMap.get(statusKey) || 0) + 1)

    const dayIndex = dayIndexByKey.get(formatDateKey(createdMs))
    if (dayIndex !== undefined) {
      const bucket = dayBuckets[dayIndex]
      bucket.calls += 1
      if (isError) bucket.errorCalls += 1
      else if (isDegraded) bucket.degradedCalls += 1
      else if (isCacheHit) bucket.cacheHitCalls += 1
      bucket.tokens += tokens
      if (ttft > 0) {
        bucket.ttftSum += ttft
        bucket.ttftCount += 1
      }
    }
  }

  const problemCalls = errorCalls + degradedCalls
  const callsOfKind = (keys) => keys.reduce((sum, key) => sum + (kindMap.get(key)?.calls || 0), 0)
  const byKind = Array.from(kindMap.values())
    .map((item) => ({
      kind: item.kind,
      label: item.label,
      calls: item.calls,
      errorCalls: item.errorCalls,
      degradedCalls: item.degradedCalls,
      cacheHitCalls: item.cacheHitCalls,
      tokens: item.tokens,
      avgTtftMs: avg(item.ttftSum, item.ttftCount)
    }))
    .sort((a, b) => b.calls - a.calls)

  const byStatus = Array.from(statusMap.entries())
    .map(([status, count]) => ({
      status,
      label: STATUS_LABELS[status] || status,
      count,
      ratio: ratio(count, totalCalls)
    }))
    .sort((a, b) => b.count - a.count)

  const byTool = Array.from(toolMap.values())
    .map((item) => ({
      tool: item.tool,
      label: item.label,
      calls: item.calls,
      okCalls: item.okCalls,
      failedCalls: item.calls - item.okCalls,
      successRate: ratio(item.okCalls, item.calls),
      cachedCalls: item.cachedCalls,
      cacheHitRate: ratio(item.cachedCalls, item.calls),
      avgDurationMs: avg(item.durationSum, item.durationSamples)
    }))
    .sort((a, b) => b.calls - a.calls || b.avgDurationMs - a.avgDurationMs)

  const trend = dayBuckets.map((bucket) => ({
    dateKey: bucket.dateKey,
    label: bucket.label,
    calls: bucket.calls,
    errorCalls: bucket.errorCalls,
    degradedCalls: bucket.degradedCalls,
    cacheHitCalls: bucket.cacheHitCalls,
    problemCalls: bucket.errorCalls + bucket.degradedCalls,
    problemRatio: ratio(bucket.errorCalls + bucket.degradedCalls, bucket.calls),
    tokens: bucket.tokens,
    avgTtftMs: avg(bucket.ttftSum, bucket.ttftCount)
  }))

  return {
    windowDays: days,
    windowStartMs,
    windowEndMs,
    summary: {
      totalCalls,
      errorCalls,
      degradedCalls,
      cacheHitCalls,
      abortedCalls,
      problemCalls,
      problemRatio: ratio(problemCalls, totalCalls),
      errorRatio: ratio(errorCalls, totalCalls),
      degradedRatio: ratio(degradedCalls, totalCalls),
      avgTtftMs: avg(ttftSum, ttftCount),
      ttftSamples: ttftCount,
      tokensEstimated,
      tokenSamples,
      ragHits,
      toolCalls,
      toolFieldSeen,
      chatCalls: callsOfKind(['chat_ws', 'chat_http']),
      identifyCalls: callsOfKind(['identify'])
    },
    trend,
    byKind,
    byStatus,
    byTool
  }
}
