<template>
	<view class="biome-tab-page">
		<!-- 深海流光头图 -->
		<view class="page-hero">
			<view class="hero-glow glow-1"></view>
			<view class="hero-glow glow-2"></view>
			<view class="hero-content">
				<view class="hero-eyebrow">BIOME ATLAS · 五大生态群系</view>
				<view class="hero-title">群系全景馆</view>
				<view class="hero-sub">从 0 米潮间带滩涂、滨海红树林湿地、20 米阳光珊瑚礁，一直到 2000 米以下的远洋深海 —— 再加上一条属于闽海的特色岸线。</view>
				<view class="hero-stats">
					<view class="stat">
						<text class="stat-num">{{ biomes.length }}</text>
						<text class="stat-label">大群系</text>
					</view>
					<view class="stat-divider"></view>
					<view class="stat">
						<text class="stat-num">{{ totalSpecies }}</text>
						<text class="stat-label">种收录物种</text>
					</view>
					<view class="stat-divider"></view>
					<view class="stat">
						<text class="stat-num">{{ totalVideos }}</text>
						<text class="stat-label">段生态影像</text>
					</view>
				</view>
			</view>
		</view>

		<!-- 三态兜底：加载态 / 错误可重试 / 空态 / 五张巨幅群系卡 -->
		<view v-if="loading && !biomes.length" class="biome-state-wrap">
			<SkeletonList :count="3" variant="card"></SkeletonList>
		</view>

		<view v-else-if="errorMsg && !biomes.length" class="biome-state-wrap">
			<view class="biome-error-card">
				<text class="biome-error-icon">⚠️</text>
				<text class="biome-error-title">群系图谱加载失败</text>
				<text class="biome-error-desc">{{ errorMsg }}</text>
				<view class="biome-retry-btn" @click="() => retryLoad()">重新加载</view>
			</view>
		</view>

		<view v-else-if="!biomes.length" class="biome-state-wrap">
			<EmptyState title="暂无生态群系数据" description="暂未获取到群系档案，可点击下方按钮重试" action-text="重新加载"
				@action="() => retryLoad()"></EmptyState>
		</view>

		<view v-else class="biome-list">
			<view class="biome-card" v-for="(item, index) in biomes" :key="item.key">
				<view class="card-cover-wrap" @click="goDetail(item)">
					<image lazy-load class="card-cover" :src="item.coverImage" mode="aspectFill" @error="onCoverError(item)"></image>
					<view class="card-mask"></view>
					<view class="card-index">{{ pad(index + 1) }}</view>
					<view class="card-head">
						<view class="card-badge">{{ item.badge }}</view>
						<view class="card-count">🐠 {{ item.speciesCount }} 种</view>
					</view>
					<view class="card-duration">🎬 实拍纪录片 · {{ item.durationText || '00:48' }}</view>
					<view class="card-title-wrap">
						<view class="card-name">{{ item.name }}</view>
						<view class="card-sub">{{ item.subtitle }}</view>
					</view>
					<view class="card-play" @click.stop="openPreview(item)">
						<text class="card-play-icon">▶</text>
					</view>
				</view>

				<view class="card-body">
					<view class="metric-row">
						<view class="metric" v-for="metric in item.envMetrics.slice(0, 4)" :key="metric.label">
							<text class="metric-icon">{{ metric.icon }}</text>
							<text class="metric-label">{{ metric.label }}</text>
						</view>
					</view>

					<view class="chain-preview">
						<text class="chain-title">简化食物链</text>
						<view class="chain-line">
							<block v-for="(node, i) in item.foodChain" :key="node.level">
								<text class="chain-node">{{ node.icon }} {{ node.level }}</text>
								<text class="chain-arrow" v-if="i < item.foodChain.length - 1">➔</text>
							</block>
						</view>
					</view>

					<view class="card-actions">
						<view class="action-btn ghost" @click="openPreview(item)">
							<text>🎬 预览群系短片</text>
						</view>
						<view class="action-btn primary" @click="goDetail(item)">
							<text>🌊 进入群系专题馆 →</text>
						</view>
					</view>
				</view>
			</view>
		</view>

		<!-- 页内视频预览 -->
		<view class="preview-mask" v-if="preview" @click="closePreview">
			<view class="preview-box" @click.stop>
				<view class="preview-head">
					<text class="preview-title">{{ preview.name }} · 生态影像</text>
					<text class="preview-close" @click="closePreview">✕</text>
				</view>
				<video class="preview-video" :src="preview.videoUrl" :poster="preview.coverImage" controls autoplay loop
					:muted="previewMuted" object-fit="cover" @error="onPreviewError"></video>
				<!-- 元信息与按钮各占一行：窄屏手机上署名不会被三个按钮挤成两字一行 -->
				<view class="preview-foot">
					<view class="preview-facts">
						<text class="preview-tip">🎬 群系实拍纪录片 · {{ preview.durationText || '00:48' }}</text>
						<text class="preview-source" v-if="previewSource">{{ previewSource }}</text>
					</view>
					<view class="preview-actions">
						<view class="preview-mute" @click="togglePreviewMuted">
							<text class="preview-mute-text">{{ previewMuted ? '🔇 开启原声' : '🔊 已开原声' }}</text>
						</view>
						<view class="preview-enter" @click="goDetail(preview)">进入专题馆 →</view>
					</view>
				</view>
			</view>
		</view>

		<view class="page-sign">观海识物 · 生物群系全景图谱</view>
	</view>
