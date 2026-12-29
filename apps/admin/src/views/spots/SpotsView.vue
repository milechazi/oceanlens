<script setup>
import { onMounted, reactive, shallowRef, useTemplateRef } from 'vue'
import { ElMessage, ElMessageBox } from '@/utils/element-plus'
import { Delete, Document, Edit, Plus, Refresh, Search } from '@element-plus/icons-vue'
import {
  createSpot,
  deleteSpot,
  fetchSpots,
  updateSpot,
  updateSpotSort,
  updateSpotStatus
} from '../../api'
import ImageUploader from '../../components/ImageUploader.vue'
import SpotGuidesDrawer from '../../components/SpotGuidesDrawer.vue'
import { usePagedList } from '../../composables/usePagedList'
import {
  formatConflictRelations,
  formatIdList,
  parseIdListText,
  resolveMediaUrl
} from '../../utils/format'

const CATEGORY_OPTIONS = ['潮间带滩涂', '红树林湿地', '海湾礁石', '海湾浅海', '古港生态', '科普展馆']
const DISTRICT_OPTIONS = [
  '泉州洛江',
  '泉州石狮',
  '泉州丰泽',
  '泉州惠安',
  '泉州晋江',
  '厦门湖里',
  '厦门思明',
  '福州平潭',
  '宁德霞浦',
  '漳州东山'
]
const BIOME_OPTIONS = [
  { value: 'intertidal', label: '潮间带与滩涂 (intertidal)' },
  { value: 'coral_reef', label: '珊瑚礁与浅海 (coral_reef)' },
  { value: 'kelp_forest', label: '海藻林与近岸岩礁 (kelp_forest)' },
  { value: 'pelagic', label: '远洋与开阔浅海 (pelagic)' },
  { value: 'polar_deep', label: '极地与深海奇观 (polar_deep)' }
]

const query = reactive({
  keyword: '',
  district: '',
  category: '',
  status: '',
  recommend: '',
  page: 1,
  pageSize: 15
})

const { list, total, loading, load, handleSearch, handlePageChange, handleSizeChange } = usePagedList({
  query,
  fetcher: fetchSpots
})

const statusPendingIds = shallowRef(new Set())
const sortPendingIds = shallowRef(new Set())

/* ---------- 新增 / 编辑弹窗 ---------- */
const dialogVisible = shallowRef(false)
const submitting = shallowRef(false)
const editingId = shallowRef(null)
const formRef = useTemplateRef('spotFormRef')
// 与物种/专栏弹窗一致：close 开始就换 key，立即作废旧上传。
const spotUploadEpoch = shallowRef(0)

const form = reactive({
  name: '',
  category: '潮间带滩涂',
  district: '泉州洛江',
  lng: 118.674,
  lat: 24.957,
  address: '',
  openTime: '',
  tideTip: '',
  image: '',
  biomeKey: 'intertidal',
  relatedSpeciesText: '',
  summary: '',
  description: '',
  status: 1,
  isRecommend: false,
  sortOrder: 0
})

function validateLongitude(_rule, value, callback) {
  const n = Number(value)
  if (value === '' || value === null || value === undefined || !Number.isFinite(n)) {
    callback(new Error('请输入合法经度'))
    return
  }
  if (n < -180 || n > 180) {
    callback(new Error('经度须在 -180 到 180 之间'))
    return
  }
  callback()
}

function validateLatitude(_rule, value, callback) {
  const n = Number(value)
  if (value === '' || value === null || value === undefined || !Number.isFinite(n)) {
    callback(new Error('请输入合法纬度'))
    return
  }
  if (n < -90 || n > 90) {
    callback(new Error('纬度须在 -90 到 90 之间'))
    return
  }
  callback()
}

const rules = {
  name: [{ required: true, message: '请输入观察点名称', trigger: 'blur' }],
  category: [{ required: true, message: '请选择观察点分类', trigger: 'change' }],
  district: [{ required: true, message: '请选择所属区域', trigger: 'change' }],
  lng: [{ required: true, validator: validateLongitude, trigger: 'blur' }],
  lat: [{ required: true, validator: validateLatitude, trigger: 'blur' }]
}

function resetSpotForm() {
  editingId.value = null
  form.name = ''
  form.category = '潮间带滩涂'
  form.district = '泉州洛江'
  form.lng = 118.674
  form.lat = 24.957
  form.address = ''
  form.openTime = ''
  form.tideTip = ''
  form.image = ''
  form.biomeKey = 'intertidal'
  form.relatedSpeciesText = ''
  form.summary = ''
  form.description = ''
  form.status = 1
  form.isRecommend = false
  form.sortOrder = 0
  formRef.value?.clearValidate()
}

function handleSpotClose() {
  spotUploadEpoch.value += 1
}

function openCreate() {
  resetSpotForm()
  dialogVisible.value = true
}

