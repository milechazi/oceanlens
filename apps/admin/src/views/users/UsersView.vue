<script setup>
import { computed, onMounted, reactive, shallowRef } from 'vue'
import { ElMessage, ElMessageBox } from '@/utils/element-plus'
import { Refresh, Search } from '@element-plus/icons-vue'
import { fetchInvites, fetchUsers, updateUserStatus } from '../../api'
import { usePagedList } from '../../composables/usePagedList'
import { formatTime } from '../../utils/format'

const activeTab = shallowRef('users')

/* ==================== Tab 1: 注册用户风控 ==================== */
const userQuery = reactive({
  keyword: '',
  status: '',
  page: 1,
  pageSize: 20
})

const {
  list: userList,
  total: userTotal,
  loading: userLoading,
  load: loadUsers,
  handleSearch: searchUsers,
  handlePageChange: pageChangeUsers,
  handleSizeChange: sizeChangeUsers
} = usePagedList({
  query: userQuery,
  fetcher: fetchUsers
})

const statusPendingIds = shallowRef(new Set())

async function handleToggleUserStatus(row, nextVal) {
  if (statusPendingIds.value.has(row.id)) return

  if (nextVal === 0) {
    try {
      await ElMessageBox.confirm(
        `确定停用用户「${row.nickname || row.username}」吗？停用后该用户将被严格限制为「写接口 403、读接口 200」。`,
        '停用账号确认',
        {
          type: 'warning',
          confirmButtonText: '确认停用',
          cancelButtonText: '取消'
        }
      )
    } catch {
      return
    }
  }

  const nextSet = new Set(statusPendingIds.value)
  nextSet.add(row.id)
  statusPendingIds.value = nextSet

  try {
    const res = await updateUserStatus(row.id, nextVal)
    row.status = res?.status ?? nextVal
    ElMessage.success(row.status === 1 ? `已恢复启用「${row.username}」` : `已停用「${row.username}」`)
  } catch {
    // 接口失败时未改 row.status，开关自动保持原态
  } finally {
    const doneSet = new Set(statusPendingIds.value)
    doneSet.delete(row.id)
    statusPendingIds.value = doneSet
  }
}

function resetUserFilters() {
  userQuery.keyword = ''
  userQuery.status = ''
  searchUsers()
}

/* ==================== Tab 2: 内测邀请码池 ==================== */
const inviteLoading = shallowRef(false)
const inviteLoaded = shallowRef(false)
const inviteRows = shallowRef([])
const inviteFilter = reactive({
  keyword: '',
  state: 'all'
})

let inviteReqSeq = 0

async function loadInvites() {
  const seq = ++inviteReqSeq
  inviteLoading.value = true
  try {
    const res = await fetchInvites()
    if (seq !== inviteReqSeq) return
    inviteRows.value = Array.isArray(res?.list) ? res.list : []
  } catch {
    // 报错由 request.js 统一弹出
  } finally {
    if (seq === inviteReqSeq) {
      inviteLoading.value = false
    }
  }
}

const inviteStats = computed(() => {
  const rows = inviteRows.value
  const total = rows.length
  const exhausted = rows.filter((item) => item.maxUses > 0 && item.usedCount >= item.maxUses).length
  const available = total - exhausted
  return { total, exhausted, available }
})

const filteredInvites = computed(() => {
  const kw = inviteFilter.keyword.trim().toLowerCase()
  return inviteRows.value.filter((item) => {
    const isExhausted = item.maxUses > 0 && item.usedCount >= item.maxUses
    if (inviteFilter.state === 'available' && isExhausted) return false
    if (inviteFilter.state === 'exhausted' && !isExhausted) return false
    if (!kw) return true
    return (
      String(item.code || '').toLowerCase().includes(kw) ||
      String(item.batch || '').toLowerCase().includes(kw) ||
      String(item.usedBy || '').toLowerCase().includes(kw)
    )
  })
})

function handleTabChange(tabName) {
  if (tabName === 'invites' && !inviteLoaded.value) {
    inviteLoaded.value = true
    loadInvites()
  }
}

onMounted(() => {
  loadUsers()
})
</script>

