<template>
	<view class="profile-page">
		<view class="hero" :class="'theme-' + activeTexture">
			<!-- B站式海洋主题顶栏皮肤层（配渐变遮罩兜底，图未加载时也美观） -->
			<image class="hero-skin-img" :src="'/static/theme/header-' + activeTexture + '.jpg'" mode="aspectFill" />
			<view class="hero-skin-mask" :class="'is-' + activeTexture"></view>

			<view class="hero-content">
				<view class="hero-nav" :style="{ paddingTop: statusBarHeight + 'px' }">
					<view class="nav-side"></view>
					<view class="nav-title">个人中心</view>
					<view class="nav-side"></view>
				</view>

				<view class="identity" :class="{ editable: isLoggedIn }" @click="goEdit">
					<view class="avatar" :style="isLoggedIn ? { background: avatarInfo.bg } : {}">
						<image v-if="isLoggedIn && avatarInfo.image" class="avatar-img" :src="avatarInfo.image"
							mode="aspectFill"></image>
						<text v-else class="avatar-emoji">{{ isLoggedIn ? avatarInfo.emoji : '👤' }}</text>
					</view>
					<view class="identity-main">
						<view class="identity-name">{{ isLoggedIn ? displayName : '未登录' }}</view>
						<view class="identity-sub">
							{{ identitySub }}
						</view>
						<view class="edit-hint" v-if="isLoggedIn">编辑资料 ›</view>
					</view>
				</view>

				<view class="guest-actions" v-if="!isLoggedIn">
					<view class="guest-btn ghost" @click="goLogin">登 录</view>
					<view class="guest-btn primary" @click="goRegister">注 册</view>
				</view>
			</view>
		</view>

		<view class="body">
			<view class="stats-card">
				<view class="stat">
					<text class="stat-num">{{ recognizeCount }}</text>
					<text class="stat-label">识别记录</text>
				</view>
				<view class="stat-line"></view>
				<view class="stat">
					<text class="stat-num">{{ favoriteCount }}</text>
					<text class="stat-label">收藏物种</text>
				</view>
				<view class="stat-line"></view>
				<view class="stat">
					<text class="stat-num">{{ joinDaysText }}</text>
					<text class="stat-label">使用天数</text>
				</view>
			</view>

			<view class="menu-card">
				<view class="menu-row" @click="goHistory">
					<view class="menu-icon icon-time">🕒</view>
					<text class="menu-label">我的识别记录</text>
					<text class="menu-value" v-if="recognizeCount">{{ recognizeCount }} 条</text>
					<text class="menu-arrow">›</text>
				</view>

				<view class="menu-row" @click="goFavorites">
					<view class="menu-icon icon-star">⭐</view>
					<text class="menu-label">我的收藏</text>
					<text class="menu-value" v-if="isLoggedIn && favoriteCount">{{ favoriteCount }} 个</text>
					<text class="lock" v-if="!isLoggedIn">🔒</text>
					<text class="menu-arrow" v-else>›</text>
				</view>

				<view class="menu-row" @click="goCheckinMine">
					<view class="menu-icon icon-checkin">📍</view>
					<text class="menu-label">我的海岸打卡足迹</text>
					<text class="menu-arrow">›</text>
				</view>

				<view class="menu-row" @click="goChat">
					<view class="menu-icon icon-chat">💬</view>
					<text class="menu-label">AI 问答</text>
					<text class="menu-arrow">›</text>
				</view>

				<view class="menu-row" @click="openAccount">
					<view class="menu-icon icon-shield">🔐</view>
					<text class="menu-label">账号信息</text>
					<text class="lock" v-if="!isLoggedIn">🔒</text>
					<text class="menu-arrow" v-else>›</text>
				</view>

				<view class="menu-row" @click="handleClearCache">
					<view class="menu-icon icon-broom">🧹</view>
					<text class="menu-label">清除缓存</text>
					<text class="menu-arrow">›</text>
				</view>

				<view class="menu-row" @click="goFeedback">
					<view class="menu-icon icon-feedback">📮</view>
					<text class="menu-label">意见反馈</text>
					<text class="menu-arrow">›</text>
				</view>

				<view class="menu-row" @click="goPrivacy">
					<view class="menu-icon icon-privacy">📜</view>
					<text class="menu-label">隐私政策</text>
					<text class="menu-arrow">›</text>
				</view>

				<view class="menu-row" @click="goAbout">
					<view class="menu-icon icon-info">ℹ️</view>
					<text class="menu-label">关于我们</text>
					<text class="menu-arrow">›</text>
				</view>
			</view>

			<!-- 全局显示与深海波纹纹理设置 -->
			<view class="display-settings-card">
				<view class="setting-block">
					<view class="setting-title-row">
						<text class="setting-title-icon">🖋️</text>
						<text class="setting-title">排印字体风格</text>
						<text class="setting-active-val">{{ currentFontStyleLabel }}</text>
					</view>
					<view class="setting-pills">
						<view class="setting-pill" v-for="fs in fontStyleOptions" :key="fs.id"
							:class="{ 'is-active': activeFontStyle === fs.id }"
							@click="changeFontStyle(fs.id)">
							{{ fs.label }}
						</view>
					</view>
					<view class="font-preview-box">
						<view class="font-preview-display">观海识物 · 潮间带至深海博物志</view>
						<view class="font-preview-meta">
							<text class="font-preview-latin">Tursiops truncatus</text>
							<text class="font-preview-num">24.9570°N · 15℃</text>
						</view>
					</view>
				</view>

				<view class="setting-divider"></view>

				<view class="setting-block">
					<view class="setting-title-row">
						<text class="setting-title-icon">🔤</text>
						<text class="setting-title">全局字号调节</text>
						<text class="setting-active-val">{{ currentFontLabel }}</text>
					</view>
					<view class="setting-pills">
						<view class="setting-pill" v-for="f in fontOptions" :key="f.id"
							:class="{ 'is-active': activeFontSize === f.id }"
							@click="changeFontSize(f.id)">
							{{ f.label }}
						</view>
					</view>
				</view>

				<view class="setting-divider"></view>

				<view class="setting-block">
					<view class="setting-title-row">
						<text class="setting-title-icon">🎨</text>
						<text class="setting-title">深海波纹纹理</text>
						<text class="setting-active-val">{{ currentTextureLabel }}</text>
					</view>
					<view class="setting-pills">
						<view class="setting-pill" v-for="t in textureOptions" :key="t.id"
							:class="{ 'is-active': activeTexture === t.id }"
							@click="changeTexture(t.id)">
							{{ t.label }}
						</view>
					</view>
				</view>

				<view class="setting-divider"></view>

				<view class="setting-block">
					<view class="setting-title-row">
						<text class="setting-title-icon">🎚️</text>
						<text class="setting-title">交互反馈</text>
						<text class="setting-active-val">轻量克制</text>
					</view>
					<view class="feedback-row">
						<view class="feedback-copy">
							<text class="feedback-label">🔊 交互轻音效</text>
							<text class="feedback-hint">水波、水滴与声纳轻音，仅在关键瞬间响起</text>
						</view>
						<switch class="feedback-switch" :checked="settingsStore.soundEnabled" :color="switchColor"
							@change="onSoundSwitchChange" />
					</view>
					<view class="feedback-row">
						<view class="feedback-copy">
							<text class="feedback-label">📳 触感微震动</text>
							<text class="feedback-hint">配合收藏、打卡与错误拦截提供轻震</text>
						</view>
						<switch class="feedback-switch" :checked="settingsStore.hapticEnabled" :color="switchColor"
							@change="onHapticSwitchChange" />
					</view>
				</view>
			</view>

			<view class="note-card">
				<text class="note-icon">💡</text>
				<text class="note-text">{{ authMode === 'http' ? '账号与收藏已同步到本地后端，换浏览器登录可恢复' : '账号与识别记录只保存在本机，换设备需要重新登录' }}</text>
			</view>

			<view class="logout-btn" v-if="isLoggedIn" @click="handleLogout">退出登录</view>

			<view class="page-foot">观海识物 · 潮间带至深海 AI 生态图鉴 · v{{ version }}</view>
		</view>

		<PrivacyPopup />
	</view>
