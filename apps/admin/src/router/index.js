import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import AdminLayout from '../layouts/AdminLayout.vue'

const routes = [
  {
    path: '/login',
    name: 'login',
    component: () => import('../views/login/LoginView.vue'),
    meta: { title: '管理员登录', public: true }
  },
  {
    path: '/',
    component: AdminLayout,
    redirect: '/dashboard',
    meta: { requiresAuth: true },
    children: [
      {
        path: 'dashboard',
        name: 'dashboard',
        component: () => import('../views/dashboard/DashboardView.vue'),
        meta: { title: '运营与 AI 大盘', requiresAuth: true }
      },
      {
        path: 'spots',
        name: 'spots',
        component: () => import('../views/spots/SpotsView.vue'),
        meta: { title: '海岸观察点管理', requiresAuth: true }
      },
      {
        path: 'content',
        name: 'content',
        component: () => import('../views/content/ContentView.vue'),
        meta: { title: '物种与科普专栏', requiresAuth: true }
      },
      {
        path: 'users',
        name: 'users',
        component: () => import('../views/users/UsersView.vue'),
        meta: { title: '用户与邀请码', requiresAuth: true }
      },
      {
        path: 'checkins',
        name: 'checkins',
        component: () => import('../views/checkins/CheckinsView.vue'),
        meta: { title: 'GPS 打卡记录', requiresAuth: true }
      },
      {
        path: 'ai-quality',
        name: 'ai-quality',
        component: () => import('../views/ai-quality/AiQualityView.vue'),
        meta: { title: 'AI 质检与智能体监控', requiresAuth: true }
      },
      {
        path: 'feedback',
        name: 'feedback',
        component: () => import('../views/feedback/FeedbackView.vue'),
        meta: { title: '意见反馈处理', requiresAuth: true }
      }
    ]
  },
  {
    path: '/403',
    name: 'forbidden',
    component: () => import('../views/error/403.vue'),
    meta: { title: '无权限访问', requiresAuth: true }
  },
  {
    path: '/404',
    name: 'not-found',
    component: () => import('../views/error/404.vue'),
    meta: { title: '页面不存在', public: true }
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/404'
  }
]

const router = createRouter({
  // 使用 Hash 模式确保在 /admin/ 纯静态子路径托管下刷新任意深层路由不会 404
  history: createWebHashHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  const appTitle = import.meta.env.VITE_APP_TITLE || '观海识物 OceanLens · 管理控制台'
  document.title = to.meta.title ? `${to.meta.title} · ${appTitle}` : appTitle

  if (to.meta.public) {
    if (to.name === 'login' && auth.token) {
      return { name: 'dashboard' }
    }
    return true
  }

  const requiresAuth = to.matched.some((record) => record.meta.requiresAuth)
  if (!requiresAuth) return true

  if (!auth.token) {
    return { name: 'login', query: { redirect: to.fullPath } }
  }

  // 刷新页面后 initialized 重置，首次进入受保护页时通过 /api/admin/me 校验 Token 活性
  if (!auth.initialized) {
    try {
      await auth.fetchMe()
    } catch {
      auth.clearAuth()
      return { name: 'login', query: { redirect: to.fullPath } }
    }
  }

  return true
})

export default router
