<template>
	<view class="login-page">
		<view class="bg-glow bg-glow-a"></view>
		<view class="bg-glow bg-glow-b"></view>

		<CxkNavbar transparent title="" :show-back="true" theme="dark" />

		<view class="brand">
			<view class="brand-logo">
				<text class="brand-mark">观</text>
			</view>
			<view class="brand-name">{{ appName }}</view>
			<view class="brand-slogan">潮间带至深海 · AI 生态图鉴</view>
		</view>

		<view class="form-card">
			<view class="card-head">
				<view class="card-title">账号登录</view>
				<view class="card-sub">登录后可同步识别记录与收藏</view>
			</view>

			<AuthField label="账号" v-model="formData.username" placeholder="请输入账号（3–20 位字母/数字）" :error="errors.username"
				:maxlength="20" confirm-type="next" />

			<AuthField label="密码" v-model="formData.password" placeholder="请输入密码" password
				:visible="showPassword" @update:visible="showPassword = $event" :error="errors.password"
				:maxlength="20" confirm-type="done" @confirm="handleLogin" />

			<view class="remember-row">
				<view class="remember-left" @click="rememberMe = !rememberMe">
					<view class="checkbox" :class="{ 'is-checked': rememberMe }">
						<text v-if="rememberMe" class="check-mark">✓</text>
					</view>
					<text class="remember-text">记住密码</text>
				</view>
				<text class="forgot-link" @click="handleForgot">忘记密码？</text>
			</view>

			<view class="demo-fill-row" @click="fillDemoAccount">
				<text class="demo-fill-btn">⚡ 填入演示账号（demo）</text>
			</view>

			<view class="agree-row" @click="agree = !agree">
				<view class="checkbox" :class="{ 'is-checked': agree }">
					<text v-if="agree" class="check-mark">✓</text>
				</view>
				<text class="agree-text">我已阅读并同意</text>
				<text class="agree-link" @click.stop="goTerms">《用户服务协议》</text>
				<text class="agree-text">与</text>
				<text class="agree-link" @click.stop="goPrivacy">《隐私政策》</text>
			</view>
			<view class="agree-error error-shake" v-if="errors.agree">{{ errors.agree }}</view>

			<view class="submit-btn" :class="{ 'is-loading': submitting }" @click="handleLogin">
				<text class="submit-text">{{ submitting ? '登录中…' : '登 录' }}</text>
			</view>

			<view class="card-foot">
				<text class="foot-text">还没有账号？</text>
				<text class="foot-link" @click="goRegister">立即注册</text>
			</view>
		</view>

		<view class="footer">
			<view class="guest-entry" @click="goHome">游客先逛逛 →</view>
			<view class="copyright">观海识物 · v{{ version }}</view>
		</view>

		<PrivacyPopup />
	</view>
</template>