function openEdit(row) {
  editingId.value = row.id
  form.name = row.name || ''
  form.category = row.category || '潮间带滩涂'
  form.district = row.district || '泉州洛江'
  form.lng = Number(row.lng) || 0
  form.lat = Number(row.lat) || 0
  form.address = row.address || ''
  form.openTime = row.openTime || ''
  form.tideTip = row.tideTip || ''
  form.image = row.image || ''
  form.biomeKey = row.biomeKey || 'intertidal'
  form.relatedSpeciesText = formatIdList(row.relatedSpeciesIds)
  form.summary = row.summary || ''
  form.description = row.description || ''
  form.status = row.status === 0 ? 0 : 1
  form.isRecommend = Boolean(row.isRecommend)
  form.sortOrder = Number(row.sortOrder) || 0
  dialogVisible.value = true
}

async function submitSpot() {
  if (submitting.value) return
  try {
    await formRef.value.validate()
  } catch {
    return
  }

  submitting.value = true
  try {
    const payload = {
      name: form.name,
      category: form.category,
      district: form.district,
      lng: Number(form.lng),
      lat: Number(form.lat),
      address: form.address,
      openTime: form.openTime,
      tideTip: form.tideTip,
      image: form.image,
      biomeKey: form.biomeKey,
      relatedSpeciesIds: parseIdListText(form.relatedSpeciesText),
      summary: form.summary,
      description: form.description,
      status: form.status,
      isRecommend: form.isRecommend,
      sortOrder: Number(form.sortOrder) || 0
    }
    if (editingId.value) {
      await updateSpot(editingId.value, payload)
      ElMessage.success('观察点信息已更新')
    } else {
      await createSpot(payload)
      ElMessage.success('新观察点已创建')
    }
    dialogVisible.value = false
    await load()
  } catch {
    // 400 / 409 重名等错误由 request.js 统一提示
  } finally {
    submitting.value = false
  }
}

/* ---------- 上下架开关：等 PATCH 成功后再变态 ---------- */
async function handleStatusToggle(row, nextVal) {
  if (statusPendingIds.value.has(row.id)) return
  const nextSet = new Set(statusPendingIds.value)
  nextSet.add(row.id)
  statusPendingIds.value = nextSet

  try {
    const updated = await updateSpotStatus(row.id, nextVal)
    row.status = updated?.status ?? nextVal
    ElMessage.success(row.status === 1 ? `已上架「${row.name}」` : `已下架「${row.name}」`)
  } catch {
    // 失败时 row.status 未修改，保持原状态自动回滚
  } finally {
    const doneSet = new Set(statusPendingIds.value)
    doneSet.delete(row.id)
    statusPendingIds.value = doneSet
  }
}

/* ---------- 排序保存 ---------- */
async function saveSort(row) {
  if (sortPendingIds.value.has(row.id)) return
  const nextSet = new Set(sortPendingIds.value)
  nextSet.add(row.id)
  sortPendingIds.value = nextSet

  try {
    const updated = await updateSpotSort(row.id, Number(row.sortOrder) || 0)
    if (updated) row.sortOrder = updated.sortOrder
    ElMessage.success(`「${row.name}」排序已保存`)
    await load()
  } catch {
    await load()
  } finally {
    const doneSet = new Set(sortPendingIds.value)
    doneSet.delete(row.id)
    sortPendingIds.value = doneSet
  }
}

/* ---------- 删除保护：捕获 409 展示各子表关联计数 ---------- */
async function handleDeleteSpot(row) {
  try {
    await ElMessageBox.confirm(
      `确定删除观察点「${row.name}」吗？若该点已关联讲解词、收藏或打卡记录，将被后端 409 保护策略拦截。`,
      '删除观察点',
      {
        type: 'warning',
        confirmButtonText: '尝试删除',
        cancelButtonText: '取消'
      }
    )
  } catch {
    return
  }

  try {
    await deleteSpot(row.id)
    ElMessage.success(`观察点「${row.name}」已删除`)
    if (list.value.length === 1 && query.page > 1) {
      query.page -= 1
    }
    await load()
  } catch (error) {
    if (error?.code === 409 || error?.status === 409) {
      const countsText = formatConflictRelations(error.data)
      const detailMsg = countsText
        ? `关联子表统计：${countsText}。`
        : error.message
      await ElMessageBox.alert(
        `${detailMsg}\n\n为防止打卡足迹和收藏数据变成孤立记录，系统禁止物理删除有关联数据的观察点，建议优先使用「下架」开关隐藏前端展示。`,
        '无法删除（409 关联保护）',
        { type: 'warning', confirmButtonText: '我知道了' }
      )
    } else {
      ElMessage.error(error?.message || '删除观察点失败')
    }
  }
}

