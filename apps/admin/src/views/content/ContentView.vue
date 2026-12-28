<script setup>
import { onMounted, reactive, shallowRef, useTemplateRef } from 'vue'
import { ElMessage, ElMessageBox } from '@/utils/element-plus'
import { Delete, Edit, Plus, Refresh, Search } from '@element-plus/icons-vue'
import {
  createArticle,
  createSpecies,
  deleteArticle,
  deleteSpecies,
  fetchArticles,
  fetchSpecies,
  updateArticle,
  updateArticleStatus,
  updateSpecies,
  updateSpeciesSort,
  updateSpeciesStatus
} from '../../api'
import ImageUploader from '../../components/ImageUploader.vue'
import { usePagedList } from '../../composables/usePagedList'
import {
  formatConflictRelations,
  formatIdList,
  formatTime,
  parseIdListText,
  resolveMediaUrl
} from '../../utils/format'

const activeTab = shallowRef('species')

const GROUP_OPTIONS = [
  { key: 'cetacean', label: '鲸豚' },
  { key: 'pinniped', label: '鳍足类与其他哺乳' },
  { key: 'shark_ray', label: '鲨鳐' },
  { key: 'fish', label: '硬骨鱼' },
  { key: 'reptile', label: '海龟与海蛇' },
  { key: 'seabird', label: '海鸟' },
  { key: 'cephalopod', label: '头足类' },
  { key: 'mollusc', label: '贝螺' },
  { key: 'crustacean', label: '甲壳类' },
  { key: 'cnidarian', label: '水母珊瑚海葵' },
  { key: 'echinoderm', label: '棘皮动物' },
  { key: 'other', label: '其他海洋生物' }
]

const IUCN_OPTIONS = [
  { code: 'LC', label: '无危' },
  { code: 'NT', label: '近危' },
  { code: 'VU', label: '易危' },
  { code: 'EN', label: '濒危' },
  { code: 'CR', label: '极危' },
  { code: 'DD', label: '数据缺乏' },
  { code: 'NE', label: '未评估' }
]

const ARTICLE_CATEGORIES = ['潮间带观察', '珊瑚礁生态', '海洋保护', '生物图谱', '海洋科普']

/* ==================== Tab 1: 物种图鉴管理 ==================== */
const speciesQuery = reactive({
  keyword: '',
  group: '',
  status: '',
  local: '',
  page: 1,
  pageSize: 15
})

const {
  list: speciesList,
  total: speciesTotal,
  loading: speciesLoading,
  load: loadSpecies,
  handleSearch: searchSpecies,
  handlePageChange: pageChangeSpecies,
  handleSizeChange: sizeChangeSpecies
} = usePagedList({
  query: speciesQuery,
  fetcher: fetchSpecies
})

const speciesStatusPending = shallowRef(new Set())
const speciesSortPending = shallowRef(new Set())

const speciesDialogVisible = shallowRef(false)
const speciesSubmitting = shallowRef(false)
const editingSpeciesId = shallowRef(null)
const speciesFormRef = useTemplateRef('speciesFormRef')
// Element Plus 的 close 在退出动画开始时触发，update:modelValue=false 要等动画结束。
// 递增 epoch 会立即换掉上传器 key，让旧任务在关闭开始时失效；closed 仍只负责重置表单。
const speciesUploadEpoch = shallowRef(0)

const speciesForm = reactive({
  name: '',
  latinName: '',
  enName: '',
  groupKey: 'fish',
  iucnCode: 'LC',
  iucnLabel: '无危',
  aliasesText: '',
  image: '',
  summary: '',
  isLocal: false,
  isRecommend: false,
  status: 1,
  sortOrder: 0
})

const speciesRules = {
  name: [{ required: true, message: '请输入物种中文名称', trigger: 'blur' }],
  groupKey: [{ required: true, message: '请选择物种分类', trigger: 'change' }]
}

function handleIucnChange(code) {
  const matched = IUCN_OPTIONS.find((item) => item.code === code)
  if (matched) speciesForm.iucnLabel = matched.label
}

