<template>
	<view class="skeleton-list">
		<!-- 列表卡片骨架：首页热门网格、百科列表首屏共用 -->
		<template v-if="variant === 'card'">
			<view class="skeleton-card" v-for="n in count" :key="'c' + n">
				<view class="skeleton-thumb pulse"></view>
				<view class="skeleton-body">
					<view class="skeleton-line pulse" style="width: 46%"></view>
					<view class="skeleton-line pulse" style="width: 30%; height: 20rpx"></view>
					<view class="skeleton-line pulse" style="width: 88%"></view>
					<view class="skeleton-line pulse" style="width: 66%"></view>
				</view>
			</view>
		</template>

		<!-- 详情骨架：头图 + 标题 + 属性网格 -->
		<template v-else>
			<view class="skeleton-hero pulse"></view>
			<view class="skeleton-detail-body">
				<view class="skeleton-line pulse" style="width: 52%; height: 40rpx"></view>
				<view class="skeleton-line pulse" style="width: 34%"></view>
				<view class="skeleton-grid">
					<view class="skeleton-grid-item pulse" v-for="n in 6" :key="'g' + n"></view>
				</view>
				<view class="skeleton-line pulse" style="width: 100%"></view>
				<view class="skeleton-line pulse" style="width: 94%"></view>
				<view class="skeleton-line pulse" style="width: 72%"></view>
			</view>
		</template>
	</view>
</template>

<script>
	/**
	 * 加载骨架屏（N5：主要异步操作要有加载态）。
	 * 用脉冲动画代替转圈，首屏观感更接近"内容即将出现"。
	 */
	export default {
		name: 'SkeletonList',
		props: {
			count: { type: Number, default: 4 },
			variant: { type: String, default: 'card' }
		}
	}
</script>

<style scoped>
	.skeleton-list {
		display: flex;
		flex-direction: column;
		gap: 20rpx;
	}

	.skeleton-card {
		display: flex;
		align-items: center;
		padding: 20rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 20rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.skeleton-thumb {
		width: 168rpx;
		height: 128rpx;
		border-radius: 12rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
		flex-shrink: 0;
	}

	.skeleton-body {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 14rpx;
		margin-left: 20rpx;
	}

	.skeleton-line {
		height: 24rpx;
		border-radius: 8rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.skeleton-hero {
		width: 100%;
		height: 380rpx;
		border-radius: 0 0 28rpx 28rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.skeleton-detail-body {
		padding: 28rpx;
		display: flex;
		flex-direction: column;
		gap: 18rpx;
	}

	.skeleton-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 16rpx;
		margin: 8rpx 0;
	}

	.skeleton-grid-item {
		height: 128rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	/* WP26：柔和微光扫过，和真卡片的 300ms 上浮衔接 */
	.skeleton-thumb,
	.skeleton-line,
	.skeleton-hero,
	.skeleton-grid-item {
		background-image: linear-gradient(100deg, rgba(255, 255, 255, 0) 25%, rgba(255, 255, 255, 0.38) 50%, rgba(255, 255, 255, 0) 75%);
		background-size: 220% 100%;
		background-repeat: no-repeat;
	}

	.pulse {
		animation: skeleton-shimmer 1.55s ease-in-out infinite, skeleton-breathe 3s ease-in-out infinite;
	}

	@keyframes skeleton-shimmer {
		0% {
			background-position: 120% 0;
		}

		100% {
			background-position: -120% 0;
		}
	}

	@keyframes skeleton-breathe {
		0%,
		100% {
			opacity: 1;
		}

		50% {
			opacity: 0.72;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.pulse {
			animation: none;
		}
	}
</style>
