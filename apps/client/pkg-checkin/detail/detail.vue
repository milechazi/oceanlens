<template>
	<view class="spot-detail-page">
		<CxkNavbar :title="detail ? detail.name : '观察点详情'">
			<template #right>
				<view class="nav-mine-btn" @click="goMine">足迹</view>
			</template>
		</CxkNavbar>

		<TtsFloatBar :top="ttsBarTop"></TtsFloatBar>

		<SkeletonList v-if="loading && !detail" :count="1" variant="detail"></SkeletonList>

		<EmptyState
			v-else-if="errorText && !detail"
			:title="notFound ? '观察点暂未开放或已下架' : '观察点加载失败'"
			:description="errorText"
			:action-text="notFound ? '返回观察点列表' : '重新加载'"
			@action="() => handleErrorAction()"
		></EmptyState>

		<template v-else-if="detail">
			<!-- 1. 封面与基础信息铭牌 -->
			<view class="hero-card">
				<view class="cover-wrap">
					<image class="cover-img" :src="detail.image" mode="aspectFill" @error="onCoverError"></image>
					<view class="cover-mask"></view>
					<view class="cover-tags">
						<text class="tag-pill">{{ detail.category || '海岸生态' }}</text>
						<text class="tag-pill is-district" v-if="detail.district">{{ detail.district }}</text>
						<text class="tag-pill is-rec" v-if="detail.isRecommend">⭐ 推荐点位</text>
					</view>
					<view class="cover-bottom">
						<view class="spot-title">{{ detail.name }}</view>
						<view class="spot-sub" v-if="detail.summary">{{ detail.summary }}</view>
					</view>
				</view>

				<view class="info-grid">
					<view class="info-item" v-if="detail.openTime">
						<text class="info-label">🕒 开放时段</text>
						<text class="info-value">{{ detail.openTime }}</text>
					</view>
					<view class="info-item">
						<text class="info-label">🧭 地理坐标</text>
						<text class="info-value">{{ formatCoord(detail.lat) }}, {{ formatCoord(detail.lng) }}</text>
					</view>
					<view class="info-item">
						<text class="info-label">📍 围栏半径</text>
						<text class="info-value">{{ detail.checkinRadiusM }} 米</text>
					</view>
					<view class="info-item">
						<text class="info-label">🏅 累计打卡</text>
						<text class="info-value">{{ detail.checkinCount }} 次</text>
					</view>
				</view>

				<view class="address-row" v-if="detail.address">
					<text class="address-label">📌 详细位置：</text>
					<text class="address-text">{{ detail.address }}</text>
				</view>

				<view class="action-bar">
					<view class="action-btn" :class="{ 'is-active': detail.isFavorite, 'is-busy': favLoading }" @click="toggleFavorite">
						<image
							class="action-icon"
							:class="{ 'fav-pop': favoritePulse }"
							:src="detail.isFavorite ? '/static/icons/heart-fill.svg' : '/static/icons/heart.svg'"
							mode="aspectFit"
						></image>
						<text class="action-text">{{ detail.isFavorite ? '已收藏观察点' : '收藏观察点' }}</text>
					</view>
					<view class="action-btn" @click="goMine">
						<text class="action-emoji">👣</text>
						<text class="action-text">我的打卡足迹</text>
					</view>
				</view>
			</view>

			<view class="body-wrap">
				<!-- 2. 赶海潮汐与安全提示 -->
				<view class="tide-card" v-if="detail.tideTip">
					<view class="tide-head">
						<text class="tide-badge">⚠️ 赶海潮汐与安全提示</text>
					</view>
					<view class="tide-body">{{ detail.tideTip }}</view>
				</view>

				<!-- 3. 零信任 GPS 实地打卡卡片 -->
				<view class="section-card checkin-card">
					<view class="section-head">
						<view class="section-title-wrap">
							<text class="section-bar"></text>
							<text class="section-title">GPS 实地定位打卡</text>
						</view>
						<text class="radius-tag">围栏 {{ detail.checkinRadiusM }}m</text>
					</view>

					<view class="checkin-tip">
						定位坐标将直接发往服务端，由后台按 Haversine 球面公式实时核验是否处于观察点 {{ detail.checkinRadiusM }} 米围栏内（零前端作弊校验）。
					</view>

					<view class="note-input-wrap">
						<input
							class="note-input"
							type="text"
							v-model="checkinNote"
							maxlength="120"
							placeholder="可选：记录今天看到的潮间带生物或天气心情"
						/>
					</view>

					<view class="checkin-btn" :class="{ 'is-disabled': checkinLoading }" @click="handleRealGpsCheckin">
						<text class="checkin-btn-text">{{ checkinLoading ? '正在获取定位并校验…' : '📍 立即 GPS 打卡' }}</text>
					</view>

					<!-- 打卡实时回执 -->
					<view class="receipt-box" v-if="checkinResult"
						:class="[checkinResult.status, { 'error-shake': checkinResult.status !== 'is-success' }]">
						<view class="receipt-head">
							<text class="receipt-title">{{ checkinResult.title }}</text>
							<text class="receipt-tag" v-if="checkinResult.distanceText">{{ checkinResult.distanceText }}</text>
						</view>
						<view class="receipt-desc">{{ checkinResult.message }}</view>
						<view class="receipt-foot" v-if="checkinResult.status === 'is-success'" @click="goMine">
							查看我的打卡足迹 ›
						</view>
					</view>

					<!-- 非 HTTPS / 定位权限拒绝对策与演示模式 -->
					<view class="fallback-toggle" @click="toggleDemoPanel">
						<text class="fallback-toggle-text">
							{{ showDemoPanel ? '▾ 收起非 HTTPS 模拟坐标实训演示' : '▸ 无法定位或非 HTTPS 环境？展开实训模拟坐标演示' }}
						</text>
					</view>

					<view class="demo-panel" v-if="showDemoPanel">
						<view class="demo-alert">
							{{ geoErrorMsg || '浏览器仅在 HTTPS/localhost 下允许定位，实训演示可切换下方模拟坐标（真实发送经纬度给后端校验）' }}
						</view>
						<view class="demo-coord-info">
							目标点参考坐标：{{ formatCoord(detail.lat) }}, {{ formatCoord(detail.lng) }}
						</view>
						<view class="demo-btn-row">
							<view class="demo-btn is-inside" :class="{ 'is-disabled': checkinLoading }" @click="submitDemoCheckin('inside')">
								✅ 模拟观察点内（半径内 50m）
							</view>
							<view class="demo-btn is-outside" :class="{ 'is-disabled': checkinLoading }" @click="submitDemoCheckin('outside')">
								🚫 模拟远处坐标（超半径 >2km）
							</view>
						</view>
					</view>
				</view>

				<!-- 4. 观察点介绍与实地生态讲解词 -->
				<view class="section-card" v-if="detail.description || detail.guides.length">
					<view class="section-head">
						<view class="section-title-wrap">
							<text class="section-bar"></text>
							<text class="section-title">生态讲解与观察指引</text>
						</view>
						<text class="section-count" v-if="detail.guides.length">{{ detail.guides.length }} 篇讲解</text>
					</view>

					<view class="desc-text" v-if="detail.description">{{ detail.description }}</view>

					<view class="guide-list" v-if="detail.guides.length">
						<view class="guide-item" v-for="(guide, idx) in detail.guides" :key="guide.id || idx">
							<view class="guide-head">
								<view class="guide-title-wrap">
									<text class="guide-index">0{{ idx + 1 }}</text>
									<text class="guide-title">{{ guide.title }}</text>
								</view>
								<TtsButton
									compact
									:tts-id="'spot-guide-' + (guide.id || idx)"
									:text="guide.title + '。' + guide.content"
									:title="guide.title"
									label="听讲解"
								></TtsButton>
							</view>
							<view class="guide-content">{{ guide.content }}</view>
							<view class="guide-source" v-if="guide.source">资料参考：{{ guide.source }}</view>
						</view>
					</view>
				</view>

				<!-- 5. 关联本地海洋物种直达 -->
				<view class="section-card" v-if="detail.relatedSpecies.length">
					<view class="section-head">
						<view class="section-title-wrap">
							<text class="section-bar"></text>
							<text class="section-title">该点位常见海洋生灵</text>
						</view>
						<text class="section-count">点击直达图鉴</text>
					</view>

					<view class="species-grid">
						<view
							class="species-item"
							v-for="sp in detail.relatedSpecies"
							:key="sp.id"
							@click="goSpeciesDetail(sp.id)"
						>
							<image
								lazy-load
								class="species-img"
								:src="sp.image"
								mode="aspectFill"
								@error="onSpeciesImgError(sp)"
							></image>
							<view class="species-info">
								<view class="species-name">{{ sp.name }}</view>
								<view class="species-latin" v-if="sp.latinName">{{ sp.latinName }}</view>
								<view class="species-cat" v-if="sp.category">{{ sp.category }}</view>
							</view>
							<text class="species-arrow">›</text>
						</view>
					</view>
				</view>
			</view>
		</template>
	</view>
