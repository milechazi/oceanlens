<template>
	<view class="history-container">
		<!-- 双 Tab：识别历史 / 我的收藏 -->
		<view class="tab-bar">
			<view class="tab-item" :class="{ active: activeTab === 'history' }" @click="switchTab('history')">
				<text class="tab-text">识别历史</text>
				<text class="tab-count" v-if="historyList.length">{{ historyList.length }}</text>
			</view>
			<view class="tab-item" :class="{ active: activeTab === 'favorites' }" @click="switchTab('favorites')">
				<text class="tab-text">我的收藏</text>
				<text class="tab-count" v-if="favoriteList.length">{{ favoriteList.length }}</text>
			</view>
		</view>

		<view class="tab-content">
			<!-- ==================== 识别历史 ==================== -->
			<view v-if="activeTab === 'history'">
				<view class="toolbar">
					<text class="sync-badge" :class="'sync-' + syncState">{{ syncText }}</text>
					<view class="clear-btn" v-if="historyList.length" @click="clearAllHistory">清空</view>
				</view>

				<view v-if="historyError && historyList.length" class="error-banner">
					<text class="error-banner-text">⚠️ {{ historyError }}，已展示本机缓存</text>
					<text class="error-banner-retry" @click="() => retryHistory()">重试</text>
				</view>

				<view v-if="loading && !historyList.length" class="state-box">
					<text class="state-text">正在同步云端记录…</text>
				</view>

				<view v-else-if="historyError && !historyList.length" class="state-box">
					<text class="state-icon">⚠️</text>
					<text class="state-text">{{ historyError }}</text>
					<view class="state-btn" @click="() => retryHistory()">重新加载</view>
				</view>

				<view v-else-if="historyList.length === 0" class="state-box">
					<text class="state-icon">📭</text>
					<text class="state-text">{{ emptyHistoryText }}</text>
					<view class="state-btn" @click="goIdentify">去拍照识别</view>
				</view>

				<view v-else class="record-list">
					<view class="record-item" v-for="item in historyList" :key="'h-' + item.id">
						<image lazy-load v-if="getImageSrc(item)" class="record-img" :src="getImageSrc(item)" mode="aspectFill"
							@click="previewImage(item)" @error="onImageError(item)"></image>
						<view v-else class="record-img record-img--empty">
							<text class="empty-thumb">🖼️</text>
						</view>
						<view class="record-info">
							<view class="record-time">📅 {{ timeText(item) }}</view>
							<view class="record-result" v-if="item.resultName">
								✅ 识别结果：{{ item.resultName }}
								<text v-if="item.resultScore">（{{ item.resultScore }}%）</text>
							</view>
							<view class="record-status" v-else-if="!getImageSrc(item)">❌ 图片已失效</view>
							<view class="record-status pending" v-else>💾 未记录识别结果</view>
						</view>
						<view class="delete-btn" @click="deleteRecord(item)">删除</view>
					</view>
				</view>
			</view>

			<!-- ==================== 我的收藏 ==================== -->
			<view v-else>
				<view class="toolbar">
					<text class="sync-badge" :class="'sync-' + favoriteSyncState">{{ favoriteSyncText }}</text>
					<view class="clear-btn" v-if="favoriteList.length" @click="clearAllFavorites">清空</view>
				</view>

				<view v-if="isLoggedIn && favoriteError && favoriteList.length" class="error-banner">
					<text class="error-banner-text">⚠️ {{ favoriteError }}，已展示本机缓存</text>
					<text class="error-banner-retry" @click="() => retryFavorites()">重试</text>
				</view>

				<view v-if="!isLoggedIn" class="state-box">
					<text class="state-icon">🔒</text>
					<text class="state-text">登录后可以收藏喜欢的物种</text>
					<view class="state-btn" @click="goLogin">去登录</view>
				</view>

				<view v-else-if="loadingFavorites && !favoriteList.length" class="state-box">
					<text class="state-text">收藏加载中…</text>
				</view>

				<view v-else-if="favoriteError && !favoriteList.length" class="state-box">
					<text class="state-icon">⚠️</text>
					<text class="state-text">{{ favoriteError }}</text>
					<view class="state-btn" @click="() => retryFavorites()">重新加载</view>
				</view>

				<view v-else-if="favoriteList.length === 0" class="state-box">
					<text class="state-icon">⭐</text>
					<text class="state-text">还没有收藏任何物种</text>
					<view class="state-btn" @click="goList">去物种百科看看</view>
				</view>

				<view v-else class="record-list">
					<view class="record-item" v-for="item in favoriteList" :key="'f-' + item.id" @click="goDetail(item)">
						<image class="record-img" :src="item.image" mode="aspectFill" lazy-load></image>
						<view class="record-info">
							<view class="record-name">{{ item.name }}</view>
							<view class="record-cat">{{ item.category }}</view>
							<view class="record-time">❤ 收藏于 {{ timeText(item) }}</view>
						</view>
						<view class="delete-btn" @click.stop="removeFavorite(item)">取消</view>
					</view>
				</view>
			</view>
		</view>

		<view class="student-id">学号：{{ studentId }}</view>
	</view>