<template>
  <div class="users-page">
    <div class="page-header">
      <div class="page-header__text">
        <h2>用户风控与内测邀请码管理</h2>
        <p>查看脱敏设备号与业务活跃度，支持停用用户「写 403 / 读 200」实时风控与内测码核销核查</p>
      </div>
      <div class="page-header__actions">
        <el-button
          v-if="activeTab === 'users'"
          :icon="Refresh"
          :loading="userLoading"
          @click="loadUsers"
        >
          刷新用户
        </el-button>
        <el-button
          v-if="activeTab === 'invites'"
          :icon="Refresh"
          :loading="inviteLoading"
          @click="loadInvites"
        >
          刷新邀请码
        </el-button>
      </div>
    </div>

    <el-tabs v-model="activeTab" @tab-change="handleTabChange">
      <!-- Tab 1: 注册用户 -->
      <el-tab-pane label="注册用户管理" name="users">
        <div class="filter-card">
          <el-form :inline="true" @submit.prevent="searchUsers">
            <el-form-item label="关键词">
              <el-input
                v-model.trim="userQuery.keyword"
                placeholder="账号 / 昵称 / 学号"
                clearable
                style="width: 220px"
                @clear="searchUsers"
                @keyup.enter="searchUsers"
              />
            </el-form-item>
            <el-form-item label="账号状态">
              <el-select v-model="userQuery.status" placeholder="全部状态" clearable style="width: 130px" @change="searchUsers">
                <el-option label="正常启用" :value="1" />
                <el-option label="已停用" :value="0" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :icon="Search" @click="searchUsers">查询</el-button>
              <el-button @click="resetUserFilters">重置</el-button>
            </el-form-item>
          </el-form>
        </div>

        <div class="table-card">
          <el-table :data="userList" v-loading="userLoading" stripe empty-text="暂无注册用户">
            <el-table-column prop="username" label="账号" min-width="120" />
            <el-table-column prop="nickname" label="昵称" min-width="120" />
            <el-table-column label="学号 / 编号" width="120">
              <template #default="{ row }">{{ row.studentId || row.student_id || '未填写' }}</template>
            </el-table-column>
            <el-table-column label="最近设备号（脱敏）" width="150">
              <template #default="{ row }">
                <span class="mono-text muted-cell">{{ row.deviceIdMasked || '未上报' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="识图 / 收藏" width="110" align="center">
              <template #default="{ row }">
                {{ row.recognitionCount ?? 0 }} 次 / {{ row.favoriteCount ?? 0 }} 藏
              </template>
            </el-table-column>
            <el-table-column label="最近登录" width="134">
              <template #default="{ row }">{{ formatTime(row.lastLoginAt ?? row.last_login_at) }}</template>
            </el-table-column>
            <el-table-column label="注册时间" width="134">
              <template #default="{ row }">{{ formatTime(row.createdAt ?? row.created_at) }}</template>
            </el-table-column>
            <el-table-column label="账号风控状态" width="138" fixed="right" align="center">
              <template #default="{ row }">
                <div class="status-cell">
                  <el-switch
                    :model-value="row.status ?? 1"
                    :active-value="1"
                    :inactive-value="0"
                    :loading="statusPendingIds.has(row.id)"
                    @change="(val) => handleToggleUserStatus(row, val)"
                  />
                  <el-tag :type="(row.status ?? 1) === 1 ? 'success' : 'danger'" size="small">
                    {{ (row.status ?? 1) === 1 ? '正常' : '停用' }}
                  </el-tag>
                </div>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-footer">
            <span class="table-total">共 {{ userTotal }} 位注册用户</span>
            <el-pagination
              v-model:current-page="userQuery.page"
              v-model:page-size="userQuery.pageSize"
              :page-sizes="[20, 40, 80]"
              :total="userTotal"
              layout="sizes, prev, pager, next"
              @current-change="pageChangeUsers"
              @size-change="sizeChangeUsers"
            />
          </div>
        </div>
      </el-tab-pane>

      <!-- Tab 2: 内测邀请码池 -->
      <el-tab-pane label="内测邀请码池" name="invites">
        <div class="invite-summary">
          <el-tag type="info" effect="plain">总量 {{ inviteStats.total }} 枚</el-tag>
          <el-tag type="success" effect="light">可用 {{ inviteStats.available }} 枚</el-tag>
          <el-tag type="warning" effect="light">已核销 {{ inviteStats.exhausted }} 枚</el-tag>
        </div>

        <div class="filter-card">
          <el-form :inline="true">
            <el-form-item label="筛选">
              <el-input
                v-model.trim="inviteFilter.keyword"
                placeholder="邀请码 / 批次 / 使用者 ID"
                clearable
                style="width: 240px"
              />
            </el-form-item>
            <el-form-item label="核销状态">
              <el-radio-group v-model="inviteFilter.state">
                <el-radio-button value="all">全部</el-radio-button>
                <el-radio-button value="available">可用</el-radio-button>
                <el-radio-button value="exhausted">已核销</el-radio-button>
              </el-radio-group>
            </el-form-item>
          </el-form>
        </div>

        <div class="table-card">
          <el-table :data="filteredInvites" v-loading="inviteLoading" stripe empty-text="暂无内测邀请码记录">
            <el-table-column label="邀请码" min-width="160">
              <template #default="{ row }">
                <span class="mono-text code-chip">{{ row.code }}</span>
              </template>
            </el-table-column>
            <el-table-column prop="batch" label="批次" width="140" />
            <el-table-column label="核销进度" width="150" align="center">
              <template #default="{ row }">
                <el-tag
                  :type="row.maxUses > 0 && row.usedCount >= row.maxUses ? 'info' : 'success'"
                  size="small"
                >
                  {{ row.maxUses > 0 && row.usedCount >= row.maxUses ? '已核销' : '可用' }}
                  {{ row.usedCount }} / {{ row.maxUses }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="使用账号 ID" min-width="180">
              <template #default="{ row }">
                <span class="mono-text muted-cell">{{ row.usedBy || '未使用' }}</span>
              </template>
            </el-table-column>
            <el-table-column label="核销时间" width="160">
              <template #default="{ row }">{{ row.usedAt ? formatTime(row.usedAt) : '--' }}</template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>
    </el-tabs>
  </div>
</template>

<style scoped>
.muted-cell {
  color: var(--ocean-muted);
  font-size: 12px;
}

.status-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.invite-summary {
  display: flex;
  gap: 10px;
  margin-bottom: 14px;
}

.code-chip {
  padding: 3px 8px;
  border-radius: 6px;
  color: var(--ocean-primary);
  font-weight: 600;
  background: #e0f2fe;
}
</style>