</template>

<script>
	import { ROUTES } from '@/config/routes.js'
	import { go, back } from '@/utils/router.js'
	import { stop as stopTts } from '@/utils/tts.js'
	import { playFeedback } from '@/utils/sound.js'
	import { toast } from '@/utils/toast.js'
	import { logWarn } from '@/utils/logger.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { fetchSpotDetail, favoriteSpot, unfavoriteSpot } from '@/api/spots.js'
	import { createCheckin, buildDemoCoords, isForbiddenError, isNotFoundError } from '@/api/checkins.js'

	const FALLBACK_SPOT_IMAGE = '/static/zones/zone-intertidal.jpg'
	const FALLBACK_SPECIES_IMAGE = '/static/species/placeholder-1.png'
	const DISABLED_ACCOUNT_MSG = '当前账号已被停用，仅支持浏览，无法打卡或收藏'
	const HTTPS_FALLBACK_TIP = '浏览器仅在 HTTPS/localhost 下允许定位，实训演示可切换下方模拟坐标'

	export default {
		name: 'CoastalSpotDetailPage',
		setup() {
			return {
				settingsStore: useSettingsStore()
			}
		},
		data() {
			const statusBarHeight = uni.getSystemInfoSync().statusBarHeight || 0
			return {
				spotId: '',
				ttsBarTop: statusBarHeight + 52,
				detail: null,
				loading: false,
				errorText: '',
				notFound: false,
				favLoading: false,
				favoritePulse: false,
				checkinNote: '',
				checkinLoading: false,
				checkinResult: null,
				showDemoPanel: false,
				geoErrorMsg: ''
			}
		},
		onLoad(options) {
			this._reqSeq = 0
			this._hasLoadedOnce = false
			const query = options || {}
			this.spotId = query.id ? decodeURIComponent(String(query.id)) : ''
			if (!this.spotId) {
				this.notFound = true
				this.errorText = '缺少观察点编号参数'
				return
			}
			this.loadDetail(false)
		},
		onShow() {
			this.settingsStore.applyToDom()
			if (this.spotId && this._hasLoadedOnce) {
				this.loadDetail(true)
			}
		},
		onHide() {
			stopTts()
		},
		onUnload() {
			stopTts()
			if (this._favoritePulseTimer) {
				clearTimeout(this._favoritePulseTimer)
				this._favoritePulseTimer = null
			}
		},
		methods: {
			formatCoord(val) {
				const n = Number(val)
				return Number.isFinite(n) ? n.toFixed(6) : '--'
			},
			goMine() {
				go(ROUTES.CHECKIN_MINE)
			},
			goSpeciesDetail(id) {
				if (!id) return
				go(ROUTES.DETAIL + '?id=' + encodeURIComponent(id))
			},
			onCoverError() {
				if (this.detail && this.detail.image !== FALLBACK_SPOT_IMAGE) {
					this.detail.image = FALLBACK_SPOT_IMAGE
				}
			},
			onSpeciesImgError(sp) {
				if (sp && sp.image !== FALLBACK_SPECIES_IMAGE) {
					sp.image = FALLBACK_SPECIES_IMAGE
				}
			},
			handleErrorAction() {
				if (this.notFound) {
					back(ROUTES.SPOTS)
					return
				}
				this.loadDetail(false)
			},
			toggleDemoPanel() {
				this.showDemoPanel = !this.showDemoPanel
			},
			async loadDetail(silent = false) {
				if (!this.spotId) return
				const seq = ++this._reqSeq
				if (!silent) {
					this.loading = true
					this.errorText = ''
					this.notFound = false
				}
				try {
					const data = await fetchSpotDetail(this.spotId)
					if (seq !== this._reqSeq) return
					this.detail = data
					this.errorText = ''
					this.notFound = false
					this._hasLoadedOnce = true
				} catch (err) {
					if (seq !== this._reqSeq) return
					logWarn('[spot-detail] 加载观察点详情失败', err)
					if (!silent || !this.detail) {
						this.notFound = isNotFoundError(err)
						this.errorText = (err && err.message) || '加载观察点详情失败'
					}
				} finally {
					if (seq === this._reqSeq && !silent) {
						this.loading = false
					}
				}
			},
			/** 收藏成功：图标弹性 Pop + 水滴轻音 + 轻震 */
			pulseFavoriteIcon() {
				if (this._favoritePulseTimer) {
					clearTimeout(this._favoritePulseTimer)
					this._favoritePulseTimer = null
				}
				this.favoritePulse = false
				this.$nextTick(() => {
					this.favoritePulse = true
					this._favoritePulseTimer = setTimeout(() => {
						this.favoritePulse = false
						this._favoritePulseTimer = null
					}, 440)
				})
			},
			async toggleFavorite() {
				if (!this.detail || this.favLoading) return
				const targetFavorited = !this.detail.isFavorite
				this.favLoading = true
				try {
					const res = targetFavorited
						? await favoriteSpot(this.detail.id)
						: await unfavoriteSpot(this.detail.id)
					const nextState = res && res.favorited !== undefined ? Boolean(res.favorited) : targetFavorited
					this.detail.isFavorite = nextState
					if (nextState) {
						this.pulseFavoriteIcon()
						playFeedback('drop', { haptic: true })
					}
					toast(nextState ? '已收藏该观察点' : '已取消收藏')
				} catch (err) {
					if (isForbiddenError(err)) {
						toast(DISABLED_ACCOUNT_MSG, 'none', 2600)
					} else {
						toast((err && err.message) || '收藏操作失败')
					}
				} finally {
					this.favLoading = false
				}
			},
			getCurrentPosition() {
				return new Promise((resolve, reject) => {
					uni.getLocation({
						type: 'wgs84',
						isHighAccuracy: true,
						success: (res) => {
							resolve({
								lat: Number(res.latitude),
								lng: Number(res.longitude)
							})
						},
						fail: (err) => {
							reject(err)
						}
					})
				})
			},
			async handleRealGpsCheckin() {
				if (!this.detail || this.checkinLoading) return
				this.checkinLoading = true
				this.geoErrorMsg = ''
				try {
					const pos = await this.getCurrentPosition()
					await this.submitCoords(pos.lat, pos.lng, 'gps')
				} catch (err) {
					logWarn('[spot-detail] 浏览器/系统定位不可用，切换降级演示引导', err)
					this.geoErrorMsg = HTTPS_FALLBACK_TIP
					this.showDemoPanel = true
					this.checkinResult = {
						status: 'is-warn',
						title: '定位权限未开启或当前非 HTTPS 环境',
						distanceText: '可切换模拟坐标体验',
						message: HTTPS_FALLBACK_TIP
					}
					playFeedback('error', { haptic: true })
					toast('定位不可用，请使用下方模拟坐标演示', 'none', 2400)
				} finally {
					this.checkinLoading = false
				}
			},
			async submitDemoCheckin(mode) {
				if (!this.detail || this.checkinLoading) return
				this.checkinLoading = true
				try {
					const pair = buildDemoCoords(this.detail.lat, this.detail.lng)
					const target = mode === 'outside' ? pair.outside : pair.inside
					await this.submitCoords(target.lat, target.lng, mode)
				} finally {
					this.checkinLoading = false
				}
			},
			async submitCoords(lat, lng, sourceTag) {
				try {
					const res = await createCheckin({
						spotId: this.detail.id,
						lat,
						lng,
						note: this.checkinNote
					})
					this.detail.checkinCount = (Number(this.detail.checkinCount) || 0) + 1
					this.checkinNote = ''
					this.checkinResult = {
						status: 'is-success',
						title: sourceTag === 'gps' ? 'GPS 实地打卡成功' : '模拟坐标打卡校验通过',
						distanceText: `距观察点 ${res.distance_m} 米 / 半径 ${res.radius_m} 米`,
						message: `服务端 Haversine 实算距离为 ${res.distance_m} 米（围栏限制 ${res.radius_m} 米），已写入打卡足迹。`
					}
					playFeedback('drop', { haptic: true })
					toast(`打卡成功（距观察点 ${res.distance_m} 米）`, 'success')
				} catch (err) {
					playFeedback('error', { haptic: true })
					if (isForbiddenError(err)) {
						this.checkinResult = {
							status: 'is-error',
							title: '账号写操作已受限（403）',
							distanceText: '',
							message: DISABLED_ACCOUNT_MSG
						}
						toast(DISABLED_ACCOUNT_MSG, 'none', 2600)
						return
					}
					const errData = err && err.data && typeof err.data === 'object' ? err.data : null
					const distText = errData && errData.distance_m !== undefined && errData.radius_m !== undefined
						? `距观察点 ${errData.distance_m} 米 / 半径 ${errData.radius_m} 米`
						: '超出打卡围栏'
					const msg = (err && err.message) || '打卡校验未通过'
					this.checkinResult = {
						status: 'is-error',
						title: '打卡未通过服务端地理围栏校验',
						distanceText: distText,
						message: msg
					}
					toast(msg, 'none', 2600)
				}
			}
		}
	}