<script>
	import { APP_INFO, DEMO_ACCOUNT } from '@/config/app.js'
	import { ROUTES } from '@/config/routes.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { go, redirect, back, safeInternalRedirect } from '@/utils/router.js'
	import { KEYS, remove } from '@/utils/storage.js'
	import { readRemembered, saveRemembered as persistRemembered } from '@/utils/secure-store.js'
	import { isUsername, isPassword } from '@/utils/validate.js'
	import { toast, toastError } from '@/utils/toast.js'
	import { playFeedback } from '@/utils/sound.js'

	export default {
		setup() {
			return {
				userStore: useUserStore(),
				settingsStore: useSettingsStore()
			}
		},
		data() {
			return {
				appName: APP_INFO.name,
				version: APP_INFO.version,
				formData: {
					username: '',
					password: ''
				},
				// 课件同款字段：勾选才存 rememberLogin，不勾就清
				rememberMe: false,
				// 只控制密码框的明文/圆点，不碰 formData.password
				showPassword: false,
				agree: false,
				submitting: false,
				errors: {},
				redirect: '',
				// 登录成功后的跳转定时器，页面销毁要清掉
				loginTimer: null
			}
		},
		watch: {
			// 用户重新输入时清掉上一次的字段错误，避免红字一直挂着
			formData: {
				deep: true,
				handler() {
					if (Object.keys(this.errors).length) this.errors = {}
				}
			},
			agree(val) {
				if (val && this.errors.agree) {
					const next = Object.assign({}, this.errors)
					delete next.agree
					this.errors = next
				}
			}
		},
		onLoad(options) {
			const query = options || {}
			if (query.redirect) {
				let target = ''
				try {
					target = decodeURIComponent(query.redirect)
				} catch (e) {
					target = query.redirect
				}
				this.redirect = safeInternalRedirect(target)
			}
			if (query.username) {
				try {
					this.formData.username = decodeURIComponent(query.username)
				} catch (e) {
					this.formData.username = query.username
				}
			}
			this.restoreRemembered()
		},
		onShow() {
			this.settingsStore.applyToDom()
		},
		onUnload() {
			if (this.loginTimer) {
				clearTimeout(this.loginTimer)
				this.loginTimer = null
			}
		},
		methods: {
			/** 进页面读取 rememberLogin 回填；旧明文格式读到即改写 */
			restoreRemembered() {
				const saved = readRemembered()
				if (!saved || !saved.username) return
				if (!this.formData.username) this.formData.username = saved.username
				this.formData.password = saved.password || ''
				this.rememberMe = true
			},
			/** 勾选才存（存的是密文），不勾就清（只在登录成功后调用） */
			saveRemembered() {
				if (this.rememberMe) {
					persistRemembered(this.formData.username.trim(), this.formData.password)
				} else {
					remove(KEYS.REMEMBER)
				}
			},
			validate() {
				const errors = {}
				const username = this.formData.username.trim()
				if (!username) {
					errors.username = '请输入账号'
				} else if (!isUsername(username)) {
					errors.username = '账号为 3–20 位数字 / 字母 / 下划线'
				}
				if (!this.formData.password) {
					errors.password = '请输入密码'
				} else if (!isPassword(this.formData.password)) {
					errors.password = '密码为 6–20 位且不含空格'
				}
				if (!this.agree) {
					errors.agree = '请先阅读并同意用户服务协议与隐私政策'
				}
				this.errors = errors
				return Object.keys(errors).length === 0
			},
			async handleLogin() {
				if (this.submitting) return
				if (!this.validate()) {
					playFeedback('error', { haptic: true })
					toastError(Object.values(this.errors)[0])
					return
				}

				this.submitting = true
				try {
					await this.userStore.login(this.formData.username.trim(), this.formData.password)
					this.saveRemembered()
					toast('登录成功', 'success')
					// 成功后保持 disabled，直到页面跳走，避免连点触发两次登录
					this.loginTimer = setTimeout(() => {
						this.loginTimer = null
						this.afterLogin()
					}, 400)
				} catch (e) {
					this.submitting = false
					playFeedback('error', { haptic: true })
					if (e && e.code === 1003) {
						this.errors = { password: '账号或密码错误' }
						toastError('账号或密码错误')
					} else if (e && e.code === 1005) {
						this.errors = { username: '账号未注册，请先注册' }
						toastError('账号未注册，请先注册')
					} else {
						toastError((e && e.message) || '登录失败，请重试')
					}
				}
			},
			afterLogin() {
				// redirect 可能落在 tab 页，交给 router 判断用 switchTab 还是 redirectTo
				if (this.redirect) {
					redirect(this.redirect)
					return
				}
				back(ROUTES.PROFILE)
			},
			handleForgot() {
				uni.showModal({
					title: '忘记密码',
					content: '当前是本地演示版本，没有接入短信 / 邮箱找回。你可以注册一个新账号，或使用演示账号登录。',
					showCancel: false,
					confirmText: '知道了'
				})
			},
			goRegister() {
				const query = this.redirect ? '?redirect=' + encodeURIComponent(this.redirect) : ''
				go(ROUTES.REGISTER + query)
			},
			goHome() {
				redirect(ROUTES.HOME)
			},
			goTerms() {
				go(ROUTES.TERMS)
			},
			goPrivacy() {
				go(ROUTES.PRIVACY)
			},
			/**
			 * 填入演示账号：先弹「身份验证」输入框，输对 10086 才允许一键填入。
			 * 这样演示账号不会被随手点开，答辩时也能讲清"这是一次显式授权操作"。
			 */
			fillDemoAccount() {
				uni.showModal({
					title: '身份验证',
					editable: true,
					placeholderText: '请输入身份验证码',
					success: (res) => {
						if (!res.confirm) return
						const code = String(res.content || '').trim()
						if (code !== '10086') {
							toast('身份验证码不正确，无法快捷填入')
							return
						}
						this.formData.username = DEMO_ACCOUNT.username
						this.formData.password = DEMO_ACCOUNT.password
						this.agree = true
						toast('已填入演示账号')
					}
				})
			}
		}
	}
