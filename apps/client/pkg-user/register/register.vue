<template>
	<view class="register-page">
		<view class="bg-glow"></view>

		<CxkNavbar transparent title="" :show-back="true" theme="dark" />

		<view class="brand">
			<view class="brand-logo">
				<text class="brand-mark">观</text>
			</view>
			<view class="brand-name">创建账号</view>
			<view class="brand-slogan">加入观海识物 · 开启 AI 生态探索</view>
		</view>

		<view class="form-card">
			<AuthField label="内测邀请码" v-model="formData.inviteCode" placeholder="请输入专属邀请码（如 GHSW-XXXX-XXXX）"
				:error="errors.inviteCode" :maxlength="20" confirm-type="next" />
			<view class="invite-tip">🔒 当前为内测阶段，凭组长发放的专属邀请码注册（1 码 1 户）</view>

			<AuthField label="账号" v-model="formData.username" placeholder="3–20 位字母、数字或下划线"
				:error="errors.username" :maxlength="20" confirm-type="next" />

			<AuthField label="昵称（可选）" v-model="formData.nickname" placeholder="例如：观海探索者"
				:error="errors.nickname" :maxlength="12" confirm-type="next" />

			<AuthField label="密码" v-model="formData.password" placeholder="6–20 位，需含字母和数字" password
				:visible="showPassword" @update:visible="showPassword = $event" :error="errors.password"
				:maxlength="20" confirm-type="next" />

			<view class="strength-row" v-if="formData.password">
				<view class="strength-bars">
					<view class="strength-bar" :class="{ active: strength.level >= 1, weak: strength.level === 1 }"></view>
					<view class="strength-bar" :class="{ active: strength.level >= 2, medium: strength.level === 2 }"></view>
					<view class="strength-bar" :class="{ active: strength.level >= 3, strong: strength.level === 3 }"></view>
				</view>
				<text class="strength-text">密码强度：{{ strength.label }}</text>
			</view>

			<AuthField label="确认密码" v-model="formData.confirm" placeholder="再次输入密码" password
				:visible="showConfirm" @update:visible="showConfirm = $event" :error="errors.confirm"
				:maxlength="20" confirm-type="done" @confirm="handleRegister" />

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

			<view class="submit-btn" :class="{ 'is-loading': submitting }" @click="handleRegister">
				<text class="submit-text">{{ submitting ? '注册中…' : '注 册' }}</text>
			</view>

			<view class="card-foot">
				<text class="foot-text">已有账号？</text>
				<text class="foot-link" @click="goLogin">返回登录</text>
			</view>
		</view>

		<view class="page-foot">观海识物 · v{{ version }}</view>
	</view>
</template>

<script>
	import { APP_INFO } from '@/config/app.js'
	import { ROUTES } from '@/config/routes.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { go, redirect, back, safeInternalRedirect } from '@/utils/router.js'
	import { isUsername, isPassword, hasLetterAndDigit, isNickname, passwordStrength } from '@/utils/validate.js'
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
				version: APP_INFO.version,
				formData: {
					inviteCode: '',
					username: '',
					nickname: '',
					password: '',
					confirm: ''
				},
				showPassword: false,
				showConfirm: false,
				agree: false,
				submitting: false,
				errors: {},
				redirect: '',
				// 注册成功后的跳转定时器，页面销毁要清掉
				redirectTimer: null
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
			if (query.inviteCode) {
				try {
					this.formData.inviteCode = decodeURIComponent(query.inviteCode).trim().toUpperCase()
				} catch (e) {}
			}
		},
		onShow() {
			this.settingsStore.applyToDom()
		},
		onUnload() {
			if (this.redirectTimer) {
				clearTimeout(this.redirectTimer)
				this.redirectTimer = null
			}
		},
		computed: {
			strength() {
				return passwordStrength(this.formData.password)
			}
		},
		watch: {
			formData: {
				deep: true,
				handler() {
					if (Object.keys(this.errors).length) this.errors = {}
				}
			},
			agree(value) {
				if (value && this.errors.agree) {
					const next = Object.assign({}, this.errors)
					delete next.agree
					this.errors = next
				}
			}
		},
		methods: {
			validate() {
				const errors = {}
				const inviteCode = this.formData.inviteCode.trim().toUpperCase()
				const username = this.formData.username.trim()
				const nickname = this.formData.nickname.trim()

				if (!inviteCode) {
					errors.inviteCode = '请输入内测邀请码'
				}

				if (!username) {
					errors.username = '请输入账号'
				} else if (!isUsername(username)) {
					errors.username = '账号为 3–20 位数字 / 字母 / 下划线'
				}

				if (nickname && !isNickname(nickname)) {
					errors.nickname = '昵称为 2–12 个字'
				}

				if (!this.formData.password) {
					errors.password = '请输入密码'
				} else if (!isPassword(this.formData.password)) {
					errors.password = '密码为 6–20 位且不含空格'
				} else if (!hasLetterAndDigit(this.formData.password)) {
					errors.password = '密码需同时包含字母和数字'
				}

				if (!this.formData.confirm) {
					errors.confirm = '请再次输入密码'
				} else if (this.formData.confirm !== this.formData.password) {
					errors.confirm = '两次输入的密码不一致'
				}

				if (!this.agree) {
					errors.agree = '请先阅读并同意用户服务协议与隐私政策'
				}

				this.errors = errors
				return Object.keys(errors).length === 0
			},
			async handleRegister() {
				if (this.submitting) return
				if (!this.validate()) {
					playFeedback('error', { haptic: true })
					toastError(Object.values(this.errors)[0])
					return
				}

				this.submitting = true
				try {
					const username = this.formData.username.trim()
					const inviteCode = this.formData.inviteCode.trim().toUpperCase()
					this.formData.inviteCode = inviteCode
					await this.userStore.register({
						username: username,
						password: this.formData.password,
						nickname: this.formData.nickname.trim(),
						inviteCode: inviteCode,
						studentId: ''
					})
					toast('注册成功，请登录', 'success')
					// 成功后保持 disabled，直到页面跳走；保留 redirect 参数方便登录后原路返回
					this.redirectTimer = setTimeout(() => {
						this.redirectTimer = null
						let target = ROUTES.LOGIN + '?username=' + encodeURIComponent(username)
						if (this.redirect) {
							target += '&redirect=' + encodeURIComponent(this.redirect)
						}
						redirect(target)
					}, 600)
				} catch (e) {
					this.submitting = false
					playFeedback('error', { haptic: true })
					const msg = (e && e.message) || ''
					if (e && e.code === 1002) {
						this.errors = { username: '该账号已被注册' }
						toastError('该账号已被注册')
					} else if (/邀请码/.test(msg)) {
						this.errors = { inviteCode: msg }
						toastError(msg)
					} else {
						toastError(msg || '注册失败，请重试')
					}
				}
			},
			goTerms() {
				go(ROUTES.TERMS)
			},
			goPrivacy() {
				go(ROUTES.PRIVACY)
			},
			showAgreement() {
				go(ROUTES.TERMS)
			},
			goLogin() {
				if (this.redirect) {
					redirect(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(this.redirect))
					return
				}
				back(ROUTES.LOGIN)
			}
		}
	}
