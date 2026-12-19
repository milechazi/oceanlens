<script setup>
import { computed, onMounted, reactive, shallowRef, useTemplateRef } from 'vue'
import { ElMessage } from '@/utils/element-plus'
import { CopyDocument, Download, Refresh, Search, View, WarningFilled } from '@element-plus/icons-vue'
import {
  exportAiLogs,
  fetchAiLogs,
  fetchChatLogDetail,
  fetchChatLogs,
  fetchSpots,
  markChatLogBad
} from '../../api'
import { usePagedList } from '../../composables/usePagedList'
import { copyText } from '../../utils/clipboard'
import { formatMs, formatTime } from '../../utils/format'
import { downloadResponse } from '../../utils/request'
import AgentMonitorPanel from './AgentMonitorPanel.vue'

const activeTab = shallowRef('chat-logs')
const spotOptions = shallowRef([])

/* ==================== Tab 1: AI 完整问答质检 ==================== */
const chatQuery = reactive({
  keyword: '',
  isBad: '',
  spotId: '',
  hasError: false,
  startDate: '',
  endDate: '',
  page: 1,
  pageSize: 20
})
const chatDateRange = shallowRef([])

function buildChatParams(query) {
  return {
    keyword: query.keyword,
    isBad: query.isBad,
    spotId: query.spotId,
    hasError: query.hasError ? 1 : '',
    startDate: query.startDate,
    endDate: query.endDate,
    page: query.page,
    pageSize: query.pageSize
  }
}

const {
  list: chatList,
  total: chatTotal,
  loading: chatLoading,
  load: loadChatLogs,
  handleSearch: searchChatLogs,
  handlePageChange: pageChangeChatLogs,
  handleSizeChange: sizeChangeChatLogs
} = usePagedList({
  query: chatQuery,
  fetcher: fetchChatLogs,
  buildParams: buildChatParams
})

