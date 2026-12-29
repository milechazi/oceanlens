<script setup>
import { computed, shallowRef } from 'vue'
import { fetchRecentAiLogs } from '../../api'
import { buildAgentMetrics, startOfLocalDay } from '../../utils/ai-metrics'
import { formatMs } from '../../utils/format'

const emit = defineEmits(['loading-change'])

const MONITOR_MAX_PAGES = 10
const MONITOR_WINDOW_PAGE_SIZE = 100
const MONITOR_WINDOW_SIZE = MONITOR_MAX_PAGES * MONITOR_WINDOW_PAGE_SIZE

const STATUS_TAG_MAP = {
  ok: { label: '正常', type: 'success' },
  fallback_ok: { label: '热备容灾', type: 'warning' },
  cache_hit: { label: '缓存命中', type: 'info' },
  aborted: { label: '已中断', type: 'info' },
  error: { label: '异常', type: 'danger' }
}

const monitorLoaded = shallowRef(false)
const monitorLoading = shallowRef(false)
const monitorError = shallowRef('')
const monitorLogs = shallowRef([])
const monitorMeta = shallowRef({ total: 0, sampled: 0, truncated: false })
const monitorNow = shallowRef(Date.now())
let monitorSeq = 0

const monitorMetrics = computed(() => buildAgentMetrics(monitorLogs.value, monitorNow.value, 7))
const monitorSummary = computed(() => monitorMetrics.value.summary)
const monitorTrend = computed(() => monitorMetrics.value.trend)
const monitorMaxCalls = computed(() =>
  monitorTrend.value.reduce((max, day) => Math.max(max, Number(day.calls) || 0), 1)
)
const toolTotalCalls = computed(() =>
  monitorMetrics.value.byTool.reduce((sum, item) => sum + (Number(item.calls) || 0), 0)
)

function monitorBarHeight(calls) {
  if (!calls) return 0
  return Math.max(8, Math.round((calls / monitorMaxCalls.value) * 100))
}

function monitorProblemHeight(day) {
  if (!day?.calls || !day?.problemCalls) return 0
  return Math.max(8, Math.min(100, Math.round((day.problemCalls / day.calls) * 100)))
}

function formatCount(value) {
  return (Number(value) || 0).toLocaleString('zh-CN')
}

function toolSharePercent(calls) {
  const total = toolTotalCalls.value
  if (!total) return 0
  return Math.round(((Number(calls) || 0) / total) * 1000) / 10
}

function successRateTone(rate) {
  const value = Number(rate) || 0
  if (value >= 95) return 'success'
  if (value >= 80) return 'warning'
  return 'danger'
}

function successRateColor(rate) {
  const tone = successRateTone(rate)
  if (tone === 'success') return '#14b8a6'
  if (tone === 'warning') return '#f59e0b'
  return '#dc2626'
}

async function loadAgentMonitor() {
  const seq = ++monitorSeq
  monitorLoading.value = true
  emit('loading-change', true)
  monitorError.value = ''
  try {
    const now = Date.now()
    monitorNow.value = now
    const windowStartMs = startOfLocalDay(now) - 6 * 24 * 60 * 60 * 1000
    const res = await fetchRecentAiLogs({
      pageSize: MONITOR_WINDOW_PAGE_SIZE,
      maxPages: MONITOR_MAX_PAGES,
      stopBeforeMs: windowStartMs
    })
    if (seq !== monitorSeq) return
    monitorLogs.value = Array.isArray(res?.list) ? res.list : []
    monitorMeta.value = {
      total: Number(res?.total) || 0,
      sampled: monitorLogs.value.length,
      truncated: Boolean(res?.truncated)
    }
    monitorLoaded.value = true
  } catch (err) {
    if (seq !== monitorSeq) return
    monitorError.value = err?.message || 'AI 智能体监控数据加载失败'
  } finally {
    if (seq === monitorSeq) {
      monitorLoading.value = false
      emit('loading-change', false)
    }
  }
}

function ensureLoaded() {
  if (monitorLoaded.value) {
    monitorNow.value = Date.now()
    return Promise.resolve()
  }
  if (monitorLoading.value) return Promise.resolve()
  return loadAgentMonitor()
}

function refresh() {
  return loadAgentMonitor()
}

defineExpose({ ensureLoaded, refresh })
</script>

