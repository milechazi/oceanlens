<script setup>
import { onMounted, reactive, shallowRef, useTemplateRef } from 'vue'
import { ElMessage } from '@/utils/element-plus'
import { Check, ChatLineSquare, Refresh } from '@element-plus/icons-vue'
import { fetchFeedbacks, updateFeedback } from '../../api'
import { usePagedList } from '../../composables/usePagedList'
import { formatTime } from '../../utils/format'

const TYPE_MAP = {
  bug: { label: 'Bug 反馈', type: 'danger' },
  suggestion: { label: '功能建议', type: 'primary' },
  data: { label: '数据纠错', type: 'warning' },
  other: { label: '其他', type: 'info' }
}

const STATUS_MAP = {
  pending: { label: '待处理', type: 'warning' },
  replied: { label: '已回复', type: 'primary' },
  resolved: { label: '已解决', type: 'success' }
}

const query = reactive({
  status: '',
  page: 1,
  pageSize: 20
})

const { list, total, loading, load, handleSearch, handlePageChange, handleSizeChange } = usePagedList({
  query,
  fetcher: fetchFeedbacks
})

const resolvingIds = shallowRef(new Set())

/* ---------- 回复与状态弹窗 ---------- */
const dialogVisible = shallowRef(false)
const submitting = shallowRef(false)
const formRef = useTemplateRef('feedbackFormRef')

const form = reactive({
  id: null,
  content: '',
  status: 'replied',
  adminReply: ''
})

function openReplyDialog(row) {
  form.id = row.id
  form.content = row.content || ''
  form.status = row.status === 'resolved' ? 'resolved' : 'replied'
  form.adminReply = row.adminReply || ''
  dialogVisible.value = true
}

function resetReplyForm() {
  form.id = null
  form.content = ''
  form.status = 'replied'
  form.adminReply = ''
  formRef.value?.clearValidate()
}

async function submitReply() {
  if (submitting.value || !form.id) return
  submitting.value = true
  try {
    await updateFeedback(form.id, {
      status: form.status,
      adminReply: form.adminReply.trim()
    })
    ElMessage.success(`反馈 #${form.id} 处理状态已更新`)
    dialogVisible.value = false
    await load()
  } catch {
    // 报错由 request.js 统一弹出
  } finally {
    submitting.value = false
  }
}

async function quickResolve(row) {
  if (resolvingIds.value.has(row.id)) return
  const nextSet = new Set(resolvingIds.value)
  nextSet.add(row.id)
  resolvingIds.value = nextSet

  try {
    await updateFeedback(row.id, {
      status: 'resolved',
      adminReply: row.adminReply || ''
    })
    ElMessage.success(`反馈 #${row.id} 已标为已解决`)
    await load()
  } catch {
    // 报错由 request.js 统一弹出
  } finally {
    const doneSet = new Set(resolvingIds.value)
    doneSet.delete(row.id)
    resolvingIds.value = doneSet
  }
}

onMounted(() => {
  load()
})
</script>

