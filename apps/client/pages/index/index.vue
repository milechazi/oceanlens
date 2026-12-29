<template>
	<view class="home-page">
		<!-- 深海焦散光斑背景 -->
		<view class="sea-bg">
			<view class="caustic c1"></view>
			<view class="caustic c2"></view>
			<view class="caustic c3"></view>
			<view class="sea-ripple"></view>
		</view>

		<!-- Android 自定义顶栏滚动防撞状态栏安全遮罩条 -->
		<view class="status-bar-guard" v-if="statusBarHeight > 0" :style="{ height: statusBarHeight + 'px' }"></view>

		<!-- B站式主题皮肤顶栏：从状态栏一直包到频道栏 -->
		<view class="bili-skin-header" :class="'skin-' + themeTexture"
			:style="{ paddingTop: headerPaddingTop }">
			<image v-if="skinReady" :key="themeTexture" class="skin-bg-img skin-fade" :src="skinBannerSrc" mode="aspectFill" @error="onSkinImgError"></image>
			<view class="skin-veil"></view>

			<view class="skin-content">
				<view class="search-row">
					<view class="search-capsule">
						<image class="search-icon" src="/static/icons/search.svg" mode="aspectFit"></image>
						<input class="search-input" type="text" placeholder="搜 300+ 海洋与潮间带生灵、俗称、群系…"
							placeholder-class="search-ph" v-model="searchText" confirm-type="search" @confirm="handleSearch" />
					</view>
					<view class="quick-btn" @click="goIdentify">
						<text class="quick-text">📷 识物</text>
					</view>
					<view class="quick-btn theme" @click="cycleTheme">
						<text class="quick-text">🎨 换肤</text>
					</view>
				</view>

				<scroll-view class="channel-scroll" scroll-x enable-flex :show-scrollbar="false">
					<view class="channel-track">
						<view class="channel-chip" v-for="item in channels" :key="item.key" :class="{ active: tab === item.key }"
							@click="switchTab(item.key)">
							<text class="channel-emoji">{{ item.emoji }}</text>
							<text class="channel-name">{{ item.name }}</text>
						</view>
						<view class="channel-ink" :class="{ 'is-ready': channelInkReady }"
							:style="{ transform: 'translate3d(' + channelInkX + 'px, 0, 0)' }"></view>
					</view>
				</scroll-view>
			</view>
		</view>

		<!-- 首屏精选（仅综合推荐）：下列数值均为启动延迟；单卡 300ms。今日卡 180+300=480ms，群系第 5 卡 120+140+300=560ms -->
		<block v-if="tab === 'all'">
			<!-- WP19 顶部轻量海况、潮汐与场景定位胶囊 -->
			<view class="geo-capsule ocean-rise" :class="'geo-level-' + geoSuitLevel" @click="goScene">
				<view class="geo-cap-left">
					<view class="geo-cap-top">
						<text class="geo-cap-pin">📍</text>
						<text class="geo-cap-loc">{{ geoLocationName }}</text>
						<text class="geo-cap-badge" v-if="geoSuitBadge">{{ geoSuitBadge }}</text>
					</view>
					<text class="geo-cap-sub">{{ geoBriefLine }}</text>
					<text v-if="geoSafetyNotice" class="geo-safety-notice">{{ geoSafetyNotice }}</text>
				</view>
				<view class="geo-cap-right">
					<text class="geo-cap-action">场景海况 ›</text>
				</view>
			</view>

			<swiper v-if="bannerList.length" class="hero-banner ocean-rise" style="animation-delay: 60ms" indicator-dots autoplay circular :interval="4600"
				indicator-color="rgba(255,255,255,0.4)" indicator-active-color="#FFFFFF">
				<swiper-item v-for="item in bannerList" :key="item.id" @click="onBannerClick(item)">
					<view class="banner-card">
						<image lazy-load v-if="item.image" class="banner-img" :src="item.image" mode="aspectFill"
							@error="onBannerImageError(item)"></image>
						<view class="banner-shade"></view>
						<view class="banner-text">
							<view class="banner-title">{{ item.title }}</view>
							<view class="banner-sub">{{ item.subtitle }}</view>
						</view>
					</view>
				</swiper-item>
			</swiper>

			<!-- WP19 基于当前经纬度 + 观察点 + 实时海况的智能生物推荐 -->
			<block v-if="geoRecommendedSpecies.length">
				<view class="section-head">
					<text class="section-title">📍 此刻附近推荐生物</text>
					<text class="section-more" @click="goScene">切换定位 / 查潮汐 ›</text>
				</view>
				<scroll-view class="geo-rec-scroll" scroll-x enable-flex :show-scrollbar="false">
					<view class="geo-rec-card ocean-rise" v-for="(sp, gi) in geoRecommendedSpecies" :key="'gr-' + sp.id"
						:style="{ animationDelay: (120 + gi * 35) + 'ms' }" @click="goDetail(sp)">
						<view class="geo-rec-cover">
							<image lazy-load class="geo-rec-img" :src="sp.thumb || sp.image" mode="aspectFill" @error="onGeoSpeciesErr(sp)"></image>
							<view class="geo-rec-badge" v-if="sp.iucn">
								<IucnBadge :code="sp.iucn.code" :label="sp.iucn.label" size="sm"></IucnBadge>
							</view>
						</view>
						<view class="geo-rec-body">
							<view class="geo-rec-name">{{ sp.name }}</view>
							<view class="geo-rec-reason">{{ sp.primaryReason }}</view>
						</view>
					</view>
				</scroll-view>
			</block>

			<view class="section-head">
				<text class="section-title">五大生物群系专题馆</text>
				<text class="section-more" @click="goBiomeTab">全部 ›</text>
			</view>
			<scroll-view class="biome-scroll" scroll-x enable-flex :show-scrollbar="false">
				<view class="biome-entry ocean-rise" v-for="(item, bi) in biomes" :key="item.key"
					:style="{ animationDelay: (120 + bi * 35) + 'ms' }" @click="goBiome(item)">
					<image lazy-load class="biome-entry-img" :src="item.coverImage" mode="aspectFill" @error="onBiomeImgError(item)"></image>
					<view class="biome-entry-shade"></view>
					<view class="biome-entry-info">
						<text class="biome-entry-badge">{{ item.badge }}</text>
						<text class="biome-entry-name">{{ item.name }}</text>
						<text class="biome-entry-count">🐠 {{ item.speciesCount }} 种</text>
					</view>
				</view>
			</scroll-view>

			<view class="daily-card ocean-rise" style="animation-delay: 180ms" v-if="daily" @click="goDetail(daily)">
				<image lazy-load class="daily-img" :src="daily.thumb || daily.image" mode="aspectFill" @error="onDailyImgError"></image>
				<view class="daily-shade"></view>
				<view class="daily-badge">
					<IucnBadge :code="daily.iucn && daily.iucn.code" :label="daily.iucn && daily.iucn.label" size="sm"></IucnBadge>
				</view>
				<view class="daily-info">
					<view class="daily-label">今日海洋生灵 · SPECIES OF THE DAY</view>
					<view class="daily-name">{{ daily.name }}</view>
					<view class="daily-latin">{{ daily.latinName }}</view>
					<view class="daily-fact">{{ dailyFact }}</view>
					<view class="daily-actions">
						<TtsButton :tts-id="'daily-' + daily.id" :text="dailyTtsText" label="听今日物种" compact></TtsButton>
						<view class="daily-play" v-if="daily.videoUrl" @click.stop="openSpeciesVideo(daily)">
							<text>🎬 看实拍短片</text>
						</view>
					</view>
				</view>
			</view>
		</block>

		<!-- 双列瀑布流 -->
		<view class="section-head flow-head">
			<text class="section-title">{{ currentChannelName }}</text>
			<text class="section-more">{{ feed.length }} 条 · 第 {{ page }} 页</text>
		</view>

		<view v-if="loading && !feed.length" class="feed-state-wrap">
			<SkeletonList :count="4" variant="card" />
		</view>

		<view v-else-if="errorMsg && !feed.length" class="feed-state-wrap">
			<view class="feed-error-card">
				<text class="feed-error-icon">⚠️</text>
				<text class="feed-error-title">推荐流加载失败</text>
				<text class="feed-error-desc">{{ errorMsg }}</text>
				<view class="feed-retry-btn" @click="() => retryLoad()">重新加载</view>
			</view>
		</view>

		<view v-else-if="!feed.length" class="feed-state-wrap">
			<EmptyState title="当前频道暂无推荐内容" description="换个频道或刷新试试吧" action-text="重新加载"
				@action="() => retryLoad()" />
		</view>

		<block v-else>
			<view class="waterfall">
				<view class="column" v-for="(column, ci) in columns" :key="'col' + ci">
					<view class="feed-card ocean-rise" :class="['card-' + item.cardType, { 'feed-reveal-wait': feedRevealPending }]" v-for="(item, idx) in column"
						:key="item.cardType + '-' + item.id + '-' + ci + '-' + idx + '-' + feedGeneration"
						:style="{ animationDelay: cardRevealDelay(item) + 'ms' }" @click="onCardClick(item)">
						<block v-if="item.cardType === 'video'">
							<view class="video-cover">
								<image lazy-load class="cover-img" :src="item.cover" mode="aspectFill" @error="onCardCoverError(item)"></image>
								<view class="cover-shade"></view>
								<view class="play-btn">▶</view>
								<text class="video-tag">🎬 生态影像</text>
								<text class="video-duration">{{ item.duration }}</text>
							</view>
							<view class="card-body">
								<view class="tag-row" v-if="cardTags(item).length">
									<text v-for="(tag, ti) in cardTags(item)" :key="'vt' + ti" :class="'tag-' + tag.type">{{ tag.text }}</text>
								</view>
								<view class="card-title">{{ item.title }}</view>
								<view class="card-sub">{{ item.subtitle }}</view>
							</view>
						</block>

						<block v-else-if="item.cardType === 'biome'">
							<view class="biome-cover">
								<image lazy-load class="cover-img" :src="item.cover" mode="aspectFill" @error="onCardCoverError(item)"></image>
								<view class="cover-shade"></view>
								<text class="biome-card-badge">🌊 群系专题</text>
								<text class="biome-card-name">{{ item.title }}</text>
							</view>
							<view class="card-body">
								<view class="tag-row" v-if="cardTags(item).length">
									<text v-for="(tag, ti) in cardTags(item)" :key="'bt' + ti" :class="'tag-' + tag.type">{{ tag.text }}</text>
								</view>
								<view class="card-sub">{{ item.subtitle }}</view>
								<view class="card-pills">
									<text class="pill">{{ item.depthLabel }}</text>
									<text class="pill">{{ item.speciesCount }} 种</text>
								</view>
							</view>
						</block>

						<block v-else-if="item.cardType === 'article'">
							<view class="article-cover">
								<image lazy-load class="cover-img" :src="item.cover" mode="aspectFill" @error="onCardCoverError(item)"></image>
								<text class="article-tag">📖 {{ item.category }} · {{ item.badge }}</text>
							</view>
							<view class="card-body">
								<view class="tag-row" v-if="cardTags(item).length">
									<text v-for="(tag, ti) in cardTags(item)" :key="'at' + ti" :class="'tag-' + tag.type">{{ tag.text }}</text>
								</view>
								<view class="card-title">{{ item.title }}</view>
								<view class="card-sub">{{ item.subtitle }}</view>
							</view>
						</block>

						<block v-else>
							<view class="species-cover">
								<image lazy-load class="cover-img" :src="item.cover" mode="aspectFill" @error="onCardCoverError(item)"></image>
								<view class="species-badge">
									<IucnBadge :code="item.iucn && item.iucn.code" :label="item.iucn && item.iucn.label" size="sm"></IucnBadge>
								</view>
							</view>
							<view class="card-body">
								<view class="tag-row" v-if="cardTags(item).length">
									<text v-for="(tag, ti) in cardTags(item)" :key="'st' + ti" :class="'tag-' + tag.type">{{ tag.text }}</text>
								</view>
								<view class="card-title">{{ item.title }}</view>
								<view class="card-latin">{{ item.latinName }}</view>
								<view class="card-sub">💡 {{ item.subtitle }}</view>
							</view>
						</block>
					</view>
				</view>
			</view>

			<view class="feed-footer">
				<text v-if="loading">加载中…</text>
				<text v-else-if="loadingMore">正在加载更多内容…</text>
				<view v-else-if="loadMoreError" class="load-more-error" @click="() => retryLoadMore()">
					<text>{{ loadMoreError }}，点击重试</text>
				</view>
				<text v-else-if="hasMore">上拉加载更多</text>
				<text v-else>已经到底啦 · 共 {{ feed.length }} 条</text>
			</view>
		</block>

		<view class="refresh-fab" @click="shuffleFeed">
			<text class="fab-icon">🔄</text>
			<text class="fab-text">换一批</text>
		</view>

		<!-- 视频速览剧场 -->
		<view class="video-modal" v-if="activeVideo" @click="closeVideo">
			<view class="modal-box" @click.stop>
				<view class="modal-head">
					<view class="modal-titles">
						<view class="modal-title-row">
							<text class="modal-title">{{ activeVideo.title }}</text>
							<text class="modal-duration">{{ activeVideo.duration || '00:15' }}</text>
						</view>
						<text class="modal-sub">{{ activeVideo.subtitle }}</text>
					</view>
					<text class="modal-close" @click="closeVideo">✕</text>
				</view>
				<video class="modal-video" :src="activeVideo.videoUrl" :poster="activeVideo.cover" controls autoplay loop
					:muted="modalMuted" object-fit="cover" @error="onModalVideoError"></video>
				<view class="modal-foot">
					<!-- 署名单独占一行：作者名常常长达三四十字，和按钮挤一行必然被截断 -->
					<view class="modal-source" v-if="activeVideo.videoAuthor || activeVideo.videoLicense">
						<text class="modal-source-text">📽️ {{ activeVideo.videoAuthor || 'Wikimedia Commons' }} · {{ activeVideo.videoLicense || 'CC 开放许可' }}</text>
					</view>
					<view class="modal-actions">
						<view class="modal-mute" @click="toggleModalMuted">
							<text class="modal-mute-text">{{ modalMuted ? '🔇 开启声音' : '🔊 已开声音' }}</text>
						</view>
						<!-- 点语音解说时先把视频静音，避免两路声音打架 -->
						<view class="modal-tts" @click="muteForTts">
							<TtsButton v-if="activeVideo.readText" :tts-id="'feed-' + activeVideo.id" :text="activeVideo.readText"
								label="语音解说" compact></TtsButton>
						</view>
						<view class="modal-enter" @click="goFromVideo">
							<text>{{ activeVideo.speciesId ? '查看物种完整图鉴 →' : '进入群系专题馆 →' }}</text>
						</view>
					</view>
				</view>
			</view>
		</view>

		<PrivacyPopup />
	</view>
