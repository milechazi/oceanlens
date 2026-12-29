<template>
	<view class="viewer-page">
		<web-view v-if="viewerUrl" class="viewer-webview" :src="viewerUrl" @error="onViewerError"></web-view>
		<view v-else class="viewer-error">
			<text class="viewer-error-title">三维查看器暂时不可用</text>
			<text class="viewer-error-text">模型地址缺失，请返回物种详情页重试。</text>
		</view>
	</view>
</template>

<script>
	/** uni-app 各端对 query 的解码行为不一致，这里统一兜一层：带了 % 才尝试解码 */
	function decodeOption(value) {
		const raw = String(value || '')
		if (raw.indexOf('%') < 0) return raw
		try {
			return decodeURIComponent(raw)
		} catch (error) {
			return raw
		}
	}

	export default {
		data() {
			return { viewerUrl: '' }
		},
		/**
		 * 独立三维查看器页：整页只承载一个 web-view。
		 * 查看器地址（含 model/preview/meta 三件套参数）由物种详情页按 SERVER_ORIGIN / 同源口径拼好后传进来，
		 * 这一页不重复拼地址，避免两处 origin 规则不一致。
		 */
		onLoad(options) {
			const url = decodeOption(options && options.url)
			// #ifdef H5
			// 查看器响应带 X-Frame-Options: DENY，H5 的 iframe 会被拦，整页打开；replace 让返回键直接回详情页
			if (url) {
				window.location.replace(url)
				return
			}
			// #endif
			this.viewerUrl = url
			const name = decodeOption(options && options.name)
			if (name && typeof uni !== 'undefined' && uni.setNavigationBarTitle) {
				uni.setNavigationBarTitle({ title: name + ' · 三维模型' })
			}
		},
		methods: {
			onViewerError() {
				uni.showToast({ title: '三维查看器加载失败，请重试', icon: 'none' })
			}
		}
	}
</script>

<style scoped>
	.viewer-page {
		width: 100%;
		height: 100vh;
		background: #031521;
	}

	.viewer-webview {
		width: 100%;
		height: 100%;
	}

	.viewer-error {
		display: flex;
		width: 100%;
		height: 100%;
		padding: 48rpx;
		align-items: center;
		justify-content: center;
		flex-direction: column;
		gap: 16rpx;
		background: linear-gradient(160deg, #0c526d, #020d18);
		color: #e9fbff;
		text-align: center;
	}

	.viewer-error-title {
		font-size: 34rpx;
		font-weight: 700;
	}

	.viewer-error-text {
		font-size: 25rpx;
		color: rgba(233, 251, 255, 0.7);
	}
</style>