<template>
  <div class="feedback-page">
    <div class="page-header">
      <div class="page-header__text">
        <h2>意见反馈与数据纠错处理</h2>
        <p>集中受理移动端用户提交的识图纠错、功能建议与 Bug 反馈，支持回复与一键闭环</p>
      </div>
      <div class="page-header__actions">
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新列表</el-button>
      </div>
    </div>

    <div class="filter-card">
      <el-form :inline="true">
        <el-form-item label="处理状态">
          <el-radio-group v-model="query.status" @change="handleSearch">
            <el-radio-button value="">全部</el-radio-button>
            <el-radio-button value="pending">待处理</el-radio-button>
            <el-radio-button value="replied">已回复</el-radio-button>
            <el-radio-button value="resolved">已解决</el-radio-button>
          </el-radio-group>
        </el-form-item>
      </el-form>
    </div>

    <div class="table-card">
      <el-table :data="list" v-loading="loading" stripe empty-text="当前筛选条件下暂无意见反馈">
        <el-table-column prop="id" label="ID" width="66" align="center" />
            <el-table-column label="类型" width="100" align="center">
          <template #default="{ row }">
            <el-tag :type="(TYPE_MAP[row.type] || TYPE_MAP.other).type" size="small" effect="light">
              {{ (TYPE_MAP[row.type] || TYPE_MAP.other).label }}
            </el-tag>
          </template>
        </el-table-column>
            <el-table-column label="状态" width="90" align="center">
          <template #default="{ row }">
            <el-tag :type="(STATUS_MAP[row.status] || STATUS_MAP.pending).type" size="small">
              {{ (STATUS_MAP[row.status] || STATUS_MAP.pending).label }}
            </el-tag>
          </template>
        </el-table-column>
            <el-table-column label="提交人 / 联系方式" width="150">
          <template #default="{ row }">
            <div>{{ row.nickname || row.username || '游客' }}</div>
            <div class="sub-line">{{ row.contact || '未留联系方式' }}</div>
          </template>
        </el-table-column>
            <el-table-column label="反馈内容与回复" min-width="290">
          <template #default="{ row }">
            <div class="fb-content">{{ row.content }}</div>
            <div v-if="row.adminReply" class="fb-reply">
              管理员回复<span v-if="row.handledAt">（{{ formatTime(row.handledAt) }}）</span>：{{ row.adminReply }}
            </div>
          </template>
        </el-table-column>
            <el-table-column label="提交时间" width="130">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
            <el-table-column label="操作" width="170" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" :icon="ChatLineSquare" @click="openReplyDialog(row)">
              回复 / 状态
            </el-button>
            <el-button
              v-if="row.status !== 'resolved'"
              link
              type="success"
              :icon="Check"
              :loading="resolvingIds.has(row.id)"
              @click="quickResolve(row)"
            >
              标已解决
            </el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="table-footer">
        <span class="table-total">共 {{ total }} 条反馈记录</span>
        <el-pagination
          v-model:current-page="query.page"
          v-model:page-size="query.pageSize"
          :page-sizes="[20, 40, 80]"
          :total="total"
          layout="sizes, prev, pager, next"
          @current-change="handlePageChange"
          @size-change="handleSizeChange"
        />
      </div>
    </div>

    <el-dialog
      v-model="dialogVisible"
      :title="`处理反馈 #${form.id || ''}`"
      width="540px"
      :close-on-click-modal="false"
      @closed="resetReplyForm"
    >
      <el-form ref="feedbackFormRef" :model="form" label-width="88px">
        <el-form-item label="用户原话">
          <div class="fb-origin">{{ form.content }}</div>
        </el-form-item>
        <el-form-item label="目标状态">
          <el-radio-group v-model="form.status">
            <el-radio-button value="pending">待处理</el-radio-button>
            <el-radio-button value="replied">已回复</el-radio-button>
            <el-radio-button value="resolved">已解决</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="回复内容">
          <el-input
            v-model="form.adminReply"
            type="textarea"
            :rows="4"
            maxlength="1000"
            show-word-limit
            placeholder="请输入给用户的处理回复或内部处理备注（可留空直接改状态）"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitReply">保存处理结果</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.sub-line {
  margin-top: 2px;
  color: var(--ocean-muted);
  font-size: 12px;
}

.fb-content {
  color: var(--ocean-ink);
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}

.fb-reply {
  margin-top: 6px;
  padding: 6px 10px;
  color: #0f766e;
  font-size: 12px;
  line-height: 1.5;
  background: #ecfdf5;
  border-left: 3px solid var(--ocean-teal);
  border-radius: 4px;
}

.fb-origin {
  padding: 10px 12px;
  width: 100%;
  color: var(--ocean-secondary);
  font-size: 13px;
  line-height: 1.55;
  background: #f8fbfe;
  border: 1px solid var(--ocean-border);
  border-radius: 8px;
}
</style>