<template>
  <div class="agent-monitor-panel">
    <el-alert
      v-if="monitorError"
      class="monitor-alert"
      :title="`AI 智能体监控数据加载异常：${monitorError}`"
      type="warning"
      show-icon
      :closable="false"
    />

    <div class="kpi-grid" v-loading="monitorLoading">
      <div class="kpi-card">
        <div class="kpi-label">近 7 日 AI 调用总量</div>
        <div class="kpi-value">{{ formatCount(monitorSummary.totalCalls) }}</div>
        <div class="kpi-sub">
          问答 {{ formatCount(monitorSummary.chatCalls) }} · 识图 {{ formatCount(monitorSummary.identifyCalls) }}
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">平均 TTFT 首字耗时</div>
        <div class="kpi-value">{{ formatMs(monitorSummary.avgTtftMs) }}</div>
        <div class="kpi-sub">有效首字样本 {{ monitorSummary.ttftSamples }} 次</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Token 消耗估算</div>
        <div class="kpi-value">{{ formatCount(monitorSummary.tokensEstimated) }}</div>
        <div class="kpi-sub">覆盖 {{ monitorSummary.tokenSamples }} 次含用量调用</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">异常 / 降级占比</div>
        <div class="kpi-value" :class="{ 'kpi-value--warn': monitorSummary.problemCalls > 0 }">
          {{ monitorSummary.totalCalls > 0 ? `${monitorSummary.problemRatio}%` : '--' }}
        </div>
        <div class="kpi-sub">
          异常 {{ monitorSummary.errorCalls }} · 降级 {{ monitorSummary.degradedCalls }} · 中断 {{ monitorSummary.abortedCalls }} · 缓存命中 {{ monitorSummary.cacheHitCalls }}
        </div>
      </div>
    </div>

    <el-alert
      v-if="monitorMeta.truncated"
      class="monitor-alert"
      :title="`近 7 日调用量超出采样上限：本次仅采样最近 ${formatCount(monitorMeta.sampled)} / ${formatCount(monitorMeta.total)} 条记录，结果按采样数据计算`"
      type="info"
      :closable="false"
      show-icon
    />

    <section class="card monitor-section">
      <div class="monitor-section__head">
        <h3>近 7 日调用趋势</h3>
        <span class="monitor-section__sub">按自然日聚合 · 柱高 = 调用量 · 橙色段 = 异常 / 降级</span>
      </div>
      <div class="trend-grid">
        <div v-for="day in monitorTrend" :key="day.dateKey" class="trend-col">
          <div class="trend-count">{{ day.calls }}</div>
          <div class="trend-bar-track">
            <div
              v-if="day.calls > 0"
              class="trend-bar"
              :style="{ height: `${monitorBarHeight(day.calls)}%` }"
              :title="`${day.dateKey}：调用 ${day.calls} 次，异常/降级 ${day.problemCalls} 次，缓存命中 ${day.cacheHitCalls} 次，Token ${day.tokens}`"
            >
              <span
                v-if="day.problemCalls > 0"
                class="trend-bar-problem"
                :style="{ height: `${monitorProblemHeight(day)}%` }"
              />
            </div>
            <span v-else class="trend-empty">0</span>
          </div>
          <div class="trend-label">{{ day.label }}</div>
          <div class="trend-sub">
            {{ day.problemCalls > 0 ? `异常/降级 ${day.problemCalls}` : '无异常/降级' }}
          </div>
        </div>
      </div>
    </section>

    <div class="monitor-grid">
      <section class="card monitor-panel">
        <div class="monitor-section__head">
          <h3>调用类型分布（近 7 日）</h3>
          <span class="monitor-section__sub">按 kind 聚合</span>
        </div>
        <el-table
          :data="monitorMetrics.byKind"
          v-loading="monitorLoading"
          size="small"
          stripe
          empty-text="近 7 日暂无调用记录"
        >
          <el-table-column prop="label" label="能力通道" min-width="120" show-overflow-tooltip />
          <el-table-column prop="calls" label="调用数" width="76" align="right" />
          <el-table-column label="异常/降级" width="92" align="right">
            <template #default="{ row }">{{ row.errorCalls }} / {{ row.degradedCalls }}</template>
          </el-table-column>
          <el-table-column label="平均 TTFT" width="104" align="right">
            <template #default="{ row }">{{ formatMs(row.avgTtftMs) }}</template>
          </el-table-column>
          <el-table-column label="Tokens" width="92" align="right">
            <template #default="{ row }">{{ formatCount(row.tokens) }}</template>
          </el-table-column>
        </el-table>
      </section>

      <section class="card monitor-panel">
        <div class="monitor-section__head">
          <h3>调用状态分布（近 7 日）</h3>
          <span class="monitor-section__sub">共 {{ formatCount(monitorSummary.totalCalls) }} 次</span>
        </div>
        <div v-if="monitorMetrics.byStatus.length === 0" class="monitor-empty">近 7 日暂无调用状态数据</div>
        <div v-else class="status-list">
          <div v-for="item in monitorMetrics.byStatus" :key="item.status" class="status-row">
            <el-tag :type="(STATUS_TAG_MAP[item.status] || { type: 'info' }).type" size="small">
              {{ STATUS_TAG_MAP[item.status]?.label || item.label }}
            </el-tag>
            <div class="status-row__bar">
              <el-progress
                :percentage="item.ratio"
                :stroke-width="6"
                :show-text="false"
                :color="item.status === 'error' ? '#dc2626' : undefined"
              />
            </div>
            <span class="status-row__count">{{ item.count }} 次 · {{ item.ratio }}%</span>
          </div>
        </div>
      </section>
    </div>

    <section class="card monitor-section">
      <div class="monitor-section__head">
        <h3>工具调用明细分布（近 7 日）</h3>
        <span class="monitor-section__sub">按 tool 聚合 toolTrace · 调用占比 / 成功率分级（≥95% / ≥80% / &lt;80%）/ 缓存命中 / 平均耗时</span>
      </div>
      <el-table
        :data="monitorMetrics.byTool"
        v-loading="monitorLoading"
        size="small"
        stripe
        empty-text="近 7 日暂无工具调用轨迹"
      >
        <el-table-column label="工具" min-width="220">
          <template #default="{ row }">
            <div class="tool-name">{{ row.label || row.tool }}</div>
            <div class="tool-code mono-text">{{ row.tool }}</div>
          </template>
        </el-table-column>
        <el-table-column label="调用次数" width="96" align="right">
          <template #default="{ row }">{{ formatCount(row.calls) }}</template>
        </el-table-column>
        <el-table-column label="调用占比" width="180">
          <template #default="{ row }">
            <div class="share-cell">
              <el-progress
                class="share-bar"
                :percentage="toolSharePercent(row.calls)"
                :stroke-width="8"
                :show-text="false"
                color="#0ea5e9"
              />
              <span class="share-text">{{ toolSharePercent(row.calls) }}%</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="成功率" width="150" align="right">
          <template #default="{ row }">
            <div class="rate-cell">
              <span class="rate-text" :class="`rate-text--${successRateTone(row.successRate)}`">
                {{ row.successRate }}%
              </span>
              <span class="tool-sub">（{{ row.okCalls }}/{{ row.calls }}）</span>
            </div>
            <el-progress
              class="rate-bar"
              :percentage="Number(row.successRate) || 0"
              :stroke-width="6"
              :show-text="false"
              :color="successRateColor(row.successRate)"
            />
          </template>
        </el-table-column>
        <el-table-column label="缓存命中" width="110" align="right">
          <template #default="{ row }">{{ formatCount(row.cachedCalls) }}</template>
        </el-table-column>
        <el-table-column label="平均耗时" width="120" align="right">
          <template #default="{ row }">{{ formatMs(row.avgDurationMs) }}</template>
        </el-table-column>
      </el-table>
    </section>

    <div class="monitor-grid monitor-grid--equal">
      <section class="card monitor-panel">
        <div class="monitor-section__head">
          <h3>工具调用与检索观测</h3>
          <span class="monitor-section__sub">基于现有只读调用字段</span>
        </div>
        <div class="observation-grid">
          <div>
            <span>工具调用总次数</span>
            <strong>{{ monitorSummary.toolFieldSeen ? formatCount(monitorSummary.toolCalls) : '—' }}</strong>
          </div>
          <div>
            <span>知识引用命中（ragHits）</span>
            <strong>{{ formatCount(monitorSummary.ragHits) }}</strong>
          </div>
          <div>
            <span>首字样本覆盖</span>
            <strong>{{ monitorSummary.ttftSamples }} / {{ formatCount(monitorSummary.totalCalls) }}</strong>
          </div>
        </div>
        <p class="monitor-hint">
          {{
            monitorSummary.toolFieldSeen
              ? '已按调用日志中的 toolTrace / toolCallCount 汇总工具调用次数，并在上方按 tool 聚合明细分布。'
              : '当前 /api/admin/ai-logs 尚未返回 toolTrace / toolCallCount 字段，工具调用明细暂无法统计；接口补充该只读字段后本面板会自动汇总，无需再改前端。'
          }}
        </p>
      </section>

      <section class="card monitor-panel">
        <div class="monitor-section__head">
          <h3>统计口径说明</h3>
          <span class="monitor-section__sub">数据源：/api/admin/ai-logs</span>
        </div>
        <ul class="monitor-rules">
          <li>窗口为含今天的近 7 个自然日（本地时区），单次最多采样最近 {{ MONITOR_WINDOW_SIZE }} 条调用记录。</li>
          <li>异常 = status 为 error；降级 = fallback_ok 或 fallbackUsed 为真；缓存命中（cache_hit / cacheHit）是正常结果，单独统计，不计入异常/降级。</li>
          <li>平均 TTFT 仅统计 firstTokenMs &gt; 0 的有效样本；Token 优先取 totalTokens，缺失时按 promptTokens + completionTokens 估算。</li>
          <li>本页只读统计，不修改任何调用日志；所有请求统一走 request.js 并受 401 登录守卫保护。</li>
        </ul>
      </section>
    </div>
  </div>
