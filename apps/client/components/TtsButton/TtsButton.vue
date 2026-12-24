<template>
	<view class="tts-btn" :class="[compact ? 'is-compact' : 'is-normal', isActive ? 'is-active' : '']" @click.stop="handleClick">
		<!-- 播放中显示三根跳动的声波竖条，其他状态显示喇叭图标 -->
		<view class="tts-icon" :class="{ 'is-playing': isPlaying }" v-if="isPlaying">
			<view class="wave wave-1"></view>
			<view class="wave wave-2"></view>
			<view class="wave wave-3"></view>
		</view>
		<view class="tts-icon tts-speaker" v-else>
			<view class="speaker-body"></view>
			<view class="speaker-wave" v-if="!compact"></view>
		</view>
		<text class="tts-label" v-if="showLabel">{{ displayLabel }}</text>
	</view>
</template>

<script>
	import { subscribe, toggle, stop } from '@/utils/tts.js'

	/**
	 * 语音播报按钮。
	 *
	 * compact 模式只显示胶囊图标（详情页操作栏、识别结果卡、对话气泡用），
	 * 普通模式显示「喇叭 + 文案」，播放中自动变成「停止播报」并切换成声波动画。
	 * 组件销毁时如果自己正在播，主动停掉，避免离开页面后还有声音（N4）。
	 */
	export default {
		name: 'TtsButton',
		props: {
			ttsId: { type: String, required: true },
			text: { type: String, default: '' },
			label: { type: String, default: '语音讲解' },
			compact: { type: Boolean, default: false },
			/** 播报标题：悬浮控制条左上方展示（物种名 / 文章标题 / "AI 回答"） */
			title: { type: String, default: '' }
		},
		data() {
			return {
				activeId: '',
				playing: false,
				paused: false,
				loading: false,
				unsubscribe: null
			}
		},
		computed: {
			isActive() {
				return this.activeId === this.ttsId
			},
			isPlaying() {
				return this.isActive && this.playing
			},
			isPaused() {
				return this.isActive && this.paused
			},
			showLabel() {
				// 紧凑模式也保留文案：气泡旁的「朗读」必须一眼能看到
				return !!this.displayLabel
			},
			displayLabel() {
				if (this.isActive && this.loading) return '准备中…'
				if (this.isActive && this.paused) return '已暂停'
				if (this.isActive && this.playing) return '停止播报'
				return this.label
			}
		},
		mounted() {
			this.unsubscribe = subscribe((state) => {
				this.activeId = state.activeId
				this.playing = state.playing
				this.paused = state.paused
				this.loading = state.loading
			})
		},
		beforeUnmount() {
			this.cleanup()
		},
		unmounted() {
			this.cleanup()
		},
		methods: {
			cleanup() {
				if (this.unsubscribe) {
					this.unsubscribe()
					this.unsubscribe = null
				}
				// 自己正在播时离开页面要主动收声
				if (this.isActive) stop()
			},
			handleClick() {
				if (!this.text) {
					uni.showToast({ title: '暂无可朗读的内容', icon: 'none' })
					return
				}
				toggle(this.ttsId, this.text, this.title)
			}
		}
	}
</script>

<style scoped>
	/*
	 * 语音按钮同时出现在浅色卡片（文章导语、列表）和深色面板（详情铭牌、食物链）上。
	 * 所以底色用"浮层色"而不是 accent-soft：浅底上是白胶囊 + 青字 + 描边，
	 * 深底上是同一颗白胶囊，两边都有足够对比度；accent-soft 在深色铭牌上会糊成一片。
	 */
	.tts-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: 999rpx;
		background-color: var(--cxk-surface-elevated, #ffffff);
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		color: var(--cxk-accent, #0e7490);
		transition: background-color 0.2s ease, color 0.2s ease;
	}

	.tts-btn.is-normal {
		height: 60rpx;
		padding: 0 24rpx;
		gap: 10rpx;
	}

	.tts-btn.is-compact {
		height: 48rpx;
		padding: 0 16rpx;
		gap: 8rpx;
	}

	/* 播放中：整颗变成实心主题色，和"未播放"一眼可分 */
	.tts-btn.is-active {
		background-color: var(--cxk-accent, #0e7490);
		border-color: var(--cxk-accent, #0e7490);
		color: var(--cxk-chip-active-text, #ffffff);
	}

	.tts-btn:active {
		opacity: 0.86;
	}

	.tts-icon {
		display: flex;
		align-items: center;
		justify-content: center;
	}

	/* 喇叭图标（纯 CSS，避免再引一套 SVG） */
	.tts-speaker {
		width: 26rpx;
		height: 26rpx;
		position: relative;
	}

	.speaker-body {
		width: 10rpx;
		height: 12rpx;
		border-radius: 2rpx;
		background-color: currentColor;
		position: absolute;
		left: 0;
		top: 7rpx;
	}

	.speaker-body::after {
		content: '';
		position: absolute;
		left: 6rpx;
		top: -5rpx;
		width: 0;
		height: 0;
		border-top: 11rpx solid transparent;
		border-bottom: 11rpx solid transparent;
		border-right: 12rpx solid currentColor;
		transform: rotate(180deg);
	}

	.speaker-wave {
		position: absolute;
		right: 0;
		top: 4rpx;
		width: 8rpx;
		height: 18rpx;
		border: 2rpx solid currentColor;
		border-left-color: transparent;
		border-top-color: transparent;
		border-bottom-color: transparent;
		border-radius: 50%;
	}

	/* 播放中的三根声波 */
	.is-playing {
		width: 26rpx;
		height: 26rpx;
		gap: 4rpx;
	}

	.wave {
		width: 4rpx;
		border-radius: 2rpx;
		background-color: currentColor;
		animation: tts-wave 0.9s ease-in-out infinite;
	}

	.wave-1 {
		height: 10rpx;
		animation-delay: 0s;
	}

	.wave-2 {
		height: 18rpx;
		animation-delay: 0.15s;
	}

	.wave-3 {
		height: 12rpx;
		animation-delay: 0.3s;
	}

	@keyframes tts-wave {
		0%,
		100% {
			transform: scaleY(0.45);
		}

		50% {
			transform: scaleY(1);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.tts-btn {
			transition: none;
		}

		.wave {
			animation: none;
		}
	}

	.tts-label {
		font-size: 22rpx;
		font-weight: 600;
		line-height: 1;
		white-space: nowrap;
	}

	.is-compact .tts-label {
		font-size: 20rpx;
	}
</style>