function todayText(offsetDays = 0) {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function handleChatDateChange(value) {
  const range = Array.isArray(value) ? value : []
  chatDateRange.value = range
  chatQuery.startDate = range[0] || ''
  chatQuery.endDate = range[1] || ''
  searchChatLogs()
}

function applyRecentDays(days) {
  const span = Math.max(1, Number(days) || 1)
  chatDateRange.value = [todayText(-(span - 1)), todayText(0)]
  handleChatDateChange(chatDateRange.value)
}

function clearChatDate() {
  chatDateRange.value = []
  chatQuery.startDate = ''
  chatQuery.endDate = ''
  searchChatLogs()
}

function toggleBadQuick() {
  chatQuery.isBad = Number(chatQuery.isBad) === 1 ? '' : 1
  searchChatLogs()
}

function toggleErrorQuick() {
  chatQuery.hasError = !chatQuery.hasError
  searchChatLogs()
}

function isRecentDays(days) {
  if (!chatQuery.startDate || !chatQuery.endDate) return false
  return chatQuery.startDate === todayText(-(days - 1)) && chatQuery.endDate === todayText(0)
}

/* 高频差评原因 / 异常模型快捷摘要（保留当前页统计；有值条目用关键词搜索，空值分组仅展示） */
const chatSummary = computed(() => {
  const rows = Array.isArray(chatList.value) ? chatList.value : []
  const badReasonMap = new Map()
  const errorModelMap = new Map()
  let badCount = 0
  let errorCount = 0
  const addGroup = (map, rawValue, emptyLabel) => {
    const value = String(rawValue || '').trim()
    const isEmpty = value === ''
    const mapKey = isEmpty ? `__empty__:${emptyLabel}` : `value:${value}`
    const existing = map.get(mapKey)
    if (existing) {
      existing.count += 1
      return
    }
    map.set(mapKey, {
      label: isEmpty ? emptyLabel : value,
      value,
      isEmpty,
      count: 1
    })
  }
  for (const row of rows) {
    if (!row) continue
    if (row.isBad) {
      badCount += 1
      addGroup(badReasonMap, row.badReason, '未填写原因')
    }
    if (String(row.errorMsg || '').trim()) {
      errorCount += 1
      addGroup(errorModelMap, row.model, '未知模型')
    }
  }
  const toTop = (map, total) =>
    Array.from(map.values())
      .map((item) => ({
        ...item,
        percent: total ? Math.round((item.count / total) * 100) : 0
      }))
      .sort((a, b) => b.count - a.count || Number(a.isEmpty) - Number(b.isEmpty) || a.label.localeCompare(b.label))
      .slice(0, 5)
  return {
    total: rows.length,
    badCount,
    errorCount,
    badReasons: toTop(badReasonMap, badCount),
    errorModels: toTop(errorModelMap, errorCount)
  }
})

function filterByBadReason(item) {
  if (!item || item.isEmpty) return
  chatQuery.isBad = 1
  chatQuery.hasError = false
  chatQuery.keyword = item.value
  searchChatLogs()
}

function filterByErrorModel(item) {
  if (!item || item.isEmpty) return
  chatQuery.hasError = true
  chatQuery.isBad = ''
  chatQuery.keyword = item.value
  searchChatLogs()
}

/* 详情抽屉 */
const detailVisible = shallowRef(false)
const detailLoading = shallowRef(false)
const detailItem = shallowRef(null)
let detailReqSeq = 0

async function openChatDetail(row) {
  detailVisible.value = true
  detailItem.value = row
  detailLoading.value = true
  const seq = ++detailReqSeq
  try {
    const full = await fetchChatLogDetail(row.id)
    if (seq === detailReqSeq && full) {
      detailItem.value = full
    }
  } catch {
    // 保留列表中已有的截断信息兜底
  } finally {
    if (seq === detailReqSeq) {
      detailLoading.value = false
    }
  }
}

/* 差评标定弹窗 */
const BAD_REASON_PRESETS = ['回答编造库外物种', '事实与图鉴矛盾', '答非所问', '语言不规范/截断', '上游模型异常']
const badDialogVisible = shallowRef(false)
const badSubmitting = shallowRef(false)
const badFormRef = useTemplateRef('badFormRef')
const badForm = reactive({
  id: null,
  question: '',
  isBad: true,
  badReason: ''
})

function openBadDialog(row) {
  badForm.id = row.id
  badForm.question = row.question || ''
  badForm.isBad = !row.isBad
  badForm.badReason = row.isBad ? '' : (row.badReason || '')
  badDialogVisible.value = true
}

function resetBadForm() {
  badForm.id = null
  badForm.question = ''
  badForm.isBad = true
  badForm.badReason = ''
  badFormRef.value?.clearValidate()
}

async function submitBadMark() {
  if (badSubmitting.value || !badForm.id) return
  if (badForm.isBad && !badForm.badReason.trim()) {
    ElMessage.warning('标为差评时请填写或选择差评原因')
    return
  }

  badSubmitting.value = true
  try {
    await markChatLogBad(badForm.id, {
      isBad: badForm.isBad,
      badReason: badForm.isBad ? badForm.badReason.trim() : ''
    })
    ElMessage.success(badForm.isBad ? '已标记为质检差评' : '已恢复为正常状态')
    badDialogVisible.value = false
    await loadChatLogs()
    if (detailVisible.value && detailItem.value?.id === badForm.id) {
      openChatDetail({ id: badForm.id })
    }
  } catch {
    // 报错由 request.js 统一提示
  } finally {
    badSubmitting.value = false
  }
}

function resetChatFilters() {
  chatQuery.keyword = ''
  chatQuery.isBad = ''
  chatQuery.spotId = ''
  chatQuery.hasError = false
  chatQuery.startDate = ''
  chatQuery.endDate = ''
  chatDateRange.value = []
  searchChatLogs()
}

/* 排障标识复制 */
function resolveReqId(row) {
  return String(row?.reqId || row?.req_id || '').trim()
}

function shortId(value) {
  const text = String(value || '')
  if (!text) return '—'
  return text.length > 14 ? `${text.slice(0, 8)}…${text.slice(-4)}` : text
}

async function copyField(value, label) {
  const ok = await copyText(value)
  if (ok) {
    ElMessage.success(`${label} 已复制`)
  } else {
    ElMessage.warning(`复制失败，请手动选择 ${label} 复制`)
  }
}

async function copyTroubleshootIds(row) {
  const parts = []
  const reqId = resolveReqId(row)
  if (reqId) parts.push(`reqId=${reqId}`)
  if (row?.conversationId) parts.push(`conversationId=${row.conversationId}`)
  if (!parts.length) {
    ElMessage.warning('该记录暂无可复制的排障标识')
    return
  }
  await copyField(parts.join('\n'), '排障标识')
}

/* ==================== Tab 2: AI 遥测明细流 & CSV 导出 ==================== */
const aiLogsLoaded = shallowRef(false)
const aiExporting = shallowRef(false)
const aiExportDateRange = shallowRef([])

const aiQuery = reactive({
  kind: '',
  status: '',
  model: '',
  page: 1,
  pageSize: 20
})

const {
  list: aiList,
  total: aiTotal,
  loading: aiLoading,
  load: loadAiLogs,
  handleSearch: searchAiLogs,
  handlePageChange: pageChangeAiLogs,
  handleSizeChange: sizeChangeAiLogs
} = usePagedList({
  query: aiQuery,
  fetcher: fetchAiLogs
})

const KIND_TAG_MAP = {
  chat_ws: 'WS 问答',
  chat_http: 'HTTP 问答',
  identify: 'AI 识图',
  tts: '语音 TTS',
  provider_test: '连通测试'
}

const STATUS_TAG_MAP = {
  ok: { label: '正常', type: 'success' },
  fallback_ok: { label: '热备容灾', type: 'warning' },
  cache_hit: { label: '缓存命中', type: 'info' },
  aborted: { label: '已中断', type: 'info' },
  error: { label: '异常', type: 'danger' }
}

function resetAiFilters() {
  aiQuery.kind = ''
  aiQuery.status = ''
  aiQuery.model = ''
  aiExportDateRange.value = []
  searchAiLogs()
}

async function handleExportAiLogs() {
  if (aiExporting.value) return
  aiExporting.value = true
  try {
    const startDate = Array.isArray(aiExportDateRange.value) ? aiExportDateRange.value[0] || '' : ''
    const endDate = Array.isArray(aiExportDateRange.value) ? aiExportDateRange.value[1] || '' : ''
    const response = await exportAiLogs({
      kind: aiQuery.kind,
      status: aiQuery.status,
      model: aiQuery.model,
      startDate,
      endDate
    })
    const filename = downloadResponse(response, 'AI模型调用遥测日志.csv')
    ElMessage.success(`已导出含工具调用明细的安全 CSV：${filename}`)
  } catch (err) {
    ElMessage.error(err?.message || '导出 AI 遥测日志 CSV 失败')
  } finally {
    aiExporting.value = false
  }
}

/* ==================== Tab 3: AI 智能体监控（子组件） ==================== */
const monitorPanelRef = useTemplateRef('monitorPanelRef')
const monitorLoading = shallowRef(false)

function handleMonitorLoadingChange(loading) {
  monitorLoading.value = Boolean(loading)
}

function refreshMonitor() {
  monitorPanelRef.value?.refresh()
}

function handleTabChange(tabName) {
  if (tabName === 'ai-logs' && !aiLogsLoaded.value) {
    aiLogsLoaded.value = true
    loadAiLogs()
  }
  if (tabName === 'agent-monitor') {
    monitorPanelRef.value?.ensureLoaded()
  }
}

async function loadSpotOptions() {
  try {
    const res = await fetchSpots({ page: 1, pageSize: 100 })
    spotOptions.value = Array.isArray(res?.list) ? res.list : []
  } catch {
    // 筛选辅助下拉失败不影响主表
  }
}

onMounted(() => {
  loadSpotOptions()
  loadChatLogs()
})
</script>

<template>
  <div class="ai-quality-page">
    <div class="page-header">
      <div class="page-header__text">
        <h2>AI 问答质检与智能体监控</h2>
        <p>近 7 日智能体调用量 / TTFT / Token / 异常降级监控，升级差评、报错、关键字与时间段快捷筛选及一键复制排障标识</p>
      </div>
      <div class="page-header__actions">
        <el-button
          v-if="activeTab === 'chat-logs'"
          :icon="Refresh"
          :loading="chatLoading"
          @click="loadChatLogs"
        >
          刷新问答记录
        </el-button>
        <el-button
          v-if="activeTab === 'ai-logs'"
          :icon="Refresh"
          :loading="aiLoading"
          @click="loadAiLogs"
        >
          刷新遥测流
        </el-button>
        <el-button
          v-if="activeTab === 'ai-logs'"
          type="success"
          :icon="Download"
          :loading="aiExporting"
          @click="handleExportAiLogs"
        >
          导出遥测 CSV（含工具明细）
        </el-button>
        <el-button
          v-if="activeTab === 'agent-monitor'"
          type="primary"
          :icon="Refresh"
          :loading="monitorLoading"
          @click="refreshMonitor"
        >
          刷新监控
        </el-button>
      </div>
    </div>

    <el-tabs v-model="activeTab" @tab-change="handleTabChange">
      <!-- Tab 1: AI 完整问答质检 -->
      <el-tab-pane label="AI 问答质检（ai_chat_logs）" name="chat-logs">
        <div class="summary-grid">
          <section class="card summary-card">
            <div class="summary-card__head">
              <h3>高频差评原因</h3>
              <span>当前页 {{ chatSummary.total }} 条 · 差评 {{ chatSummary.badCount }} 条</span>
            </div>
            <div v-if="chatSummary.badReasons.length === 0" class="summary-empty">当前页暂无差评原因样本</div>
            <div v-else class="summary-list">
              <template
                v-for="item in chatSummary.badReasons"
                :key="`reason-${item.isEmpty ? 'empty' : 'value'}-${item.label}`"
              >
                <button
                  v-if="!item.isEmpty"
                  type="button"
                  class="summary-row"
                  :title="`用此关键词搜索：${item.label}`"
                  :aria-label="`用此关键词搜索 ${item.label}`"
                  @click="filterByBadReason(item)"
                >
                  <span class="summary-label">{{ item.label }}</span>
                  <span class="summary-bar">
                    <el-progress :percentage="item.percent" :stroke-width="6" :show-text="false" color="#dc2626" />
                  </span>
                  <span class="summary-count">{{ item.count }} 条 · {{ item.percent }}%</span>
                </button>
                <div v-else class="summary-row summary-row--static" aria-disabled="true">
                  <span class="summary-label">{{ item.label }}</span>
                  <span class="summary-bar">
                    <el-progress :percentage="item.percent" :stroke-width="6" :show-text="false" color="#dc2626" />
                  </span>
                  <span class="summary-count">{{ item.count }} 条 · {{ item.percent }}%</span>
                </div>
              </template>
            </div>
            <p class="summary-note">点击有值条目将用此关键词搜索并保留“有差评”条件；空值分组仅统计</p>
          </section>
          <section class="card summary-card">
            <div class="summary-card__head">
              <h3>异常模型快捷摘要</h3>
              <span>当前页有报错 {{ chatSummary.errorCount }} 条</span>
            </div>
            <div v-if="chatSummary.errorModels.length === 0" class="summary-empty">当前页暂无异常模型样本</div>
            <div v-else class="summary-list">
              <template
                v-for="item in chatSummary.errorModels"
                :key="`model-${item.isEmpty ? 'empty' : 'value'}-${item.label}`"
              >
                <button
                  v-if="!item.isEmpty"
                  type="button"
                  class="summary-row"
                  :title="`用此关键词搜索：${item.label}`"
                  :aria-label="`用此关键词搜索 ${item.label}`"
                  @click="filterByErrorModel(item)"
                >
                  <span class="summary-label">{{ item.label }}</span>
                  <span class="summary-bar">
                    <el-progress :percentage="item.percent" :stroke-width="6" :show-text="false" color="#f59e0b" />
                  </span>
                  <span class="summary-count">{{ item.count }} 条 · {{ item.percent }}%</span>
                </button>
                <div v-else class="summary-row summary-row--static" aria-disabled="true">
                  <span class="summary-label">{{ item.label }}</span>
                  <span class="summary-bar">
                    <el-progress :percentage="item.percent" :stroke-width="6" :show-text="false" color="#f59e0b" />
                  </span>
                  <span class="summary-count">{{ item.count }} 条 · {{ item.percent }}%</span>
                </div>
              </template>
            </div>
            <p class="summary-note">点击有值条目将用此关键词搜索并保留“有报错”条件；空值分组仅统计</p>
          </section>
        </div>

        <div class="filter-card">
          <div class="quick-filter-bar">
            <span class="quick-filter-label">快捷筛选</span>
            <el-button
              size="small"
              :type="Number(chatQuery.isBad) === 1 ? 'danger' : 'default'"
              :plain="Number(chatQuery.isBad) !== 1"
              @click="toggleBadQuick"
            >
              有差评
            </el-button>
            <el-button
              size="small"
              :type="chatQuery.hasError ? 'warning' : 'default'"
              :plain="!chatQuery.hasError"
              @click="toggleErrorQuick"
            >
              有报错
            </el-button>
            <el-button
              size="small"
              :type="isRecentDays(7) ? 'primary' : 'default'"
              :plain="!isRecentDays(7)"
              @click="applyRecentDays(7)"
            >
              近 7 天
            </el-button>
            <el-button
              size="small"
              :type="isRecentDays(1) ? 'primary' : 'default'"
              :plain="!isRecentDays(1)"
              @click="applyRecentDays(1)"
            >
              今日
            </el-button>
            <el-button
              v-if="chatQuery.startDate || chatQuery.endDate"
              size="small"
              @click="clearChatDate"
            >
              清空时间
            </el-button>
            <span class="quick-filter-hint">关键字支持直接输入 reqId / conversationId 定位记录</span>
          </div>

          <el-form :inline="true" @submit.prevent="searchChatLogs">
            <el-form-item label="关键字">
              <el-input
                v-model.trim="chatQuery.keyword"
                placeholder="提问 / 回答 / 模型 / reqId / 会话ID"
                clearable
                style="width: 300px"
                @clear="searchChatLogs"
                @keyup.enter="searchChatLogs"
              />
            </el-form-item>
            <el-form-item label="差评状态">
              <el-select v-model="chatQuery.isBad" placeholder="全部" clearable style="width: 120px" @change="searchChatLogs">
                <el-option label="正常样本" :value="0" />
                <el-option label="已标差评" :value="1" />
              </el-select>
            </el-form-item>
            <el-form-item label="时间段">
              <el-date-picker
                v-model="chatDateRange"
                type="daterange"
                range-separator="至"
                start-placeholder="开始日期"
                end-placeholder="结束日期"
                value-format="YYYY-MM-DD"
                style="width: 240px"
                @change="handleChatDateChange"
              />
            </el-form-item>
            <el-form-item label="关联观察点">
              <el-select v-model="chatQuery.spotId" placeholder="全部观察点" clearable filterable style="width: 190px" @change="searchChatLogs">
                <el-option v-for="s in spotOptions" :key="s.id" :label="s.name" :value="s.id" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :icon="Search" @click="searchChatLogs">查询</el-button>
              <el-button @click="resetChatFilters">重置</el-button>
            </el-form-item>
          </el-form>
        </div>

        <div class="table-card">
          <el-table :data="chatList" v-loading="chatLoading" stripe empty-text="暂无 AI 完整问答记录">
            <el-table-column prop="id" label="ID" width="50" align="center" />
            <el-table-column label="提问人 / 场景" min-width="110">
              <template #default="{ row }">
                <div>{{ row.nickname || row.username || '游客' }}</div>
                <div class="sub-line">
                  {{ row.spotName || row.speciesName || '通用科普问答' }}
                </div>
              </template>
            </el-table-column>
            <el-table-column prop="question" label="用户提问" min-width="140" show-overflow-tooltip />
            <el-table-column label="模型回答摘要" min-width="150" show-overflow-tooltip>
              <template #default="{ row }">
                <span>{{ row.answer || row.errorMsg || '--' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="模型 / 状态" width="112">
              <template #default="{ row }">
                <div>{{ row.model || '--' }}</div>
                <div v-if="row.errorMsg" class="err-line">有报错：{{ row.errorMsg }}</div>
                <div v-else class="sub-line">无异常标记</div>
              </template>
            </el-table-column>
            <el-table-column label="质检状态" width="86" align="center">
              <template #default="{ row }">
                <el-tag :type="row.isBad ? 'danger' : 'success'" size="small">
                  {{ row.isBad ? '差评样本' : '正常' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="排障标识" width="128">
              <template #default="{ row }">
                <div class="trouble-line">
                  <span class="mono-text trouble-id" :title="row.conversationId || '无 conversationId'">
                    {{ shortId(row.conversationId) }}
                  </span>
                  <el-button
                    v-if="row.conversationId"
                    link
                    type="primary"
                    size="small"
                    :icon="CopyDocument"
                    aria-label="复制 conversationId"
                    @click="copyField(row.conversationId, 'conversationId')"
                  />
                </div>
                <div v-if="resolveReqId(row)" class="trouble-line">
                  <span class="mono-text trouble-id" :title="resolveReqId(row)">
                    {{ shortId(resolveReqId(row)) }}
                  </span>
                  <el-button
                    link
                    type="primary"
                    size="small"
                    :icon="CopyDocument"
                    aria-label="复制 reqId"
                    @click="copyField(resolveReqId(row), 'reqId')"
                  />
                </div>
              </template>
            </el-table-column>
            <el-table-column label="时间" width="124">
              <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="136" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" :icon="View" @click="openChatDetail(row)">详情</el-button>
                <el-button
                  link
                  :type="row.isBad ? 'success' : 'warning'"
                  :icon="WarningFilled"
                  @click="openBadDialog(row)"
                >
                  {{ row.isBad ? '取消差评' : '标为差评' }}
                </el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-footer">
            <span class="table-total">共 {{ chatTotal }} 条问答明细（服务端全库筛选）</span>
            <el-pagination
              v-model:current-page="chatQuery.page"
              v-model:page-size="chatQuery.pageSize"
              :page-sizes="[20, 40, 80]"
              :total="chatTotal"
              layout="sizes, prev, pager, next"
              @current-change="pageChangeChatLogs"
              @size-change="sizeChangeChatLogs"
            />
          </div>
        </div>
      </el-tab-pane>

      <!-- Tab 2: AI 遥测明细流 -->
      <el-tab-pane label="AI 遥测明细流（ai_call_logs）" name="ai-logs">
        <div class="filter-card">
          <el-form :inline="true" @submit.prevent="searchAiLogs">
            <el-form-item label="调用类型">
              <el-select v-model="aiQuery.kind" placeholder="全部类型" clearable style="width: 130px" @change="searchAiLogs">
                <el-option v-for="(label, key) in KIND_TAG_MAP" :key="key" :label="label" :value="key" />
              </el-select>
            </el-form-item>
            <el-form-item label="状态">
              <el-select v-model="aiQuery.status" placeholder="全部状态" clearable style="width: 120px" @change="searchAiLogs">
                <el-option v-for="(info, key) in STATUS_TAG_MAP" :key="key" :label="info.label" :value="key" />
              </el-select>
            </el-form-item>
            <el-form-item label="模型关键词">
              <el-input
                v-model.trim="aiQuery.model"
                placeholder="如 deepseek / qwen"
                clearable
                style="width: 170px"
                @clear="searchAiLogs"
                @keyup.enter="searchAiLogs"
              />
            </el-form-item>
            <el-form-item label="导出日期范围">
              <el-date-picker
                v-model="aiExportDateRange"
                type="daterange"
                range-separator="至"
                start-placeholder="开始日期"
                end-placeholder="结束日期"
                value-format="YYYY-MM-DD"
                style="width: 240px"
              />
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :icon="Search" @click="searchAiLogs">查询</el-button>
              <el-button @click="resetAiFilters">重置</el-button>
            </el-form-item>
          </el-form>
          <div class="export-tip">
            导出 CSV 含「工具调用次数 / 调用工具」两列，保留 UTF-8 BOM 与防公式注入转义
          </div>
        </div>

        <div class="table-card">
          <el-table :data="aiList" v-loading="aiLoading" stripe empty-text="暂无遥测调用记录">
            <el-table-column type="expand" width="44">
              <template #default="{ row }">
                <div class="trace-expand">
                  <div v-if="!Array.isArray(row.toolTrace) || row.toolTrace.length === 0" class="trace-empty">
                    本次调用未记录工具调用轨迹
                  </div>
                  <template v-else>
                    <div class="trace-head">工具调用链路（{{ row.toolTrace.length }} 步）</div>
                    <div
                      v-for="(step, idx) in row.toolTrace"
                      :key="`${row.id}-${idx}`"
                      class="trace-row"
                    >
                      <span class="trace-index">{{ idx + 1 }}</span>
                      <div class="trace-main">
                        <div class="trace-title">
                          <strong>{{ step.label || step.tool || '工具调用' }}</strong>
                          <code class="mono-text trace-tool">{{ step.tool || '-' }}</code>
                          <el-tag :type="step.ok ? 'success' : 'danger'" size="small">
                            {{ step.ok ? '成功' : '失败' }}
                          </el-tag>
                          <el-tag v-if="step.cached" type="info" size="small">缓存命中</el-tag>
                        </div>
                        <div class="trace-summary">{{ step.summary || '无摘要' }}</div>
                      </div>
                      <span class="trace-duration">{{ formatMs(step.durationMs) }}</span>
                    </div>
                  </template>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="时间" width="136">
              <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
            </el-table-column>
            <el-table-column label="类型" width="104">
              <template #default="{ row }">
                <el-tag size="small" effect="plain">{{ KIND_TAG_MAP[row.kind] || row.kind }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="用户" width="110" show-overflow-tooltip>
              <template #default="{ row }">{{ row.nickname || row.username || '游客' }}</template>
            </el-table-column>
            <el-table-column label="模型与路由" min-width="160" show-overflow-tooltip>
              <template #default="{ row }">
                <div>{{ row.model || row.requestedModel || '--' }}</div>
                <div class="sub-line">{{ row.provider || 'primary' }}</div>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="90" align="center">
              <template #default="{ row }">
                <el-tag :type="(STATUS_TAG_MAP[row.status] || { type: 'info' }).type" size="small">
                  {{ (STATUS_TAG_MAP[row.status] || { label: row.status }).label }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="耗时 / 首字" width="126" align="right">
              <template #default="{ row }">
                <div>{{ formatMs(row.latencyMs) }}</div>
                <div v-if="row.firstTokenMs > 0" class="sub-line">TTFT {{ formatMs(row.firstTokenMs) }}</div>
              </template>
            </el-table-column>
            <el-table-column label="用量" width="150">
              <template #default="{ row }">
                <span class="sub-line">
                  Tokens {{ row.totalTokens || 0 }} · RAG {{ row.ragHits || 0 }}
                </span>
                <div class="sub-line">工具调用 {{ row.toolCallCount || 0 }} 次</div>
              </template>
            </el-table-column>
            <el-table-column label="摘要 / 异常" min-width="180" show-overflow-tooltip>
              <template #default="{ row }">
                <span v-if="row.errorMessage" class="err-line">{{ row.errorMessage }}</span>
                <span v-else>{{ row.summary || '--' }}</span>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-footer">
            <span class="table-total">共 {{ aiTotal }} 条遥测日志</span>
            <el-pagination
              v-model:current-page="aiQuery.page"
              v-model:page-size="aiQuery.pageSize"
              :page-sizes="[20, 40, 80]"
              :total="aiTotal"
              layout="sizes, prev, pager, next"
              @current-change="pageChangeAiLogs"
              @size-change="sizeChangeAiLogs"
            />
          </div>
        </div>
      </el-tab-pane>

      <!-- Tab 3: AI 智能体监控 -->
      <el-tab-pane label="AI 智能体监控" name="agent-monitor">
        <AgentMonitorPanel
          ref="monitorPanelRef"
          @loading-change="handleMonitorLoadingChange"
        />
      </el-tab-pane>
    </el-tabs>

    <!-- 问答详情抽屉 -->
    <el-drawer v-model="detailVisible" title="AI 问答详情与质检信息" size="640px">
      <div v-loading="detailLoading" class="detail-box" v-if="detailItem">
        <div class="detail-actions">
          <el-button
            type="primary"
            plain
            size="small"
            :icon="CopyDocument"
            @click="copyTroubleshootIds(detailItem)"
          >
            一键复制 reqId / conversationId
          </el-button>
        </div>

        <el-descriptions :column="2" border size="small">
          <el-descriptions-item label="记录 ID">#{{ detailItem.id }}</el-descriptions-item>
          <el-descriptions-item label="时间">{{ formatTime(detailItem.createdAt) }}</el-descriptions-item>
          <el-descriptions-item label="提问用户">{{ detailItem.nickname || detailItem.username || '游客' }}</el-descriptions-item>
          <el-descriptions-item label="脱敏设备号">{{ detailItem.deviceIdMasked || '--' }}</el-descriptions-item>
          <el-descriptions-item label="供应商">{{ detailItem.provider || '--' }}</el-descriptions-item>
          <el-descriptions-item label="模型">{{ detailItem.model || '--' }}</el-descriptions-item>
          <el-descriptions-item label="conversationId">
            <span v-if="detailItem.conversationId" class="mono-text">{{ detailItem.conversationId }}</span>
            <span v-else class="sub-line">接口未返回</span>
            <el-button
              v-if="detailItem.conversationId"
              link
              type="primary"
              size="small"
              @click="copyField(detailItem.conversationId, 'conversationId')"
            >
              复制
            </el-button>
          </el-descriptions-item>
          <el-descriptions-item label="reqId">
            <span v-if="resolveReqId(detailItem)" class="mono-text">{{ resolveReqId(detailItem) }}</span>
            <span v-else class="sub-line">接口未返回</span>
            <el-button
              v-if="resolveReqId(detailItem)"
              link
              type="primary"
              size="small"
              @click="copyField(resolveReqId(detailItem), 'reqId')"
            >
              复制
            </el-button>
          </el-descriptions-item>
          <el-descriptions-item label="关联观察点">{{ detailItem.spotName || '--' }}</el-descriptions-item>
          <el-descriptions-item label="关联物种">{{ detailItem.speciesName || '--' }}</el-descriptions-item>
        </el-descriptions>

        <div class="detail-section">
          <h4>用户提问</h4>
          <pre class="detail-pre">{{ detailItem.question }}</pre>
        </div>
        <div class="detail-section">
          <h4>AI 完整答复（共 {{ detailItem.answerLength ?? (detailItem.answer || '').length }} 字）</h4>
          <pre class="detail-pre">{{ detailItem.answer || detailItem.errorMsg || '（无内容）' }}</pre>
        </div>
        <div v-if="detailItem.errorMsg" class="detail-section">
          <h4>异常信息</h4>
          <pre class="detail-pre error-pre">{{ detailItem.errorMsg }}</pre>
        </div>
        <div v-if="detailItem.isBad" class="detail-section">
          <el-alert :title="`已标记为差评：${detailItem.badReason || '未填原因'}`" type="error" :closable="false" show-icon />
        </div>
      </div>
    </el-drawer>

    <!-- 差评标定弹窗 -->
    <el-dialog
      v-model="badDialogVisible"
      :title="badForm.isBad ? '标记 AI 问答为差评' : '取消差评标记'"
      width="520px"
      :close-on-click-modal="false"
      @closed="resetBadForm"
    >
      <el-form ref="badFormRef" :model="badForm" label-width="86px">
        <el-form-item label="用户提问">
          <div class="bad-question">{{ badForm.question }}</div>
        </el-form-item>
        <el-form-item v-if="badForm.isBad" label="快捷标签">
          <div class="reason-tags">
            <el-tag
              v-for="tag in BAD_REASON_PRESETS"
              :key="tag"
              class="reason-tag"
              effect="plain"
              @click="badForm.badReason = tag"
            >
              {{ tag }}
            </el-tag>
          </div>
        </el-form-item>
        <el-form-item v-if="badForm.isBad" label="差评原因">
          <el-input
            v-model="badForm.badReason"
            type="textarea"
            :rows="3"
            maxlength="500"
            show-word-limit
            placeholder="说明 AI 答复幻觉、越界或错误之处"
          />
        </el-form-item>
        <el-alert
          v-else
          title="确认将该条问答恢复为「正常样本」并清空原差评原因吗？"
          type="info"
          :closable="false"
          show-icon
        />
      </el-form>
      <template #footer>
        <el-button @click="badDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="badSubmitting" @click="submitBadMark">
          {{ badForm.isBad ? '确认标为差评' : '确认恢复正常' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.summary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 16px;
}

.summary-card {
  padding: 16px 18px;
}

.summary-card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.summary-card__head h3 {
  color: var(--ocean-deep-900);
  font-size: 15px;
  font-weight: 600;
}

.summary-card__head span {
  color: var(--ocean-muted);
  font-size: 12px;
}

.summary-empty {
  padding: 16px 0;
  color: var(--ocean-muted);
  font-size: 13px;
}

.summary-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.summary-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 6px 8px;
  color: inherit;
  text-align: left;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease;
}

.summary-row:hover {
  background: #f8fbfe;
  border-color: var(--ocean-border-soft);
}

.summary-row:focus-visible {
  outline: 2px solid var(--ocean-cyan);
  outline-offset: 1px;
}

.summary-row--static {
  cursor: default;
}

.summary-row--static:hover {
  background: transparent;
  border-color: transparent;
}

.summary-note {
  margin: 10px 0 0;
  color: var(--ocean-muted);
  font-size: 12px;
  line-height: 1.6;
}

.summary-label {
  flex: 0 0 140px;
  overflow: hidden;
  color: var(--ocean-ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.summary-bar {
  flex: 1;
  min-width: 60px;
}

.summary-count {
  flex: 0 0 auto;
  color: var(--ocean-secondary);
  font-size: 12px;
}

.export-tip {
  padding-bottom: 14px;
  color: var(--ocean-muted);
  font-size: 12px;
  line-height: 1.5;
}

.sub-line {
  margin-top: 2px;
  color: var(--ocean-muted);
  font-size: 12px;
}

.err-line {
  margin-top: 2px;
  overflow: hidden;
  color: var(--ocean-danger);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.quick-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-bottom: 14px;
  margin-bottom: 4px;
  border-bottom: 1px dashed var(--ocean-border);
}

.quick-filter-label {
  color: var(--ocean-secondary);
  font-size: 13px;
  font-weight: 600;
}

.quick-filter-hint {
  margin-left: auto;
  color: var(--ocean-muted);
  font-size: 12px;
}

.trace-expand {
  padding: 4px 8px 6px 16px;
}

.trace-head {
  margin-bottom: 6px;
  color: var(--ocean-deep-900);
  font-size: 13px;
  font-weight: 600;
}

.trace-empty {
  padding: 6px 0;
  color: var(--ocean-muted);
  font-size: 12px;
}

.trace-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 8px 0;
  border-top: 1px dashed var(--ocean-border-soft);
}

.trace-index {
  display: grid;
  flex: 0 0 20px;
  place-items: center;
  width: 20px;
  height: 20px;
  color: var(--ocean-secondary);
  font-size: 11px;
  font-weight: 600;
  background: #e2e8f0;
  border-radius: 50%;
}

.trace-main {
  flex: 1;
  min-width: 0;
}

.trace-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--ocean-ink);
  font-size: 13px;
}

.trace-tool {
  padding: 1px 6px;
  color: var(--ocean-secondary);
  font-size: 11px;
  background: #eef5fb;
  border-radius: 6px;
}

.trace-summary {
  margin-top: 4px;
  color: var(--ocean-secondary);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}

.trace-duration {
  flex: 0 0 auto;
  color: var(--ocean-muted);
  font-size: 12px;
}

.trouble-line {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.trouble-id {
  overflow: hidden;
  color: var(--ocean-secondary);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-box {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.detail-actions {
  display: flex;
  justify-content: flex-end;
}

.detail-section h4 {
  margin-bottom: 8px;
  color: var(--ocean-deep-900);
  font-size: 14px;
  font-weight: 600;
}

.detail-pre {
  margin: 0;
  padding: 12px 14px;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: inherit;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ocean-ink);
  background: #f8fbfe;
  border: 1px solid var(--ocean-border);
  border-radius: 8px;
}

.error-pre {
  color: var(--ocean-danger);
  background: #fef2f2;
  border-color: #fecaca;
}

.bad-question {
  color: var(--ocean-secondary);
  font-size: 13px;
  line-height: 1.5;
}

.reason-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.reason-tag {
  cursor: pointer;
}
</style>
