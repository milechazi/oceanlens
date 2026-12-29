<template>
	<view class="mine-page">
		<CxkNavbar title="我的海岸打卡足迹">
			<template #right>
				<view class="nav-go-btn" @click="goSpots">去打卡</view>
			</template>
		</CxkNavbar>

		<view class="summary-wrap">
			<view class="summary-card">
				<view class="summary-left">
					<view class="summary-label">累计海岸实地打卡</view>
					<view class="summary-num-row">
						<text class="summary-num">{{ total }}</text>
						<text class="summary-unit">次</text>
					</view>
					<view class="summary-hint">每次打卡均由服务端按 Haversine 公式实算距离并保存当下围栏快照</view>
				</view>
				<view class="summary-btn" @click="goSpots">探索观察点 ›</view>
			</view>
		</view>

		<view class="list-wrap">
			<SkeletonList v-if="loading && !list.length" :count="4" variant="card"></SkeletonList>

			<EmptyState
				v-else-if="errorText && !list.length"
				title="打卡足迹加载失败"
				:description="errorText"
				action-text="重新加载"
				@action="() => retryLoad()"
			></EmptyState>

			<view v-else-if="list.length" class="checkin-list">
				<view class="checkin-card" v-for="item in list" :key="item.id" @click="goSpotDetail(item.spotId)">
					<view class="card-head">
						<view class="spot-title-wrap">
							<text class="spot-name">{{ item.spotName }}</text>
							<text class="spot-district" v-if="item.district">{{ item.district }}</text>
						</view>
						<text class="time-text">{{ formatTime(item.createdAt) }}</text>
					</view>

					<view class="metrics-row">
						<view class="metric-pill is-pass">
							<text class="metric-label">实测距离</text>
							<text class="metric-value">{{ item.distance_m }} 米</text>
						</view>
						<view class="metric-pill">
							<text class="metric-label">当时围栏半径</text>
							<text class="metric-value">{{ item.radius_m }} 米</text>
						</view>
						<view class="metric-pill" v-if="item.category">
							<text class="metric-label">生境</text>
							<text class="metric-value">{{ item.category }}</text>
						</view>
					</view>

					<view class="note-box" v-if="item.note">
						<view class="note-tag">打卡手记：</view>
						<view class="note-content">{{ item.note }}</view>
					</view>

					<view class="card-foot">
						<text class="coord-text">🧭 坐标 {{ formatCoord(item.lat) }}, {{ formatCoord(item.lng) }}</text>
						<text class="detail-link">再次前往观察点 ›</text>
					</view>
				</view>

				<view class="load-more" v-if="loading">正在加载更多足迹…</view>
				<view class="load-more is-error" v-else-if="loadMoreError" @click="() => loadMore()">
					加载更多失败，点击重试
				</view>
				<view class="load-more" v-else-if="!hasMore">已显示全部 {{ total }} 条打卡足迹</view>
			</view>

			<view v-else class="empty-wrap">
				<EmptyState
					title="还没有海岸打卡足迹"
					description="前往福建/泉州海岸观察点，完成一次实地 GPS 定位打卡后将在这里留下足迹"
					action-text="去浏览观察点"
					@action="() => goSpots()"
				></EmptyState>
			</view>
		</view>
	</view>
</template>

<script>
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { formatRelative } from '@/utils/time.js'
	import { logWarn } from '@/utils/logger.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { fetchMyCheckins } from '@/api/checkins.js'

	export default {
		name: 'CheckinMinePage',
		setup() {
			return {
				settingsStore: useSettingsStore()
			}
		},
		data() {
			return {
				list: [],
				page: 1,
				pageSize: 10,
				total: 0,
				hasMore: true,
				loading: false,
				errorText: '',
				loadMoreError: false
			}
		},
		onLoad() {
			this._reqSeq = 0
			this._hasShownOnce = false
			this.loadCheckins(true)
		},
		onShow() {
			this.settingsStore.applyToDom()
			if (this._hasShownOnce) {
				this.loadCheckins(true)
			}
			this._hasShownOnce = true
		},
		onPullDownRefresh() {
			this.loadCheckins(true).finally(() => {
				uni.stopPullDownRefresh()
			})
		},
		onReachBottom() {
			this.loadMore()
		},
		methods: {
			formatTime(val) {
				return formatRelative(val) || '刚刚'
			},
			formatCoord(val) {
				const n = Number(val)
				return Number.isFinite(n) ? n.toFixed(4) : '--'
			},
			goSpots() {
				go(ROUTES.SPOTS)
			},
			goSpotDetail(spotId) {
				if (!spotId) return
				go(ROUTES.SPOT_DETAIL + '?id=' + encodeURIComponent(spotId))
			},
			retryLoad() {
				this.page = 1
				this.loadCheckins(true)
			},
			loadMore() {
				if (this.loading || !this.hasMore) return
				this.page += 1
				this.loadCheckins(false)
			},
			async loadCheckins(reset = true) {
				if (reset) {
					this.page = 1
				}
				const targetPage = this.page
				const seq = ++this._reqSeq
				this.loading = true
				this.loadMoreError = false
				if (reset) {
					this.errorText = ''
				}

				try {
					const res = await fetchMyCheckins({
						page: targetPage,
						pageSize: this.pageSize
					})
					if (seq !== this._reqSeq) return
					this.list = reset ? res.list : this.list.concat(res.list)
					this.total = res.total
					this.hasMore = res.hasMore
					this.errorText = ''
				} catch (err) {
					if (seq !== this._reqSeq) return
					logWarn('[checkin-mine] 加载打卡足迹失败', err)
					const msg = (err && err.message) || '加载失败，请检查网络后重试'
					if (reset && !this.list.length) {
						this.errorText = msg
					} else if (!reset) {
						this.page = Math.max(1, targetPage - 1)
						this.loadMoreError = true
					} else {
						this.errorText = msg
					}
				} finally {
					if (seq === this._reqSeq) {
						this.loading = false
					}
				}
			}
		}
	}