</template>

<script>
	import { AUTH_MODE } from '@/config/app.js'
	import { APP_INFO } from '@/config/app.js'
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import {
		readLocalHistory,
		writeLocalHistory,
		fetchServerHistory,
		removeHistoryItem,
		clearHistory
	} from '@/utils/recognitions.js'
	import {
		listFavoriteItems,
		toggleFavorite,
		clearFavorites,
		refreshFavoritesFromServer
	} from '@/utils/favorites.js'
	import { fetchSpeciesByIds, pickSpeciesByIds } from '@/api/species.js'
	import { formatRelative } from '@/utils/time.js'
	import { toast } from '@/utils/toast.js'
	import { logWarn } from '@/utils/logger.js'

	export default {
		setup() {
			return {
				userStore: useUserStore(),
				settingsStore: useSettingsStore()
			}
		},
		data() {
			return {
				studentId: APP_INFO.studentId,
				activeTab: 'history', // history | favorites
				historyList: [],
				favoriteList: [],
				loading: false,
				loadingFavorites: false,
				historyError: '',
				favoriteError: '',
				syncState: 'local', // local | cloud | fallback | guest
				favoriteSyncState: 'local',
				serverMode: false
			}
		},
		computed: {
			isLoggedIn() {
				return this.userStore.isLogin
			},
			uid() {
				return this.userStore.isLogin && this.userStore.userInfo ? this.userStore.userInfo.id : ''
			},
			syncText() {
				const map = {
					local: '仅本机',
					cloud: '云端同步',
					fallback: '云端不可用',
					guest: '未登录 · 仅本机'
				}
				return map[this.syncState] || '仅本机'
			},
			favoriteSyncText() {
				const map = {
					local: '仅本机',
					cloud: '云端同步',
					fallback: '云端不可用',
					guest: '未登录'
				}
				return map[this.favoriteSyncState] || '仅本机'
			},
			emptyHistoryText() {
				if (AUTH_MODE === 'http' && !this.isLoggedIn) {
					return '暂无本机记录，登录后可同步云端历史'
				}
				return '暂无历史记录，去拍一张吧！'
			}
		},
		created() {
			// 识别历史与我的收藏并行加载，使用两把独立非响应式 seq 锁避免互相取消
			this._reqSeq = 0
			this._favReqSeq = 0
		},
		onLoad(options) {
			const query = options || {}
			let tab = ''
			try {
				tab = query.tab ? decodeURIComponent(query.tab) : ''
			} catch (e) {
				tab = query.tab || ''
			}
			// 支持从个人中心"我的收藏"直接进收藏 Tab
			if (tab === 'favorites') this.activeTab = 'favorites'
		},
		onShow() {
			this.settingsStore.applyToDom()
			this.loadAll()
		},
		onUnload() {
			this._reqSeq++
			this._favReqSeq++
		},
		methods: {
			switchTab(name) {
				if (this.activeTab === name) return
				this.activeTab = name
				// 切过去再刷一次，保证另一端刚删的数据不会留在页面上
				if (name === 'favorites') this.loadFavorites()
				else this.loadHistory()
			},
			async loadAll() {
				await Promise.all([this.loadHistory(), this.loadFavorites()])
			},
			async loadHistory() {
				const current = ++this._reqSeq
				const httpMode = AUTH_MODE === 'http'
				this.historyError = ''

				if (httpMode && this.isLoggedIn) {
					this.loading = true
					try {
						const list = await fetchServerHistory(20)
						if (current !== this._reqSeq) return
						this.historyList = list
						this.syncState = 'cloud'
						this.serverMode = true
					} catch (e) {
						if (current !== this._reqSeq) return
						logWarn('[history] 云端加载失败，回退本机', e)
						// 先落回本地模式，normalizeHistory 才知道该不该回写缓存
						this.serverMode = false
						this.historyList = this.normalizeHistory(readLocalHistory(this.uid))
						this.syncState = 'fallback'
						this.historyError = (e && e.message) || '云端识别历史同步失败'
					} finally {
						if (current === this._reqSeq) this.loading = false
					}
					return
				}

				this.loading = false
				this.serverMode = false
				this.historyList = this.normalizeHistory(readLocalHistory(this.uid))
				this.syncState = httpMode ? 'guest' : 'local'
			},
			/** 加载收藏：http 模式先以服务端覆盖本地缓存，再补全物种信息 */
			async loadFavorites() {
				const current = ++this._favReqSeq
				this.favoriteError = ''
				if (!this.isLoggedIn) {
					this.favoriteList = []
					this.favoriteSyncState = 'guest'
					this.loadingFavorites = false
					return
				}
				this.loadingFavorites = true
				try {
					if (AUTH_MODE === 'http') {
						try {
							await refreshFavoritesFromServer(this.uid)
							if (current !== this._favReqSeq) return
							this.favoriteSyncState = 'cloud'
						} catch (e) {
							if (current !== this._favReqSeq) return
							logWarn('[history] 收藏同步失败，用本地缓存', e)
							this.favoriteSyncState = 'fallback'
							this.favoriteError = (e && e.message) || '云端收藏同步失败'
						}
					} else {
						this.favoriteSyncState = 'local'
					}
					const built = await this.buildFavoriteList(this.uid)
					if (current !== this._favReqSeq) return
					this.favoriteList = built
				} catch (e) {
					if (current !== this._favReqSeq) return
					this.favoriteError = (e && e.message) || '收藏加载失败，请重试'
				} finally {
					if (current === this._favReqSeq) this.loadingFavorites = false
				}
			},
			retryHistory() {
				this.loadHistory()
			},
			retryFavorites() {
				this.loadFavorites()
			},
			/**
			 * 收藏列表。
			 * 收藏只存 id，物种卡片必须走接口拿：fetchSpeciesByIds 会请求 /api/species?ids=...，
			 * 覆盖 1–150 全部物种并经过 normalizeSpecies 处理图片地址。
			 * 早期版本用同步的 pickSpeciesByIds（只认本地 mock 的 25 种），
			 * 造成 26–150 号收藏整条丢失、2–25 号按 id 串成别的物种——这里一并修掉。
			 */
			async buildFavoriteList(uid) {
				const entries = listFavoriteItems(uid)
				if (!entries.length) return []
				let species = []
				try {
					species = await fetchSpeciesByIds(entries.map((entry) => entry.id))
				} catch (e) {
					species = []
				}
				// 接口不可用时退回本地兜底，至少还能看到老 25 种
				if (!Array.isArray(species) || !species.length) {
					species = pickSpeciesByIds(entries.map((entry) => entry.id))
				}
				const byId = {}
				entries.forEach((entry) => {
					byId[entry.id] = entry.createdAt
				})
				return species
					.map((item) => Object.assign({}, item, { createdAt: byId[String(item.id)] || 0 }))
					.sort((a, b) => b.createdAt - a.createdAt)
			},
			/** 存量迁移：抹掉历史遗留的 blob: 死链（这类地址刷新后必然失效） */
			normalizeHistory(raw) {
				if (!Array.isArray(raw)) return []
				if (this.serverMode) return raw
				let changed = false
				const list = raw.map((item) => {
					const src = (item && item.imagePath) || ''
					if (src.indexOf('blob:') === 0) {
						changed = true
						return Object.assign({}, item, { imagePath: '' })
					}
					return item
				})
				if (changed) writeLocalHistory(this.uid, list)
				return list
			},
			timeText(item) {
				return formatRelative(item ? item.createdAt : '')
			},
			// 图片源回退链：缩略图 -> 原图 base64 -> 非 blob 的本地路径
			getImageSrc(item) {
				if (!item) return ''
				if (item.thumb) return item.thumb
				if (item.base64Data) return item.base64Data
				const src = item.imagePath || ''
				return src.indexOf('blob:') === 0 ? '' : src
			},
			// 图片加载失败时清掉失效源；本机记录回写，云端记录只改内存
			onImageError(item) {
				if (!item) return
				if (item.thumb) item.thumb = ''
				else if (item.base64Data) item.base64Data = ''
				else item.imagePath = ''
				if (!item.serverId) writeLocalHistory(this.uid, this.historyList)
			},
			previewImage(item) {
				const urls = this.historyList.map((x) => this.getImageSrc(x)).filter(Boolean)
				if (urls.length === 0) {
					uni.showToast({ title: '图片已失效，无法预览', icon: 'none' })
					return
				}
				uni.previewImage({ current: this.getImageSrc(item) || urls[0], urls: urls })
			},
			deleteRecord(item) {
				uni.showModal({
					title: '删除记录',
					content: '确定要删除这条识别记录吗？',
					confirmText: '删除',
					success: async (res) => {
						if (!res.confirm) return
						try {
							await removeHistoryItem(this.uid, item)
							await this.loadHistory()
							toast('已删除', 'success')
						} catch (e) {
							toast((e && e.message) || '删除失败')
						}
					}
				})
			},
			clearAllHistory() {
				uni.showModal({
					title: '清空历史',
					content: this.serverMode
						? '将清空云端与本机全部识别历史，确定继续吗？'
						: '将删除本机全部识别历史，确定继续吗？',
					confirmText: '清空',
					success: async (res) => {
						if (!res.confirm) return
						try {
							await clearHistory(this.uid, this.serverMode)
							await this.loadHistory()
							toast('已清空', 'success')
						} catch (e) {
							toast((e && e.message) || '清空失败')
						}
					}
				})
			},
			removeFavorite(item) {
				uni.showModal({
					title: '取消收藏',
					content: '确定取消收藏「' + (item.name || '该物种') + '」吗？',
					confirmText: '取消收藏',
					success: async (res) => {
						if (!res.confirm) return
						const uid = this.uid
						toggleFavorite(uid, item.id, () => {
							// 服务端失败回滚本地后把该项补回收藏列表；正常成功时也顺带校准一次
							this.buildFavoriteList(uid).then((list) => {
								if (this.uid === uid) this.favoriteList = list
							}).catch(() => {})
						})
						this.favoriteList = await this.buildFavoriteList(uid)
						toast('已取消收藏')
					}
				})
			},
			clearAllFavorites() {
				uni.showModal({
					title: '清空收藏',
					content: AUTH_MODE === 'http'
						? '将从服务端与本机清空全部收藏，确定继续吗？'
						: '将清空本机全部收藏，确定继续吗？',
					confirmText: '清空',
					success: async (res) => {
						if (!res.confirm) return
						try {
							await clearFavorites(this.uid)
							this.favoriteList = []
							toast('已清空', 'success')
						} catch (e) {
							toast((e && e.message) || '清空失败')
						}
					}
				})
			},
			goIdentify() {
				go(ROUTES.IDENTIFY)
			},
			goList() {
				go(ROUTES.LIST)
			},
			goDetail(item) {
				go(ROUTES.DETAIL + '?id=' + item.id)
			},
			goLogin() {
				go(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(ROUTES.HISTORY))
			}
		}
	}