</template>

<script>
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { useSearchStore } from '@/stores/search.js'
	import { fetchHomeData, fetchBiomes, fetchHomeFeed } from '@/api/species.js'
	import { useSettingsStore, THEME_TEXTURES } from '@/stores/settings.js'
	import { useLocationStore } from '@/stores/location.js'
	import { stop } from '@/utils/tts.js'
	import { playFeedback } from '@/utils/sound.js'

	/**
	 * 主题插画已由 WP13a 生成落盘（static/theme/header-*.jpg），启用沉浸式插画顶栏。
	 */
	const THEME_IMG_READY = true

	/** 五大频道 */
	const CHANNELS = [
		{ key: 'all', emoji: '🔥', name: '综合推荐' },
		{ key: 'video', emoji: '🎬', name: '生态影像' },
		{ key: 'biome', emoji: '🌊', name: '群系奇观' },
		{ key: 'article', emoji: '📖', name: '科普专栏' },
		{ key: 'local', emoji: '🐬', name: '闽海生灵' }
	]

	/** 群系专题馆路径：WP10c 会在 routes 里登记 BIOME，这里做一次兜底拼接 */
	function biomeRoute(key) {
		const base = ROUTES.BIOME
		return base + '?key=' + encodeURIComponent(key)
	}

	function detectStatusBarHeight() {
		let h = 0
		try {
			const info = uni.getSystemInfoSync()
			if (info && Number(info.statusBarHeight) > 0) h = Number(info.statusBarHeight)
		} catch (e) {}
		// #ifdef APP-PLUS
		try {
			if (typeof plus !== 'undefined' && plus.navigator && typeof plus.navigator.getStatusbarHeight === 'function') {
				const ph = Number(plus.navigator.getStatusbarHeight())
				if (ph > h) h = ph
			}
		} catch (e) {}
		// #endif
		return h
	}

	export default {
		setup() {
			return {
				searchStore: useSearchStore(),
				settingsStore: useSettingsStore(),
				locationStore: useLocationStore()
			}
		},
		data() {
			return {
				channels: CHANNELS,
				tab: 'all',
				// 同步初始化状态栏安全区高度，防止 Android 冷启动首帧搜索栏上顶撞状态栏
				statusBarHeight: detectStatusBarHeight(),
				searchText: '',
				// 主题插画可用性与开关共同决定是否渲染 <image>，失败时交给渐变兜底
				skinReady: THEME_IMG_READY,
				bannerList: [],
				biomes: [],
				daily: null,
				dailyBroken: false,
				feed: [],
				page: 1,
				pageSize: 12,
				seed: Date.now(),
				hasMore: true,
				loading: true,
				loadingMore: false,
				errorMsg: '',
				loadMoreError: '',
				activeVideo: null,
				feedGeneration: 0,
				// 默认首页停留时瀑布流在屏外：首批卡片先挂起，滚入视口再逐行入场
				feedRevealPending: true,
				channelInkX: 0,
				channelInkReady: false,
				// 自动播放默认静音：移动端浏览器会拦截"有声自动播放"
				modalMuted: true
			}
		},
		computed: {
			/** 顶部沉浸式安全区留白：Android 至少让开状态栏 + 8px，H5 兜底 20rpx */
			headerPaddingTop() {
				if (this.statusBarHeight > 0) return (this.statusBarHeight + 8) + 'px'
				return 'calc(var(--status-bar-height, 0px) + 20rpx)'
			},
			/** 当前主题皮肤 id（caustics / pearl / abyss） */
			themeTexture() {
				return this.settingsStore.themeTexture
			},
			/** 主题插画地址；WP13a 产出前 404 → onSkinImgError 关掉 <image>，只留渐变 */
			skinBannerSrc() {
				return '/static/theme/header-' + this.themeTexture + '.jpg'
			},
			geoLocationName() {
				return this.locationStore.displayLocation || '泉州洛阳桥红树林'
			},
			geoSuitLevel() {
				return (this.locationStore.suitability && this.locationStore.suitability.level) || 'unknown'
			},
			/** 首页只渲染 badge，good 是「干潮窗口外 · 暂勿下滩」的安全降级，不能只显示中性的「窗口外」 */
			geoSuitBadge() {
				if (this.geoSuitLevel === 'good') return '暂勿下滩 · 谨慎观察'
				return (this.locationStore.suitability && this.locationStore.suitability.badge) || ''
			},
			geoSafetyNotice() {
				if (this.geoSuitLevel === 'good') return '当前在干潮窗口外，暂勿下滩，仅限高处岸线观察。'
				if (this.geoSuitLevel === 'optimal' || this.geoSuitLevel === 'safe') return '仅供干潮窗口参考，先核实现场风浪和开放限制。'
				if (this.geoSuitLevel === 'danger') return '海况危险，暂勿下滩，请远离滩涂、礁石和迎浪堤岸。'
				if (this.geoSuitLevel === 'caution') return '请谨慎观测，不下滩，远离水线和低洼滩涂。'
				return ''
			},
			geoBriefLine() {
				const parts = []
				if (this.locationStore.shortWeatherText) parts.push(this.locationStore.shortWeatherText)
				const low = this.locationStore.suitability && this.locationStore.suitability.nextLowTide
				if (low && low.time) parts.push('干潮 ' + low.time)
				if (!parts.length) {
					return this.locationStore.loading ? '正在获取实时海况与周边潮汐…' : '点击进入场景定位页查看海况、潮汐与周边实景'
				}
				return parts.join(' · ')
			},
			geoRecommendedSpecies() {
				return (this.locationStore.recommendedSpecies || []).slice(0, 8)
			},
			currentChannelName() {
				const hit = CHANNELS.find((item) => item.key === this.tab)
				return hit ? hit.name : '综合推荐'
			},
			dailyFact() {
				const daily = this.daily
				if (!daily) return ''
				if (Array.isArray(daily.funFacts) && daily.funFacts.length) return daily.funFacts[0]
				return daily.summary || daily.desc || ''
			},
			dailyTtsText() {
				const daily = this.daily
				if (!daily) return ''
				const parts = [daily.name]
				if (daily.groupName) parts.push('，属于' + daily.groupName)
				if (daily.summary) parts.push('。' + daily.summary)
				if (this.dailyFact && this.dailyFact !== daily.summary) parts.push('。' + this.dailyFact)
				return parts.join('')
			},
			/** 双列：按奇偶拆列，形成高度不齐的瀑布流 */
			columns() {
				const left = []
				const right = []
				this.feed.forEach((item, index) => {
					if (index % 2 === 0) left.push(item)
					else right.push(item)
				})
				return [left, right]
			}
		},
		created() {
			// 请求序号只是内部并发控制，不参与渲染，放在 data 里会让每次自增都触发一次视图层同步
			this._reqSeq = 0
			this._channelInkShown = false
			this._channelInkTimer = null
			this._feedRevealObserver = null
			this._feedRevealFallbackTimer = null
		},
		onReady() {
			// 频道下划线依赖真实布局宽度；字体加载完成后补测一次
			this.scheduleChannelInkMeasure()
		},
		onLoad() {
			const detected = detectStatusBarHeight()
			if (detected > 0) this.statusBarHeight = detected
			// 头部独立加载，附近推荐由 onShow 刷新，列表显示只取决于实际位置。
			this.loadStatic()
			this.reloadFeed()
		},
		onShow() {
			this.settingsStore.applyToDom()
			this.locationStore.ensureContext()
			this.scheduleChannelInkMeasure()
			if (this.feedRevealPending && this.feed.length) this.scheduleFeedRevealObserver()
		},
		onHide() {
			stop()
			this.activeVideo = null
		},
		onUnload() {
			this._reqSeq++
			if (this._channelInkTimer) {
				clearTimeout(this._channelInkTimer)
				this._channelInkTimer = null
			}
			this.releaseFeedReveal()
			stop()
		},

		onPullDownRefresh() {
			this.pullRefresh()
		},
		onPageScroll() {
			// 部分 WebView 的交叉观察回调可能缺失，滚动时复查，首批显示后停止测量。
			if (this.feedRevealPending && this._feedRevealObserver && !this._feedRevealFallbackTimer) {
				this.measureFeedReveal(this._feedRevealObserver)
			}
		},
		onReachBottom() {
			this.releaseFeedReveal()
			this.loadMore()
		},
		methods: {
			/** 首屏静态内容：轮播、群系入口、今日物种 */
			async loadStatic() {
				try {
					const home = await fetchHomeData()
					this.bannerList = Array.isArray(home.banners) ? home.banners : []
					this.daily = home.dailySpecies || null
				} catch (e) {
					this.bannerList = []
				}
				try {
					const biomeList = await fetchBiomes()
					this.biomes = Array.isArray(biomeList) ? biomeList : []
				} catch (e) {
					this.biomes = []
				}
			},
			/** 卡片流前端兜底去重：同一物种（无论视频卡或图文卡）、同一群系、同一文章在当前流中只保留首张 */
			dedupeFeedCards(incoming, existing) {
				const seen = new Set()
				const keyOf = (card) => {
					if (!card) return ''
					if (card.cardType === 'biome') return 'biome:' + (card.biomeKey || card.id)
					if (card.cardType === 'article') return 'article:' + card.id
					if (card.cardType === 'video') {
						if (card.speciesId && Number(card.speciesId) > 0) return 'sp:' + card.speciesId
						return 'bvid:' + (card.biomeKey || card.id)
					}
					return 'sp:' + card.id
				}
				;(existing || []).forEach((c) => {
					const k = keyOf(c)
					if (k) seen.add(k)
				})
				const out = []
				;(incoming || []).forEach((c) => {
					const k = keyOf(c)
					if (!k || seen.has(k)) return
					seen.add(k)
					out.push(c)
				})
				return out
			},
			/** WP26：每个批次从 0 重新标记页内序号，供瀑布流逐行错峰 */
			decorateFeedBatch(list) {
				return (list || []).map((card, index) => Object.assign({}, card, { batchIdx: index }))
			},
			/**
			 * WP26：双列瀑布流按行错峰；第 1 行左→右、第 2 行左→右，错峰封顶 4 行。
			 * 返回启动延迟（最大 272ms）；配合 300ms 单卡动画，完整结束最晚约 572ms。
			 */
			cardRevealDelay(item) {
				const idx = Math.max(0, Number(item && item.batchIdx) || 0)
				return Math.min(Math.floor(idx / 2), 4) * 60 + (idx % 2) * 32
			},
			/** 首批瀑布流进入视口后放行逐行入场（屏外不空转掉动画） */
			releaseFeedReveal() {
				if (!this.feedRevealPending) return
				this.feedRevealPending = false
				this.disconnectFeedRevealObserver()
			},
			disconnectFeedRevealObserver() {
				if (this._feedRevealFallbackTimer) {
					clearTimeout(this._feedRevealFallbackTimer)
					this._feedRevealFallbackTimer = null
				}
				if (this._feedRevealObserver) {
					try { this._feedRevealObserver.disconnect() } catch (e) {}
					this._feedRevealObserver = null
				}
			},
			measureFeedReveal(observer) {
				try {
					const { windowHeight } = uni.getSystemInfoSync()
					this._feedRevealFallbackTimer = setTimeout(() => this.releaseFeedReveal(), 350)
					uni.createSelectorQuery().in(this).select('.waterfall').boundingClientRect((rect) => {
						if (observer !== this._feedRevealObserver) return
						clearTimeout(this._feedRevealFallbackTimer)
						this._feedRevealFallbackTimer = null
						// 只有确认列表还在屏幕下方时才暂停首批动画。
						if (rect && windowHeight > 0 && rect.top >= windowHeight) return
						this.releaseFeedReveal()
					}).exec()
				} catch (e) {
					this.releaseFeedReveal()
				}
			},
			scheduleFeedRevealObserver() {
				if (!this.feedRevealPending) return
				this.$nextTick(() => {
					if (!this.feedRevealPending) return
					this.disconnectFeedRevealObserver()
					try {
						const observer = uni.createIntersectionObserver(this)
						this._feedRevealObserver = observer
						observer.relativeToViewport().observe('.waterfall', (res) => {
							if (observer !== this._feedRevealObserver || !res) return
							const ratio = Number(res.intersectionRatio) || 0
							const visibleHeight = res.intersectionRect ? Number(res.intersectionRect.height) || 0 : 0
							if (ratio > 0 || visibleHeight > 0) this.releaseFeedReveal()
						})
						if (observer === this._feedRevealObserver) this.measureFeedReveal(observer)
					} catch (e) {
						// 不支持视口观察器的端直接放行，功能降级但不能隐藏内容
						this.releaseFeedReveal()
					}
				})
			},
			/** 拉第一页（切频道 / 洗牌 / 下拉都会走这里） */
			async reloadFeed() {
				const current = ++this._reqSeq
				this.loading = true
				this.loadingMore = false
				this.page = 1
				this.hasMore = true
				this.errorMsg = ''
				this.loadMoreError = ''
				try {
					const res = await fetchHomeFeed({ tab: this.tab, page: 1, pageSize: this.pageSize, seed: this.seed })
					if (current !== this._reqSeq) return
					const raw = Array.isArray(res.list) ? res.list : []
					this.feedGeneration += 1
					this.feed = this.decorateFeedBatch(this.dedupeFeedCards(raw, []))
					this.hasMore = res.hasMore !== false
					this.page = 1
				} catch (e) {
					if (current !== this._reqSeq) return
					this.feed = []
					this.hasMore = false
					this.errorMsg = (e && e.message) || '推荐流加载失败，请检查网络后重试'
				} finally {
					if (current === this._reqSeq) {
						this.loading = false
						if (this.feedRevealPending && this.feed.length) this.scheduleFeedRevealObserver()
					}
				}
			},
			/** 触底追加 */
			async loadMore() {
				if (this.loading || this.loadingMore || !this.hasMore) return
				const current = ++this._reqSeq
				this.loadingMore = true
				this.loadMoreError = ''
				try {
					const nextPage = this.page + 1
					const res = await fetchHomeFeed({ tab: this.tab, page: nextPage, pageSize: this.pageSize, seed: this.seed })
					if (current !== this._reqSeq) return
					const list = Array.isArray(res.list) ? res.list : []
					if (!list.length) {
						this.hasMore = false
						return
					}
					const uniqueMore = this.dedupeFeedCards(list, this.feed)
					this.feed = this.feed.concat(this.decorateFeedBatch(uniqueMore))
					this.page = nextPage
					this.hasMore = res.hasMore !== false
				} catch (e) {
					if (current !== this._reqSeq) return
					this.loadMoreError = (e && e.message) || '加载更多失败'
				} finally {
					if (current === this._reqSeq) this.loadingMore = false
				}
			},
			retryLoad() {
				this.reloadFeed()
				if (this.tab === 'all' && (!this.bannerList.length || !this.biomes.length)) {
					this.loadStatic()
				}
			},
			retryLoadMore() {
				this.loadMoreError = ''
				this.loadMore()
			},
			/** WP26：测量当前频道 chip 在 track 中的真实位置，驱动下划线弹性滑动 */
			measureChannelInk() {
				try {
					const query = uni.createSelectorQuery().in(this)
					query.select('.channel-track').boundingClientRect()
					query.selectAll('.channel-chip').boundingClientRect()
					query.select('.channel-ink').boundingClientRect()
					query.exec((res) => {
						const track = res && res[0]
						const chips = res && res[1]
						const ink = res && res[2]
						if (!track || !Array.isArray(chips) || !chips.length) return
						const index = this.channels.findIndex((item) => item.key === this.tab)
						const chip = chips[index]
						if (!chip) return
						const fallbackHalf = typeof uni.upx2px === 'function' ? uni.upx2px(17) : 8
						const half = ink && ink.width > 0 ? ink.width / 2 : fallbackHalf
						this.channelInkX = Math.max(0, chip.left - track.left + chip.width / 2 - half)
						if (!this._channelInkShown) {
							this._channelInkShown = true
							this.$nextTick(() => {
								this.channelInkReady = true
							})
						}
					})
				} catch (e) {}
			},
			/** 首帧/字体加载/返回页面时补测；避免测量结果仍为 0 时下划线错位 */
			scheduleChannelInkMeasure() {
				if (this._channelInkTimer) {
					clearTimeout(this._channelInkTimer)
					this._channelInkTimer = null
				}
				this.$nextTick(() => {
					this.measureChannelInk()
					this._channelInkTimer = setTimeout(() => {
						this._channelInkTimer = null
						this.measureChannelInk()
					}, 320)
					// 中文字体异步加载完成后文字宽度会变化，补测一次让下划线继续对准
					try {
						if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
							document.fonts.ready.then(() => this.measureChannelInk()).catch(() => {})
						}
					} catch (e) {}
				})
			},
			async switchTab(key) {
				if (this.tab === key) return
				// 频道切换不应等待综合推荐首屏的无关请求，否则新列表可能停在透明首帧
				this.releaseFeedReveal()
				playFeedback('ripple')
				this.tab = key
				this.page = 1
				this.feed = []
				this.errorMsg = ''
				this.loadMoreError = ''
				this.hasMore = true
				this.loadingMore = false
				this.scheduleChannelInkMeasure()
				await this.reloadFeed()
			},
			/** 换一批：换 seed 并回到顶部 */
			async shuffleFeed() {
				this.seed = Date.now()
				await this.reloadFeed()
				uni.pageScrollTo({ scrollTop: 0, duration: 260 })
				if (!this.errorMsg) {
					uni.showToast({ title: '已换一批推荐', icon: 'none' })
				}
			},
			async pullRefresh() {
				this.seed = Date.now()
				try {
					await Promise.all([this.reloadFeed(), this.locationStore.refreshContext()])
					if (!this.errorMsg) {
						uni.showToast({ title: '已为您刷新海况与推荐内容', icon: 'none' })
					}
				} finally {
					uni.stopPullDownRefresh()
				}
			},
			goScene() {
				go(ROUTES.SCENE)
			},
			onGeoSpeciesErr(sp) {
				if (sp) {
					sp.thumb = '/static/species/placeholder-1.png'
					sp.image = '/static/species/placeholder-1.png'
				}
			},
			/** 顶栏右侧 📷 识物：直达拍照识别页 */
			goIdentify() {
				go(ROUTES.IDENTIFY)
			},
			/** 🎨 换肤：三套海洋主题循环切换，并 Toast 提示当前皮肤 */
			cycleTheme() {
				const list = THEME_TEXTURES
				const current = this.themeTexture
				const index = list.findIndex((item) => item.id === current)
				const next = list[(index + 1) % list.length]
				this.settingsStore.setThemeTexture(next.id)
				playFeedback('ripple')
				uni.showToast({ title: '已切换：' + next.label, icon: 'none' })
			},
			/** 插画 404（WP13a 还没合入）时不渲染图片标签，避免控制台持续报错 */
			onSkinImgError() {
				this.skinReady = false
			},
			/**
			 * 卡片分级标签：颜色即优先级。
			 * 珊瑚朱橙 = 最需要注意（濒危/高危/专种实拍）；
			 * 深海亮青 = 地域与生境属性（闽海特有/群系/阅读时长）。
			 */
			cardTags(item) {
				if (!item) return []
				const tags = []
				const push = (type, text) => {
					if (!text) return
					if (tags.some((tag) => tag.text === text)) return
					tags.push({ type: type, text: text })
				}
				if (item.cardType === 'species') {
					const code = item.iucn && item.iucn.code
					if (code === 'CR' || code === 'EN' || code === 'VU') {
						push('orange', '🔥 ' + code + ' ' + (item.iucn.label || ''))
					}
					if (item.safety && item.safety.level === 'danger') push('orange', '⚠️ 高危慎触')
					if (item.local) push('cyan', '🌊 闽海特有')
					else if (item.groupName) push('cyan', item.groupName)
				} else if (item.cardType === 'video') {
					if (item.speciesId) push('orange', '🎬 专种实拍')
					else push('cyan', '🌊 群系影像')
				} else if (item.cardType === 'biome') {
					push('cyan', '🌊 ' + (item.depthLabel || '群系专题'))
				} else if (item.cardType === 'article') {
					push('cyan', '📖 ' + (item.badge || '科普专栏'))
				}
				return tags
			},
			handleSearch() {
				const keyword = this.searchText.trim()
				if (!keyword) {
					uni.showToast({ title: '请输入搜索内容', icon: 'none' })
					return
				}
				this.searchStore.setPending(keyword)
				go(ROUTES.LIST)
			},
			onCardClick(item) {
				if (!item) return
				if (item.cardType === 'video') {
					this.openVideo(item)
					return
				}
				if (item.cardType === 'biome') {
					go(biomeRoute(item.biomeKey))
					return
				}
				if (item.cardType === 'article') {
					go(ROUTES.ARTICLE + '?id=' + encodeURIComponent(item.id))
					return
				}
				go(ROUTES.DETAIL + '?id=' + item.id)
			},
			openVideo(item) {
				if (!item || !item.videoUrl) {
					uni.showToast({ title: '该影像还在制作中', icon: 'none' })
					return
				}
				stop()
				this.modalMuted = true
				this.activeVideo = {
					id: item.id,
					title: item.title,
					subtitle: item.subtitle,
					cover: item.cover,
					videoUrl: item.videoUrl,
					duration: item.duration || item.videoDuration || '00:15',
					videoAuthor: item.videoAuthor || '',
					videoLicense: item.videoLicense || '',
					speciesId: item.speciesId || 0,
					biomeKey: item.biomeKey || '',
					readText: item.subtitle ? item.title + '。' + item.subtitle : item.title
				}
			},
			/**
			 * 今日物种短片：只播它自己的 videoUrl。
			 * 以前这里拿群系通用短片顶替，会出现"蓝鲸配海豚视频"（真机反馈 6.jpg），
			 * 现在没有专属短片就不显示按钮，也不进这个分支。
			 */
			openSpeciesVideo(species) {
				if (!species || !species.videoUrl) return
				stop()
				this.activeVideo = {
					id: 'species-' + species.id,
					title: species.name + ' · 实拍短片',
					subtitle: species.summary || '',
					cover: species.thumb || species.image || '',
					videoUrl: species.videoUrl,
					speciesId: species.id,
					biomeKey: '',
					readText: this.dailyTtsText
				}
			},
			/** 一键原声：开声音时先停语音解说，两条音轨绝不同时响 */
			toggleModalMuted() {
				this.modalMuted = !this.modalMuted
				if (!this.modalMuted) stop()
			},
			/** 点语音解说前先把视频静音 */
			muteForTts() {
				this.modalMuted = true
			},
			closeVideo() {
				this.activeVideo = null
				stop()
			},
			onModalVideoError() {
				uni.showToast({ title: '短片暂时无法播放', icon: 'none' })
			},
			goFromVideo() {
				const video = this.activeVideo
				if (!video) return
				this.activeVideo = null
				if (video.speciesId) {
					go(ROUTES.DETAIL + '?id=' + video.speciesId)
					return
				}
				if (video.biomeKey) go(biomeRoute(video.biomeKey))
			},
			goBiome(item) {
				if (!item || !item.key) return
				go(biomeRoute(item.key))
			},
			goBiomeTab() {
				go(ROUTES.BIOME_TAB)
			},
			goDetail(item) {
				if (!item || !item.id) return
				go(ROUTES.DETAIL + '?id=' + item.id)
			},
			onBannerClick(item) {
				const link = String((item && item.link) || '').trim()
				if (!link) {
					go(biomeRoute('fujian_coast'))
					return
				}
				const queryIndex = link.indexOf('?')
				if (queryIndex >= 0 && link.slice(0, queryIndex) === ROUTES.LIST) {
					const query = link.slice(queryIndex + 1)
					const filter = {}
					query.split('&').forEach((pair) => {
						if (!pair) return
						const kv = pair.split('=')
						const key = decodeURIComponent(kv[0] || '')
						const value = decodeURIComponent(kv.slice(1).join('=') || '')
						if (key === 'local') filter.local = value === '1' || value === 'true'
						else if (key === 'zone') filter.zone = value
						else if (key === 'group') filter.group = value
						else if (key === 'iucn') filter.iucn = value
						else if (key === 'keyword') filter.keyword = value
					})
					this.searchStore.setPendingFilter(filter)
					go(ROUTES.LIST)
					return
				}
				go(link)
			},
			onDailyImgError() {
				if (this.dailyBroken || !this.daily) return
				this.dailyBroken = true
				this.daily = Object.assign({}, this.daily, { thumb: '/static/species/placeholder-1.png' })
			},
			onBannerImageError(item) {
				if (item) item.image = ''
			},
			onBiomeImgError(item) {
				if (item) item.coverImage = '/static/species/placeholder-1.png'
			},
			onCardCoverError(item) {
				if (item) item.cover = '/static/species/placeholder-1.png'
			}
		}
	}
