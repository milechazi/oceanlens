import assert from 'node:assert/strict'
import test from 'node:test'
import { buildAgentMetrics } from '../src/utils/ai-metrics.js'

const NOW = new Date(2026, 11, 29, 12, 0, 0).getTime()

function row(status, overrides = {}) {
  return { status, kind: 'chat_http', createdAt: NOW - 1000, ...overrides }
}

test('全部是 cache_hit 时，异常/降级为 0，缓存命中单独统计', () => {
  const metrics = buildAgentMetrics([
    row('cache_hit', { kind: 'tts', totalTokens: 100, firstTokenMs: 20 }),
    row('cache_hit', { kind: 'tts', totalTokens: 100, firstTokenMs: 20 })
  ], NOW, 7)

  assert.equal(metrics.summary.totalCalls, 2)
  assert.equal(metrics.summary.errorCalls, 0)
  assert.equal(metrics.summary.degradedCalls, 0)
  assert.equal(metrics.summary.cacheHitCalls, 2)
  assert.equal(metrics.summary.abortedCalls, 0)
  assert.equal(metrics.summary.problemCalls, 0)
  assert.equal(metrics.summary.problemRatio, 0)
  assert.equal(metrics.byStatus.find((item) => item.status === 'cache_hit').count, 2)
  assert.equal(metrics.byKind[0].cacheHitCalls, 2)
  assert.equal(metrics.byKind[0].degradedCalls, 0)
  assert.equal(metrics.trend.at(-1).cacheHitCalls, 2)
  assert.equal(metrics.trend.at(-1).problemCalls, 0)
})

test('混合记录中缓存命中不再抬高异常/降级占比', () => {
  const metrics = buildAgentMetrics([
    row('cache_hit', { kind: 'tts', totalTokens: 100, firstTokenMs: 20 }),
    row('cache_hit', { kind: 'tts', totalTokens: 100, firstTokenMs: 20 }),
    row('ok', { totalTokens: 500, firstTokenMs: 300 }),
    row('fallback_ok', { totalTokens: 600, firstTokenMs: 350 }),
    row('error')
  ], NOW, 7)

  assert.equal(metrics.summary.totalCalls, 5)
  assert.equal(metrics.summary.errorCalls, 1)
  assert.equal(metrics.summary.degradedCalls, 1)
  assert.equal(metrics.summary.cacheHitCalls, 2)
  assert.equal(metrics.summary.problemCalls, 2)
  assert.equal(metrics.summary.problemRatio, 40)
  assert.equal(metrics.summary.errorRatio, 20)
  assert.equal(metrics.summary.degradedRatio, 20)
  const chat = metrics.byKind.find((item) => item.kind === 'chat_http')
  assert.deepEqual(
    { calls: chat.calls, errorCalls: chat.errorCalls, degradedCalls: chat.degradedCalls, cacheHitCalls: chat.cacheHitCalls },
    { calls: 3, errorCalls: 1, degradedCalls: 1, cacheHitCalls: 0 }
  )
  const tts = metrics.byKind.find((item) => item.kind === 'tts')
  assert.deepEqual(
    { calls: tts.calls, errorCalls: tts.errorCalls, degradedCalls: tts.degradedCalls, cacheHitCalls: tts.cacheHitCalls },
    { calls: 2, errorCalls: 0, degradedCalls: 0, cacheHitCalls: 2 }
  )
})

test('fallbackUsed 且没有命中缓存仍算降级，cacheHit 布尔值单独算缓存', () => {
  const metrics = buildAgentMetrics([
    row('ok', { fallbackUsed: true }),
    row('ok', { cacheHit: true }),
    row('cache_hit', { fallbackUsed: true }),
    row('aborted', { fallbackUsed: true })
  ], NOW, 7)

  assert.equal(metrics.summary.totalCalls, 4)
  assert.equal(metrics.summary.errorCalls, 0)
  assert.equal(metrics.summary.degradedCalls, 1)
  assert.equal(metrics.summary.cacheHitCalls, 2)
  assert.equal(metrics.summary.abortedCalls, 1)
  assert.equal(metrics.summary.problemCalls, 1)
  assert.equal(metrics.summary.problemRatio, 25)
})

test('时间窗外的缓存记录不计入窗口统计', () => {
  const outside = NOW - 8 * 24 * 60 * 60 * 1000
  const metrics = buildAgentMetrics([
    row('cache_hit', { createdAt: outside }),
    row('ok', { createdAt: NOW - 2000 })
  ], NOW, 7)

  assert.equal(metrics.summary.totalCalls, 1)
  assert.equal(metrics.summary.cacheHitCalls, 0)
  assert.equal(metrics.summary.problemCalls, 0)
})