/* ---------- 讲解词抽屉 ---------- */
const drawerVisible = shallowRef(false)
const activeSpot = shallowRef(null)

function openGuidesDrawer(row) {
  activeSpot.value = row
  drawerVisible.value = true
}

function resetFilters() {
  query.keyword = ''
  query.district = ''
  query.category = ''
  query.status = ''
  query.recommend = ''
  handleSearch()
}

onMounted(() => {
  load()
})
</script>

<template>
  <div class="spots-page">
    <div class="page-header">
      <div class="page-header__text">
        <h2>海岸生态观察点管理</h2>
        <p>管理福建/泉州海岸生态观察点坐标、潮汐提示、封面上传、上下架状态与生态讲解词</p>
      </div>
      <div class="page-header__actions">
        <el-button :icon="Refresh" :loading="loading" @click="load">刷新列表</el-button>
        <el-button type="primary" :icon="Plus" @click="openCreate">新增观察点</el-button>
      </div>
    </div>

    <div class="filter-card">
      <el-form :inline="true" @submit.prevent="handleSearch">
        <el-form-item label="关键词">
          <el-input
            v-model.trim="query.keyword"
            placeholder="名称 / 地址 / 摘要"
            clearable
            style="width: 200px"
            @clear="handleSearch"
            @keyup.enter="handleSearch"
          />
        </el-form-item>
        <el-form-item label="所属区域">
          <el-select v-model="query.district" placeholder="全部区域" clearable style="width: 140px" @change="handleSearch">
            <el-option v-for="d in DISTRICT_OPTIONS" :key="d" :label="d" :value="d" />
          </el-select>
        </el-form-item>
        <el-form-item label="分类">
          <el-select v-model="query.category" placeholder="全部分类" clearable style="width: 140px" @change="handleSearch">
            <el-option v-for="c in CATEGORY_OPTIONS" :key="c" :label="c" :value="c" />
          </el-select>
        </el-form-item>
        <el-form-item label="状态">
          <el-select v-model="query.status" placeholder="全部" clearable style="width: 110px" @change="handleSearch">
            <el-option label="已上架" :value="1" />
            <el-option label="已下架" :value="0" />
          </el-select>
        </el-form-item>
        <el-form-item label="推荐">
          <el-select v-model="query.recommend" placeholder="全部" clearable style="width: 110px" @change="handleSearch">
            <el-option label="推荐" :value="1" />
            <el-option label="普通" :value="0" />
          </el-select>
        </el-form-item>
        <el-form-item>
          <el-button type="primary" :icon="Search" @click="handleSearch">查询</el-button>
          <el-button @click="resetFilters">重置</el-button>
        </el-form-item>
      </el-form>
    </div>

    <div class="table-card">
      <el-table :data="list" v-loading="loading" stripe empty-text="暂无海岸观察点数据">
            <el-table-column prop="id" label="ID" width="56" align="center" />
            <el-table-column label="封面" width="80" align="center">
          <template #default="{ row }">
            <el-image
              v-if="resolveMediaUrl(row.image)"
              class="spot-cover"
              :src="resolveMediaUrl(row.image)"
              :preview-src-list="[resolveMediaUrl(row.image)]"
              fit="cover"
              preview-teleported
            />
            <span v-else class="spot-no-cover">无图</span>
          </template>
        </el-table-column>
        <el-table-column label="观察点名称" min-width="180">
          <template #default="{ row }">
            <div class="spot-name-cell">
              <strong>{{ row.name }}</strong>
              <el-tag v-if="row.isRecommend" size="small" type="warning" effect="light">推荐</el-tag>
            </div>
            <div class="spot-sub">{{ row.district }} · {{ row.category }}</div>
          </template>
        </el-table-column>
            <el-table-column label="经纬度坐标" width="156">
          <template #default="{ row }">
            <span class="mono-text coord-text">
              {{ Number(row.lng).toFixed(4) }}, {{ Number(row.lat).toFixed(4) }}
            </span>
          </template>
        </el-table-column>
            <el-table-column label="关联数据" width="118" align="center">
          <template #default="{ row }">
            <div class="rel-badges">
              <el-tag size="small" type="info">讲解 {{ row.guideCount ?? 0 }}</el-tag>
              <el-tag size="small" type="success">打卡 {{ row.checkinCount ?? 0 }}</el-tag>
            </div>
          </template>
        </el-table-column>
            <el-table-column label="排序值" width="140" align="center">
          <template #default="{ row }">
            <div class="sort-cell">
              <el-input-number
                v-model="row.sortOrder"
                :min="0"
                :max="99999"
                size="small"
                controls-position="right"
                style="width: 78px"
              />
              <el-button
                link
                type="primary"
                size="small"
                :loading="sortPendingIds.has(row.id)"
                @click="saveSort(row)"
              >
                保存
              </el-button>
            </div>
          </template>
        </el-table-column>
            <el-table-column label="上架状态" width="96" align="center">
          <template #default="{ row }">
            <el-switch
              :model-value="row.status"
              :active-value="1"
              :inactive-value="0"
              :loading="statusPendingIds.has(row.id)"
              @change="(val) => handleStatusToggle(row, val)"
            />
          </template>
        </el-table-column>
            <el-table-column label="操作" width="210" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" :icon="Document" @click="openGuidesDrawer(row)">讲解词</el-button>
            <el-button link type="primary" :icon="Edit" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" :icon="Delete" @click="handleDeleteSpot(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="table-footer">
        <span class="table-total">共 {{ total }} 处观察点</span>
        <el-pagination
          v-model:current-page="query.page"
          v-model:page-size="query.pageSize"
          :page-sizes="[10, 15, 30, 50]"
          :total="total"
          layout="sizes, prev, pager, next"
          @current-change="handlePageChange"
          @size-change="handleSizeChange"
        />
      </div>
    </div>

    <!-- 新增 / 编辑观察点弹窗 -->
    <el-dialog
      v-model="dialogVisible"
      :title="editingId ? '编辑海岸生态观察点' : '新增海岸生态观察点'"
      width="740px"
      :close-on-click-modal="false"
      @close="handleSpotClose"
      @closed="resetSpotForm"
    >
      <el-form ref="spotFormRef" :model="form" :rules="rules" label-width="104px">
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="观察点名称" prop="name">
              <el-input v-model.trim="form.name" maxlength="80" placeholder="如：洛阳桥红树林湿地栈道" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="所属区域" prop="district">
              <el-select v-model="form.district" filterable allow-create default-first-option>
                <el-option v-for="d in DISTRICT_OPTIONS" :key="d" :label="d" :value="d" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="分类标签" prop="category">
              <el-select v-model="form.category" filterable allow-create default-first-option>
                <el-option v-for="c in CATEGORY_OPTIONS" :key="c" :label="c" :value="c" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="生态群系" prop="biomeKey">
              <el-select v-model="form.biomeKey">
                <el-option v-for="b in BIOME_OPTIONS" :key="b.value" :label="b.label" :value="b.value" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="经度 lng" prop="lng">
              <el-input-number v-model="form.lng" :precision="6" :step="0.001" :min="-180" :max="180" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="纬度 lat" prop="lat">
              <el-input-number v-model="form.lat" :precision="6" :step="0.001" :min="-90" :max="90" style="width: 100%" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="开放时间" prop="openTime">
              <el-input v-model.trim="form.openTime" maxlength="120" placeholder="如：全天开放（建议退潮时段前往）" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="关联物种 ID" prop="relatedSpeciesText">
              <el-input v-model.trim="form.relatedSpeciesText" placeholder="英文逗号分隔，如：94, 115, 118" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="详细地址" prop="address">
              <el-input v-model.trim="form.address" maxlength="200" placeholder="请输入观察点详细地理方位" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="封面图片" prop="image">
              <ImageUploader
                :key="`spot-${dialogVisible}-${spotUploadEpoch}-${editingId ?? 'new'}`"
                v-model="form.image"
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="潮汐安全提示" prop="tideTip">
              <el-input v-model.trim="form.tideTip" maxlength="500" placeholder="提醒赶海时间窗口与防滑安全事项" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="一句话简介" prop="summary">
              <el-input v-model="form.summary" type="textarea" :rows="2" maxlength="500" show-word-limit />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="详细生态介绍" prop="description">
              <el-input v-model="form.description" type="textarea" :rows="4" maxlength="4000" show-word-limit />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="排序权重" prop="sortOrder">
              <el-input-number v-model="form.sortOrder" :min="0" :max="99999" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="上架状态" prop="status">
              <el-switch v-model="form.status" :active-value="1" :inactive-value="0" active-text="上架" inactive-text="下架" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="首页推荐" prop="isRecommend">
              <el-switch v-model="form.isRecommend" active-text="推荐" inactive-text="普通" />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitSpot">保存观察点</el-button>
      </template>
    </el-dialog>

    <SpotGuidesDrawer v-model:visible="drawerVisible" :spot="activeSpot" @changed="load" />
  </div>
</template>

<style scoped>
.spot-cover {
  width: 60px;
  height: 40px;
  border-radius: 6px;
}

.spot-no-cover {
  color: var(--ocean-muted);
  font-size: 12px;
}

.spot-name-cell {
  display: flex;
  align-items: center;
  gap: 8px;
}

.spot-sub {
  margin-top: 3px;
  color: var(--ocean-muted);
  font-size: 12px;
}

.coord-text {
  color: var(--ocean-secondary);
  font-size: 12px;
}

.rel-badges {
  display: flex;
  justify-content: center;
  gap: 6px;
}

.sort-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}
</style>
