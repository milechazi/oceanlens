<script setup>
import { computed, reactive, shallowRef, useTemplateRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from '@/utils/element-plus'
import {
  ArrowDown,
  ChatDotRound,
  Collection,
  Compass,
  DataAnalysis,
  Expand,
  Fold,
  Location,
  Lock,
  MessageBox,
  Refresh,
  SwitchButton,
  UserFilled
} from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const collapsed = shallowRef(false)
const viewKey = shallowRef(0)

const avatarText = computed(() => (auth.displayName || '管').slice(0, 1))
const currentTitle = computed(() => route.meta?.title || '控制台')

const menuItems = [
  { path: '/dashboard', title: '运营与 AI 大盘', icon: DataAnalysis },
  { path: '/spots', title: '海岸观察点管理', icon: Location },
  { path: '/content', title: '物种与科普专栏', icon: Collection },
  { path: '/users', title: '用户与邀请码', icon: UserFilled },
  { path: '/checkins', title: 'GPS 打卡记录', icon: Compass },
  { path: '/ai-quality', title: 'AI 质检与智能体监控', icon: ChatDotRound },
  { path: '/feedback', title: '意见反馈处理', icon: MessageBox }
]

function refreshActiveView() {
  viewKey.value += 1
}

function handleCommand(command) {
  if (command === 'password') {
    passwordVisible.value = true
    return
  }
  if (command === 'logout') {
    confirmLogout()
  }
}

async function confirmLogout() {
  try {
    await ElMessageBox.confirm('退出后需要重新输入管理员账号和密码，确定退出登录吗？', '退出登录', {
      type: 'warning',
      confirmButtonText: '确定退出',
      cancelButtonText: '取消'
    })
  } catch {
    return
  }
  await auth.logout()
  router.replace({ name: 'login' })
}

/* ---------- 修改密码弹窗 ---------- */
const passwordVisible = shallowRef(false)
const passwordSubmitting = shallowRef(false)
const passwordFormRef = useTemplateRef('passwordFormRef')

const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmPassword: ''
})

function validateNewPassword(_rule, value, callback) {
  if (!value) {
    callback(new Error('请输入新密码'))
    return
  }
  if (!/^(?=.*[A-Za-z])(?=.*\d)\S{8,64}$/.test(value)) {
    callback(new Error('新密码需 8-64 位，且至少包含字母和数字（不含空格）'))
    return
  }
  if (value === passwordForm.currentPassword) {
    callback(new Error('新密码不能与当前密码相同'))
    return
  }
  if (passwordForm.confirmPassword) {
    passwordFormRef.value?.validateField('confirmPassword').catch(() => {})
  }
  callback()
}

function validateConfirmPassword(_rule, value, callback) {
  if (!value) {
    callback(new Error('请再次输入新密码'))
    return
  }
  if (value !== passwordForm.newPassword) {
    callback(new Error('两次输入的新密码不一致'))
    return
  }
  callback()
}

const passwordRules = {
  currentPassword: [{ required: true, message: '请输入当前密码', trigger: 'blur' }],
  newPassword: [{ required: true, validator: validateNewPassword, trigger: 'blur' }],
  confirmPassword: [{ required: true, validator: validateConfirmPassword, trigger: 'blur' }]
}

function resetPasswordForm() {
  passwordForm.currentPassword = ''
  passwordForm.newPassword = ''
  passwordForm.confirmPassword = ''
  passwordFormRef.value?.clearValidate()
}