</template>

<script>
	import { APP_INFO, AUTH_MODE } from '@/config/app.js'
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore, FONT_SIZES, FONT_STYLES, THEME_TEXTURES } from '@/stores/settings.js'
	import { KEYS, remove } from '@/utils/storage.js'
	import { countFavorites } from '@/utils/favorites.js'
	import { countLocalHistory } from '@/utils/recognitions.js'
	import { fetchStats } from '@/api/user.js'
	import { resolveAvatar } from '@/utils/avatar.js'
	import { requireLogin } from '@/utils/auth-guard.js'
	import { toast } from '@/utils/toast.js'
	import { logWarn } from '@/utils/logger.js'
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
				statusBarHeight: uni.getSystemInfoSync().statusBarHeight || 0,
				version: APP_INFO.version,
				authMode: AUTH_MODE,
				fontOptions: FONT_SIZES,
				fontStyleOptions: FONT_STYLES,
				textureOptions: THEME_TEXTURES,
				recognizeCount: 0,
				favoriteCount: 0,
				serverJoinDays: 0
			}
		},
		computed: {
			activeFontSize() {
				return this.settingsStore.fontSize
			},
			activeFontStyle() {
				return this.settingsStore.fontStyle
			},
			activeTexture() {
				return this.settingsStore.themeTexture
			},
			currentFontLabel() {
				return this.settingsStore.fontSizeLabel
			},
			currentFontStyleLabel() {
				return this.settingsStore.fontStyleLabel
			},
			currentTextureLabel() {
				return this.settingsStore.themeTextureLabel
			},
			switchColor() {
				return this.settingsStore.themeTexture === 'abyss' ? '#38bdf8' : '#0e8c9e'
			},
			isLoggedIn() {
				return this.userStore.isLogin
			},
			displayName() {
				return this.userStore.displayName
			},
			identitySub() {
				if (!this.isLoggedIn) return '登录后可跨端同步物种收藏与识别足迹'
				const user = this.userStore.userInfo
				if (user && user.username) {
					return `@${user.username} · 第 ${this.joinDays} 天`
				}
				return `第 ${this.joinDays} 天`
			},
			joinDays() {
				if (this.serverJoinDays) return this.serverJoinDays
				const createdAt = this.userStore.userInfo && this.userStore.userInfo.createdAt
				if (!createdAt) return 1
				return Math.max(1, Math.ceil((Date.now() - createdAt) / 86400000))
			},
			joinDaysText() {
				return this.isLoggedIn ? this.joinDays + ' 天' : '—'
			},
			avatarInfo() {
				const user = this.userStore.userInfo
				return resolveAvatar(user ? user.avatar : '')
			}
		},
		onShow() {
			this.settingsStore.applyToDom()
			this.refreshStats()
		},
		methods: {
			changeFontSize(level) {
				this.settingsStore.setFontSize(level)
				const item = FONT_SIZES.find(f => f.id === level)
				toast('字号已切换为：' + (item ? item.label : level), 'none')
			},
			changeFontStyle(styleId) {
				this.settingsStore.setFontStyle(styleId)
				const item = FONT_STYLES.find(f => f.id === styleId)
				toast('字体已切换为：' + (item ? item.label : styleId), 'none')
			},
			changeTexture(texture) {
				const changed = texture !== this.activeTexture
				this.settingsStore.setThemeTexture(texture)
				const item = THEME_TEXTURES.find(t => t.id === texture)
				if (changed) playFeedback('ripple')
				toast('纹理已切换为：' + (item ? item.label : texture), 'none')
			},
			onSoundSwitchChange(event) {
				const enabled = !!(event && event.detail && event.detail.value)
				this.settingsStore.setSoundEnabled(enabled)
				toast(enabled ? '交互轻音效已开启' : '交互轻音效已关闭', 'none')
			},
			onHapticSwitchChange(event) {
				const enabled = !!(event && event.detail && event.detail.value)
				this.settingsStore.setHapticEnabled(enabled)
				toast(enabled ? '触感微震动已开启' : '触感微震动已关闭', 'none')
			},
			async refreshStats() {
				// 统计一律按当前用户取：登录看自己的，未登录看游客缓存
				const user = this.userStore.userInfo
				const uid = this.isLoggedIn && user ? user.id : ''
				// 每次刷新领一个代次：退出登录/切换账号后，旧用户的迟到统计不得写回当前页面
				const seq = (this._statsSeq || 0) + 1
				this._statsSeq = seq
				this.recognizeCount = countLocalHistory(uid)
				this.favoriteCount = countFavorites(uid)
				this.serverJoinDays = 0

				if (AUTH_MODE === 'http' && this.isLoggedIn) {
					try {
						const stats = await fetchStats()
						const currentUser = this.userStore.userInfo
						if (seq !== this._statsSeq || !this.isLoggedIn || !currentUser || String(currentUser.id) !== String(uid)) return
						this.favoriteCount = Number(stats.favoriteCount) || 0
						this.recognizeCount = Number(stats.recognizeCount) || 0
						this.serverJoinDays = Number(stats.joinDays) || 0
					} catch (e) {
						if (seq !== this._statsSeq) return
						// 后端不可用就保留本地统计，页面不崩
						logWarn('[profile] 读取服务端统计失败', e)
					}
				}
			},
			goLogin() {
				go(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(ROUTES.PROFILE))
			},
			goRegister() {
				go(ROUTES.REGISTER)
			},
			goHistory() {
				go(ROUTES.HISTORY)
			},
			/** 收藏并进历史页的第二个 tab，未登录时由该 tab 自己给登录引导 */
			goFavorites() {
				go(ROUTES.HISTORY + '?tab=favorites')
			},
			goCheckinMine() {
				go(ROUTES.CHECKIN_MINE)
			},
			goChat() {
				go(ROUTES.CHAT)
			},
			goEdit() {
				if (!this.isLoggedIn) {
					requireLogin(ROUTES.PROFILE)
					return
				}
				go(ROUTES.EDIT)
			},
			openAccount() {
				if (!requireLogin(ROUTES.PROFILE)) return
				go(ROUTES.SECURITY)
			},
			handleClearCache() {
				uni.showModal({
					title: '清除缓存',
					content: '将清除对话设置等临时缓存。\n登录状态、识别历史、收藏都不会受影响。',
					confirmText: '清除',
					success: (res) => {
						if (!res.confirm) return
						remove(KEYS.CHAT_CONFIG)
						toast('缓存已清除')
					}
				})
			},
			goFeedback() {
				go(ROUTES.FEEDBACK)
			},
			goPrivacy() {
				go(ROUTES.PRIVACY)
			},
			goAbout() {
				go(ROUTES.ABOUT)
			},
			openAbout() {
				go(ROUTES.ABOUT)
			},
			handleLogout() {
				// 两种模式清的东西不一样，文案要说清楚，避免用户以为数据没了
				const content = AUTH_MODE === 'http'
					? '账号、收藏与识别记录都保存在服务器，退出后会清除本机的登录态和本地缓存，下次登录可恢复。'
					: '本机就是数据存放处，退出只清除登录态，识别历史与收藏仍留在本机。'
				uni.showModal({
					title: '退出登录',
					content: content,
					confirmText: '退出',
					success: async (res) => {
						if (!res.confirm) return
						await this.userStore.logout()
						this.refreshStats()
						toast('已退出登录')
					}
				})
			}
		}
	}