</template>

<script>
	import { fetchBiomes } from '@/api/species.js'
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { toast } from '@/utils/toast.js'
	import { stop } from '@/utils/tts.js'

	/** 群系专题馆路径：WP10c 会在 routes 里登记 BIOME，这里做一次兜底拼接 */
	function biomeRoute(key) {
		const base = ROUTES.BIOME
		return base + '?key=' + encodeURIComponent(key)
	}

	export default {
		data() {
			return {
				biomes: [],
				loading: true,
				errorMsg: '',
				preview: null,
				// 自动播放一律先静音：移动端 WebView / 浏览器会拦截"有声自动播放"，
				// 用户点开关再开原声，和详情页、群系页保持同一套交互
				previewMuted: true
			}
		},
		computed: {
			totalSpecies() {
				return this.biomes.reduce((sum, item) => sum + (item.speciesCount || 0), 0)
			},
			totalVideos() {
				return this.biomes.filter((item) => item.videoUrl).length
			},
			/** 预览框下方的开源素材署名：取短片第一条来源，字段缺失就整行不渲染 */
			previewSource() {
				const item = this.preview
				if (!item) return ''
				const sources = Array.isArray(item.videoSources) ? item.videoSources : []
				const first = sources[0] || null
				if (!first) return ''
				const author = first.author || 'Wikimedia Commons'
				const license = first.license ? ' · ' + first.license : ''
				const more = sources.length > 1 ? '（共 ' + sources.length + ' 段素材）' : ''
				return '📽️ 实拍素材：' + author + license + more
			}
		},
		created() {
			this._reqSeq = 0
		},
		onLoad() {
			this.loadBiomes()
		},
		onHide() {
			stop()
		},
		onUnload() {
			this._reqSeq++
			stop()
		},
		methods: {
			pad(n) {
				return n < 10 ? '0' + n : String(n)
			},
			async loadBiomes() {
				const current = ++this._reqSeq
				this.loading = true
				this.errorMsg = ''
				try {
					const list = await fetchBiomes()
					if (current !== this._reqSeq) return
					this.biomes = Array.isArray(list) ? list : []
				} catch (e) {
					if (current !== this._reqSeq) return
					this.biomes = []
					this.errorMsg = (e && e.message) || '群系图谱加载失败，请稍后重试'
					toast(this.errorMsg)
				} finally {
					if (current === this._reqSeq) this.loading = false
				}
			},
			retryLoad() {
				this.loadBiomes()
			},
			onCoverError(item) {
				if (item) item.coverImage = '/static/species/placeholder-1.png'
			},
			openPreview(item) {
				if (!item || !item.videoUrl) {
					toast('该群系短片还在制作中')
					return
				}
				// 视频一响，正在念的语音导览必须停，两路声音同时放就是事故
				stop()
				this.previewMuted = true
				this.preview = item
			},
			/** 原声开关：单独一颗按钮放在视频下方，绝不叠在原生播放/进度栏上 */
			togglePreviewMuted() {
				this.previewMuted = !this.previewMuted
				if (!this.previewMuted) stop()
			},
			closePreview() {
				this.preview = null
			},
			onPreviewError() {
				this.preview = null
				toast('短片暂时无法播放')
			},
			goDetail(item) {
				if (!item || !item.key) return
				this.preview = null
				go(biomeRoute(item.key))
			}
		}
	}