async function submitPassword() {
  if (passwordSubmitting.value) return
  try {
    await passwordFormRef.value.validate()
  } catch {
    return
  }

  passwordSubmitting.value = true
  try {
    await auth.changePassword({
      currentPassword: passwordForm.currentPassword,
      newPassword: passwordForm.newPassword
    })
    passwordVisible.value = false
    ElMessage.success('密码修改成功，旧令牌已失效，请重新登录')
    router.replace({ name: 'login' })
  } catch {
    // 报错已由 request.js 统一弹出
  } finally {
    passwordSubmitting.value = false
  }
}
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-sidebar" :class="{ 'is-collapsed': collapsed }">
      <div class="admin-brand">
        <span class="brand-mark">海</span>
        <div v-show="!collapsed" class="brand-text">
          <strong>观海识物 OceanLens</strong>
          <span>管理控制台 v4.1</span>
        </div>
      </div>

      <el-menu
        class="admin-menu"
        :default-active="route.path"
        :collapse="collapsed"
        :collapse-transition="false"
        router
      >
        <el-menu-item v-for="item in menuItems" :key="item.path" :index="item.path">
          <el-icon><component :is="item.icon" /></el-icon>
          <template #title>{{ item.title }}</template>
        </el-menu-item>
      </el-menu>

      <div class="admin-sidebar__foot">
        <button
          class="sidebar-toggle"
          type="button"
          :aria-label="collapsed ? '展开菜单' : '收起菜单'"
          @click="collapsed = !collapsed"
        >
          <el-icon><component :is="collapsed ? Expand : Fold" /></el-icon>
          <span v-show="!collapsed">收起导航</span>
        </button>
      </div>
    </aside>

    <div class="admin-main">
      <div class="desktop-tip">
        当前视口宽度低于 1280px，管理后台建议在 1280px 及以上桌面浏览器使用以获得最佳排版体验。
      </div>

      <header class="admin-topbar">
        <div class="topbar-left">
          <button
            class="topbar-icon-button"
            type="button"
            aria-label="切换导航栏"
            @click="collapsed = !collapsed"
          >
            <el-icon><component :is="collapsed ? Expand : Fold" /></el-icon>
          </button>
          <el-breadcrumb separator="/">
            <el-breadcrumb-item :to="{ path: '/dashboard' }">控制台</el-breadcrumb-item>
            <el-breadcrumb-item v-if="route.path !== '/dashboard'">{{ currentTitle }}</el-breadcrumb-item>
          </el-breadcrumb>
        </div>

        <div class="topbar-right">
          <el-tooltip content="刷新当前模块数据" placement="bottom">
            <button
              class="topbar-icon-button"
              type="button"
              aria-label="刷新当前视图"
              @click="refreshActiveView"
            >
              <el-icon><Refresh /></el-icon>
            </button>
          </el-tooltip>

          <el-dropdown trigger="click" @command="handleCommand">
            <div class="admin-user-trigger" tabindex="0">
              <span class="admin-avatar">{{ avatarText }}</span>
              <span>
                <span class="admin-user-name">{{ auth.displayName }}</span>
                <span class="admin-user-account">{{ auth.admin?.username || 'admin' }}</span>
              </span>
              <el-icon><ArrowDown /></el-icon>
            </div>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="password">
                  <el-icon><Lock /></el-icon>
                  修改管理员密码
                </el-dropdown-item>
                <el-dropdown-item command="logout" divided>
                  <el-icon><SwitchButton /></el-icon>
                  退出登录
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <main class="admin-content">
        <router-view v-slot="{ Component }">
          <transition name="page-fade" mode="out-in">
            <component :is="Component" :key="`${route.fullPath}-${viewKey}`" />
          </transition>
        </router-view>
      </main>
    </div>

    <el-dialog
      v-model="passwordVisible"
      title="修改管理员密码"
      width="460px"
      :close-on-click-modal="false"
      @closed="resetPasswordForm"
    >
      <el-alert
        class="password-alert"
        title="修改成功后服务端将递增 token_version 使所有旧令牌失效，并清除本地会话重新登录。"
        type="warning"
        :closable="false"
        show-icon
      />
      <el-form ref="passwordFormRef" :model="passwordForm" :rules="passwordRules" label-width="96px">
        <el-form-item label="当前密码" prop="currentPassword">
          <el-input
            v-model="passwordForm.currentPassword"
            type="password"
            show-password
            autocomplete="current-password"
          />
        </el-form-item>
        <el-form-item label="新密码" prop="newPassword">
          <el-input
            v-model="passwordForm.newPassword"
            type="password"
            show-password
            autocomplete="new-password"
          />
        </el-form-item>
        <el-form-item label="确认新密码" prop="confirmPassword">
          <el-input
            v-model="passwordForm.confirmPassword"
            type="password"
            show-password
            autocomplete="new-password"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="passwordVisible = false">取消</el-button>
        <el-button type="primary" :loading="passwordSubmitting" @click="submitPassword">确认修改</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.password-alert {
  margin-bottom: 18px;
}
</style>