function resetSpeciesForm() {
  editingSpeciesId.value = null
  speciesForm.name = ''
  speciesForm.latinName = ''
  speciesForm.enName = ''
  speciesForm.groupKey = 'fish'
  speciesForm.iucnCode = 'LC'
  speciesForm.iucnLabel = '无危'
  speciesForm.aliasesText = ''
  speciesForm.image = ''
  speciesForm.summary = ''
  speciesForm.isLocal = false
  speciesForm.isRecommend = false
  speciesForm.status = 1
  speciesForm.sortOrder = 0
  speciesFormRef.value?.clearValidate()
}

function handleSpeciesClose() {
  speciesUploadEpoch.value += 1
}

function openCreateSpecies() {
  resetSpeciesForm()
  speciesDialogVisible.value = true
}

function openEditSpecies(row) {
  editingSpeciesId.value = row.id
  speciesForm.name = row.name || ''
  speciesForm.latinName = row.latinName || ''
  speciesForm.enName = row.enName || ''
  speciesForm.groupKey = row.groupKey || row.group || 'fish'
  speciesForm.iucnCode = row.iucnCode || 'NE'
  speciesForm.iucnLabel = row.iucnLabel || '未评估'
  speciesForm.aliasesText = Array.isArray(row.aliases) ? row.aliases.join('，') : ''
  speciesForm.image = row.image || ''
  speciesForm.summary = row.summary || ''
  speciesForm.isLocal = Boolean(row.isLocal ?? row.local)
  speciesForm.isRecommend = Boolean(row.isRecommend)
  speciesForm.status = row.status === 0 ? 0 : 1
  speciesForm.sortOrder = Number(row.sortOrder) || 0
  speciesDialogVisible.value = true
}

async function submitSpecies() {
  if (speciesSubmitting.value) return
  try {
    await speciesFormRef.value.validate()
  } catch {
    return
  }

  speciesSubmitting.value = true
  try {
    const payload = {
      name: speciesForm.name,
      latinName: speciesForm.latinName,
      enName: speciesForm.enName,
      groupKey: speciesForm.groupKey,
      iucnCode: speciesForm.iucnCode,
      iucnLabel: speciesForm.iucnLabel,
      aliases: speciesForm.aliasesText
        .split(/[,，\n]/)
        .map((s) => s.trim())
        .filter(Boolean),
      image: speciesForm.image,
      summary: speciesForm.summary,
      isLocal: speciesForm.isLocal,
      isRecommend: speciesForm.isRecommend,
      status: speciesForm.status,
      sortOrder: Number(speciesForm.sortOrder) || 0
    }
    if (editingSpeciesId.value) {
      await updateSpecies(editingSpeciesId.value, payload)
      ElMessage.success('物种档案已更新')
    } else {
      await createSpecies(payload)
      ElMessage.success('新物种档案已创建')
    }
    speciesDialogVisible.value = false
    await loadSpecies()
  } catch {
    // 报错由 request.js 统一弹出
  } finally {
    speciesSubmitting.value = false
  }
}

async function handleSpeciesStatusToggle(row, nextVal) {
  if (speciesStatusPending.value.has(row.id)) return
  const nextSet = new Set(speciesStatusPending.value)
  nextSet.add(row.id)
  speciesStatusPending.value = nextSet
  try {
    const updated = await updateSpeciesStatus(row.id, nextVal)
    row.status = updated?.status ?? nextVal
    ElMessage.success(row.status === 1 ? `已上架「${row.name}」` : `已下架「${row.name}」`)
  } catch {
    // 失败保持原状态
  } finally {
    const doneSet = new Set(speciesStatusPending.value)
    doneSet.delete(row.id)
    speciesStatusPending.value = doneSet
  }
}

async function saveSpeciesSort(row) {
  if (speciesSortPending.value.has(row.id)) return
  const nextSet = new Set(speciesSortPending.value)
  nextSet.add(row.id)
  speciesSortPending.value = nextSet
  try {
    const updated = await updateSpeciesSort(row.id, Number(row.sortOrder) || 0)
    if (updated) row.sortOrder = updated.sortOrder
    ElMessage.success(`「${row.name}」排序已保存`)
    await loadSpecies()
  } catch {
    await loadSpecies()
  } finally {
    const doneSet = new Set(speciesSortPending.value)
    doneSet.delete(row.id)
    speciesSortPending.value = doneSet
  }
}