</template>

<style scoped>
.monitor-alert {
  margin-bottom: 14px;
}

.monitor-section {
  padding: 18px 20px;
  margin-bottom: 16px;
}

.monitor-section__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.monitor-section__head h3 {
  color: var(--ocean-deep-900);
  font-size: 15px;
  font-weight: 600;
}

.monitor-section__sub {
  color: var(--ocean-muted);
  font-size: 12px;
}

.tool-name {
  color: var(--ocean-ink);
  font-size: 13px;
  font-weight: 500;
}

.tool-code {
  margin-top: 2px;
  color: var(--ocean-muted);
  font-size: 11px;
}

.tool-sub {
  color: var(--ocean-muted);
  font-size: 12px;
}

.share-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.share-bar {
  flex: 1;
  min-width: 60px;
}

.share-text {
  flex: 0 0 48px;
  color: var(--ocean-secondary);
  font-size: 12px;
  text-align: right;
}

.rate-cell {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
}

.rate-text {
  font-size: 13px;
  font-weight: 600;
}

.rate-text--success {
  color: #0f766e;
}

.rate-text--warning {
  color: #b45309;
}

.rate-text--danger {
  color: #b91c1c;
}

.rate-bar {
  margin-top: 4px;
}

.kpi-label {
  color: var(--ocean-muted);
  font-size: 13px;
}