</script>

<style scoped>
	.history-container {
		min-height: 100vh;
		padding: 24rpx 30rpx 30rpx;
		background: transparent;
		background-color: transparent;
		box-sizing: border-box;
	}

	/* ==================== 双 Tab ==================== */
	.tab-bar {
		display: flex;
		padding: 8rpx;
		margin-bottom: 24rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 44rpx;
		box-shadow: var(--cxk-surface-shadow, 0 4rpx 14rpx rgba(20, 48, 74, 0.05));
	}

	.tab-item {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		height: 72rpx;
		border-radius: 36rpx;
	}

	.tab-item.active {
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
	}

	.tab-text {
		font-size: 27rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.tab-item.active .tab-text {
		color: var(--cxk-chip-active-text, #ffffff);
		font-weight: 600;
	}

	.tab-count {
		margin-left: 8rpx;
		padding: 0 10rpx;
		font-size: 20rpx;
		line-height: 30rpx;
		color: #FFFFFF;
		background-color: #E86A5E;
		border-radius: 15rpx;
	}

	.tab-content {
		min-height: 60vh;
	}

	.toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 20rpx;
	}

	.sync-badge {
		padding: 6rpx 14rpx;
		font-size: 20rpx;
		border-radius: 20rpx;
		color: var(--cxk-text-sub, #3b5978);
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.sync-cloud {
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
	}

	.sync-fallback {
		color: #B26A00;
		background-color: #FFF3E0;
	}

	[data-texture="abyss"] .sync-fallback {
		color: #fcd34d;
		background-color: rgba(245, 158, 11, 0.16);
		border-color: rgba(245, 158, 11, 0.35);
	}

	.sync-guest {
		color: var(--cxk-text-muted, #647d96);
		background-color: var(--cxk-surface-sub, #f0f8fb);
	}

	.clear-btn {
		padding: 8rpx 24rpx;
		font-size: 24rpx;
		color: #E86A5E;
		border: 2rpx solid rgba(232, 106, 94, 0.4);
		border-radius: 30rpx;
	}

	.error-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16rpx;
		margin-bottom: 20rpx;
		padding: 14rpx 20rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.error-banner-text {
		flex: 1;
		min-width: 0;
		font-size: 22rpx;
		line-height: 1.5;
		color: var(--cxk-text-sub, #3b5978);
	}

	.error-banner-retry {
		flex-shrink: 0;
		padding: 6rpx 18rpx;
		border-radius: 999rpx;
		font-size: 22rpx;
		font-weight: 600;
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
	}

	/* ==================== 空态 / 加载态 ==================== */
	.state-box {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 120rpx 40rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 28rpx;
		box-shadow: var(--cxk-surface-shadow, 0 8rpx 24rpx rgba(20, 48, 74, 0.06));
	}

	.state-icon {
		margin-bottom: 20rpx;
		font-size: 84rpx;
	}

	.state-text {
		font-size: 28rpx;
		color: var(--cxk-text-sub, #3b5978);
		text-align: center;
	}

	.state-btn {
		margin-top: 32rpx;
		padding: 18rpx 48rpx;
		font-size: 26rpx;
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-radius: 40rpx;
	}

	/* ==================== 列表 ==================== */
	.record-list {
		display: flex;
		flex-direction: column;
		gap: 20rpx;
	}

	.record-item {
		display: flex;
		align-items: center;
		padding: 20rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 16rpx;
		box-shadow: var(--cxk-surface-shadow, 0 4rpx 12rpx rgba(0, 0, 0, 0.03));
	}

	.record-img {
		width: 120rpx;
		height: 120rpx;
		margin-right: 20rpx;
		border-radius: 12rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.record-img--empty {
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.empty-thumb {
		font-size: 44rpx;
		opacity: 0.6;
	}

	.record-info {
		flex: 1;
		min-width: 0;
	}

	.record-name {
		font-size: 30rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.record-cat {
		margin-top: 4rpx;
		font-size: 22rpx;
		color: var(--cxk-accent, #0e7490);
	}

	.record-time {
		margin-top: 6rpx;
		font-size: 24rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.record-result {
		margin-top: 6rpx;
		font-size: 22rpx;
		line-height: 1.5;
		color: #1A7F37;
	}

	.record-status {
		margin-top: 6rpx;
		font-size: 22rpx;
		color: #28A745;
	}

	.record-status.pending {
		color: #C79200;
	}

	[data-texture="abyss"] .record-result,
	[data-texture="abyss"] .record-status {
		color: #6ee7b7;
	}

	[data-texture="abyss"] .record-status.pending {
		color: #fcd34d;
	}

	.delete-btn {
		flex-shrink: 0;
		padding: 10rpx 20rpx;
		font-size: 24rpx;
		color: #FF4D4F;
		border: 1rpx solid #FF4D4F;
		border-radius: 30rpx;
	}

	[data-texture="abyss"] .delete-btn {
		color: #fca5a5;
		border-color: rgba(248, 113, 113, 0.55);
		background-color: rgba(127, 29, 29, 0.24);
	}

	.student-id {
		margin-top: 60rpx;
		padding-bottom: 40rpx;
		text-align: center;
		font-size: 26rpx;
		color: var(--cxk-text-muted, #647d96);
	}
</style>