</script>

<style scoped>
	.home-page {
		position: relative;
		min-height: 100vh;
		/* 手机浏览器底部工具栏遮挡兜底 */
		padding-bottom: calc(80rpx + env(safe-area-inset-bottom));
		/* 大块灰白渐变会整片盖住 App.vue 的海水纹理，这里交还给主题层 */
		background: transparent;
		background-color: transparent;
	}

	/* ================= 深海焦散背景 ================= */
	.sea-bg {
		position: fixed;
		left: 0;
		right: 0;
		top: 0;
		height: 900rpx;
		z-index: 0;
		pointer-events: none;
		overflow: hidden;
	}

	.caustic {
		position: absolute;
		border-radius: 50%;
		filter: blur(36rpx);
		opacity: 0.55;
	}

	.c1 {
		width: 420rpx;
		height: 420rpx;
		left: -120rpx;
		top: -80rpx;
		background: radial-gradient(circle, rgba(14, 140, 158, 0.32) 0%, rgba(14, 140, 158, 0) 70%);
	}

	.c2 {
		width: 500rpx;
		height: 500rpx;
		right: -160rpx;
		top: 120rpx;
		background: radial-gradient(circle, rgba(46, 144, 250, 0.26) 0%, rgba(46, 144, 250, 0) 70%);
	}

	.c3 {
		width: 380rpx;
		height: 380rpx;
		left: 120rpx;
		top: 420rpx;
		background: radial-gradient(circle, rgba(111, 211, 227, 0.28) 0%, rgba(111, 211, 227, 0) 70%);
	}

	.sea-ripple {
		position: absolute;
		left: -10%;
		right: -10%;
		top: 300rpx;
		height: 300rpx;
		background-image: repeating-linear-gradient(180deg, rgba(255, 255, 255, 0.5) 0rpx, rgba(255, 255, 255, 0.5) 2rpx,
				transparent 2rpx, transparent 26rpx);
		opacity: 0.18;
		transform: rotate(-3deg);
	}

	/* ================= 顶部栏 ================= */
	/* ================= Android 滚动时顶部状态栏防穿透安全条 ================= */
	.status-bar-guard {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		z-index: 80;
		background: linear-gradient(180deg, rgba(6, 32, 47, 0.72) 0%, rgba(6, 32, 47, 0.36) 100%);
		backdrop-filter: blur(10px);
		pointer-events: none;
	}

	/* ================= B站式主题皮肤顶栏 ================= */
	.bili-skin-header {
		position: relative;
		z-index: 31;
		overflow: hidden;
		padding-bottom: 10rpx;
		border-radius: 0 0 32rpx 32rpx;
		/* 兜底渐变：没有主题插画时也必须有海的气质，底部一律渐隐到主题页色 */
		background: linear-gradient(180deg, #06202F 0%, #0C4A60 62%, var(--cxk-page-bg, #eef7fa) 100%);
	}

	/*
	 * 三套主题各自的兜底渐变。
	 * 底部原本写死亮白（caustics 的 #EAF3F6、abyss 的 #E7F1F4），
	 * 在深渊夜览下会在顶栏底部拉出一条刺眼的白痕，所以统一渐隐到 --cxk-page-bg。
	 */
	.bili-skin-header.skin-caustics {
		background: linear-gradient(180deg, #06202F 0%, #0C4A60 58%, #0E8C9E 82%, var(--cxk-page-bg, #eef7fa) 100%);
	}

	.bili-skin-header.skin-pearl {
		background: linear-gradient(180deg, #123A4A 0%, #2E7C8C 55%, #A9D7DF 82%, var(--cxk-page-bg, #eef7fa) 100%);
	}

	.bili-skin-header.skin-abyss {
		background: linear-gradient(180deg, #020A12 0%, #06202F 55%, #0A2438 82%, var(--cxk-page-bg, #eef7fa) 100%);
	}

	.skin-bg-img {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 100%;
	}

	/* 底部柔和渐变遮罩，衔接到下方内容流，消除生硬切割线；
	   最后一档必须是主题页色而不是写死浅灰，否则深色主题下会泛白 */
	.skin-veil {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(180deg, rgba(3, 14, 22, 0.34) 0%, rgba(3, 14, 22, 0.12) 46%, var(--cxk-page-bg, #eef7fa) 100%);
	}

	.skin-content {
		position: relative;
		z-index: 2;
		padding: 8rpx 24rpx 0;
	}

	.search-row {
		display: flex;
		align-items: center;
		gap: 12rpx;
	}

	.search-capsule {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		height: 82rpx;
		padding: 0 24rpx;
		border-radius: 999rpx;
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: 0 12rpx 30rpx rgba(3, 14, 22, 0.22);
	}

	.quick-btn {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: center;
		height: 82rpx;
		padding: 0 18rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.22);
		border: 1px solid rgba(255, 255, 255, 0.4);
		backdrop-filter: blur(10rpx);
	}

	.quick-btn.theme {
		background-color: rgba(111, 211, 227, 0.28);
		border-color: rgba(111, 211, 227, 0.55);
	}

	.quick-text {
		font-size: 21rpx;
		font-weight: 600;
		color: #FFFFFF;
		white-space: nowrap;
	}

	.search-icon {
		width: 30rpx;
		height: 30rpx;
		margin-right: 14rpx;
		flex-shrink: 0;
	}

	.search-input {
		flex: 1;
		height: 84rpx;
		font-size: 25rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.search-ph {
		color: var(--cxk-text-muted, #647d96);
		font-size: 24rpx;
	}

	.shoot-btn {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		height: 64rpx;
		padding: 0 22rpx;
		border-radius: 999rpx;
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
		box-shadow: 0 8rpx 20rpx rgba(14, 140, 158, 0.3);
	}

	.shoot-text {
		font-size: 23rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	/* ================= 吸顶频道栏 ================= */
	.channel-scroll {
		white-space: nowrap;
		margin-top: 16rpx;
	}

	.channel-scroll {
		white-space: nowrap;
	}

	/* B站式频道：悬浮在皮肤上的纯文字标签，选中加粗放大 + 短下划线。
	   文字固定白色（皮肤顶栏背后永远是深色插画 + 暗色蒙版），
	   加一层深色投影，避免顶栏下缘渐浅时"综合推荐"之类被背景吃掉。 */
	.channel-chip {
		position: relative;
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		flex-wrap: nowrap;
		white-space: nowrap;
		gap: 6rpx;
		height: 72rpx;
		padding: 0 22rpx;
		margin-right: 6rpx;
		font-size: 27rpx;
		color: rgba(255, 255, 255, 0.82);
		text-shadow: 0 2rpx 10rpx rgba(3, 14, 22, 0.55);
	}

	.channel-chip.active {
		color: #FFFFFF;
		font-weight: 700;
		font-size: 30rpx;
	}

	.channel-track {
		position: relative;
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
	}

	.channel-ink {
		position: absolute;
		left: 0;
		bottom: 10rpx;
		width: 34rpx;
		height: 6rpx;
		border-radius: 999rpx;
		background: linear-gradient(90deg, #FFFFFF 0%, #9BEDF5 100%);
		box-shadow: 0 0 14rpx rgba(255, 255, 255, 0.7);
		opacity: 0;
		pointer-events: none;
		transform: translate3d(0, 0, 0);
		will-change: transform;
	}

	.channel-ink.is-ready {
		opacity: 1;
		transition: transform 280ms cubic-bezier(0.34, 1.56, 0.64, 1);
	}

	.channel-emoji {
		font-size: 24rpx;
	}

	/* ================= 首屏精选 ================= */
	.hero-banner {
		height: 300rpx;
		margin: 14rpx 28rpx 34rpx;
		border-radius: 26rpx;
		overflow: hidden;
		box-shadow: 0 16rpx 36rpx rgba(7, 42, 64, 0.2);
	}

	.banner-card {
		position: relative;
		width: 100%;
		height: 300rpx;
		background: linear-gradient(135deg, #0C4A60 0%, #0E8C9E 100%);
	}

	.banner-img {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 100%;
	}

	.banner-shade {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(110deg, rgba(7, 30, 46, 0.72) 0%, rgba(7, 30, 46, 0.08) 100%);
	}

	/* 文字整体上抬：原来 bottom: 28rpx，正好压住 swiper 自带的指示圆点 */
	.banner-text {
		position: absolute;
		left: 28rpx;
		right: 28rpx;
		bottom: 54rpx;
	}

	.banner-title {
		font-family: var(--cxk-font-display);
		font-size: 38rpx;
		font-weight: 700;
		letter-spacing: 1.5rpx;
		color: #FFFFFF;
		text-shadow: 0 6rpx 18rpx rgba(0, 0, 0, 0.4);
	}

	.banner-sub {
		margin-top: 8rpx;
		font-size: 23rpx;
		line-height: 1.45;
		color: rgba(255, 255, 255, 0.88);
	}

	.section-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		padding: 36rpx 28rpx 20rpx;
	}

	.section-title {
		font-family: var(--cxk-font-display);
		font-size: 34rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
		letter-spacing: 1.5rpx;
	}

	.section-more {
		font-size: 22rpx;
		color: var(--cxk-accent, #0e7490);
		flex-shrink: 0;
	}

	.biome-scroll {
		white-space: nowrap;
		padding: 4rpx 28rpx 34rpx;
	}

	.biome-entry {
		display: inline-block;
		vertical-align: top;
		position: relative;
		width: 332rpx;
		height: 204rpx;
		margin-right: 22rpx;
		border-radius: 22rpx;
		overflow: hidden;
		flex-shrink: 0;
		background-color: #0C4A60;
		box-shadow: 0 10rpx 24rpx rgba(7, 30, 46, 0.16);
	}

	.biome-entry-img {
		width: 332rpx;
		height: 204rpx;
	}

	.biome-entry-shade {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(180deg, rgba(7, 30, 46, 0.1) 0%, rgba(7, 30, 46, 0.82) 100%);
	}

	.biome-entry-info {
		position: absolute;
		left: 18rpx;
		right: 18rpx;
		bottom: 16rpx;
		display: flex;
		flex-direction: column;
		gap: 4rpx;
	}

	.biome-entry-badge {
		font-size: 17rpx;
		color: rgba(255, 255, 255, 0.8);
		background-color: rgba(255, 255, 255, 0.2);
		padding: 2rpx 10rpx;
		border-radius: 999rpx;
		align-self: flex-start;
	}

	.biome-entry-name {
		font-family: var(--cxk-font-display);
		font-size: 27rpx;
		font-weight: 700;
		color: #FFFFFF;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.biome-entry-count {
		font-family: var(--cxk-font-num);
		font-size: 19rpx;
		color: rgba(255, 255, 255, 0.8);
	}

	.daily-card {
		position: relative;
		margin: 4rpx 28rpx 34rpx;
		height: 380rpx;
		border-radius: 26rpx;
		overflow: hidden;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: 0 16rpx 38rpx rgba(7, 42, 64, 0.2);
	}

	.daily-img {
		width: 100%;
		height: 380rpx;
		background-color: #0C4A60;
	}

	.daily-shade {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(180deg, rgba(7, 30, 46, 0.06) 0%, rgba(7, 30, 46, 0.9) 100%);
	}

	.daily-badge {
		position: absolute;
		right: 22rpx;
		top: 22rpx;
	}

	.daily-info {
		position: absolute;
		left: 26rpx;
		right: 26rpx;
		bottom: 24rpx;
		display: flex;
		flex-direction: column;
		gap: 6rpx;
	}

	.daily-label {
		font-family: var(--cxk-font-latin);
		font-style: italic;
		font-size: 20rpx;
		letter-spacing: 2rpx;
		color: rgba(255, 255, 255, 0.72);
	}

	.daily-name {
		font-family: var(--cxk-font-display);
		font-size: 46rpx;
		font-weight: 700;
		letter-spacing: 1.5rpx;
		color: #FFFFFF;
	}

	.daily-latin {
		font-family: var(--cxk-font-latin);
		font-size: 24rpx;
		font-style: italic;
		color: rgba(255, 255, 255, 0.84);
	}

	.daily-fact {
		font-size: 23rpx;
		line-height: 1.62;
		color: rgba(255, 255, 255, 0.88);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.daily-actions {
		display: flex;
		align-items: center;
		gap: 14rpx;
		margin-top: 12rpx;
	}

	.daily-play {
		height: 48rpx;
		padding: 0 18rpx;
		line-height: 48rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.2);
		border: 1rpx solid rgba(255, 255, 255, 0.32);
		color: #FFFFFF;
		font-size: 20rpx;
	}

	/* ================= 双列瀑布流 ================= */
	.flow-head {
		padding-top: 38rpx;
		padding-bottom: 20rpx;
	}

	.waterfall {
		display: flex;
		padding: 0 28rpx;
		justify-content: space-between;
		align-items: flex-start;
	}

	.column {
		width: calc(50% - 11rpx);
		min-width: 0;
		display: flex;
		flex-direction: column;
	}

	.feed-card {
		margin-bottom: 24rpx;
		border-radius: 22rpx;
		overflow: hidden;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	/* 默认首页停留在顶部时，首批瀑布流卡片先停在首帧（不提前空转）；滚入视口后移除该类 */
	.feed-card.feed-reveal-wait {
		animation-play-state: paused;
		/* 等待态仍是透明首帧：在视口观察/滚动复查放行前禁止点击，避免点到看不见的卡片 */
		pointer-events: none;
	}

	.cover-img {
		width: 100%;
		display: block;
	}

	.video-cover {
		position: relative;
		height: 200rpx;
	}

	.video-cover .cover-img {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 200rpx;
	}

	.cover-shade {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(180deg, rgba(7, 30, 46, 0.05) 0%, rgba(7, 30, 46, 0.55) 100%);
	}

	.play-btn {
		position: absolute;
		left: 50%;
		top: 50%;
		transform: translate(-50%, -50%);
		width: 64rpx;
		height: 64rpx;
		border-radius: 50%;
		background: radial-gradient(circle at 32% 30%, rgba(255, 255, 255, 0.95), rgba(14, 140, 158, 0.78));
		box-shadow: 0 0 24rpx rgba(111, 211, 227, 0.8);
		display: flex;
		align-items: center;
		justify-content: center;
		color: #071E2E;
		font-size: 24rpx;
		padding-left: 4rpx;
		box-sizing: border-box;
	}

	.video-tag {
		position: absolute;
		left: 12rpx;
		bottom: 12rpx;
		font-size: 17rpx;
		color: #FFFFFF;
		background-color: rgba(7, 30, 46, 0.55);
		padding: 3rpx 10rpx;
		border-radius: 8rpx;
	}

	.video-duration {
		position: absolute;
		right: 12rpx;
		bottom: 12rpx;
		font-size: 17rpx;
		color: #FFFFFF;
		background-color: rgba(7, 30, 46, 0.6);
		padding: 3rpx 10rpx;
		border-radius: 8rpx;
	}

	.biome-cover {
		position: relative;
		height: 230rpx;
		background: linear-gradient(150deg, #0A2438 0%, #0E8C9E 100%);
	}

	.biome-cover .cover-img {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 230rpx;
	}

	.biome-card-badge {
		position: absolute;
		left: 12rpx;
		top: 12rpx;
		font-size: 17rpx;
		color: #08202F;
		background-color: rgba(111, 211, 227, 0.92);
		padding: 3rpx 10rpx;
		border-radius: 8rpx;
		font-weight: 600;
	}

	.biome-card-name {
		position: absolute;
		left: 14rpx;
		right: 14rpx;
		bottom: 14rpx;
		font-size: 28rpx;
		font-weight: 700;
		color: #FFFFFF;
		text-shadow: 0 4rpx 14rpx rgba(0, 0, 0, 0.45);
	}

	.article-cover {
		position: relative;
		height: 170rpx;
	}

	.article-cover .cover-img {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 170rpx;
	}

	.article-tag {
		position: absolute;
		left: 12rpx;
		bottom: 12rpx;
		font-size: 17rpx;
		color: #FFFFFF;
		background-color: rgba(242, 105, 90, 0.9);
		padding: 3rpx 10rpx;
		border-radius: 8rpx;
	}

	.species-cover {
		position: relative;
		height: 210rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.species-cover .cover-img {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 210rpx;
	}

	.species-badge {
		position: absolute;
		right: 10rpx;
		top: 10rpx;
	}

	.card-body {
		padding: 18rpx 18rpx 20rpx;
		display: flex;
		flex-direction: column;
		gap: 10rpx;
	}

	.card-title {
		font-family: var(--cxk-font-display);
		font-size: 27rpx;
		font-weight: 700;
		line-height: 1.48;
		letter-spacing: 0.5rpx;
		color: var(--cxk-text-main, #0f2942);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.card-latin {
		font-family: var(--cxk-font-latin);
		font-size: 21rpx;
		font-style: italic;
		color: var(--cxk-text-muted, #647d96);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.card-sub {
		font-size: 22rpx;
		line-height: 1.58;
		color: var(--cxk-text-sub, #3b5978);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.card-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 8rpx;
		margin-top: 4rpx;
	}

	.pill {
		font-size: 17rpx;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		padding: 2rpx 10rpx;
		border-radius: 999rpx;
	}

	.feed-footer {
		padding: 40rpx 0 20rpx;
		text-align: center;
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.refresh-fab {
		position: fixed;
		right: 26rpx;
		bottom: 80rpx;
		z-index: 40;
		display: flex;
		align-items: center;
		gap: 8rpx;
		height: 84rpx;
		padding: 0 26rpx;
		border-radius: 999rpx;
		background: linear-gradient(135deg, rgba(14, 140, 158, 0.95) 0%, rgba(26, 75, 92, 0.95) 100%);
		border: 1rpx solid rgba(255, 255, 255, 0.3);
		box-shadow: 0 12rpx 30rpx rgba(7, 30, 46, 0.32);
		backdrop-filter: blur(12rpx);
	}

	.refresh-fab:active {
		opacity: 0.86;
	}

	.fab-icon {
		font-size: 26rpx;
	}

	.fab-text {
		font-size: 24rpx;
		font-weight: 700;
		color: #FFFFFF;
	}

	.video-modal {
		position: fixed;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		z-index: 999;
		background-color: rgba(3, 12, 20, 0.88);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 0 24rpx;
	}

	.modal-box {
		width: 100%;
		border-radius: 24rpx;
		overflow: hidden;
		background-color: #0A2438;
	}

	.modal-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		padding: 20rpx 22rpx 14rpx;
	}

	.modal-titles {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 4rpx;
	}

	.modal-title {
		font-size: 28rpx;
		font-weight: 700;
		color: #FFFFFF;
	}

	.modal-sub {
		font-size: 20rpx;
		color: rgba(255, 255, 255, 0.6);
	}

	.modal-close {
		font-size: 28rpx;
		color: rgba(255, 255, 255, 0.7);
		padding-left: 16rpx;
	}

	.modal-video {
		width: 100%;
		height: 400rpx;
		background-color: #000000;
	}

	/*
	 * 弹层底部：纵向排列。
	 * 原来是「署名 + 声音开关 + 语音解说 + 查看详情」挤在一行 justify-content: space-between，
	 * 6.1 寸窄屏上署名被压成两三个字一行。现在署名独占一行，按钮另起一行横向舒展。
	 */
	.modal-foot {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		gap: 14rpx;
		padding: 18rpx 22rpx 22rpx;
	}

	.modal-enter {
		font-size: 23rpx;
		font-weight: 600;
		color: #6FD3E3;
	}
	/* ============ 四类卡差异化微色调（海盐冰青体系） ============ */
	/* 视频卡保留深色（画面本身是暗的，浅底会让封面像贴纸），只把描边接到主题上 */
	.feed-card.card-video {
		background: linear-gradient(180deg, #0D2E42 0%, #081F2E 100%);
		border-color: rgba(111, 211, 227, 0.24);
		box-shadow: 0 14rpx 32rpx rgba(4, 18, 28, 0.3), inset 0 1px 0 rgba(111, 211, 227, 0.18);
	}

	.card-video .card-title {
		color: #EAF9FC;
	}

	.card-video .card-sub {
		color: rgba(206, 236, 243, 0.74);
	}

	/* 群系卡用次级面板色 + 主题描边，暗夜模式下自动变深，不再是一块亮绿 */
	.feed-card.card-biome {
		background: var(--cxk-surface-sub, #f0f8fb);
		border-color: var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.card-biome .card-title {
		color: var(--cxk-text-main, #0f2942);
	}

	.card-biome .pill {
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
	}

	/* 专栏卡：底色跟主题，靠左侧细线做"书页"识别，不再写死米黄 */
	.feed-card.card-article {
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border-color: var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-left: 6rpx solid var(--cxk-accent, #0e7490);
	}

	.card-article .card-title {
		color: var(--cxk-text-main, #0f2942);
	}

	.card-article .card-sub {
		color: var(--cxk-text-sub, #3b5978);
	}

	.feed-card.card-species {
		position: relative;
		overflow: hidden;
	}

	/* 物种卡右下角的柔光水纹弧线 */
	.card-species::after {
		content: '';
		position: absolute;
		right: -40rpx;
		bottom: -46rpx;
		width: 170rpx;
		height: 170rpx;
		border-radius: 50%;
		background: radial-gradient(circle, rgba(14, 140, 158, 0.12) 0%, rgba(14, 140, 158, 0) 72%);
		pointer-events: none;
	}

	/* 冷知识底条 */
	.card-species .card-sub {
		padding: 8rpx 12rpx;
		border-radius: 12rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		color: var(--cxk-text-sub, #3b5978);
	}

	.card-species .card-body {
		position: relative;
		z-index: 2;
	}
	/* ================= 橙/青双色分级标签（颜色即优先级） ================= */
	.tag-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8rpx;
		margin-bottom: 6rpx;
	}

	/* 分级标签：底色跟主题面板走，橙/青只留在字与描边上，深色主题下不会剩下两块亮白小方块 */
	.tag-orange {
		font-size: 17rpx;
		font-weight: 700;
		color: #E85535;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px solid rgba(232, 85, 53, 0.28);
		padding: 3rpx 10rpx;
		border-radius: 8rpx;
	}

	.tag-cyan {
		font-size: 17rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1px solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		padding: 3rpx 10rpx;
		border-radius: 8rpx;
	}
	.modal-title-row {
		display: flex;
		align-items: center;
		gap: 10rpx;
	}

	.modal-duration {
		font-size: 19rpx;
		font-weight: 600;
		color: #CFF3F7;
		background-color: rgba(111, 211, 227, 0.22);
		border: 1rpx solid rgba(111, 211, 227, 0.4);
		padding: 2rpx 10rpx;
		border-radius: 8rpx;
	}

	.modal-source {
		padding: 0;
	}

	.modal-source-text {
		font-size: 18rpx;
		line-height: 1.5;
		color: rgba(200, 236, 243, 0.58);
		word-break: break-word;
	}

	.modal-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 12rpx;
	}

	.modal-tts {
		flex-shrink: 0;
	}

	.modal-mute {
		flex-shrink: 0;
		padding: 10rpx 18rpx;
		border-radius: 999rpx;
		background-color: rgba(14, 140, 158, 0.28);
		border: 1rpx solid rgba(111, 211, 227, 0.5);
	}

	.modal-mute-text {
		font-size: 20rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	/* ================= 三态兜底：加载 / 错误 / 空态 ================= */
	.feed-state-wrap {
		padding: 16rpx 24rpx 40rpx;
	}

	.feed-error-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 72rpx 36rpx;
		border-radius: 26rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.feed-error-icon {
		font-size: 64rpx;
		margin-bottom: 16rpx;
	}

	.feed-error-title {
		font-size: 30rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 10rpx;
	}

	.feed-error-desc {
		font-size: 24rpx;
		line-height: 1.6;
		color: var(--cxk-text-muted, #647d96);
		text-align: center;
		max-width: 520rpx;
	}

	.feed-retry-btn {
		margin-top: 28rpx;
		padding: 16rpx 44rpx;
		border-radius: 999rpx;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		color: var(--cxk-chip-active-text, #ffffff);
		font-size: 26rpx;
		font-weight: 600;
		box-shadow: 0 8rpx 22rpx rgba(14, 140, 158, 0.28);
	}

	.load-more-error {
		display: inline-block;
		padding: 10rpx 26rpx;
		border-radius: 999rpx;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		font-size: 24rpx;
		font-weight: 600;
	}

	/* ================= WP19 首页海况定位胶囊与附近推荐生物 ================= */
	.geo-capsule {
		margin: 18rpx 24rpx 4rpx;
		padding: 16rpx 20rpx;
		border-radius: 22rpx;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 14rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.16));
		box-shadow: var(--cxk-surface-shadow, 0 8rpx 22rpx rgba(13, 59, 102, 0.07));
	}
	.geo-capsule.geo-level-danger {
		border-color: rgba(239, 68, 68, 0.45);
	}
	/* good 是「干潮窗口外 · 暂勿下滩」的安全降级，边框与 badge 警示强度不弱于 caution */
	.geo-capsule.geo-level-caution,
	.geo-capsule.geo-level-good {
		border-color: rgba(245, 158, 11, 0.45);
	}
	.geo-cap-left { flex: 1; min-width: 0; }
	.geo-cap-top { display: flex; align-items: center; gap: 8rpx; flex-wrap: wrap; }
	.geo-cap-pin { font-size: 24rpx; }
	.geo-cap-loc {
		font-family: var(--cxk-font-display);
		font-size: 28rpx;
		font-weight: 700;
		letter-spacing: 0.5rpx;
		color: var(--cxk-text-main, #0f2942);
	}
	.geo-cap-badge {
		font-size: 19rpx;
		padding: 2rpx 12rpx;
		border-radius: 999rpx;
		font-weight: 700;
		background: var(--cxk-accent-soft, rgba(14, 140, 158, 0.14));
		color: var(--cxk-accent, #0e7490);
	}
	.geo-level-danger .geo-cap-badge { background: rgba(239, 68, 68, 0.16); color: #dc2626; }
	.geo-level-caution .geo-cap-badge, .geo-level-good .geo-cap-badge { background: rgba(245, 158, 11, 0.16); color: #d97706; }
	.geo-level-optimal .geo-cap-badge, .geo-level-safe .geo-cap-badge { background: rgba(16, 185, 129, 0.16); color: #059669; }
	.geo-level-good .geo-safety-notice { color: #b45309; }
	.geo-level-danger .geo-safety-notice { color: #dc2626; }
	.geo-level-caution .geo-safety-notice { color: #b45309; }
	.geo-level-optimal .geo-safety-notice, .geo-level-safe .geo-safety-notice { color: #047857; }
	.geo-safety-notice {
		display: block;
		margin-top: 6rpx;
		font-size: 21rpx;
		font-weight: 700;
		line-height: 1.4;
	}
	.geo-cap-sub {
		display: block;
		margin-top: 8rpx;
		font-family: var(--cxk-font-num);
		font-size: 22rpx;
		color: var(--cxk-text-muted, #647d96);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.geo-cap-right {
		flex-shrink: 0;
		padding: 8rpx 16rpx;
		border-radius: 999rpx;
		background: var(--cxk-accent-soft, rgba(14, 140, 158, 0.12));
	}
	.geo-cap-action { font-size: 21rpx; font-weight: 700; color: var(--cxk-accent, #0e7490); }

	.geo-rec-scroll {
		padding: 0 28rpx 14rpx;
		box-sizing: border-box;
		white-space: nowrap;
	}
	.geo-rec-card {
		display: inline-flex;
		flex-direction: column;
		width: 292rpx;
		margin-right: 18rpx;
		border-radius: 22rpx;
		overflow: hidden;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 8rpx 20rpx rgba(13, 59, 102, 0.06));
		vertical-align: top;
	}
	.geo-rec-cover {
		position: relative;
		width: 100%;
		height: 168rpx;
		background: #0c4a6e;
	}
	.geo-rec-img { width: 100%; height: 168rpx; display: block; }
	.geo-rec-badge {
		position: absolute;
		top: 10rpx;
		right: 10rpx;
	}
	.geo-rec-body { padding: 16rpx 18rpx 18rpx; white-space: normal; }
	.geo-rec-name {
		font-family: var(--cxk-font-display);
		font-size: 28rpx;
		font-weight: 700;
		line-height: 1.35;
		color: var(--cxk-text-main, #0f2942);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.geo-rec-reason {
		margin-top: 8rpx;
		font-size: 21rpx;
		line-height: 1.52;
		color: var(--cxk-text-sub, #3b5978);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	/* WP26：首页卡片按压态，110ms 轻度回弹；颜色变化保留 260ms 主题柔切 */
	.feed-card,
	.geo-capsule,
	.geo-rec-card,
	.biome-entry,
	.daily-card {
		transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1), background-color 260ms ease, border-color 260ms ease, color 260ms ease, box-shadow 260ms ease;
	}

	.feed-card:active,
	.geo-capsule:active,
	.geo-rec-card:active,
	.biome-entry:active,
	.daily-card:active {
		transform: scale(0.975);
	}

	@media (prefers-reduced-motion: reduce) {

		.feed-card:active,
		.geo-capsule:active,
		.geo-rec-card:active,
		.biome-entry:active,
		.daily-card:active {
			transform: none;
		}

		.channel-ink,
		.channel-ink.is-ready {
			transition: none;
		}

		.feed-card,
		.geo-capsule,
		.geo-rec-card,
		.biome-entry,
		.daily-card {
			transition: background-color 260ms ease, border-color 260ms ease, color 260ms ease, box-shadow 260ms ease;
		}
	}
</style>
