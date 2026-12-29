<template>
	<view class="species-card" @click="handleSelect">
		<view class="thumb-wrap">
			<image class="thumb" :src="imageSrc" mode="aspectFill" lazy-load @error="onImageError"></image>
			<view class="local-flag" v-if="isLocal">闽海特色</view>
		</view>

		<view class="body">
			<view class="title-row">
				<!-- 有高亮节点时走 rich-text，否则纯文本，避免多包一层影响排版 -->
				<rich-text v-if="nameNodes" class="name" :nodes="nameNodes"></rich-text>
				<text v-else class="name">{{ item.name }}</text>
				<text class="fav-mark" v-if="favorited">♥</text>
			</view>

			<view class="latin" v-if="item.latinName">{{ item.latinName }}</view>

			<view class="tag-row">
				<!-- 珊瑚橙 = 需要注意（濒危等级 / 高危慎触），深海青 = 生境与类群属性 -->
				<text class="grade-pill orange" v-if="isEndangered">{{ iucnCode }} {{ iucnLabel }}</text>
				<text class="grade-pill orange" v-if="safetyLevel === 'danger'">⚠️ {{ safetyShort }}</text>
				<text class="grade-pill cyan" v-if="isLocal">🌊 闽海特有</text>
				<text class="grade-pill cyan" v-else>{{ groupText }}</text>
				<text class="zone-pill" v-if="zoneName">{{ zoneName }}</text>
				<IucnBadge v-if="!isEndangered && iucnCode" :code="iucnCode" :label="iucnLabel" size="sm"></IucnBadge>
				<text class="safety-pill" v-if="safetyLevel === 'caution'" :style="{ color: safetyColor, backgroundColor: safetyBg }">
					{{ safetyShort }}
				</text>
			</view>

			<view v-if="descNodes" class="desc">
				<rich-text :nodes="descNodes"></rich-text>
			</view>
			<view v-else-if="descText" class="desc">{{ descText }}</view>
		</view>
	</view>
</template>

<script>
	/**
	 * 物种卡片：首页热门、百科列表、相似物种都用它，保证一屏内的信息密度一致。
	 * 图片加载失败统一回退本地占位图，断网时不会出现破图。
	 */
	export default {
		name: 'SpeciesCard',
		props: {
			item: { type: Object, default: () => ({}) },
			favorited: { type: Boolean, default: false },
			nameNodes: { type: [String, Array], default: null },
			descNodes: { type: [String, Array], default: null }
		},
		data() {
			return { broken: false }
		},
		computed: {
			/** 是否属于需要橙色强调的受威胁等级 */
			isEndangered() {
				return ['CR', 'EN', 'VU'].indexOf(this.iucnCode) >= 0
			},
			imageSrc() {
				if (this.broken) return '/static/species/placeholder-1.png'
				return this.item.thumb || this.item.image || '/static/species/placeholder-1.png'
			},
			isLocal() {
				return this.item.local === true
			},
			groupText() {
				return this.item.groupName || this.item.category || '未分类'
			},
			iucnCode() {
				const iucn = this.item.iucn
				return (iucn && iucn.code) || this.item.iucnCode || ''
			},
			iucnLabel() {
				const iucn = this.item.iucn
				return (iucn && iucn.label) || this.item.iucnLabel || ''
			},
			descText() {
				return this.item.summary || this.item.desc || ''
			},
			zoneName() {
				const zone = this.item.habitatZone
				return zone && zone.name ? zone.name : ''
			},
			safetyLevel() {
				const safety = this.item.safety
				return (safety && safety.level) || 'safe'
			},
			safetyColor() {
				const safety = this.item.safety || {}
				if (safety.color) return safety.color
				return this.safetyLevel === 'danger' ? '#D92D20' : '#B54708'
			},
			safetyBg() {
				const safety = this.item.safety || {}
				if (safety.bg) return safety.bg
				return this.safetyLevel === 'danger' ? '#FEF3F2' : '#FFFAEB'
			},
			safetyShort() {
				if (this.safetyLevel === 'danger') return '剧毒勿触'
				if (this.safetyLevel === 'caution') return '留意夹刺'
				return ''
			}
		},
		methods: {
			onImageError() {
				if (!this.broken) this.broken = true
			},
			handleSelect() {
				this.$emit('select', this.item)
			}
		}
	}