async function handleDeleteSpecies(row) {
  try {
    await ElMessageBox.confirm(
      `确定删除物种「${row.name}」吗？若该物种已有用户收藏、识图历史或问答记录，将被 409 策略拦截。`,
      '删除物种',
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
    await deleteSpecies(row.id)
    ElMessage.success(`物种「${row.name}」已删除`)
    if (speciesList.value.length === 1 && speciesQuery.page > 1) {
      speciesQuery.page -= 1
    }
    await loadSpecies()
  } catch (error) {
    if (error?.code === 409 || error?.status === 409) {
      const countsText = formatConflictRelations(error.data)
      await ElMessageBox.alert(
        `${countsText ? `关联记录统计：${countsText}。` : error.message}\n\n请优先使用「下架」开关将物种移出前端展示，避免破坏用户历史足迹。`,
        '无法删除（409 关联保护）',
        { type: 'warning', confirmButtonText: '我知道了' }
      )
    } else {
      ElMessage.error(error?.message || '删除物种失败')
    }
  }
}

function resetSpeciesFilters() {
  speciesQuery.keyword = ''
  speciesQuery.group = ''
  speciesQuery.status = ''
  speciesQuery.local = ''
  searchSpecies()
}

/* ==================== Tab 2: 科普专栏管理 ==================== */
const articlesLoaded = shallowRef(false)
const articleQuery = reactive({
  keyword: '',
  category: '',
  status: '',
  page: 1,
  pageSize: 12
})

const {
  list: articleList,
  total: articleTotal,
  loading: articleLoading,
  load: loadArticles,
  handleSearch: searchArticles,
  handlePageChange: pageChangeArticles,
  handleSizeChange: sizeChangeArticles
} = usePagedList({
  query: articleQuery,
  fetcher: fetchArticles
})

const articleStatusPending = shallowRef(new Set())
const articleDialogVisible = shallowRef(false)
const articleSubmitting = shallowRef(false)
const editingArticleId = shallowRef(null)
const articleFormRef = useTemplateRef('articleFormRef')
// 与物种弹窗一致：close 开始就换掉封面及全部章节上传器的 key。
const articleUploadEpoch = shallowRef(0)
// 章节在弹窗打开期间需要稳定身份；_key 仅用于列表渲染，不进入提交载荷。
let nextSectionKey = 0

const articleForm = reactive({
  title: '',
  subtitle: '',
  slug: '',
  category: '海洋科普',
  readMinutes: 5,
  coverImage: '',
  summary: '',
  relatedIdsText: '',
  status: 1,
  sortOrder: 0,
  sections: []
})

const articleRules = {
  title: [{ required: true, message: '请输入专栏标题', trigger: 'blur' }],
  slug: [
    {
      pattern: /^(?:|[A-Za-z0-9_-]{2,80})$/,
      message: 'slug 仅支持 2-80 位字母、数字、下划线或短横线',
      trigger: 'blur'
    }
  ]
}

function addSectionRow() {
  articleForm.sections.push({
    _key: nextSectionKey++,
    heading: '',
    body: '',
    image: '',
    caption: '',
    author: '',
    license: 'CC BY 4.0',
    keyPoint: ''
  })
}

function removeSectionRow(index) {
  articleForm.sections.splice(index, 1)
}

function resetArticleForm() {
  editingArticleId.value = null
  articleForm.title = ''
  articleForm.subtitle = ''
  articleForm.slug = ''
  articleForm.category = '海洋科普'
  articleForm.readMinutes = 5
  articleForm.coverImage = ''
  articleForm.summary = ''
  articleForm.relatedIdsText = ''
  articleForm.status = 1
  articleForm.sortOrder = 0
  articleForm.sections = []
  articleFormRef.value?.clearValidate()
}

function handleArticleClose() {
  articleUploadEpoch.value += 1
}

function openCreateArticle() {
  resetArticleForm()
  addSectionRow()
  articleDialogVisible.value = true
}

function openEditArticle(row) {
  editingArticleId.value = row.id
  articleForm.title = row.title || ''
  articleForm.subtitle = row.subtitle || ''
  articleForm.slug = row.slug || ''
  articleForm.category = row.category || '海洋科普'
  articleForm.readMinutes = Number(row.readMinutes) || 5
  articleForm.coverImage = row.coverImage || ''
  articleForm.summary = row.summary || ''
  articleForm.relatedIdsText = formatIdList(row.relatedIds)
  articleForm.status = row.status === 0 ? 0 : 1
  articleForm.sortOrder = Number(row.sortOrder) || 0
  articleForm.sections = Array.isArray(row.sections)
    ? row.sections.map((sec) => ({
        _key: nextSectionKey++,
        heading: sec.heading || '',
        body: sec.body || '',
        image: sec.image || '',
        caption: sec.caption || '',
        author: sec.author || '',
        license: sec.license || '',
        speciesId: sec.speciesId,
        speciesName: sec.speciesName,
        keyPoint: sec.keyPoint || ''
      }))
    : []
  articleDialogVisible.value = true
}

async function submitArticle() {
  if (articleSubmitting.value) return
  try {
    await articleFormRef.value.validate()
  } catch {
    return
  }

  articleSubmitting.value = true
  try {
    const cleanSections = articleForm.sections
      .filter((sec) => sec.heading.trim() || sec.body.trim())
      .map((sec) => {
        const out = {
          heading: sec.heading.trim(),
          body: sec.body.trim()
        }
        if (sec.image?.trim()) out.image = sec.image.trim()
        if (sec.caption?.trim()) out.caption = sec.caption.trim()
        if (sec.author?.trim()) out.author = sec.author.trim()
        if (sec.license?.trim()) out.license = sec.license.trim()
        if (sec.keyPoint?.trim()) out.keyPoint = sec.keyPoint.trim()
        if (sec.speciesId) out.speciesId = sec.speciesId
        if (sec.speciesName) out.speciesName = sec.speciesName
        return out
      })

    const payload = {
      title: articleForm.title,
      subtitle: articleForm.subtitle,
      slug: articleForm.slug,
      category: articleForm.category,
      readMinutes: Number(articleForm.readMinutes) || 5,
      coverImage: articleForm.coverImage,
      summary: articleForm.summary,
      relatedIds: parseIdListText(articleForm.relatedIdsText),
      status: articleForm.status,
      sortOrder: Number(articleForm.sortOrder) || 0,
      sections: cleanSections
    }

    if (editingArticleId.value) {
      await updateArticle(editingArticleId.value, payload)
      ElMessage.success('科普专栏已更新')
    } else {
      await createArticle(payload)
      ElMessage.success('新科普专栏已发布')
    }
    articleDialogVisible.value = false
    await loadArticles()
  } catch {
    // 错误由 request.js 统一弹出
  } finally {
    articleSubmitting.value = false
  }
}

async function handleArticleStatusToggle(row, nextVal) {
  if (articleStatusPending.value.has(row.id)) return
  const nextSet = new Set(articleStatusPending.value)
  nextSet.add(row.id)
  articleStatusPending.value = nextSet
  try {
    const updated = await updateArticleStatus(row.id, nextVal)
    row.status = updated?.status ?? nextVal
    ElMessage.success(row.status === 1 ? `已上架专栏「${row.title}」` : `已下架专栏「${row.title}」`)
  } catch {
    // 失败保持原状态
  } finally {
    const doneSet = new Set(articleStatusPending.value)
    doneSet.delete(row.id)
    articleStatusPending.value = doneSet
  }
}

async function handleDeleteArticle(row) {
  try {
    await ElMessageBox.confirm(`确定删除科普文章「${row.title}」吗？删除后不可恢复。`, '删除专栏文章', {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }

  try {
    await deleteArticle(row.id)
    ElMessage.success('专栏文章已删除')
    if (articleList.value.length === 1 && articleQuery.page > 1) {
      articleQuery.page -= 1
    }
    await loadArticles()
  } catch {
    // 报错由 request.js 统一提示
  }
}

function resetArticleFilters() {
  articleQuery.keyword = ''
  articleQuery.category = ''
  articleQuery.status = ''
  searchArticles()
}

function handleTabChange(tabName) {
  if (tabName === 'articles' && !articlesLoaded.value) {
    articlesLoaded.value = true
    loadArticles()
  }
}

onMounted(() => {
  loadSpecies()
})
</script>

<template>
  <div class="content-page">
    <div class="page-header">
      <div class="page-header__text">
        <h2>物种图鉴与科普专栏 CMS</h2>
        <p>统一管理 300+ 海洋物种档案上下架、排序与 409 删除保护，以及富图文科普专栏文章</p>
      </div>
      <div class="page-header__actions">
        <el-button
          v-if="activeTab === 'species'"
          :icon="Refresh"
          :loading="speciesLoading"
          @click="loadSpecies"
        >
          刷新物种
        </el-button>
        <el-button
          v-if="activeTab === 'species'"
          type="primary"
          :icon="Plus"
          @click="openCreateSpecies"
        >
          新增物种
        </el-button>
        <el-button
          v-if="activeTab === 'articles'"
          :icon="Refresh"
          :loading="articleLoading"
          @click="loadArticles"
        >
          刷新专栏
        </el-button>
        <el-button
          v-if="activeTab === 'articles'"
          type="primary"
          :icon="Plus"
          @click="openCreateArticle"
        >
          新增专栏文章
        </el-button>
      </div>
    </div>

    <el-tabs v-model="activeTab" class="content-tabs" @tab-change="handleTabChange">
      <!-- Tab 1: 物种图鉴 -->
      <el-tab-pane label="海洋物种图鉴" name="species">
        <div class="filter-card">
          <el-form :inline="true" @submit.prevent="searchSpecies">
            <el-form-item label="关键词">
              <el-input
                v-model.trim="speciesQuery.keyword"
                placeholder="中文名 / 拉丁学名 / 别名"
                clearable
                style="width: 210px"
                @clear="searchSpecies"
                @keyup.enter="searchSpecies"
              />
            </el-form-item>
            <el-form-item label="类群">
              <el-select v-model="speciesQuery.group" placeholder="全部类群" clearable style="width: 150px" @change="searchSpecies">
                <el-option v-for="g in GROUP_OPTIONS" :key="g.key" :label="g.label" :value="g.key" />
              </el-select>
            </el-form-item>
            <el-form-item label="状态">
              <el-select v-model="speciesQuery.status" placeholder="全部" clearable style="width: 110px" @change="searchSpecies">
                <el-option label="已上架" :value="1" />
                <el-option label="已下架" :value="0" />
              </el-select>
            </el-form-item>
            <el-form-item label="区域">
              <el-select v-model="speciesQuery.local" placeholder="全部" clearable style="width: 120px" @change="searchSpecies">
                <el-option label="福建近海" :value="1" />
                <el-option label="全球海域" :value="0" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :icon="Search" @click="searchSpecies">查询</el-button>
              <el-button @click="resetSpeciesFilters">重置</el-button>
            </el-form-item>
          </el-form>
        </div>

        <div class="table-card">
          <el-table :data="speciesList" v-loading="speciesLoading" stripe empty-text="暂无匹配物种数据">
            <el-table-column prop="id" label="ID" width="64" align="center" />
            <el-table-column label="封面" width="84" align="center">
              <template #default="{ row }">
                <el-image
                  v-if="resolveMediaUrl(row.image)"
                  class="thumb-img"
                  :src="resolveMediaUrl(row.image)"
                  :preview-src-list="[resolveMediaUrl(row.image)]"
                  fit="cover"
                  preview-teleported
                />
                <span v-else class="muted-cell">无图</span>
              </template>
            </el-table-column>
            <el-table-column label="物种名称与学名" min-width="210">
              <template #default="{ row }">
                <div class="name-line">
                  <strong>{{ row.name }}</strong>
                  <el-tag v-if="row.isLocal" size="small" type="success" effect="light">福建近海</el-tag>
                  <el-tag v-if="row.isRecommend" size="small" type="warning" effect="light">推荐</el-tag>
                </div>
                <div class="sub-line">{{ row.latinName || row.enName || '--' }}</div>
              </template>
            </el-table-column>
            <el-table-column prop="groupName" label="类群" width="130" />
            <el-table-column label="IUCN 等级" width="110" align="center">
              <template #default="{ row }">
                <el-tag size="small" effect="plain">{{ row.iucnCode }} · {{ row.iucnLabel }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="排序值" width="144" align="center">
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
                    :loading="speciesSortPending.has(row.id)"
                    @click="saveSpeciesSort(row)"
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
                  :loading="speciesStatusPending.has(row.id)"
                  @change="(val) => handleSpeciesStatusToggle(row, val)"
                />
              </template>
            </el-table-column>
            <el-table-column label="操作" width="132" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" :icon="Edit" @click="openEditSpecies(row)">编辑</el-button>
                <el-button link type="danger" :icon="Delete" @click="handleDeleteSpecies(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-footer">
            <span class="table-total">共 {{ speciesTotal }} 个物种</span>
            <el-pagination
              v-model:current-page="speciesQuery.page"
              v-model:page-size="speciesQuery.pageSize"
              :page-sizes="[15, 30, 50, 100]"
              :total="speciesTotal"
              layout="sizes, prev, pager, next"
              @current-change="pageChangeSpecies"
              @size-change="sizeChangeSpecies"
            />
          </div>
        </div>
      </el-tab-pane>

      <!-- Tab 2: 科普专栏管理 -->
      <el-tab-pane label="海洋科普专栏" name="articles">
        <div class="filter-card">
          <el-form :inline="true" @submit.prevent="searchArticles">
            <el-form-item label="关键词">
              <el-input
                v-model.trim="articleQuery.keyword"
                placeholder="标题 / 副标题 / slug"
                clearable
                style="width: 220px"
                @clear="searchArticles"
                @keyup.enter="searchArticles"
              />
            </el-form-item>
            <el-form-item label="分类">
              <el-select v-model="articleQuery.category" placeholder="全部分类" clearable style="width: 150px" @change="searchArticles">
                <el-option v-for="c in ARTICLE_CATEGORIES" :key="c" :label="c" :value="c" />
              </el-select>
            </el-form-item>
            <el-form-item label="状态">
              <el-select v-model="articleQuery.status" placeholder="全部" clearable style="width: 110px" @change="searchArticles">
                <el-option label="已上架" :value="1" />
                <el-option label="已下架" :value="0" />
              </el-select>
            </el-form-item>
            <el-form-item>
              <el-button type="primary" :icon="Search" @click="searchArticles">查询</el-button>
              <el-button @click="resetArticleFilters">重置</el-button>
            </el-form-item>
          </el-form>
        </div>

        <div class="table-card">
          <el-table :data="articleList" v-loading="articleLoading" stripe empty-text="暂无科普专栏文章">
            <el-table-column prop="id" label="ID" width="64" align="center" />
            <el-table-column label="封面" width="84" align="center">
              <template #default="{ row }">
                <el-image
                  v-if="resolveMediaUrl(row.coverImage)"
                  class="thumb-img"
                  :src="resolveMediaUrl(row.coverImage)"
                  :preview-src-list="[resolveMediaUrl(row.coverImage)]"
                  fit="cover"
                  preview-teleported
                />
                <span v-else class="muted-cell">无图</span>
              </template>
            </el-table-column>
            <el-table-column label="专栏标题与标识" min-width="250">
              <template #default="{ row }">
                <div class="name-line">
                  <strong>{{ row.title }}</strong>
                </div>
                <div class="sub-line">
                  <span class="mono-text">{{ row.slug }}</span> · {{ row.category }} · 约 {{ row.readMinutes }} 分钟
                </div>
              </template>
            </el-table-column>
            <el-table-column label="章节数" width="88" align="center">
              <template #default="{ row }">{{ Array.isArray(row.sections) ? row.sections.length : 0 }} 节</template>
            </el-table-column>
            <el-table-column prop="sortOrder" label="排序" width="76" align="center" />
            <el-table-column label="更新时间" width="144">
              <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
            </el-table-column>
            <el-table-column label="上架状态" width="96" align="center">
              <template #default="{ row }">
                <el-switch
                  :model-value="row.status"
                  :active-value="1"
                  :inactive-value="0"
                  :loading="articleStatusPending.has(row.id)"
                  @change="(val) => handleArticleStatusToggle(row, val)"
                />
              </template>
            </el-table-column>
            <el-table-column label="操作" width="132" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" :icon="Edit" @click="openEditArticle(row)">编辑</el-button>
                <el-button link type="danger" :icon="Delete" @click="handleDeleteArticle(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="table-footer">
            <span class="table-total">共 {{ articleTotal }} 篇专栏</span>
            <el-pagination
              v-model:current-page="articleQuery.page"
              v-model:page-size="articleQuery.pageSize"
              :page-sizes="[12, 24, 50]"
              :total="articleTotal"
              layout="sizes, prev, pager, next"
              @current-change="pageChangeArticles"
              @size-change="sizeChangeArticles"
            />
          </div>
        </div>
      </el-tab-pane>
    </el-tabs>

    <!-- 物种新增/编辑弹窗 -->
    <el-dialog
      v-model="speciesDialogVisible"
      :title="editingSpeciesId ? '编辑海洋物种档案' : '新增海洋物种档案'"
      width="700px"
      :close-on-click-modal="false"
      @close="handleSpeciesClose"
      @closed="resetSpeciesForm"
    >
      <el-form ref="speciesFormRef" :model="speciesForm" :rules="speciesRules" label-width="96px">
        <el-row :gutter="16">
          <el-col :span="12">
            <el-form-item label="中文名称" prop="name">
              <el-input v-model.trim="speciesForm.name" maxlength="60" placeholder="如：中华白海豚" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="所属类群" prop="groupKey">
              <el-select v-model="speciesForm.groupKey">
                <el-option v-for="g in GROUP_OPTIONS" :key="g.key" :label="g.label" :value="g.key" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="拉丁学名" prop="latinName">
              <el-input v-model.trim="speciesForm.latinName" maxlength="120" placeholder="如：Sousa chinensis" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="英文名称" prop="enName">
              <el-input v-model.trim="speciesForm.enName" maxlength="120" placeholder="如：Indo-Pacific humpback dolphin" />
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="保护等级" prop="iucnCode">
              <el-select v-model="speciesForm.iucnCode" @change="handleIucnChange">
                <el-option v-for="iucn in IUCN_OPTIONS" :key="iucn.code" :label="`${iucn.code} · ${iucn.label}`" :value="iucn.code" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="常用别名" prop="aliasesText">
              <el-input v-model.trim="speciesForm.aliasesText" placeholder="逗号分隔，如：白忌、妈祖鱼" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="物种封面" prop="image">
              <ImageUploader
                :key="`species-${speciesDialogVisible}-${speciesUploadEpoch}-${editingSpeciesId ?? 'new'}`"
                v-model="speciesForm.image"
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="核心简介" prop="summary">
              <el-input v-model="speciesForm.summary" type="textarea" :rows="3" maxlength="1000" show-word-limit />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="排序权重" prop="sortOrder">
              <el-input-number v-model="speciesForm.sortOrder" :min="0" :max="99999" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="福建近海" prop="isLocal">
              <el-switch v-model="speciesForm.isLocal" active-text="是" inactive-text="否" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="上架状态" prop="status">
              <el-switch v-model="speciesForm.status" :active-value="1" :inactive-value="0" active-text="上架" inactive-text="下架" />
            </el-form-item>
          </el-col>
        </el-row>
      </el-form>
      <template #footer>
        <el-button @click="speciesDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="speciesSubmitting" @click="submitSpecies">保存物种</el-button>
      </template>
    </el-dialog>

    <!-- 科普专栏新增/编辑弹窗 -->
    <el-dialog
      v-model="articleDialogVisible"
      :title="editingArticleId ? '编辑科普专栏文章' : '新增科普专栏文章'"
      width="800px"
      :close-on-click-modal="false"
      @close="handleArticleClose"
      @closed="resetArticleForm"
    >
      <el-form ref="articleFormRef" :model="articleForm" :rules="articleRules" label-width="96px">
        <el-row :gutter="16">
          <el-col :span="16">
            <el-form-item label="专栏标题" prop="title">
              <el-input v-model.trim="articleForm.title" maxlength="120" show-word-limit />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="专栏分类" prop="category">
              <el-select v-model="articleForm.category" filterable allow-create default-first-option>
                <el-option v-for="c in ARTICLE_CATEGORIES" :key="c" :label="c" :value="c" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="16">
            <el-form-item label="副标题" prop="subtitle">
              <el-input v-model.trim="articleForm.subtitle" maxlength="200" />
            </el-form-item>
          </el-col>
          <el-col :span="8">
            <el-form-item label="Slug 标识" prop="slug">
              <el-input v-model.trim="articleForm.slug" placeholder="留空自动生成（编辑时清空会重新生成）" />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="封面图片" prop="coverImage">
              <ImageUploader
                :key="`article-cover-${articleDialogVisible}-${articleUploadEpoch}-${editingArticleId ?? 'new'}`"
                v-model="articleForm.coverImage"
              />
            </el-form-item>
          </el-col>
          <el-col :span="24">
            <el-form-item label="导读摘要" prop="summary">
              <el-input v-model="articleForm.summary" type="textarea" :rows="2" maxlength="1000" show-word-limit />
            </el-form-item>
          </el-col>
          <el-col :span="10">
            <el-form-item label="关联物种 ID" prop="relatedIdsText">
              <el-input v-model.trim="articleForm.relatedIdsText" placeholder="如：118, 115, 94" />
            </el-form-item>
          </el-col>
          <el-col :span="7">
            <el-form-item label="阅读时长" prop="readMinutes">
              <el-input-number v-model="articleForm.readMinutes" :min="1" :max="120" />
            </el-form-item>
          </el-col>
          <el-col :span="7">
            <el-form-item label="排序权重" prop="sortOrder">
              <el-input-number v-model="articleForm.sortOrder" :min="0" :max="99999" />
            </el-form-item>
          </el-col>
        </el-row>

        <div class="sections-head">
          <h4>富图文正文章节（sections）</h4>
          <el-button size="small" type="primary" plain :icon="Plus" @click="addSectionRow">添加章节</el-button>
        </div>

        <div v-for="(sec, idx) in articleForm.sections" :key="sec._key" class="section-editor-card">
          <div class="section-editor-card__head">
            <span>第 {{ idx + 1 }} 节</span>
            <el-button link type="danger" :icon="Delete" @click="removeSectionRow(idx)">移除</el-button>
          </div>
          <el-row :gutter="12">
            <el-col :span="12">
              <el-form-item label="章节标题" label-width="76px">
                <el-input v-model.trim="sec.heading" placeholder="如：什么是潮间带" />
              </el-form-item>
            </el-col>
            <el-col :span="12">
              <el-form-item label="核心要点" label-width="76px">
                <el-input v-model.trim="sec.keyPoint" placeholder="一句话生态知识点（可选）" />
              </el-form-item>
            </el-col>
            <el-col :span="24">
              <el-form-item label="正文段落" label-width="76px">
                <el-input v-model="sec.body" type="textarea" :rows="3" placeholder="换行分段，移动端将按段排版" />
              </el-form-item>
            </el-col>
            <el-col :span="24">
              <el-form-item label="章节配图" label-width="76px">
                <ImageUploader
                  :key="`article-section-${articleDialogVisible}-${articleUploadEpoch}-${editingArticleId ?? 'new'}-${sec._key}`"
                  v-model="sec.image"
                  placeholder="可选配图路径，如 /media/118-2.jpg 或上传新图"
                />
              </el-form-item>
            </el-col>
            <el-col :span="10">
              <el-form-item label="图注说明" label-width="76px">
                <el-input v-model.trim="sec.caption" placeholder="图片说明文字" />
              </el-form-item>
            </el-col>
            <el-col :span="8">
              <el-form-item label="摄影署名" label-width="76px">
                <el-input v-model.trim="sec.author" placeholder="CC 署名作者" />
              </el-form-item>
            </el-col>
            <el-col :span="6">
              <el-form-item label="协议" label-width="52px">
                <el-input v-model.trim="sec.license" placeholder="CC BY 4.0" />
              </el-form-item>
            </el-col>
          </el-row>
        </div>
      </el-form>
      <template #footer>
        <el-button @click="articleDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="articleSubmitting" @click="submitArticle">保存专栏</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.content-tabs {
  background: transparent;
}

.thumb-img {
  width: 56px;
  height: 38px;
  border-radius: 6px;
}

.muted-cell {
  color: var(--ocean-muted);
  font-size: 12px;
}

.name-line {
  display: flex;
  align-items: center;
  gap: 6px;
}

.sub-line {
  margin-top: 3px;
  color: var(--ocean-muted);
  font-size: 12px;
}

.sort-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
}

.sections-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 10px 0 12px;
  padding-top: 12px;
  border-top: 1px solid var(--ocean-border-soft);
}

.sections-head h4 {
  color: var(--ocean-deep-900);
  font-size: 14px;
  font-weight: 600;
}

.section-editor-card {
  padding: 12px 14px 4px;
  margin-bottom: 12px;
  background: #f8fbfe;
  border: 1px solid var(--ocean-border);
  border-radius: 10px;
}

.section-editor-card__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
  color: var(--ocean-primary);
  font-size: 13px;
  font-weight: 600;
}
</style>