</script>

<style scoped>
	.mine-page {
		min-height: 100vh;
		background: transparent;
		background-color: transparent;
		padding-bottom: calc(env(safe-area-inset-bottom) + 48rpx);
	}

	.nav-go-btn {
		padding: 8rpx 18rpx;
		font-size: 22rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999rpx;
		white-space: nowrap;
	}

	.summary-wrap {
		padding: 20rpx 28rpx 0;
	}

	.summary-card {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 18rpx;
		padding: 28rpx 26rpx;
		background: var(--cxk-hero-card, linear-gradient(155deg, rgba(13, 59, 102, 0.96) 0%, rgba(14, 116, 144, 0.93) 100%));
		border: 1rpx solid var(--cxk-surface-border, rgba(56, 189, 248, 0.22));
		border-radius: 26rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.08));
	}

	.summary-left {
		flex: 1;
		min-width: 0;
	}

	.summary-label {
		font-size: 22rpx;
		color: #bceaf2;
		font-weight: 600;
	}

	.summary-num-row {
		display: flex;
		align-items: baseline;
		gap: 8rpx;
		margin-top: 6rpx;
	}

	.summary-num {
		font-size: 52rpx;
		font-weight: 800;
		color: #ffffff;
		line-height: 1.1;
	}

	.summary-unit {
		font-size: 24rpx;
		color: #d6f6fc;
	}

	.summary-hint {
		margin-top: 8rpx;
		font-size: 20rpx;
		color: #9ed7e3;
		line-height: 1.45;
	}

	.summary-btn {
		flex-shrink: 0;
		padding: 14rpx 22rpx;
		font-size: 22rpx;
		font-weight: 700;
		color: #0b4f6c;
		background-color: #ffffff;
		border-radius: 999rpx;
		box-shadow: 0 6rpx 16rpx rgba(0, 0, 0, 0.18);
	}

	.list-wrap {
		padding: 20rpx 28rpx 0;
	}

	.checkin-list {
		display: flex;
		flex-direction: column;
		gap: 20rpx;
	}

	.checkin-card {
		padding: 24rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 24rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
		transition: transform 0.15s ease;
	}

	.checkin-card:active {
		transform: scale(0.99);
	}

	.card-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 14rpx;
	}

	.spot-title-wrap {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10rpx;
	}

	.spot-name {
		font-size: 30rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.spot-district {
		padding: 4rpx 12rpx;
		font-size: 19rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border-radius: 999rpx;
	}

	.time-text {
		flex-shrink: 0;
		font-size: 21rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.metrics-row {
		display: flex;
		flex-wrap: wrap;
		gap: 12rpx;
		margin-top: 16rpx;
	}

	.metric-pill {
		display: inline-flex;
		align-items: center;
		gap: 8rpx;
		padding: 8rpx 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 12rpx;
	}

	.metric-pill.is-pass {
		background-color: rgba(16, 185, 129, 0.12);
		border-color: rgba(16, 185, 129, 0.30);
	}

	.metric-label {
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.metric-value {
		font-size: 21rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.metric-pill.is-pass .metric-value {
		color: #047857;
	}

	[data-texture="abyss"] .metric-pill.is-pass {
		background-color: rgba(16, 185, 129, 0.22);
		border-color: rgba(52, 211, 153, 0.38);
	}

	[data-texture="abyss"] .metric-pill.is-pass .metric-value {
		color: #6ee7b7;
	}

	.note-box {
		margin-top: 14rpx;
		padding: 14rpx 18rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border-radius: 14rpx;
		font-size: 22rpx;
		line-height: 1.6;
	}

	.note-tag {
		margin-bottom: 4rpx;
		color: var(--cxk-accent, #0e7490);
		font-weight: 600;
	}

	.note-content {
		color: var(--cxk-text-sub, #3b5978);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.empty-wrap {
		padding: 16rpx 0 40rpx;
	}

	.card-foot {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12rpx;
		margin-top: 16rpx;
		padding-top: 14rpx;
		border-top: 1rpx dashed var(--cxk-surface-border, rgba(14, 116, 144, 0.14));
	}

	.coord-text {
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.detail-link {
		font-size: 22rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
	}

	.load-more {
		padding: 24rpx 0 12rpx;
		text-align: center;
		font-size: 23rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.load-more.is-error {
		color: var(--cxk-accent, #0e7490);
		font-weight: 600;
	}
</style>