.kpi-value {
  margin-top: 8px;
  color: var(--ocean-deep-900);
  font-size: 28px;
  font-weight: 700;
}

.kpi-value--warn {
  color: var(--ocean-coral);
}

.kpi-sub {
  margin-top: 6px;
  color: var(--ocean-secondary);
  font-size: 12px;
}

.trend-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 12px;
}

.trend-col {
  min-width: 0;
  text-align: center;
}

.trend-count {
  margin-bottom: 6px;
  color: var(--ocean-ink);
  font-size: 14px;
  font-weight: 600;
}

.trend-bar-track {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  height: 150px;
  padding: 8px 0 0;
  background: linear-gradient(180deg, #f8fbfe, #eef5fb);
  border: 1px solid var(--ocean-border-soft);
  border-radius: 10px;
}

.trend-bar {
  position: relative;
  width: 42px;
  max-width: 70%;
  overflow: hidden;
  background: linear-gradient(180deg, var(--ocean-cyan), var(--ocean-teal));
  border-radius: 6px 6px 2px 2px;
  box-shadow: 0 4px 12px rgba(14, 165, 233, 0.25);
}

.trend-bar-problem {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  display: block;
  background: var(--ocean-coral);
}

.trend-empty {
  color: var(--ocean-muted);
  font-size: 12px;
}

.trend-label {
  margin-top: 8px;
  color: var(--ocean-secondary);
  font-size: 12px;
}

.trend-sub {
  margin-top: 2px;
  overflow: hidden;
  color: var(--ocean-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.monitor-grid {
  display: grid;
  grid-template-columns: 1.4fr 1fr;
  gap: 16px;
  margin-bottom: 16px;
}

.monitor-grid--equal {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-bottom: 0;
}

.monitor-panel {
  padding: 18px 20px;
}

.monitor-empty {
  padding: 30px 0;
  color: var(--ocean-muted);
  font-size: 13px;
  text-align: center;
}

.status-list {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.status-row {
  display: flex;
  align-items: center;
  gap: 12px;
}

.status-row__bar {
  flex: 1;
  min-width: 0;
}

.status-row__count {
  flex: 0 0 auto;
  color: var(--ocean-secondary);
  font-size: 12px;
}

.observation-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.observation-grid span {
  display: block;
  color: var(--ocean-muted);
  font-size: 12px;
}

.observation-grid strong {
  display: block;
  margin-top: 5px;
  color: var(--ocean-ink);
  font-size: 16px;
  font-weight: 600;
}

.monitor-hint {
  margin-top: 14px;
  padding: 10px 12px;
  color: var(--ocean-secondary);
  font-size: 12px;
  line-height: 1.7;
  background: #f8fbfe;
  border: 1px solid var(--ocean-border-soft);
  border-radius: 8px;
}

.monitor-rules {
  margin: 0;
  padding-left: 18px;
  color: var(--ocean-secondary);
  font-size: 12px;
  line-height: 1.9;
}
</style>