</script>

<style scoped>
	.spot-detail-page {
		min-height: 100vh;
		background: transparent;
		background-color: transparent;
		padding-bottom: calc(env(safe-area-inset-bottom) + 56rpx);
	}

	.nav-mine-btn {
		padding: 8rpx 18rpx;
		font-size: 22rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999rpx;
		white-space: nowrap;
	}

	.hero-card {
		margin: 20rpx 28rpx 0;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 28rpx;
		overflow: hidden;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.cover-wrap {
		position: relative;
		width: 100%;
		height: 390rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.cover-img {
		width: 100%;
		height: 100%;
		display: block;
	}

	.cover-mask {
		position: absolute;
		inset: 0;
		background: linear-gradient(180deg, rgba(6, 24, 38, 0.20) 0%, rgba(6, 24, 38, 0.12) 40%, rgba(6, 24, 38, 0.84) 100%);
		pointer-events: none;
	}

	.cover-tags {
		position: absolute;
		top: 20rpx;
		left: 20rpx;
		right: 20rpx;
		display: flex;
		flex-wrap: wrap;
		gap: 10rpx;
	}

	.tag-pill {
		padding: 6rpx 16rpx;
		font-size: 20rpx;
		font-weight: 700;
		color: #ffffff;
		background: rgba(14, 116, 144, 0.86);
		border-radius: 999rpx;
	}

	.tag-pill.is-district {
		background: rgba(7, 30, 46, 0.78);
	}

	.tag-pill.is-rec {
		background: rgba(217, 119, 6, 0.90);
	}

	.cover-bottom {
		position: absolute;
		left: 24rpx;
		right: 24rpx;
		bottom: 22rpx;
	}

	.spot-title {
		font-size: 38rpx;
		font-weight: 800;
		color: #ffffff;
		line-height: 1.3;
	}

	.spot-sub {
		margin-top: 8rpx;
		font-size: 23rpx;
		color: #d8f3f8;
		line-height: 1.45;
	}

	.info-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 14rpx;
		padding: 22rpx 22rpx 0;
	}

	.info-item {
		padding: 14rpx 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 16rpx;
	}

	.info-label {
		display: block;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.info-value {
		display: block;
		margin-top: 6rpx;
		font-size: 23rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.address-row {
		margin: 16rpx 22rpx 0;
		padding: 14rpx 18rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border-radius: 16rpx;
		font-size: 22rpx;
		line-height: 1.5;
	}

	.address-label {
		color: var(--cxk-accent, #0e7490);
		font-weight: 700;
	}

	.address-text {
		color: var(--cxk-text-sub, #3b5978);
	}

	.action-bar {
		display: flex;
		gap: 16rpx;
		padding: 20rpx 22rpx 22rpx;
	}

	.action-btn {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10rpx;
		height: 76rpx;
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999rpx;
	}

	.action-btn.is-active {
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.14));
		border-color: var(--cxk-accent, #0e7490);
	}

	.action-btn.is-busy {
		opacity: 0.65;
	}

	.action-icon {
		width: 30rpx;
		height: 30rpx;
	}

	.action-emoji {
		font-size: 26rpx;
	}

	.action-text {
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.body-wrap {
		padding: 20rpx 28rpx 0;
		display: flex;
		flex-direction: column;
		gap: 22rpx;
	}

	.tide-card {
		padding: 22rpx 24rpx;
		background: rgba(245, 158, 11, 0.10);
		border: 1rpx solid rgba(217, 119, 6, 0.30);
		border-radius: 22rpx;
	}

	[data-texture="abyss"] .tide-card {
		background: rgba(245, 158, 11, 0.16);
		border-color: rgba(251, 191, 36, 0.36);
	}

	.tide-head {
		margin-bottom: 10rpx;
	}

	.tide-badge {
		font-size: 24rpx;
		font-weight: 700;
		color: #b45309;
	}

	[data-texture="abyss"] .tide-badge {
		color: #fcd34d;
	}

	.tide-body {
		font-size: 24rpx;
		line-height: 1.6;
		color: var(--cxk-text-main, #0f2942);
	}

	.section-card {
		padding: 24rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 26rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.section-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12rpx;
	}

	.section-title-wrap {
		display: flex;
		align-items: center;
		gap: 12rpx;
	}

	.section-bar {
		width: 8rpx;
		height: 30rpx;
		border-radius: 999rpx;
		background: var(--cxk-accent, #0e7490);
	}

	.section-title {
		font-size: 30rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.radius-tag,
	.section-count {
		padding: 6rpx 14rpx;
		font-size: 20rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border-radius: 999rpx;
	}

	.checkin-tip {
		margin-top: 14rpx;
		font-size: 22rpx;
		line-height: 1.55;
		color: var(--cxk-text-sub, #3b5978);
	}

	.note-input-wrap {
		margin-top: 16rpx;
	}

	.note-input {
		width: 100%;
		height: 76rpx;
		padding: 0 22rpx;
		font-size: 24rpx;
		color: var(--cxk-text-main, #0f2942);
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.16));
		border-radius: 16rpx;
	}

	.checkin-btn {
		margin-top: 18rpx;
		height: 88rpx;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 999rpx;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		box-shadow: 0 10rpx 24rpx rgba(14, 116, 144, 0.28);
	}

	.checkin-btn:active {
		transform: scale(0.98);
	}

	.checkin-btn.is-disabled {
		opacity: 0.65;
	}

	.checkin-btn-text {
		font-size: 28rpx;
		font-weight: 700;
		color: #ffffff;
	}

	.receipt-box {
		margin-top: 18rpx;
		padding: 18rpx 20rpx;
		border-radius: 18rpx;
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.18));
		background-color: var(--cxk-surface-sub, #f0f8fb);
	}

	.receipt-box.is-success {
		background-color: rgba(16, 185, 129, 0.12);
		border-color: rgba(16, 185, 129, 0.36);
	}

	.receipt-box.is-error {
		background-color: rgba(239, 68, 68, 0.10);
		border-color: rgba(239, 68, 68, 0.32);
	}

	.receipt-box.is-warn {
		background-color: rgba(245, 158, 11, 0.12);
		border-color: rgba(245, 158, 11, 0.34);
	}

	[data-texture="abyss"] .receipt-box.is-success {
		background-color: rgba(16, 185, 129, 0.20);
	}

	[data-texture="abyss"] .receipt-box.is-error {
		background-color: rgba(239, 68, 68, 0.20);
	}

	[data-texture="abyss"] .receipt-box.is-warn {
		background-color: rgba(245, 158, 11, 0.20);
	}

	.receipt-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10rpx;
	}

	.receipt-title {
		font-size: 25rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.receipt-tag {
		font-size: 20rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
	}

	.receipt-desc {
		margin-top: 8rpx;
		font-size: 22rpx;
		line-height: 1.5;
		color: var(--cxk-text-sub, #3b5978);
	}

	.receipt-foot {
		margin-top: 10rpx;
		font-size: 22rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
	}

	.fallback-toggle {
		margin-top: 18rpx;
		padding-top: 14rpx;
		border-top: 1rpx dashed var(--cxk-surface-border, rgba(14, 116, 144, 0.16));
		text-align: center;
	}

	.fallback-toggle-text {
		font-size: 21rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
	}

	.demo-panel {
		margin-top: 16rpx;
		padding: 18rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx dashed var(--cxk-chip-border, rgba(14, 116, 144, 0.25));
		border-radius: 18rpx;
	}

	.demo-alert {
		font-size: 21rpx;
		line-height: 1.5;
		font-weight: 600;
		color: #b45309;
	}

	[data-texture="abyss"] .demo-alert {
		color: #fcd34d;
	}

	.demo-coord-info {
		margin-top: 8rpx;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.demo-btn-row {
		display: flex;
		flex-direction: column;
		gap: 12rpx;
		margin-top: 14rpx;
	}

	.demo-btn {
		padding: 16rpx 20rpx;
		border-radius: 14rpx;
		text-align: center;
		font-size: 23rpx;
		font-weight: 700;
	}

	.demo-btn.is-disabled {
		opacity: 0.6;
	}

	.demo-btn.is-inside {
		color: #047857;
		background-color: rgba(16, 185, 129, 0.14);
		border: 1rpx solid rgba(16, 185, 129, 0.34);
	}

	.demo-btn.is-outside {
		color: #b91c1c;
		background-color: rgba(239, 68, 68, 0.12);
		border: 1rpx solid rgba(239, 68, 68, 0.30);
	}

	[data-texture="abyss"] .demo-btn.is-inside {
		color: #6ee7b7;
		background-color: rgba(16, 185, 129, 0.22);
	}

	[data-texture="abyss"] .demo-btn.is-outside {
		color: #fca5a5;
		background-color: rgba(239, 68, 68, 0.22);
	}

	.desc-text {
		margin-top: 14rpx;
		font-size: 25rpx;
		line-height: 1.65;
		color: var(--cxk-text-sub, #3b5978);
	}

	.guide-list {
		display: flex;
		flex-direction: column;
		gap: 16rpx;
		margin-top: 18rpx;
	}

	.guide-item {
		padding: 18rpx 20rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 18rpx;
	}

	.guide-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12rpx;
	}

	.guide-title-wrap {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 10rpx;
	}

	.guide-index {
		padding: 4rpx 10rpx;
		font-size: 19rpx;
		font-weight: 700;
		color: #ffffff;
		background: var(--cxk-accent, #0e7490);
		border-radius: 8rpx;
	}

	.guide-title {
		font-size: 26rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.guide-content {
		margin-top: 12rpx;
		font-size: 24rpx;
		line-height: 1.65;
		color: var(--cxk-text-sub, #3b5978);
	}

	.guide-source {
		margin-top: 10rpx;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.species-grid {
		display: flex;
		flex-direction: column;
		gap: 14rpx;
		margin-top: 16rpx;
	}

	.species-item {
		display: flex;
		align-items: center;
		gap: 16rpx;
		padding: 14rpx 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 18rpx;
	}

	.species-img {
		width: 104rpx;
		height: 104rpx;
		border-radius: 14rpx;
		flex-shrink: 0;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.species-info {
		flex: 1;
		min-width: 0;
	}

	.species-name {
		font-size: 26rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.species-latin {
		margin-top: 4rpx;
		font-size: 20rpx;
		font-style: italic;
		color: var(--cxk-text-muted, #647d96);
	}

	.species-cat {
		margin-top: 4rpx;
		font-size: 20rpx;
		color: var(--cxk-accent, #0e7490);
	}

	.species-arrow {
		font-size: 32rpx;
		color: var(--cxk-text-muted, #647d96);
	}
</style>