</script>

<style scoped>
	.register-page {
		position: relative;
		min-height: 100vh;
		padding: 0 48rpx 60rpx;
		background: transparent;
		background-color: transparent;
		overflow: hidden;
	}

	.bg-glow {
		position: absolute;
		top: -160rpx;
		right: -150rpx;
		width: 420rpx;
		height: 420rpx;
		border-radius: 50%;
		background: radial-gradient(circle, rgba(14, 140, 158, 0.22), rgba(14, 140, 158, 0));
		pointer-events: none;
	}

	.brand,
	.form-card,
	.page-foot {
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
		padding-top: 8rpx;
	}

	.brand-logo {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 112rpx;
		height: 112rpx;
		border-radius: 36rpx;
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
		box-shadow: 0 14rpx 34rpx rgba(14, 140, 158, 0.26);
	}

	.brand-mark {
		font-size: 54rpx;
		font-weight: 700;
		line-height: 1;
		color: #FFFFFF;
	}

	.brand-name {
		margin-top: 18rpx;
		font-size: 36rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.brand-slogan {
		margin-top: 8rpx;
		font-size: 22rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.form-card {
		margin-top: 30rpx;
		padding: 34rpx 36rpx 28rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 32rpx;
		box-shadow: var(--cxk-surface-shadow, 0 18rpx 50rpx rgba(20, 48, 74, 0.10));
	}

	.strength-row {
		display: flex;
		align-items: center;
		margin: -6rpx 0 14rpx;
	}

	.invite-tip {
		margin: -8rpx 0 18rpx;
		padding: 10rpx 16rpx;
		font-size: 21rpx;
		line-height: 1.5;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border-radius: 12rpx;
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.strength-bars {
		display: flex;
		flex: 1;
	}

	.strength-bar {
		flex: 1;
		height: 8rpx;
		margin-right: 8rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
		border-radius: 4rpx;
	}

	.strength-bar:last-child {
		margin-right: 0;
	}

	.strength-bar.active {
		background-color: #E8B14C;
	}

	.strength-bar.active.medium {
		background-color: #4CAF7D;
	}

	.strength-bar.active.strong {
		background-color: var(--cxk-accent, #0e7490);
	}

	.strength-text {
		margin-left: 16rpx;
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.agree-row {
		display: flex;
		align-items: center;
		margin-top: 10rpx;
		padding: 6rpx 0;
	}

	.checkbox {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 32rpx;
		height: 32rpx;
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 2rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 8rpx;
	}

	.checkbox.is-checked {
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
	}

	.check-mark {
		font-size: 20rpx;
		color: #FFFFFF;
	}

	.agree-text {
		margin-left: 12rpx;
		font-size: 22rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.agree-link {
		font-size: 22rpx;
		color: var(--cxk-accent, #0e7490);
	}

	.agree-error {
		margin: 4rpx 0 10rpx;
		font-size: 22rpx;
		color: #D9534F;
	}

	.submit-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 92rpx;
		margin-top: 18rpx;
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
		margin-top: 24rpx;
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

	.page-foot {
		margin-top: 28rpx;
		text-align: center;
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
	}
</style>