</script>

<style scoped>
	.login-page {
		position: relative;
		min-height: 100vh;
		padding: 0 48rpx 60rpx;
		background: transparent;
		background-color: transparent;
		overflow: hidden;
	}

	.bg-glow {
		position: absolute;
		border-radius: 50%;
		pointer-events: none;
	}

	.bg-glow-a {
		top: -140rpx;
		right: -160rpx;
		width: 440rpx;
		height: 440rpx;
		background: radial-gradient(circle, rgba(14, 140, 158, 0.24), rgba(14, 140, 158, 0));
	}

	.bg-glow-b {
		top: 360rpx;
		left: -180rpx;
		width: 380rpx;
		height: 380rpx;
		background: radial-gradient(circle, rgba(242, 105, 90, 0.16), rgba(242, 105, 90, 0));
	}

	.brand,
	.form-card,
	.footer {
		position: relative;
		width: 100%;
		max-width: 480px;
		margin-left: auto;
		margin-right: auto;
	}

	.brand {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding-top: 16rpx;
	}

	.brand-logo {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 132rpx;
		height: 132rpx;
		overflow: hidden;
		border-radius: 44rpx;
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
		box-shadow: 0 16rpx 40rpx rgba(14, 140, 158, 0.28);
	}

	.brand-mark {
		font-size: 62rpx;
		font-weight: 700;
		line-height: 1;
		color: #FFFFFF;
	}

	.brand-name {
		margin-top: 22rpx;
		font-size: 40rpx;
		font-weight: 700;
		letter-spacing: 2rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.brand-slogan {
		margin-top: 8rpx;
		font-size: 24rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.form-card {
		margin-top: 36rpx;
		padding: 40rpx 36rpx 30rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 32rpx;
		box-shadow: var(--cxk-surface-shadow, 0 18rpx 50rpx rgba(20, 48, 74, 0.10));
	}

	.card-head {
		margin-bottom: 26rpx;
	}

	.card-title {
		font-size: 34rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.card-sub {
		margin-top: 6rpx;
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.remember-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin: 4rpx 0 30rpx;
	}

	.remember-left {
		display: flex;
		align-items: center;
		padding: 6rpx 0;
	}

	.checkbox {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 34rpx;
		height: 34rpx;
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 2rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 8rpx;
	}

	.checkbox.is-checked {
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
	}

	.check-mark {
		font-size: 22rpx;
		color: #FFFFFF;
	}

	.remember-text {
		margin-left: 12rpx;
		font-size: 24rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.forgot-link {
		font-size: 24rpx;
		color: var(--cxk-accent, #0e7490);
	}

	.demo-fill-row {
		display: flex;
		justify-content: flex-end;
		margin: 12rpx 0 4rpx;
	}

	.demo-fill-btn {
		font-size: 22rpx;
		color: var(--cxk-accent, #0e7490);
		font-weight: 500;
		padding: 4rpx 12rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 8rpx;
	}

	.agree-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		margin: 20rpx 0 12rpx;
	}

	.agree-text {
		font-size: 22rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.agree-link {
		font-size: 22rpx;
		color: var(--cxk-accent, #0e7490);
		font-weight: 500;
	}

	.agree-error {
		margin: 0 0 12rpx;
		font-size: 22rpx;
		color: #D9534F;
	}

	.submit-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 92rpx;
		border-radius: 46rpx;
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
		box-shadow: 0 12rpx 28rpx rgba(14, 140, 158, 0.28);
	}

	.submit-btn.is-loading {
		opacity: 0.7;
	}

	.submit-text {
		font-size: 32rpx;
		font-weight: 600;
		letter-spacing: 4rpx;
		color: #FFFFFF;
	}

	.card-foot {
		margin-top: 26rpx;
		text-align: center;
	}

	.foot-text {
		font-size: 24rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.foot-link {
		margin-left: 8rpx;
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
	}

	.footer {
		display: flex;
		flex-direction: column;
		align-items: center;
		margin-top: 32rpx;
	}

	.guest-entry {
		padding: 10rpx 20rpx;
		font-size: 24rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.copyright {
		margin-top: 16rpx;
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
	}
</style>
