<script>
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { logWarn, logError } from '@/utils/logger.js'
	import { releaseFeedbackAudio } from '@/utils/sound.js'

	export default {
		onLaunch: function() {
			const settingsStore = useSettingsStore()
			// 启动即恢复字号档位与海洋纹理，并把 --cxk-font-scale 写到 DOM
			settingsStore.load()

			const userStore = useUserStore()
			// 启动就恢复登录态：个人中心、首页入口都能立即拿到用户
			userStore.restore().catch((e) => {
				logWarn('[App] 恢复会话失败', e)
			})
			// request.js 捕获 401 后广播，这里统一清掉 Pinia 状态
			if (typeof uni.$on === 'function') {
				uni.$on('auth:expired', () => userStore.clearSession())
			}
		},
		onShow: function() {
			useSettingsStore().applyToDom()
		},
		onHide: function() {
			// 退后台释放 Web Audio / App-Plus 音频池，避免长期占用音频资源
			releaseFeedbackAudio()
		},
		onError: function(err) {
			logError('[App] 未捕获错误', err)
		}
	}
</script>

<style>
	/* 开源博物多字体（SIL OFL 子集化，本地秒开拉丁学名与几何数字；中文文楷/思源宋体由 settings.js 托管加载） */
	@font-face {
		font-family: 'OceanLatin';
		src: url('/static/fonts/ocean-latin.woff2') format('woff2');
		font-weight: 400 700;
		font-style: italic;
		font-display: swap;
	}

	@font-face {
		font-family: 'OceanNum';
		src: url('/static/fonts/ocean-num.woff2') format('woff2');
		font-weight: 400 800;
		font-style: normal;
		font-display: swap;
	}

	/* 全局设计令牌 + 四阶博物排印字体 + 三套海洋主题 CSS 变量契约（双端通用） */
	page,
	uni-page-body,
	:root {
		/* 兼容旧页 --c-* 变量 */
		--c-primary: #0E8C9E;
		--c-deep: #1A4B5C;
		--c-ink: #14304A;
		--c-mint: #8BC5D6;
		--c-accent: #F2695A;
		--c-bg: #F4F7F9;
		--c-card: #FFFFFF;
		--c-sub: #5B7280;
		--c-muted: #9AABB3;
		--c-line: rgba(26, 75, 92, 0.10);
		--cxk-font-scale: 1.00;

		/* 四阶「雅而不乱」海洋博物排印字体令牌（默认 editorial：文楷标题 + 清透正文 + 博物拉丁 + 几何数字） */
		--cxk-font-display: 'OceanWenKai', 'OceanSerif', 'STKaiti', 'Kaiti SC', 'Songti SC', 'PingFang SC', 'Microsoft YaHei', serif;
		--cxk-font-body: 'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Noto Sans SC', 'Microsoft YaHei', -apple-system, BlinkMacSystemFont, sans-serif;
		--cxk-font-latin: 'OceanLatin', Georgia, 'Times New Roman', serif;
		--cxk-font-num: 'OceanNum', 'DIN Alternate', 'PingFang SC', ui-sans-serif, sans-serif;

		/* 默认主题（caustics · 深海流光）全量 24 个契约变量 */
		--cxk-page-bg: #eef7fa;
		--cxk-surface: rgba(255, 255, 255, 0.94);
		--cxk-surface-sub: #f0f8fb;
		--cxk-surface-elevated: #ffffff;
		--cxk-surface-border: rgba(14, 116, 144, 0.12);
		--cxk-surface-shadow: 0 10rpx 28rpx rgba(13, 59, 102, 0.06);
		--cxk-hero-bg: linear-gradient(135deg, #0b4f6c 0%, #0e7490 55%, #1496b7 100%);
		--cxk-hero-card: linear-gradient(155deg, rgba(13, 59, 102, 0.96) 0%, rgba(14, 116, 144, 0.93) 100%);
		--cxk-text-main: #0f2942;
		--cxk-text-sub: #3b5978;
		--cxk-text-muted: #647d96;
		--cxk-accent: #0e7490;
		--cxk-accent-soft: rgba(14, 116, 144, 0.10);
		--cxk-chip-bg: rgba(255, 255, 255, 0.9);
		--cxk-chip-border: rgba(14, 116, 144, 0.16);
		--cxk-chip-text: #0f2942;
		--cxk-chip-active-bg: linear-gradient(135deg, #0e7490 0%, #0284c7 100%);
		--cxk-chip-active-text: #ffffff;
		--cxk-input-bg: #f4f9fc;
		--cxk-skeleton-bg: #e2eef4;
		--cxk-highlight-bg: linear-gradient(transparent 58%, rgba(56, 189, 248, 0.24) 58%);
		--cxk-highlight-color: #0b4f6c;
		--cxk-nav-bg: #f3f9fc;
		--cxk-nav-text: #0f2942;
	}

	page,
	uni-page-body {
		font-family: var(--cxk-font-body);
		-webkit-font-smoothing: antialiased;
		text-rendering: optimizeLegibility;
		letter-spacing: 0.015em;
		color: var(--cxk-text-main, #0f2942);
		background-color: var(--cxk-page-bg, #eef7fa);
		background-image:
			radial-gradient(circle at 12% 10%, rgba(14, 140, 158, 0.14) 0%, transparent 48%),
			radial-gradient(circle at 86% 28%, rgba(42, 209, 216, 0.10) 0%, transparent 42%),
			radial-gradient(circle at 78% 88%, rgba(14, 116, 144, 0.11) 0%, transparent 52%),
			url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='32' viewBox='0 0 96 32'%3E%3Cpath d='M0 16 Q24 5 48 16 T96 16' fill='none' stroke='%230E8C9E' stroke-opacity='0.09' stroke-width='1.5'/%3E%3Cpath d='M0 26 Q24 18 48 26 T96 26' fill='none' stroke='%232AD1D8' stroke-opacity='0.06' stroke-width='1'/%3E%3C/svg%3E");
		background-attachment: fixed;
		min-height: 100vh;
	}

	view,
	text,
	input {
		box-sizing: border-box;
	}

	/* 1. 全局字号三档无畸变缩放体系 */
	:root[data-font-size="md"],
	[data-font-size="md"] page,
	[data-font-size="md"] uni-page-body {
		--cxk-font-scale: 1.00;
	}
	:root[data-font-size="lg"],
	[data-font-size="lg"] page,
	[data-font-size="lg"] uni-page-body {
		--cxk-font-scale: 1.12;
	}
	:root[data-font-size="xl"],
	[data-font-size="xl"] page,
	[data-font-size="xl"] uni-page-body {
		--cxk-font-scale: 1.26;
	}

	/* 1.5 三套博物排印字体风格切换 */
	:root[data-font-style="editorial"],
	[data-font-style="editorial"] page,
	[data-font-style="editorial"] uni-page-body {
		--cxk-font-display: 'OceanWenKai', 'OceanSerif', 'STKaiti', 'Kaiti SC', 'Songti SC', 'PingFang SC', 'Microsoft YaHei', serif;
		--cxk-font-body: 'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Noto Sans SC', 'Microsoft YaHei', -apple-system, sans-serif;
	}
	:root[data-font-style="classic"],
	[data-font-style="classic"] page,
	[data-font-style="classic"] uni-page-body {
		--cxk-font-display: 'OceanSerif', 'Songti SC', 'STSong', 'Noto Serif CJK SC', Georgia, serif;
		--cxk-font-body: 'OceanSerif', 'Songti SC', 'STSong', 'PingFang SC', 'Microsoft YaHei', serif;
	}
	:root[data-font-style="modern"],
	[data-font-style="modern"] page,
	[data-font-style="modern"] uni-page-body {
		--cxk-font-display: 'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Noto Sans SC', 'Microsoft YaHei', sans-serif;
		--cxk-font-body: 'PingFang SC', 'HarmonyOS Sans SC', 'MiSans', 'Noto Sans SC', 'Microsoft YaHei', sans-serif;
	}

	/* 2. 三大海洋纹理主题（变量 + 立体海水纹理双端通用） */
	/* 主题一：深海流光 caustics（默认） */
	:root[data-texture="caustics"],
	[data-texture="caustics"] page,
	[data-texture="caustics"] uni-page-body {
		--cxk-page-bg: #eef7fa;
		--cxk-surface: rgba(255, 255, 255, 0.94);
		--cxk-surface-sub: #f0f8fb;
		--cxk-surface-elevated: #ffffff;
		--cxk-surface-border: rgba(14, 116, 144, 0.12);
		--cxk-surface-shadow: 0 10rpx 28rpx rgba(13, 59, 102, 0.06);
		--cxk-hero-bg: linear-gradient(135deg, #0b4f6c 0%, #0e7490 55%, #1496b7 100%);
		--cxk-hero-card: linear-gradient(155deg, rgba(13, 59, 102, 0.96) 0%, rgba(14, 116, 144, 0.93) 100%);
		--cxk-text-main: #0f2942;
		--cxk-text-sub: #3b5978;
		--cxk-text-muted: #647d96;
		--cxk-accent: #0e7490;
		--cxk-accent-soft: rgba(14, 116, 144, 0.10);
		--cxk-chip-bg: rgba(255, 255, 255, 0.9);
		--cxk-chip-border: rgba(14, 116, 144, 0.16);
		--cxk-chip-text: #0f2942;
		--cxk-chip-active-bg: linear-gradient(135deg, #0e7490 0%, #0284c7 100%);
		--cxk-chip-active-text: #ffffff;
		--cxk-input-bg: #f4f9fc;
		--cxk-skeleton-bg: #e2eef4;
		--cxk-highlight-bg: linear-gradient(transparent 58%, rgba(56, 189, 248, 0.24) 58%);
		--cxk-highlight-color: #0b4f6c;
		--cxk-nav-bg: #f3f9fc;
		--cxk-nav-text: #0f2942;
	}

	[data-texture="caustics"] page,
	[data-texture="caustics"] uni-page-body {
		background-color: var(--cxk-page-bg, #eef7fa);
		background-image:
			radial-gradient(circle at 12% 10%, rgba(14, 140, 158, 0.14) 0%, transparent 48%),
			radial-gradient(circle at 86% 28%, rgba(42, 209, 216, 0.10) 0%, transparent 42%),
			radial-gradient(circle at 78% 88%, rgba(14, 116, 144, 0.11) 0%, transparent 52%),
			url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='96' height='32' viewBox='0 0 96 32'%3E%3Cpath d='M0 16 Q24 5 48 16 T96 16' fill='none' stroke='%230E8C9E' stroke-opacity='0.09' stroke-width='1.5'/%3E%3Cpath d='M0 26 Q24 18 48 26 T96 26' fill='none' stroke='%232AD1D8' stroke-opacity='0.06' stroke-width='1'/%3E%3C/svg%3E");
	}

	/* 主题二：珍珠浅海 pearl（温润珠光贝母） */
	:root[data-texture="pearl"],
	[data-texture="pearl"] page,
	[data-texture="pearl"] uni-page-body {
		--cxk-page-bg: #f5f9fa;
		--cxk-surface: rgba(255, 253, 250, 0.93);
		--cxk-surface-sub: #edf5f7;
		--cxk-surface-elevated: #fffefe;
		--cxk-surface-border: rgba(26, 115, 130, 0.14);
		--cxk-surface-shadow: 0 10rpx 28rpx rgba(42, 92, 108, 0.07);
		--cxk-hero-bg: linear-gradient(135deg, #1b6b7a 0%, #2b8fa0 55%, #5eb8c4 100%);
		--cxk-hero-card: linear-gradient(155deg, rgba(22, 92, 108, 0.95) 0%, rgba(45, 138, 152, 0.90) 100%);
		--cxk-text-main: #123042;
		--cxk-text-sub: #446275;
		--cxk-text-muted: #6c8594;
		--cxk-accent: #16808f;
		--cxk-accent-soft: rgba(22, 128, 143, 0.11);
		--cxk-chip-bg: rgba(255, 252, 248, 0.92);
		--cxk-chip-border: rgba(26, 115, 130, 0.18);
		--cxk-chip-text: #123042;
		--cxk-chip-active-bg: linear-gradient(135deg, #16808f 0%, #2ea4b3 100%);
		--cxk-chip-active-text: #ffffff;
		--cxk-input-bg: #f7fafb;
		--cxk-skeleton-bg: #e7eff2;
		--cxk-highlight-bg: linear-gradient(transparent 58%, rgba(45, 168, 184, 0.22) 58%);
		--cxk-highlight-color: #0e5e6b;
		--cxk-nav-bg: #f8fbfc;
		--cxk-nav-text: #123042;
	}

	[data-texture="pearl"] page,
	[data-texture="pearl"] uni-page-body {
		background-color: var(--cxk-page-bg, #f5f9fa);
		background-image:
			radial-gradient(circle at 18% 12%, rgba(255, 224, 198, 0.28) 0%, transparent 48%),
			radial-gradient(circle at 84% 78%, rgba(145, 212, 224, 0.22) 0%, transparent 52%),
			radial-gradient(circle at 52% 42%, rgba(255, 238, 220, 0.18) 0%, transparent 45%),
			url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='72' height='28' viewBox='0 0 72 28'%3E%3Cpath d='M0 22 Q18 6 36 22 T72 22' fill='none' stroke='%2316808F' stroke-opacity='0.08' stroke-width='1.3'/%3E%3Cpath d='M0 12 Q18 2 36 12 T72 12' fill='none' stroke='%23C88B68' stroke-opacity='0.06' stroke-width='1'/%3E%3C/svg%3E");
	}

	/* 主题三：静谧深渊 abyss（全站深色夜览模式） */
	:root[data-texture="abyss"],
	[data-texture="abyss"] page,
	[data-texture="abyss"] uni-page-body {
		--cxk-page-bg: #051624;
		--cxk-surface: rgba(11, 35, 54, 0.90);
		--cxk-surface-sub: rgba(15, 48, 72, 0.88);
		--cxk-surface-elevated: #0e2c44;
		--cxk-surface-border: rgba(56, 189, 248, 0.22);
		--cxk-surface-shadow: 0 12rpx 32rpx rgba(0, 8, 18, 0.55);
		--cxk-hero-bg: linear-gradient(135deg, #041320 0%, #092c46 55%, #0e4a6b 100%);
		--cxk-hero-card: linear-gradient(155deg, rgba(6, 26, 44, 0.97) 0%, rgba(12, 54, 82, 0.94) 100%);
		--cxk-text-main: #eaf6fb;
		--cxk-text-sub: #b6d8e6;
		--cxk-text-muted: #7aa5b8;
		--cxk-accent: #38bdf8;
		--cxk-accent-soft: rgba(56, 189, 248, 0.16);
		--cxk-chip-bg: rgba(14, 43, 66, 0.88);
		--cxk-chip-border: rgba(56, 189, 248, 0.26);
		--cxk-chip-text: #d6eff8;
		--cxk-chip-active-bg: linear-gradient(135deg, #0891b2 0%, #0284c7 100%);
		--cxk-chip-active-text: #ffffff;
		--cxk-input-bg: rgba(9, 30, 48, 0.92);
		--cxk-skeleton-bg: rgba(30, 72, 102, 0.72);
		--cxk-highlight-bg: linear-gradient(transparent 58%, rgba(56, 189, 248, 0.28) 58%);
		--cxk-highlight-color: #5eead4;
		--cxk-nav-bg: #071e2e;
		--cxk-nav-text: #eaf6fb;
	}

	[data-texture="abyss"] page,
	[data-texture="abyss"] uni-page-body {
		background-color: var(--cxk-page-bg, #051624);
		background-image:
			radial-gradient(circle at 18% 12%, rgba(14, 165, 233, 0.20) 0%, transparent 48%),
			radial-gradient(circle at 82% 86%, rgba(45, 212, 191, 0.10) 0%, transparent 54%),
			radial-gradient(circle at 50% 45%, rgba(6, 42, 68, 0.45) 0%, transparent 65%),
			url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='88' height='28' viewBox='0 0 88 28'%3E%3Cpath d='M0 14 Q22 4 44 14 T88 14' fill='none' stroke='%2338bdf8' stroke-opacity='0.12' stroke-width='1.3'/%3E%3Cpath d='M0 23 Q22 15 44 23 T88 23' fill='none' stroke='%232dd4bf' stroke-opacity='0.07' stroke-width='1'/%3E%3C/svg%3E");
	}

	/* #ifdef H5 */
	/* 3. 手机浏览器动态地址栏与底部横条安全区适配 */
	uni-page-body {
		min-height: 100vh;
		min-height: 100dvh;
	}

	uni-tabbar .uni-tabbar {
		padding-bottom: env(safe-area-inset-bottom);
		backdrop-filter: blur(16px);
		-webkit-backdrop-filter: blur(16px);
		transition: background-color 0.2s ease, border-color 0.2s ease;
	}

	[data-texture="caustics"] uni-tabbar .uni-tabbar {
		background-color: rgba(255, 255, 255, 0.94) !important;
		border-top: 1px solid rgba(14, 116, 144, 0.12) !important;
	}

	[data-texture="pearl"] uni-tabbar .uni-tabbar {
		background-color: rgba(252, 250, 247, 0.94) !important;
		border-top: 1px solid rgba(26, 115, 130, 0.14) !important;
	}

	[data-texture="abyss"] uni-tabbar .uni-tabbar {
		background-color: rgba(7, 28, 44, 0.94) !important;
		border-top: 1px solid rgba(56, 189, 248, 0.20) !important;
	}

	[data-texture="abyss"] uni-tabbar .uni-tabbar-border {
		background-color: rgba(56, 189, 248, 0.20) !important;
	}

	[data-texture="abyss"] uni-tabbar .uni-tabbar__label {
		letter-spacing: 0.4px;
	}

	[data-texture="abyss"] uni-tabbar .uni-tabbar__label[style*="154, 171, 179"] {
		color: #8ab4c9 !important;
	}

	[data-texture="abyss"] uni-tabbar .uni-tabbar__label[style*="14, 140, 158"] {
		color: #38bdf8 !important;
	}

	/* H5 暗夜模式原生顶栏联动（兜底 TabBar 切换后未自定义顶部导航页面） */
	[data-texture="abyss"] uni-page-head .uni-page-head {
		background-color: var(--cxk-nav-bg, #071e2e) !important;
		color: var(--cxk-nav-text, #eaf6fb) !important;
		border-bottom: 1px solid var(--cxk-surface-border, rgba(56, 189, 248, 0.22));
	}

	[data-texture="abyss"] uni-page-head .uni-page-head__title,
	[data-texture="abyss"] uni-page-head .uni-page-head-btn,
	[data-texture="abyss"] uni-page-head .uni-btn-icon {
		color: var(--cxk-nav-text, #eaf6fb) !important;
	}

	/* H5 暗夜模式系统弹窗联动 */
	[data-texture="abyss"] .uni-modal {
		background-color: var(--cxk-surface-elevated, #0e2c44) !important;
		border: 1px solid var(--cxk-surface-border, rgba(56, 189, 248, 0.22));
	}

	[data-texture="abyss"] .uni-modal__title {
		color: var(--cxk-text-main, #eaf6fb) !important;
	}

	[data-texture="abyss"] .uni-modal__bd {
		color: var(--cxk-text-sub, #b6d8e6) !important;
	}

	[data-texture="abyss"] .uni-modal__textarea {
		color: var(--cxk-text-main, #eaf6fb) !important;
		background-color: var(--cxk-input-bg, rgba(9, 30, 48, 0.92)) !important;
		border: 1px solid var(--cxk-surface-border, rgba(56, 189, 248, 0.22)) !important;
	}

	[data-texture="abyss"] .uni-modal__btn_default {
		color: var(--cxk-text-muted, #7aa5b8) !important;
		background-color: transparent !important;
	}

	[data-texture="abyss"] .uni-modal__btn_primary {
		color: var(--cxk-accent, #38bdf8) !important;
		background-color: transparent !important;
	}

	[data-texture="abyss"] .uni-modal__ft::after,
	[data-texture="abyss"] .uni-modal__btn::after {
		border-color: var(--cxk-surface-border, rgba(56, 189, 248, 0.22)) !important;
	}

	html, body {
		overflow-x: hidden;
		overscroll-behavior-y: none;
		-webkit-text-size-adjust: 100%;
		background-color: var(--cxk-page-bg, #eef7fa);
		color: var(--cxk-text-main, #0f2942);
	}

	/* 宽屏浏览器（电脑/平板横屏 min-width: 768px）精致手机视口居中壳（答辩投影利器！） */
	@media screen and (min-width: 768px) {
		html, body {
			background-color: #061826 !important;
			background-image: radial-gradient(circle at 50% 30%, rgba(14, 140, 158, 0.22) 0%, transparent 65%) !important;
		}

		#app {
			max-width: 430px;
			margin: 0 auto;
			min-height: 100vh;
			min-height: 100dvh;
			position: relative;
			box-shadow: 0 0 60px rgba(0, 0, 0, 0.45);
			overflow-x: hidden;
		}

		uni-tabbar .uni-tabbar,
		uni-page-head .uni-page-head {
			max-width: 430px;
			left: 50% !important;
			right: auto !important;
			transform: translateX(-50%);
		}
	}
	/* #endif */

	/* 4. 全局高光微弹性按钮与卡片交互美化 */
	.btn-primary,
	.foot-btn.primary,
	.submit-btn,
	.action-card {
		box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 8rpx 20rpx rgba(14, 140, 158, 0.22);
		transition: transform 0.15s ease, filter 0.15s ease;
	}
	.btn-primary:active,
	.foot-btn.primary:active,
	.submit-btn:active,
	.action-card:active {
		transform: scale(0.98);
	}

	/* ================= v4.2 · WP26 海洋「水波托举」动效 · 全局动效契约 ================= */
	@keyframes ocean-rise {
		from {
			opacity: 0;
			transform: translate3d(0, 24rpx, 0);
		}

		to {
			opacity: 1;
			transform: translate3d(0, 0, 0);
		}
	}

	@keyframes ocean-pop {
		0% {
			transform: scale(1);
		}

		34% {
			transform: scale(1.28);
		}

		66% {
			transform: scale(0.9);
		}

		100% {
			transform: scale(1);
		}
	}

	@keyframes ocean-shake {
		0%,
		100% {
			transform: translate3d(0, 0, 0);
		}

		20% {
			transform: translate3d(-10rpx, 0, 0);
		}

		40% {
			transform: translate3d(10rpx, 0, 0);
		}

		60% {
			transform: translate3d(-8rpx, 0, 0);
		}

		80% {
			transform: translate3d(8rpx, 0, 0);
		}
	}

	@keyframes ocean-fade {
		from {
			opacity: 0.25;
		}

		to {
			opacity: 1;
		}
	}

	/* 单卡片入场：仅 transform + opacity，禁止驱动 height / margin / top */
	.ocean-rise {
		animation: ocean-rise 300ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
	}

	.skin-fade {
		animation: ocean-fade 260ms ease;
	}

	.fav-pop {
		animation: ocean-pop 420ms cubic-bezier(0.22, 1, 0.36, 1);
	}

	.error-shake {
		animation: ocean-shake 320ms ease-in-out;
	}

	/* AI 问答工具轨迹卡片出现时上浮渐入（每张卡片进入文档时只触发一次） */
	.tools-card {
		animation: ocean-rise 300ms cubic-bezier(0.22, 1, 0.36, 1) backwards;
	}

	/* 主题切换柔切：页底与卡片表面统一 260ms ease，保留主题变量体系 */
	html,
	body,
	page,
	uni-page-body {
		transition: background-color 260ms ease, color 260ms ease;
	}

	.search-capsule,
	.geo-capsule,
	.feed-card,
	.geo-rec-card,
	.biome-entry,
	.daily-card,
	.display-settings-card,
	.font-preview-box,
	.note-card,
	.hero-card,
	.section-card,
	.tide-card,
	.receipt-box,
	.action-btn,
	.action-chip-card,
	.tools-card,
	.channel-chip {
		transition: background-color 260ms ease, border-color 260ms ease, color 260ms ease, box-shadow 260ms ease;
	}

	@media (prefers-reduced-motion: reduce) {

		.ocean-rise,
		.skin-fade,
		.fav-pop,
		.error-shake,
		.tools-card {
			animation: none !important;
		}
	}
</style>
