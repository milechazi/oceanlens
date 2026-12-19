<script setup>
import { onMounted, reactive, shallowRef } from 'vue'
import { ElMessage } from '@/utils/element-plus'
import { Download, Refresh, Search } from '@element-plus/icons-vue'
import { exportCheckins, fetchCheckins, fetchSpots } from '../../api'
import { usePagedList } from '../../composables/usePagedList'
import { formatTime } from '../../utils/format'
import { downloadResponse } from '../../utils/request'

const spotOptions = shallowRef([])
const dateRange = shallowRef([])
const exporting = shallowRef(false)

const query = reactive({
  spotId: '',
  keyword: '',
  startDate: '',
  endDate: '',
  page: 1,
  pageSize: 20
})

const { list, total, loading, load, handleSearch, handlePageChange, handleSizeChange } = usePagedList({
  query,
  fetcher: fetchCheckins
})

function handleDateChange(val) {
  if (Array.isArray(val) && val.length === 2) {
    query.startDate = val[0]
    query.endDate = val[1]
  } else {
    query.startDate = ''
    query.endDate = ''
  }
  handleSearch()
}

function resetFilters() {
  query.spotId = ''
  query.keyword = ''
  query.startDate = ''
  query.endDate = ''
  dateRange.value = []
  handleSearch()
}

async function loadSpotOptions() {
  try {
    const res = await fetchSpots({ page: 1, pageSize: 100 })
    spotOptions.value = Array.isArray(res?.list) ? res.list : []
  } catch {
    // 下拉选项失败不影响打卡主列表查询
  }
}

async function handleExportCsv() {
  if (exporting.value) return
  exporting.value = true
  try {
    const response = await exportCheckins({
      spotId: query.spotId,
      startDate: query.startDate,
      endDate: query.endDate,
      keyword: query.keyword
    })
    const filename = downloadResponse(response, '海岸生态打卡记录.csv')
    ElMessage.success(`已导出安全 CSV：${filename}`)
  } catch (err) {
    ElMessage.error(err?.message || '导出打卡记录 CSV 失败')
  } finally {
    exporting.value = false
  }
}

onMounted(() => {
  loadSpotOptions()
  load()
})
</script>

<template>
  <div class="checkins-page">
    <div class="page-header">
      <div class="page-header__text">
        <h2>GPS 实地打卡记录与安全导出</h2>
        <p>展示后端零信任 Haversine 实算距离与当下围栏半径快照，支持 UTF-8 BOM + 防公式注入 CSV 导出</p>
      </div>
      <div class="page-header__actions">
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新列表</el-button>
        <el-button type="success" :icon="Download" :loading="exporting" @click="handleExportCsv">
          导出安全 CSV
        </el-button>
      </div>
    </div>

    <div class="filter-card">
      <el-form :inline="true" @submit.prevent="handleSearch">
        <el-form-item label="观察点">
          <el-select
            v-model="query.spotId"
            placeholder="全部观察点"
            clearable
            filterable
            style="width: 210px"
            @change="handleSearch"
          >
            <el-option v-for="s in spotOptions" :key="s.id" :label="s.name" :value="s.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="打卡日期">
          <el-date-picker
            v-model="dateRange"
            type="daterange"
            range-separator="至"
            start-placeholder="开始日期"
            end-placeholder="结束日期"
            value-format="YYYY-MM-DD"
            style="width: 260px"
            @change="handleDateChange"
          />
        </el-form-item>
        <el-form-item label="关键词">
          <el-input
            v-model.trim="query.keyword"
            placeholder="昵称 / 账号 / 备注 / 观察点"
            clearable
            style="width: 220px"
            @clear="handleSearch"
            @keyup.enter="handleSearch"
          />
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :icon="Search" @click="handleSearch">查询</el-button>
          <el-button @click="resetFilters">重置</el-button>
        </el-form-item>
      </el-form>
    </div>

    <div class="table-card">
      <el-table :data="list" v-loading="loading" stripe empty-text="暂无 GPS 实地打卡记录">
        <el-table-column prop="id" label="ID" width="64" align="center" />
        <el-table-column label="海岸观察点" min-width="180">
          <template #default="{ row }">
            <strong>{{ row.spotName }}</strong>
            <div class="sub-line">{{ row.district }}</div>
          </template>
        </el-table-column>
        <el-table-column label="打卡人 / 设备" min-width="170">
          <template #default="{ row }">
            <div>{{ row.nickname || '观海游客' }}</div>
            <div class="sub-line mono-text">
              {{ row.username || '游客设备' }}
              <span v-if="row.deviceIdMasked"> · {{ row.deviceIdMasked }}</span>
            </div>
          </template>
        </el-table-column>
            <el-table-column label="实算距离 / 围栏半径" width="156" align="center">
          <template #default="{ row }">
            <el-tag type="success" effect="light">
              {{ row.distance_m }}m / {{ row.radius_m }}m
            </el-tag>
          </template>
        </el-table-column>
            <el-table-column label="上报坐标" width="156">
          <template #default="{ row }">
            <span class="mono-text coord-line">
              {{ Number(row.lng).toFixed(5) }}, {{ Number(row.lat).toFixed(5) }}
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="note" label="打卡备注" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.note || '--' }}</template>
        </el-table-column>
            <el-table-column label="打卡时间" width="140">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
      </el-table>

      <div class="table-footer">
        <span class="table-total">共 {{ total }} 条有效围栏打卡记录</span>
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
  </div>
</template>

<style scoped>
.sub-line {
  margin-top: 2px;
  color: var(--ocean-muted);
  font-size: 12px;
}

.coord-line {
  color: var(--ocean-secondary);
  font-size: 12px;
}
</style>