</script>

<style scoped>
	.species-card {
		position: relative;
		display: flex;
		align-items: stretch;
		padding: 24rpx;
		border-radius: 24rpx;
		overflow: hidden;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
		margin-bottom: 24rpx;
	}

	/* 顶部细微流光色带 */
	.species-card::before {
		content: '';
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		height: 3rpx;
		background: linear-gradient(90deg, rgba(14, 140, 158, 0) 0%, rgba(111, 211, 227, 0.85) 38%, rgba(14, 140, 158, 0) 100%);
	}

	/* 右侧柔光水纹圆弧 */
	.species-card::after {
		content: '';
		position: absolute;
		right: -50rpx;
		bottom: -60rpx;
		width: 190rpx;
		height: 190rpx;
		border-radius: 50%;
		background: radial-gradient(circle, rgba(14, 140, 158, 0.1) 0%, rgba(14, 140, 158, 0) 72%);
		pointer-events: none;
	}

	.species-card:active {
		background: var(--cxk-surface-sub, #f0f8fb);
	}

	.thumb-wrap {
		position: relative;
		z-index: 2;
		width: 180rpx;
		height: 180rpx;
		border-radius: 16rpx;
		overflow: hidden;
		flex-shrink: 0;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.thumb {
		width: 100%;
		height: 100%;
	}

	.local-flag {
		position: absolute;
		left: 0;
		bottom: 0;
		padding: 4rpx 12rpx;
		font-size: 18rpx;
		color: #FFFFFF;
		background-color: rgba(242, 105, 90, 0.92);
		border-radius: 0 12rpx 0 12rpx;
	}

	.body {
		position: relative;
		z-index: 2;
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		justify-content: center;
		margin-left: 20rpx;
	}

	.title-row {
		display: flex;
		align-items: center;
	}

	.name {
		font-family: var(--cxk-font-display);
		font-size: 32rpx;
		font-weight: 700;
		letter-spacing: 0.5rpx;
		color: var(--cxk-text-main, #0f2942);
		line-height: 1.35;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.fav-mark {
		margin-left: 10rpx;
		font-size: 24rpx;
		color: #F2695A;
		flex-shrink: 0;
	}

	.latin {
		margin-top: 6rpx;
		font-family: var(--cxk-font-latin);
		font-size: 23rpx;
		font-style: italic;
		color: var(--cxk-text-muted, #647d96);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tag-row {
		display: flex;
		align-items: center;
		gap: 10rpx;
		margin-top: 12rpx;
		flex-wrap: wrap;
	}

	.zone-pill {
		padding: 4rpx 14rpx;
		font-size: 20rpx;
		color: var(--cxk-text-sub, #3b5978);
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 999rpx;
	}

	.safety-pill {
		padding: 4rpx 14rpx;
		font-size: 20rpx;
		font-weight: 600;
		border-radius: 999rpx;
	}

	.group-pill {
		padding: 4rpx 14rpx;
		font-size: 20rpx;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border-radius: 999rpx;
	}

	.desc {
		margin-top: 14rpx;
		font-size: 23rpx;
		line-height: 1.62;
		color: var(--cxk-text-sub, #3b5978);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.grade-pill {
		font-size: 18rpx;
		font-weight: 700;
		padding: 3rpx 12rpx;
		border-radius: 8rpx;
	}

	.grade-pill.orange {
		color: #E85535;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px solid rgba(232, 85, 53, 0.3);
	}

	.grade-pill.cyan {
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1px solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		font-weight: 600;
	}
</style>