</script>

<style scoped>
	.biome-tab-page {
		min-height: 100vh;
		/* 底色与海洋纹理由 App.vue 的 [data-texture] 负责，这里保持透明 */
		background: transparent;
		background-color: transparent;
		/* 手机浏览器底部工具栏遮挡兜底 */
		padding-bottom: calc(80rpx + env(safe-area-inset-bottom));
	}

	/* ================= 头图 ================= */
	.page-hero {
		position: relative;
		padding: 56rpx 32rpx 40rpx;
		background: linear-gradient(165deg, #071E2E 0%, #0C4A60 58%, #0E8C9E 100%);
		border-radius: 0 0 40rpx 40rpx;
		overflow: hidden;
	}

	.hero-glow {
		position: absolute;
		border-radius: 50%;
		filter: blur(30rpx);
	}

	.glow-1 {
		width: 360rpx;
		height: 360rpx;
		right: -120rpx;
		top: -100rpx;
		background: radial-gradient(circle, rgba(111, 211, 227, 0.5) 0%, rgba(111, 211, 227, 0) 70%);
	}

	.glow-2 {
		width: 300rpx;
		height: 300rpx;
		left: -100rpx;
		bottom: -120rpx;
		background: radial-gradient(circle, rgba(46, 144, 250, 0.42) 0%, rgba(46, 144, 250, 0) 70%);
	}

	.hero-content {
		position: relative;
		z-index: 2;
	}

	.hero-eyebrow {
		font-size: 20rpx;
		line-height: 1.5;
		letter-spacing: 4rpx;
		color: rgba(255, 255, 255, 0.6);
	}

	.hero-title {
		margin-top: 14rpx;
		font-size: 62rpx;
		font-weight: 700;
		line-height: 1.15;
		letter-spacing: 6rpx;
		color: #FFFFFF;
		text-shadow: 0 8rpx 26rpx rgba(0, 0, 0, 0.35);
	}

	.hero-sub {
		margin-top: 18rpx;
		font-size: 25rpx;
		line-height: 1.85;
		color: rgba(255, 255, 255, 0.82);
	}

	.hero-stats {
		display: flex;
		align-items: center;
		margin-top: 32rpx;
		padding: 20rpx 0;
		border-radius: 20rpx;
		background-color: rgba(255, 255, 255, 0.1);
		border: 1rpx solid rgba(255, 255, 255, 0.16);
	}

	.stat {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4rpx;
	}

	.stat-num {
		font-size: 38rpx;
		font-weight: 700;
		color: #FFFFFF;
	}

	.stat-label {
		font-size: 19rpx;
		color: rgba(255, 255, 255, 0.66);
	}

	.stat-divider {
		width: 1rpx;
		height: 48rpx;
		background-color: rgba(255, 255, 255, 0.18);
	}

	/* ================= 群系卡 ================= */
	.biome-list {
		padding: 28rpx 24rpx 0;
		display: flex;
		flex-direction: column;
		gap: 30rpx;
	}

	.biome-card {
		position: relative;
		border-radius: 26rpx;
		overflow: hidden;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	/* 珍珠细描边高光 */
	.biome-card::after {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		height: 2rpx;
		background: linear-gradient(90deg, rgba(14, 140, 158, 0) 0%, rgba(111, 211, 227, 0.9) 40%, rgba(14, 140, 158, 0) 100%);
		pointer-events: none;
	}

	.card-cover-wrap {
		position: relative;
		height: 360rpx;
	}

	.card-cover {
		width: 100%;
		height: 360rpx;
	}

	.card-mask {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(180deg, rgba(7, 30, 46, 0.18) 0%, rgba(7, 30, 46, 0.86) 100%);
	}

	.card-index {
		position: absolute;
		left: 20rpx;
		top: 12rpx;
		font-size: 40rpx;
		font-weight: 700;
		font-style: italic;
		color: rgba(255, 255, 255, 0.35);
		line-height: 1.2;
	}

	.card-head {
		position: absolute;
		right: 22rpx;
		top: 22rpx;
		display: flex;
		align-items: center;
		gap: 10rpx;
	}

	.card-badge {
		padding: 5rpx 14rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.22);
		color: #FFFFFF;
		font-size: 19rpx;
	}

	.card-count {
		padding: 5rpx 14rpx;
		border-radius: 999rpx;
		/* 珊瑚朱橙：物种收录数是这一屏最需要被看到的数字 */
		background-color: #E85535;
		border: 1px solid rgba(255, 255, 255, 0.35);
		color: #FFFFFF;
		font-size: 19rpx;
		font-weight: 700;
		box-shadow: 0 6rpx 16rpx rgba(232, 85, 53, 0.35);
	}

	.card-title-wrap {
		position: absolute;
		left: 26rpx;
		right: 146rpx;
		bottom: 26rpx;
	}

	.card-name {
		font-size: 44rpx;
		font-weight: 700;
		line-height: 1.25;
		letter-spacing: 1rpx;
		color: #FFFFFF;
		text-shadow: 0 6rpx 20rpx rgba(0, 0, 0, 0.4);
	}

	.card-sub {
		margin-top: 10rpx;
		font-size: 22rpx;
		line-height: 1.55;
		color: rgba(255, 255, 255, 0.82);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.card-play {
		position: absolute;
		right: 24rpx;
		bottom: 26rpx;
		width: 84rpx;
		height: 84rpx;
		border-radius: 50%;
		background: radial-gradient(circle at 32% 30%, rgba(255, 255, 255, 0.95), rgba(14, 140, 158, 0.8));
		box-shadow: 0 0 30rpx rgba(111, 211, 227, 0.7);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.card-play-icon {
		font-size: 30rpx;
		color: #071E2E;
		margin-left: 4rpx;
	}

	.card-body {
		padding: 24rpx 26rpx 28rpx;
	}

	.metric-row {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		gap: 12rpx;
	}

	.metric {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6rpx;
		padding: 16rpx 6rpx;
		border-radius: 14rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.metric-icon {
		font-size: 26rpx;
	}

	.metric-label {
		font-size: 17rpx;
		line-height: 1.45;
		color: var(--cxk-text-muted, #647d96);
		text-align: center;
	}

	.chain-preview {
		margin-top: 20rpx;
		padding: 18rpx 20rpx;
		border-radius: 16rpx;
		background: linear-gradient(135deg, #08202F 0%, #0C4A60 100%);
	}

	.chain-title {
		font-size: 19rpx;
		line-height: 1.5;
		color: rgba(255, 255, 255, 0.6);
	}

	.chain-line {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6rpx;
		margin-top: 10rpx;
		line-height: 1.6;
	}

	.chain-node {
		font-size: 19rpx;
		color: rgba(255, 255, 255, 0.88);
	}

	.chain-arrow {
		font-size: 18rpx;
		color: #6FD3E3;
	}

	.card-actions {
		display: flex;
		gap: 16rpx;
		margin-top: 22rpx;
	}

	.action-btn {
		flex: 1;
		height: 76rpx;
		border-radius: 999rpx;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 24rpx;
		font-weight: 600;
	}

	.action-btn.ghost {
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.action-btn.primary {
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		box-shadow: 0 8rpx 22rpx rgba(14, 140, 158, 0.28);
	}

	/* ================= 预览弹层 ================= */
	.preview-mask {
		position: fixed;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		z-index: 999;
		background-color: rgba(3, 12, 20, 0.86);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0 30rpx;
	}

	.preview-box {
		width: 100%;
		border-radius: 24rpx;
		overflow: hidden;
		background-color: #0A2438;
	}

	.preview-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 20rpx 22rpx;
	}

	.preview-title {
		font-size: 26rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	.preview-close {
		font-size: 28rpx;
		color: rgba(255, 255, 255, 0.7);
	}

	.preview-video {
		width: 100%;
		height: 400rpx;
		background-color: #000000;
	}

	/* 预览弹层：元信息一行、按钮一行，窄屏也不挤成一团 */
	.preview-foot {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 14rpx;
		padding: 18rpx 22rpx 22rpx;
	}

	.preview-facts {
		display: flex;
		flex-direction: column;
		gap: 6rpx;
	}

	.preview-tip {
		font-size: 20rpx;
		font-weight: 600;
		color: rgba(255, 255, 255, 0.86);
	}

	.preview-source {
		font-size: 18rpx;
		line-height: 1.5;
		color: rgba(255, 255, 255, 0.52);
	}

	.preview-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14rpx;
	}

	.preview-mute {
		flex-shrink: 0;
		padding: 10rpx 20rpx;
		border-radius: 999rpx;
		background-color: rgba(14, 140, 158, 0.32);
		border: 1rpx solid rgba(111, 211, 227, 0.5);
	}

	.preview-mute-text {
		font-size: 20rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	.preview-enter {
		font-size: 22rpx;
		font-weight: 600;
		color: #6FD3E3;
	}

	.page-sign {
		margin-top: 32rpx;
		text-align: center;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	/*
	 * 纪录片时长徽章。
	 * 原来钉在 left: 24rpx / bottom: 26rpx，跟底部居左的 .card-title-wrap 完全重影：
	 * 群系名一长，两行字就叠在一起。现在挪到左上角，和右上角的徽章、
	 * 底部标题形成三角布局；序号水印再往上提一点，两者上下排开互不遮挡。
	 */
	.card-duration {
		position: absolute;
		top: 76rpx;
		left: 20rpx;
		bottom: auto;
		padding: 5rpx 16rpx;
		border-radius: 999rpx;
		background-color: rgba(3, 12, 20, 0.62);
		border: 1rpx solid rgba(111, 211, 227, 0.45);
		font-size: 18rpx;
		font-weight: 600;
		color: #CFF3F7;
	}

	/* ================= 三态兜底：加载 / 错误 / 空态 ================= */
	.biome-state-wrap {
		padding: 28rpx 24rpx 40rpx;
	}

	.biome-error-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 80rpx 36rpx;
		border-radius: 26rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.biome-error-icon {
		font-size: 64rpx;
		margin-bottom: 16rpx;
	}

	.biome-error-title {
		font-size: 30rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 10rpx;
	}

	.biome-error-desc {
		font-size: 24rpx;
		line-height: 1.6;
		color: var(--cxk-text-muted, #647d96);
		text-align: center;
		max-width: 520rpx;
	}

	.biome-retry-btn {
		margin-top: 28rpx;
		padding: 16rpx 44rpx;
		border-radius: 999rpx;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		color: var(--cxk-chip-active-text, #ffffff);
		font-size: 26rpx;
		font-weight: 600;
		box-shadow: 0 8rpx 22rpx rgba(14, 140, 158, 0.28);
	}
</style>
