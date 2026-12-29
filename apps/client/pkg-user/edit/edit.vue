<template>
	<view class="edit-page">
		<CxkNavbar title="编辑资料" theme="dark" />

		<view class="content">
			<view class="avatar-card">
				<view class="avatar-preview" :style="{ background: avatarInfo.bg }">
					<image v-if="avatarInfo.image" class="avatar-img" :src="avatarInfo.image" mode="aspectFill"></image>
					<text v-else class="avatar-emoji">{{ avatarInfo.emoji }}</text>
				</view>
				<view class="avatar-label">选择头像</view>
				<view class="avatar-options">
					<view class="avatar-option" v-for="item in avatars" :key="item.id"
						:class="{ 'is-active': formData.avatar === item.id }" :style="{ background: item.bg }"
						@click="formData.avatar = item.id">
						<text class="option-emoji">{{ item.emoji }}</text>
					</view>
				</view>
			</view>

			<view class="form-card">
				<AuthField label="昵称" v-model="formData.nickname" placeholder="2–12 个字"
					:error="errors.nickname" :maxlength="12" confirm-type="next" />

				<view class="bio-field">
					<view class="bio-label">个性签名</view>
					<textarea class="bio-input" v-model="formData.bio" placeholder="介绍一下自己（最多 60 字）"
						:maxlength="60" auto-height />
					<view class="bio-count">{{ bioLength }}/60</view>
					<view class="bio-error" v-if="errors.bio">{{ errors.bio }}</view>
				</view>

				<view class="submit-btn" :class="{ 'is-loading': submitting }" @click="handleSave">
					<text class="submit-text">{{ submitting ? '保存中…' : '保存' }}</text>
				</view>
			</view>

			<view class="note-card">
				<text class="note-icon">💡</text>
				<text class="note-text">昵称与签名会立即更新；http 模式下同步到本地后端，local 模式写入本机用户表。</text>
			</view>
		</view>
	</view>
</template>

<script>
	import { ROUTES } from '@/config/routes.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { redirect, back } from '@/utils/router.js'
	import { AVATARS, resolveAvatar } from '@/utils/avatar.js'
	import { isNickname, isBio } from '@/utils/validate.js'
	import { toast, toastError } from '@/utils/toast.js'

	export default {
		setup() {
			return {
				userStore: useUserStore(),
				settingsStore: useSettingsStore()
			}
		},
		data() {
			return {
				avatars: AVATARS,
				formData: {
					nickname: '',
					bio: '',
					avatar: 'preset:dolphin'
				},
				submitting: false,
				errors: {},
				// 保存成功后的自动返回定时器；页面销毁时必须清掉，避免回退到别的页面后再次 back()
				backTimer: null
			}
		},
		computed: {
			avatarInfo() {
				return resolveAvatar(this.formData.avatar)
			},
			bioLength() {
				return Array.from(this.formData.bio || '').length
			}
		},
		watch: {
			formData: {
				deep: true,
				handler() {
					if (Object.keys(this.errors).length) this.errors = {}
				}
			}
		},
		onLoad() {
			const user = this.userStore.userInfo
			if (!this.userStore.isLogin || !user) {
				redirect(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(ROUTES.PROFILE))
				return
			}
			this.formData.nickname = user.nickname || ''
			this.formData.bio = user.bio || ''
			this.formData.avatar = user.avatar || 'preset:dolphin'
		},
		onShow() {
			this.settingsStore.applyToDom()
		},
		onUnload() {
			if (this.backTimer) {
				clearTimeout(this.backTimer)
				this.backTimer = null
			}
		},
		methods: {
			validate() {
				const errors = {}
				if (!isNickname(this.formData.nickname)) {
					errors.nickname = '昵称为 2–12 个字'
				}
				if (!isBio(this.formData.bio)) {
					errors.bio = '签名最多 60 个字'
				}
				this.errors = errors
				return Object.keys(errors).length === 0
			},
			async handleSave() {
				if (this.submitting) return
				if (!this.validate()) {
					toastError(Object.values(this.errors)[0])
					return
				}

				this.submitting = true
				try {
					await this.userStore.updateProfile({
						nickname: this.formData.nickname.trim(),
						bio: this.formData.bio,
						avatar: this.formData.avatar
					})
					toast('已保存', 'success')
					this.backTimer = setTimeout(() => {
						this.backTimer = null
						back()
					}, 500)
				} catch (e) {
					this.submitting = false
					toastError((e && e.message) || '保存失败，请重试')
				}
			}
		}
	}
</script>

<style scoped>
	.edit-page {
		min-height: 100vh;
		background: transparent;
		background-color: transparent;
	}

	.content {
		padding: 28rpx 32rpx 60rpx;
	}

	.avatar-card {
		padding: 30rpx 28rpx 26rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 28rpx;
		box-shadow: var(--cxk-surface-shadow, 0 8rpx 24rpx rgba(20, 48, 74, 0.05));
	}

	.avatar-preview {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 150rpx;
		height: 150rpx;
		margin: 0 auto;
		overflow: hidden;
		border: 4rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 50%;
	}

	.avatar-img {
		width: 100%;
		height: 100%;
	}

	.avatar-emoji {
		font-size: 72rpx;
	}

	.avatar-label {
		margin: 22rpx 0 16rpx;
		text-align: center;
		font-size: 24rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.avatar-options {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
	}

	.avatar-option {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 82rpx;
		height: 82rpx;
		margin: 8rpx 10rpx;
		border: 3rpx solid transparent;
		border-radius: 24rpx;
	}

	.avatar-option.is-active {
		border-color: var(--cxk-accent, #0e7490);
		box-shadow: 0 4rpx 12rpx rgba(14, 140, 158, 0.25);
	}

	.option-emoji {
		font-size: 40rpx;
	}

	.form-card {
		margin-top: 24rpx;
		padding: 30rpx 28rpx 26rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 28rpx;
		box-shadow: var(--cxk-surface-shadow, 0 8rpx 24rpx rgba(20, 48, 74, 0.05));
	}

	.bio-field {
		margin-top: 10rpx;
	}

	.bio-label {
		margin-bottom: 12rpx;
		font-size: 26rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.bio-input {
		width: 100%;
		min-height: 160rpx;
		padding: 20rpx 22rpx;
		box-sizing: border-box;
		font-size: 28rpx;
		line-height: 1.6;
		color: var(--cxk-text-main, #0f2942);
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 2rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 16rpx;
	}

	.bio-count {
		margin-top: 8rpx;
		text-align: right;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.bio-error {
		margin-top: 4rpx;
		font-size: 22rpx;
		color: #D9534F;
	}

	.submit-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 92rpx;
		margin-top: 28rpx;
		border-radius: 46rpx;
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
		box-shadow: 0 12rpx 28rpx rgba(14, 140, 158, 0.28);
	}

	.submit-btn.is-loading {
		opacity: 0.7;
	}

	.submit-text {
		font-size: 30rpx;
		font-weight: 600;
		letter-spacing: 4rpx;
		color: #FFFFFF;
	}

	.note-card {
		display: flex;
		align-items: center;
		margin-top: 24rpx;
		padding: 20rpx 24rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 20rpx;
	}

	.note-icon {
		margin-right: 12rpx;
		font-size: 26rpx;
	}

	.note-text {
		flex: 1;
		font-size: 22rpx;
		line-height: 1.6;
		color: var(--cxk-text-sub, #3b5978);
	}
</style>
