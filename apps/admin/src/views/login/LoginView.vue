<script setup>
import { reactive, shallowRef, useTemplateRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from '@/utils/element-plus'
import { Lock, User } from '@element-plus/icons-vue'
import { useAuthStore } from '../../stores/auth'

const REMEMBER_KEY = 'oceanlens_admin_remember_username'

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()

const formRef = useTemplateRef('formRef')
const submitting = shallowRef(false)
const remember = shallowRef(Boolean(localStorage.getItem(REMEMBER_KEY)))
const form = reactive({
  username: localStorage.getItem(REMEMBER_KEY) || '',
  password: ''
})

const rules = {
  username: [{ required: true, message: '请输入管理员账号', trigger: 'blur' }],
  password: [{ required: true, message: '请输入管理员密码', trigger: 'blur' }]
}

/**
 * 防止开放重定向攻击：只接受站内单斜杠路径且禁止回跳 /login 造成死循环。
 */
function resolveRedirect() {
  const redirect = route.query.redirect
  if (
    typeof redirect === 'string' &&
    redirect.startsWith('/') &&
    !redirect.startsWith('//') &&
    !redirect.startsWith('/login')
  ) {
    return redirect
  }
  return '/dashboard'
}

async function submit() {
  if (submitting.value) return
  submitting.value = true
  try {
    await formRef.value.validate()
  } catch {
    submitting.value = false
    return
  }

  try {
    await auth.login({
      username: form.username,
      password: form.password
    })
    if (remember.value) {
      localStorage.setItem(REMEMBER_KEY, form.username)
    } else {
      localStorage.removeItem(REMEMBER_KEY)
    }
    ElMessage.success('欢迎进入观海识物管理控制台')
    await router.replace(resolveRedirect())
  } catch (error) {
    if (error?.code === 401 || error?.status === 401) {
      ElMessage.error(error.message || '管理员账号或密码错误')
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="login-page">
    <section class="login-brand">
      <div class="login-brand__content">
        <div class="login-brand__mark">海</div>
        <p class="login-brand__eyebrow">OCEANLENS · MARINE ECOLOGY CONSOLE</p>
        <h1>观海识物 OceanLens</h1>
        <p class="login-brand__subtitle">海洋生物识别与海岸生态运营管理后台</p>
        <p class="login-brand__desc">
          面向课程实训 v3.0 企业级标准打造：集成海岸生态观察点、物种图鉴与科普专栏 CMS、
          GPS 打卡审计与防公式注入 CSV 导出、AI 问答质检与全链路遥测监控。
        </p>
        <div class="login-brand__stats">
          <div>
            <strong>300+</strong>
            <span>海洋物种档案</span>
          </div>
          <div>
            <strong>12+</strong>
            <span>海岸观察点</span>
          </div>
          <div>
            <strong>8 项</strong>
            <span>安全合规防线</span>
          </div>
        </div>
      </div>
      <div class="login-brand__ring login-brand__ring--one" />
      <div class="login-brand__ring login-brand__ring--two" />
      <div class="login-brand__wave" />
    </section>

    <section class="login-panel">
      <div class="login-card">
        <div class="login-card__head">
          <span class="login-card__badge">ADMIN CONSOLE · v3.0</span>
          <h2>管理员登录</h2>
          <p>请使用服务端 admins 表授权的管理员账号登录</p>
        </div>

        <el-form
          ref="formRef"
          :model="form"
          :rules="rules"
          label-position="top"
          size="large"
          @submit.prevent="submit"
        >
          <el-form-item label="管理员账号" prop="username">
            <el-input
              v-model.trim="form.username"
              placeholder="请输入管理员账号"
              autocomplete="username"
              :prefix-icon="User"
              clearable
            />
          </el-form-item>
          <el-form-item label="登录密码" prop="password">
            <el-input
              v-model="form.password"
              type="password"
              placeholder="请输入登录密码"
              autocomplete="current-password"
              :prefix-icon="Lock"
              show-password
              @keyup.enter="submit"
            />
          </el-form-item>

          <div class="login-card__options">
            <el-checkbox v-model="remember">记住账号名</el-checkbox>
            <span class="login-card__hint">基于 scrypt 随机盐校验</span>
          </div>

          <el-button
            class="login-card__submit"
            type="primary"
            size="large"
            :loading="submitting"
            @click="submit"
          >
            安全登录
          </el-button>
        </el-form>

        <el-alert
          class="login-card__notice"
          title="密钥与默认凭据仅由服务端 .env 注入，登录后建议及时通过右上角菜单修改密码。"
          type="info"
          :closable="false"
          show-icon
        />
      </div>
      <p class="login-footer">观海识物 OceanLens · Vue 3 + Element Plus 独立管理端</p>
    </section>
  </div>
</template>

<style scoped>
.login-page {
  display: flex;
  min-height: 100vh;
  background: var(--ocean-mist);
}

.login-brand {
  position: relative;
  display: flex;
  flex: 1 1 54%;
  align-items: center;
  min-height: 100vh;
  padding: 64px 72px;
  overflow: hidden;
  color: #f0f9ff;
  background:
    radial-gradient(circle at 16% 18%, rgba(14, 165, 233, 0.34), transparent 36%),
    radial-gradient(circle at 84% 78%, rgba(20, 184, 166, 0.24), transparent 34%),
    linear-gradient(145deg, #041222 0%, #072238 56%, #0c3556 100%);
}

.login-brand__content {
  position: relative;
  z-index: 2;
  max-width: 560px;
}

.login-brand__mark {
  display: grid;
  width: 58px;
  height: 58px;
  margin-bottom: 28px;
  place-items: center;
  border: 1px solid rgba(186, 230, 253, 0.28);
  border-radius: 16px;
  font-size: 28px;
  font-weight: 700;
  background: linear-gradient(135deg, var(--ocean-cyan), var(--ocean-teal));
  box-shadow: 0 18px 42px rgba(0, 0, 0, 0.28);
}

.login-brand__eyebrow {
  margin-bottom: 12px;
  color: rgba(125, 211, 252, 0.85);
  font-size: 11px;
  letter-spacing: 2.8px;
}

.login-brand h1 {
  font-size: 44px;
  font-weight: 700;
  letter-spacing: 2px;
  line-height: 1.2;
}

.login-brand__subtitle {
  margin-top: 12px;
  color: rgba(224, 242, 254, 0.88);
  font-size: 17px;
  letter-spacing: 0.6px;
}

.login-brand__desc {
  max-width: 470px;
  margin-top: 22px;
  color: rgba(186, 230, 253, 0.68);
  font-size: 14px;
  line-height: 1.9;
}

.login-brand__stats {
  display: flex;
  gap: 44px;
  margin-top: 48px;
  padding-top: 24px;
  border-top: 1px solid rgba(186, 230, 253, 0.16);
}

.login-brand__stats strong {
  display: block;
  color: #ffffff;
  font-size: 26px;
  font-weight: 700;
}

.login-brand__stats span {
  display: block;
  margin-top: 4px;
  color: rgba(186, 230, 253, 0.62);
  font-size: 12px;
}

.login-brand__ring {
  position: absolute;
  border: 1px solid rgba(125, 211, 252, 0.12);
  border-radius: 50%;
}

.login-brand__ring--one {
  top: -140px;
  right: -120px;
  width: 440px;
  height: 440px;
}

.login-brand__ring--two {
  right: 80px;
  bottom: -220px;
  width: 520px;
  height: 520px;
}

.login-brand__wave {
  position: absolute;
  right: -80px;
  bottom: 40px;
  width: 420px;
  height: 120px;
  border-top: 1px solid rgba(20, 184, 166, 0.4);
  border-radius: 50%;
  transform: rotate(-8deg);
}

.login-brand__wave::after {
  position: absolute;
  top: 26px;
  left: 20px;
  width: 380px;
  height: 100px;
  border-top: 1px solid rgba(14, 165, 233, 0.24);
  border-radius: 50%;
  content: "";
}

.login-panel {
  display: flex;
  flex: 1 1 46%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px;
}

.login-card {
  width: 420px;
  padding: 36px 38px 28px;
  border: 1px solid var(--ocean-border);
  border-radius: 18px;
  background: #ffffff;
  box-shadow: 0 22px 60px rgba(6, 26, 46, 0.1);
}

.login-card__head {
  margin-bottom: 24px;
}

.login-card__badge {
  display: inline-block;
  padding: 4px 10px;
  margin-bottom: 12px;
  border-radius: 20px;
  color: #0369a1;
  font-size: 11px;
  font-weight: 600;
  background: #e0f2fe;
}

.login-card__head h2 {
  color: var(--ocean-deep-900);
  font-size: 26px;
  font-weight: 700;
}

.login-card__head p {
  margin-top: 6px;
  color: var(--ocean-muted);
  font-size: 13px;
}

.login-card__options {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 2px 0 20px;
}

.login-card__hint {
  color: var(--ocean-muted);
  font-size: 12px;
}

.login-card__submit {
  width: 100%;
  height: 44px;
  font-size: 15px;
  letter-spacing: 3px;
}

.login-card__notice {
  margin-top: 20px;
}

.login-footer {
  margin-top: 22px;
  color: var(--ocean-muted);
  font-size: 12px;
}
</style>