</script>

<style scoped>
	.profile-page {
		min-height: 100vh;
		background: transparent;
		background-color: transparent;
	}

	.hero {
		position: relative;
		overflow: hidden;
		padding: 0 32rpx 110rpx;
		background: var(--cxk-hero-bg, linear-gradient(160deg, #0E8C9E 0%, #1A4B5C 72%));
		border-bottom-left-radius: 40rpx;
		border-bottom-right-radius: 40rpx;
	}

	.hero.theme-pearl {
		background: linear-gradient(160deg, #2D8BA0 0%, #195E72 78%);
	}

	.hero.theme-abyss {
		background: linear-gradient(160deg, #093048 0%, #051626 80%);
	}

	.hero-skin-img {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 100%;
		z-index: 0;
		pointer-events: none;
	}

	.hero-skin-mask {
		position: absolute;
		left: 0;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 1;
		background: linear-gradient(180deg, rgba(8, 50, 72, 0.42) 0%, rgba(10, 42, 60, 0.56) 65%, rgba(20, 62, 82, 0.72) 100%);
		pointer-events: none;
	}

	.hero-skin-mask.is-pearl {
		background: linear-gradient(180deg, rgba(16, 78, 96, 0.36) 0%, rgba(14, 65, 82, 0.52) 65%, rgba(18, 72, 90, 0.68) 100%);
	}

	.hero-skin-mask.is-abyss {
		background: linear-gradient(180deg, rgba(4, 18, 34, 0.48) 0%, rgba(5, 22, 36, 0.68) 65%, rgba(5, 22, 36, 0.88) 100%);
	}

	.hero-content {
		position: relative;
		z-index: 2;
	}

	.hero-nav {
		display: flex;
		align-items: center;
		height: 88rpx;
	}

	.nav-side {
		display: flex;
		align-items: center;
		width: 72rpx;
		min-height: 56rpx;
	}

	.nav-title {
		flex: 1;
		text-align: center;
		font-size: 34rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	.identity {
		display: flex;
		align-items: center;
		padding: 24rpx 8rpx 0;
	}

	.avatar {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 112rpx;
		height: 112rpx;
		border-radius: 50%;
		background-color: rgba(255, 255, 255, 0.16);
		border: 3rpx solid rgba(255, 255, 255, 0.45);
	}

	.avatar-emoji {
		font-size: 54rpx;
		line-height: 1;
	}

	.avatar-img {
		width: 100%;
		height: 100%;
	}

	.identity.editable {
		opacity: 1;
	}

	.edit-hint {
		margin-top: 8rpx;
		font-size: 20rpx;
		color: #A3DFEA;
	}

	.identity-main {
		flex: 1;
		min-width: 0;
		margin-left: 24rpx;
	}

	.identity-name {
		font-size: 38rpx;
		font-weight: 700;
		color: #FFFFFF;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.identity-sub {
		margin-top: 8rpx;
		font-size: 23rpx;
		color: #A3DFEA;
	}

	.guest-actions {
		display: flex;
		margin-top: 28rpx;
	}

	.guest-btn {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		height: 76rpx;
		font-size: 28rpx;
		font-weight: 600;
		border-radius: 38rpx;
	}

	.guest-btn.ghost {
		margin-right: 20rpx;
		color: #FFFFFF;
		background-color: rgba(255, 255, 255, 0.16);
		border: 2rpx solid rgba(255, 255, 255, 0.35);
	}

	.guest-btn.primary {
		color: #0E8C9E;
		background-color: #FFFFFF;
	}

	.body {
		padding: 0 32rpx 60rpx;
	}

	.stats-card {
		position: relative;
		z-index: 2;
		display: flex;
		align-items: center;
		margin-top: -64rpx;
		padding: 34rpx 0;
		background: var(--cxk-surface-elevated, #ffffff);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 28rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.stat {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
	}

	.stat-num {
		font-size: 40rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.stat-label {
		margin-top: 6rpx;
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.stat-line {
		width: 2rpx;
		height: 56rpx;
		background-color: var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.menu-card {
		margin-top: 28rpx;
		padding: 0 28rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 28rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.menu-row {
		display: flex;
		align-items: center;
		height: 112rpx;
		border-bottom: 2rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.menu-row:last-child {
		border-bottom: none;
	}

	.menu-icon {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 56rpx;
		height: 56rpx;
		font-size: 28rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
	}

	.icon-time {
		background-color: #EAF6F8;
	}

	.icon-star {
		background-color: #FFF6E6;
	}

	.icon-checkin {
		background-color: #E7F7F3;
	}

	.icon-chat {
		background-color: #EDF3FF;
	}

	.icon-shield {
		background-color: #F1EEFF;
	}

	.icon-broom {
		background-color: #EFF7EF;
	}

	.icon-feedback {
		background-color: #E8F6FA;
	}

	.icon-privacy {
		background-color: #EEF5FF;
	}

	.icon-info {
		background-color: #F3F5F7;
	}

	[data-texture="abyss"] .menu-icon {
		background-color: var(--cxk-accent-soft, rgba(56, 189, 248, 0.16));
		border: 1rpx solid var(--cxk-surface-border, rgba(56, 189, 248, 0.22));
	}

	.menu-label {
		flex: 1;
		margin-left: 20rpx;
		font-size: 28rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.menu-value {
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
		margin-right: 8rpx;
	}

	.menu-arrow {
		font-size: 34rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.lock {
		font-size: 24rpx;
		opacity: 0.72;
	}

	.note-card {
		display: flex;
		align-items: center;
		margin-top: 24rpx;
		padding: 22rpx 26rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 20rpx;
	}

	.note-icon {
		font-size: 26rpx;
		margin-right: 12rpx;
	}

	.note-text {
		flex: 1;
		font-size: 22rpx;
		line-height: 1.6;
		color: var(--cxk-text-sub, #3b5978);
	}

	.logout-btn {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 92rpx;
		margin-top: 28rpx;
		font-size: 28rpx;
		font-weight: 600;
		color: #E86A5E;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 24rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.page-foot {
		margin-top: 32rpx;
		text-align: center;
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.display-settings-card {
		margin-top: 28rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 28rpx;
		padding: 24rpx 28rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.setting-block {
		padding: 6rpx 0;
	}

	.setting-title-row {
		display: flex;
		align-items: center;
		margin-bottom: 16rpx;
	}

	.setting-title-icon {
		font-size: 28rpx;
		margin-right: 10rpx;
	}

	.setting-title {
		font-size: 27rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.setting-active-val {
		margin-left: auto;
		font-size: 21rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		padding: 2rpx 14rpx;
		border-radius: 8rpx;
	}

	.setting-pills {
		display: flex;
		gap: 12rpx;
	}

	.setting-pill {
		flex: 1;
		padding: 14rpx 0;
		text-align: center;
		font-size: 22rpx;
		font-weight: 500;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border-radius: 14rpx;
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		transition: background-color 260ms ease, color 260ms ease, border-color 260ms ease, box-shadow 260ms ease, transform 110ms ease;
	}

	.setting-pill:active {
		transform: scale(0.98);
	}

	.setting-pill.is-active {
		color: var(--cxk-chip-active-text, #ffffff);
		font-weight: 700;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
		box-shadow: 0 4rpx 14rpx rgba(14, 140, 158, 0.28);
	}

	.font-preview-box {
		margin-top: 14rpx;
		padding: 18rpx 22rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border-radius: 16rpx;
		border: 1rpx dashed var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.font-preview-display {
		font-family: var(--cxk-font-display);
		font-size: 30rpx;
		font-weight: 700;
		line-height: 1.45;
		letter-spacing: 1rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.font-preview-meta {
		margin-top: 8rpx;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12rpx;
	}

	.font-preview-latin {
		font-family: var(--cxk-font-latin);
		font-style: italic;
		font-size: 24rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.font-preview-num {
		font-family: var(--cxk-font-num);
		font-variant-numeric: tabular-nums;
		font-size: 22rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
	}

	.font-preview-text {
		display: block;
		font-size: 26rpx;
		line-height: 1.55;
		color: var(--cxk-text-main, #0f2942);
	}

	.setting-divider {
		height: 1rpx;
		background-color: var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		margin: 18rpx 0;
	}

	.feedback-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 20rpx;
		padding: 14rpx 0;
	}

	.feedback-row + .feedback-row {
		border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.feedback-copy {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 6rpx;
	}

	.feedback-label {
		font-size: 25rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.feedback-hint {
		font-size: 20rpx;
		line-height: 1.45;
		color: var(--cxk-text-muted, #647d96);
	}

	.feedback-switch {
		flex-shrink: 0;
	}

</style>
