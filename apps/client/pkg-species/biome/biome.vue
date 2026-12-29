<template>
	<view class="biome-detail-page">
		<!-- 加载态 -->
		<view class="loading-box" v-if="!biome && loading">
			<view class="loading-ring"></view>
			<text class="loading-text">正在展开群系画卷…</text>
		</view>

		<block v-else-if="biome">
			<!-- 一、巨幕视频 / 头图 -->
			<view class="hero">
				<video v-if="playVideo" class="hero-video" :src="biome.videoUrl" :poster="biome.coverImage" controls
					autoplay loop :muted="videoMuted" show-mute-btn object-fit="cover" @error="onVideoError"></video>
				<image v-else class="hero-cover" :src="biome.coverImage" mode="aspectFill"></image>

				<!-- 播放时遮罩与大字全部隐藏，绝不压住画面与进度条（真机 8.jpg） -->
				<view class="hero-mask" v-if="!playVideo"></view>

				<view class="hero-back" :style="{ top: (statusBarHeight + 12) + 'px' }" @click="goBack">
					<text class="hero-back-icon">‹</text>
				</view>

				<view class="hero-controls" v-if="playVideo" :style="{ top: heroControlTop }">
					<view class="hero-audio" @click="toggleMuted">
						<text class="hero-audio-text">{{ videoMuted ? '🔇 开启原声' : '🔊 原声播放' }}</text>
					</view>
					<view class="hero-collapse" @click="playVideo = false">
						<text class="hero-collapse-text">✕ 收起视频</text>
					</view>
				</view>

				<view class="hero-body" v-if="!playVideo">
					<view class="hero-badge">{{ biome.badge }}</view>
					<view class="hero-name">{{ biome.name }}</view>
					<view class="hero-sub">{{ biome.subtitle }}</view>
					<view class="hero-meta">
						<text class="meta-pill">🐠 {{ biome.speciesCount }} 种收录</text>
						<text class="meta-pill">🌊 {{ biome.depthLabel }}</text>
					</view>
					<view class="hero-actions">
						<TtsButton :tts-id="'biome-' + biome.key" :text="biome.ttsText" label="群系语音导览"></TtsButton>
						<view class="hero-play" @click="startPlayVideo">
							<text class="hero-play-icon">▶</text>
							<text>播放群系实拍纪录片 ({{ biome.durationText || '00:48' }})</text>
						</view>
					</view>
				</view>
			</view>

			<!-- 播放态信息条：标题 + 收录数 + 语音导览，挪到视频下方，不碰进度条 -->
			<view class="hero-info-bar" v-if="playVideo">
				<view class="info-main">
					<view class="info-title-row">
						<text class="info-name">{{ biome.name }}</text>
						<text class="info-badge">{{ biome.badge }}</text>
					</view>
					<view class="info-meta">
						<text class="info-pill">🐠 {{ biome.speciesCount }} 种收录</text>
						<text class="info-pill">🌊 {{ biome.depthLabel }}</text>
						<text class="info-pill">🎬 {{ biome.durationText || '00:48' }}</text>
					</view>
					<view class="info-credit" v-if="biome.videoSources && biome.videoSources.length">
						<text class="info-credit-text">📽️ 实拍素材来源：Wikimedia Commons（{{ biome.videoSources[0].license || 'CC 开放许可' }}）</text>
					</view>
				</view>
				<TtsButton :tts-id="'biome-' + biome.key" :text="biome.ttsText" label="语音导览" compact></TtsButton>
			</view>

			<!-- 二、群系简介 -->
			<view class="panel intro-panel">
				<view class="panel-title">
					<text class="panel-bar"></text>
					<text>群系概述</text>
				</view>
				<view class="intro-paragraph" v-for="(para, pi) in introParagraphs" :key="'intro' + pi">
					<text v-for="(part, ti) in para" :key="'it' + ti" :class="'hl-' + part.type">{{ part.text }}</text>
				</view>
			</view>

			<!-- 三、四维环境特征 -->
			<view class="panel">
				<view class="panel-title">
					<text class="panel-bar"></text>
					<text>水文与环境特征</text>
				</view>
				<view class="metric-grid">
					<view class="metric-card" v-for="item in biome.envMetrics" :key="item.label">
						<text class="metric-icon">{{ item.icon }}</text>
						<text class="metric-label">{{ item.label }}</text>
						<view class="metric-value">
							<text v-for="(part, pi) in highlight(item.value)" :key="'mv' + pi" :class="'hl-' + part.type">{{ part.text }}</text>
						</view>
					</view>
				</view>
			</view>

			<!-- 四、生态食物链 -->
			<view class="panel chain-panel">
				<view class="panel-title">
					<text class="panel-bar"></text>
					<text>典型生态食物链</text>
				</view>
				<view class="chain-flow">
					<view class="chain-node" v-for="(node, index) in biome.foodChain" :key="'chain' + index">
						<view class="chain-rail">
							<text class="chain-dot">{{ node.icon }}</text>
							<view class="chain-line" v-if="index < biome.foodChain.length - 1"></view>
						</view>
						<view class="chain-body">
							<text class="chain-level">{{ node.level }}</text>
							<view class="chain-pills" v-if="node.names">
								<view
									class="chain-pill"
									:class="{ linked: chainIds[name] }"
									v-for="name in splitNames(node.names)"
									:key="name"
									@click="goSpecies({ id: chainIds[name] })"
								>
									<image v-if="chainIds[name]" class="chain-thumb" :src="chainThumb(chainIds[name])" mode="aspectFill" lazy-load></image>
									<text class="chain-name">{{ name }}{{ chainIds[name] ? ' ›' : '' }}</text>
								</view>
							</view>
							<text class="chain-desc" v-if="node.desc">{{ node.desc }}</text>
						</view>
					</view>
				</view>
			</view>

			<!-- 五、野外考察与保护指南 -->
			<view class="panel">
				<view class="panel-title">
					<text class="panel-bar"></text>
					<text>野外考察与生态保护</text>
				</view>
				<view class="tip-item" v-for="(tip, index) in biome.observationTips" :key="index">
					<text class="tip-index">{{ pad(index + 1) }}</text>
					<view class="tip-text">
						<text v-for="(part, ti) in highlight(tip)" :key="'tp' + ti" :class="'hl-' + part.type">{{ part.text }}</text>
					</view>
				</view>
			</view>

			<!-- 六、关联科普专栏 -->
			<view class="panel" v-if="biome.articles && biome.articles.length">
				<view class="panel-title">
					<text class="panel-bar"></text>
					<text>群系关联科普</text>
				</view>
				<view class="article-item" v-for="item in biome.articles" :key="item.id" @click="goArticle(item)">
					<image lazy-load class="article-cover" :src="item.cover" mode="aspectFill" @error="onArticleCoverError(item)"></image>
					<view class="article-body">
						<view class="article-meta">
							<text class="article-tag">{{ item.category }}</text>
							<text class="article-min">{{ item.minutes }} 分钟</text>
						</view>
						<view class="article-title">{{ item.title }}</view>
						<view class="article-summary">{{ item.summary }}</view>
					</view>
				</view>
			</view>

			<!-- 七、群系物种矩阵 -->
			<view class="panel">
				<view class="panel-title">
					<text class="panel-bar"></text>
					<text>群系代表物种</text>
					<text class="panel-count">{{ speciesTotal }} 种</text>
				</view>

				<scroll-view class="filter-row" scroll-x enable-flex :show-scrollbar="false">
					<view class="filter-chip" :class="{ active: !iucn }" @click="selectIucn('')">全部</view>
					<view class="filter-chip" v-for="item in iucnOptions" :key="item.code" :class="{ active: iucn === item.code }"
						:style="iucn === item.code ? { backgroundColor: item.color, borderColor: item.color, color: '#FFFFFF' } : {}"
						@click="selectIucn(item.code)">
						{{ item.code }} {{ item.label }}
					</view>
				</scroll-view>

				<view class="species-grid" v-if="speciesList.length">
					<view class="species-card" v-for="item in speciesList" :key="item.id" @click="goSpecies(item)">
						<image lazy-load class="species-img" :src="item.thumb || item.image" mode="aspectFill"
							@error="onSpeciesImgError(item)"></image>
						<view class="species-info">
							<view class="species-name-row">
								<text class="species-name">{{ item.name }}</text>
								<IucnBadge :code="item.iucn && item.iucn.code" :label="item.iucn && item.iucn.label"
									size="sm"></IucnBadge>
							</view>
							<text class="species-latin">{{ item.latinName }}</text>
						</view>
					</view>
				</view>

				<view class="empty-tip" v-else>该筛选条件下暂无收录物种</view>

				<view class="load-more" v-if="hasMore" @click="loadMore">
					{{ loadingMore ? '加载中…' : '加载更多群系物种' }}
				</view>
				<view class="load-end" v-else-if="speciesList.length">已经到底了 · 共 {{ speciesTotal }} 种</view>
			</view>

			<view class="page-sign">观海识物 · 生物群系深度专题馆</view>
		</block>
	</view>
</template>

<script>
	import { fetchBiomeDetail, resolveMediaUrl } from '@/api/species.js'
	import { FOOD_CHAIN_IDS } from '@/config/food-chain-ids.js'
	import { ROUTES } from '@/config/routes.js'
	import { go, back } from '@/utils/router.js'
	import { toast } from '@/utils/toast.js'
	import { stop } from '@/utils/tts.js'

	const IUCN_OPTIONS = [
		{ code: 'CR', label: '极危', color: '#D92D20' },
		{ code: 'EN', label: '濒危', color: '#F04438' },
		{ code: 'VU', label: '易危', color: '#F79009' },
		{ code: 'LC', label: '无危', color: '#12B76A' }
	]

	/**
	 * 把群系概述切成手机上更好读的短段落。
	 * 与物种详情页同一套规则：按换行先切块，超过 125 字的块在「第 60~125 字」之间的
	 * 中文句末标点下刀，最多 3 段，尾巴短于 40 字并回上一段。
	 */
	const PARAGRAPH_MAX = 125
	const PARAGRAPH_MIN = 60
	const PARAGRAPH_TAIL = 40

	function splitReadableParagraphs(text) {
		const source = String(text || '').replace(/\r\n?/g, '\n')
		const blocks = source.split(/\n+/).map((item) => item.trim()).filter(Boolean)
		const paragraphs = []
		blocks.forEach((block) => {
			if (block.length <= PARAGRAPH_MAX) {
				paragraphs.push(block)
				return
			}
			const sentenceEnds = []
			for (let i = 0; i < block.length; i++) {
				const char = block[i]
				if (char === '。' || char === '！' || char === '？') sentenceEnds.push(i + 1)
			}
			if (sentenceEnds.length < 2) {
				paragraphs.push(block)
				return
			}
			const pieces = []
			let start = 0
			while (block.length - start > PARAGRAPH_MAX && pieces.length < 2) {
				let cut = -1
				sentenceEnds.forEach((end) => {
					const size = end - start
					if (size >= PARAGRAPH_MIN && size <= PARAGRAPH_MAX) cut = end
				})
				if (cut <= start) {
					const fallback = sentenceEnds.find((end) => end > start + PARAGRAPH_MIN)
					if (!fallback) break
					cut = fallback
				}
				pieces.push(block.slice(start, cut).trim())
				start = cut
			}
			const rest = block.slice(start).trim()
			if (rest) pieces.push(rest)
			if (pieces.length > 1 && pieces[pieces.length - 1].length < PARAGRAPH_TAIL) {
				pieces[pieces.length - 2] = pieces[pieces.length - 2] + pieces.pop()
			}
			pieces.forEach((piece) => paragraphs.push(piece))
		})
		return paragraphs
	}

	export default {
		data() {
			return {
				biomeKey: 'intertidal',
				// 自定义导航下的安全区高度
				statusBarHeight: 0,
				biome: null,
				loading: true,
				playVideo: false,
				/**
				 * 自动播放默认静音：移动端浏览器/WebView 会拦截"有声自动播放"，
				 * 先静音起播、用户点一下再开原声，是行业通用做法。
				 */
				videoMuted: true,
				iucnOptions: IUCN_OPTIONS,
				iucn: '',
				chainIds: FOOD_CHAIN_IDS,
				speciesList: [],
				speciesTotal: 0,
				page: 1,
				pageSize: 12,
				hasMore: false,
				loadingMore: false
			}
		},
		computed: {
			/**
			 * 播放态控制区的顶距。
			 * 原来是写死的 top: 60rpx，遇上刘海屏会被听筒/挖孔挡住，点不到原声开关。
			 * 现在按状态栏高度算，再叠加一个 env() 安全区，两种机型都躲得开。
			 */
			heroControlTop() {
				const base = (this.statusBarHeight || 0) + 12
				return 'calc(' + base + 'px + env(safe-area-inset-top, 0px))'
			},
			/** 群系概述：先智能分段，再逐段做数字/保护/警示三色高亮 */
			introParagraphs() {
				const text = (this.biome && this.biome.intro) || ''
				return splitReadableParagraphs(text).map((para) => this.highlight(para))
			}
		},
		onLoad(options) {
			this.statusBarHeight = (uni.getSystemInfoSync().statusBarHeight || 0)
			const key = (options && options.key) || 'intertidal'
			this.biomeKey = String(key)
			// 单调递增，不在重新 onLoad 时归零，避免与上一轮在途请求撞上同一序号
			this._listSeq = (this._listSeq || 0) + 1
			this.loadingMore = false
			this.loadBiome()
		},
		onHide() {
			// 离开页面停掉群系导览
			stop()
		},
			onUnload() {
				// 卸载即淘汰所有在途档案/筛选/加载更多请求；迟到响应不得再写状态或 toast
				this._listSeq = (this._listSeq || 0) + 1
				this.loading = false
				this.loadingMore = false
				stop()
			},
		methods: {
			/**
			 * 原声开关。
			 * 开声音时先停掉语音导览：两路声音同时响就是灾难。
			 */
			/** 进入播放态：先停语音导览，再静音起播 */
			startPlayVideo() {
				stop()
				this.videoMuted = true
				this.playVideo = true
			},
			toggleMuted() {
				this.videoMuted = !this.videoMuted
				if (!this.videoMuted) stop()
			},
			/**
			 * 把群系文案拆成「普通 / 数字 / 保护 / 警示」片段，用 <text :class> 渲染。
			 * 和详情页同一套思路：纯字符串切分，不拼 HTML。
			 */
			highlight(text) {
				const rules = [
					{ type: 'warn', pattern: /(严禁|切勿|不要|禁止|涨潮前|务必|撤离|放回原位|踩踏|危险)/g },
					{ type: 'protect', pattern: /(国家一级|国家二级|极危|濒危|易危|近危|保护)/g },
					{ type: 'num', pattern: /(\d+(?:\.\d+)?\s*(?:–|-|~|至)?\s*\d*(?:\.\d+)?\s*(?:毫米|厘米|米|千米|公里|小时|分钟|天|%|％|℃|种|阶))/g }
				]
				const source = String(text || '')
				if (!source) return []
				const kinds = new Array(source.length).fill('')
				rules.forEach((rule) => {
					rule.pattern.lastIndex = 0
					let match = rule.pattern.exec(source)
					while (match) {
						const start = match.index
						const end = start + match[0].length
						for (let i = start; i < end; i++) {
							if (!kinds[i]) kinds[i] = rule.type
						}
						if (match.index === rule.pattern.lastIndex) rule.pattern.lastIndex++
						match = rule.pattern.exec(source)
					}
				})
				const parts = []
				let buffer = ''
				let current = ''
				for (let i = 0; i < source.length; i++) {
					const kind = kinds[i] || 'normal'
					if (kind !== current) {
						if (buffer) parts.push({ text: buffer, type: current || 'normal' })
						buffer = ''
						current = kind
					}
					buffer += source[i]
				}
				if (buffer) parts.push({ text: buffer, type: current || 'normal' })
				return parts
			},
			pad(n) {
				return n < 10 ? '0' + n : String(n)
			},
			async loadBiome() {
				const seq = ++this._listSeq
				this.loading = true
				try {
					const detail = await fetchBiomeDetail(this.biomeKey, { page: 1, pageSize: this.pageSize, iucn: this.iucn })
					if (seq !== this._listSeq) return
					this.biome = detail
					this.speciesList = (detail.species && detail.species.list) || []
					this.speciesTotal = (detail.species && detail.species.total) || 0
					this.hasMore = !!(detail.species && detail.species.hasMore)
					this.page = 1
				} catch (e) {
					if (seq !== this._listSeq) return
					this.biome = null
					toast('群系档案加载失败，请稍后再试')
				} finally {
					if (seq === this._listSeq) this.loading = false
				}
			},
			chainThumb(id) {
				return resolveMediaUrl(id + '-1-thumb.jpg', id)
			},
			splitNames(names) {
				return String(names || '').split(/[·、，,\/]/).map((item) => item.trim()).filter(Boolean)
			},
			async selectIucn(code) {
				this.iucn = this.iucn === code ? '' : code
				const seq = ++this._listSeq
				this.loadingMore = true
				try {
					const detail = await fetchBiomeDetail(this.biomeKey, { page: 1, pageSize: this.pageSize, iucn: this.iucn })
					if (seq !== this._listSeq) return
					this.speciesList = (detail.species && detail.species.list) || []
					this.speciesTotal = (detail.species && detail.species.total) || 0
					this.hasMore = !!(detail.species && detail.species.hasMore)
					this.page = 1
				} catch (e) {
					if (seq !== this._listSeq) return
					toast((e && e.message) || '群系筛选加载失败，请稍后再试')
				} finally {
					if (seq === this._listSeq) this.loadingMore = false
				}
			},
			async loadMore() {
				if (this.loadingMore || !this.hasMore) return
				const seq = ++this._listSeq
				this.loadingMore = true
				try {
					const nextPage = this.page + 1
					const detail = await fetchBiomeDetail(this.biomeKey, {
						page: nextPage,
						pageSize: this.pageSize,
						iucn: this.iucn
					})
					if (seq !== this._listSeq) return
					const list = (detail.species && detail.species.list) || []
					this.speciesList = this.speciesList.concat(list)
					this.hasMore = !!(detail.species && detail.species.hasMore)
					this.page = nextPage
				} catch (e) {
					if (seq !== this._listSeq) return
					toast((e && e.message) || '加载更多失败，请稍后再试')
				} finally {
					if (seq === this._listSeq) this.loadingMore = false
				}
			},
			onVideoError() {
				this.playVideo = false
				toast('该群系短片暂时无法播放')
			},
			onSpeciesImgError(item) {
				if (item) item.thumb = '/static/species/placeholder-1.png'
			},
			onArticleCoverError(item) {
				if (item) item.cover = '/static/species/placeholder-1.png'
			},
			goSpecies(item) {
				if (!item || !item.id) return
				go(ROUTES.DETAIL + '?id=' + item.id)
			},
			goArticle(item) {
				if (!item || !item.id) return
				go(ROUTES.ARTICLE + '?id=' + encodeURIComponent(item.id))
			},
			goBack() {
				back(ROUTES.HOME)
			}
		}
	}
</script>

<style scoped>
	.biome-detail-page {
		min-height: 100vh;
		/* 底色交给 App.vue 的 [data-texture] 海洋纹理层，这里必须透明 */
		background: transparent;
		background-color: transparent;
		padding-bottom: 40rpx;
	}

	.loading-box {
		padding-top: 200rpx;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 20rpx;
	}

	.loading-ring {
		width: 64rpx;
		height: 64rpx;
		border-radius: 50%;
		border: 4rpx solid #CFE7EC;
		border-top-color: #0E8C9E;
		animation: ring 0.9s linear infinite;
	}

	@keyframes ring {
		to {
			transform: rotate(360deg);
		}
	}

	.loading-text {
		font-size: 24rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.hero {
		position: relative;
		/* 写死 620rpx 时，标题一长（闽南语俗称、副标题两行）就把实拍视频按钮挤出画面 */
		min-height: 620rpx;
		height: auto;
		overflow: hidden;
		background-color: #071E2E;
	}

	/* 视频/头图改为铺满整块背景，高度跟着文案自适应 */
	.hero-video,
	.hero-cover {
		position: absolute;
		left: 0;
		top: 0;
		width: 100%;
		height: 100%;
	}

	.hero-mask {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(180deg, rgba(7, 30, 46, 0.28) 0%, rgba(7, 30, 46, 0.9) 100%);
	}

	.hero-back {
		position: absolute;
		left: 20rpx;
		width: 64rpx;
		height: 64rpx;
		border-radius: 50%;
		background-color: rgba(7, 30, 46, 0.45);
		backdrop-filter: blur(12rpx);
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.hero-back-icon {
		font-size: 44rpx;
		color: #FFFFFF;
		line-height: 1;
		margin-top: -6rpx;
	}

	/* 文案区改成流式排布：文案有多少就撑多高，底部信息条永远不会被截断 */
	.hero-body {
		position: relative;
		z-index: 2;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		min-height: 620rpx;
		/* 上方留出画面，下方是压在大图上的文字 */
		padding: 320rpx 32rpx 34rpx;
		box-sizing: border-box;
	}

	.hero-badge {
		display: inline-block;
		padding: 6rpx 18rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.2);
		color: #FFFFFF;
		font-size: 20rpx;
	}

	.hero-name {
		margin-top: 14rpx;
		font-size: 58rpx;
		font-weight: 700;
		letter-spacing: 2rpx;
		color: #FFFFFF;
		text-shadow: 0 8rpx 26rpx rgba(0, 0, 0, 0.4);
	}

	.hero-sub {
		margin-top: 8rpx;
		font-size: 25rpx;
		line-height: 1.5;
		color: rgba(255, 255, 255, 0.84);
	}

	.hero-meta {
		display: flex;
		flex-wrap: wrap;
		gap: 12rpx;
		margin-top: 18rpx;
	}

	.meta-pill {
		padding: 6rpx 16rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.16);
		color: #FFFFFF;
		font-size: 21rpx;
	}

	.hero-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 16rpx;
		margin-top: 22rpx;
	}

	.hero-play {
		display: flex;
		align-items: center;
		gap: 10rpx;
		height: 60rpx;
		padding: 0 22rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.18);
		border: 1rpx solid rgba(255, 255, 255, 0.32);
		color: #FFFFFF;
		font-size: 22rpx;
	}

	.hero-play-icon {
		font-size: 22rpx;
	}

	.panel {
		margin: 28rpx 22rpx 0;
		padding: 28rpx;
		border-radius: 24rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.panel-title {
		display: flex;
		align-items: center;
		gap: 12rpx;
		font-size: 32rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 20rpx;
	}

	.panel-bar {
		width: 8rpx;
		height: 32rpx;
		border-radius: 4rpx;
		background: linear-gradient(180deg, #0E8C9E 0%, #1A4B5C 100%);
	}

	.panel-count {
		margin-left: auto;
		font-size: 22rpx;
		font-weight: 500;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
	}

	.intro-paragraph {
		font-size: 26rpx;
		line-height: 1.85;
		color: var(--cxk-text-sub, #3b5978);
		margin-bottom: 16rpx;
	}

	.intro-paragraph:last-child {
		margin-bottom: 0;
	}

	.metric-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 16rpx;
	}

	.metric-card {
		padding: 22rpx;
		border-radius: 18rpx;
		display: flex;
		flex-direction: column;
		gap: 6rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.metric-icon {
		font-size: 30rpx;
	}

	.metric-label {
		font-size: 21rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.metric-value {
		font-size: 24rpx;
		font-weight: 600;
		line-height: 1.5;
		color: var(--cxk-text-main, #0f2942);
	}

	.chain-panel {
		background: var(--cxk-hero-card, linear-gradient(155deg, rgba(13, 59, 102, 0.96) 0%, rgba(14, 116, 144, 0.93) 100%));
		border-color: var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.chain-panel .panel-title {
		color: #FFFFFF;
	}

	.chain-flow {
		display: flex;
		flex-direction: column;
	}

	.tip-item {
		display: flex;
		align-items: flex-start;
		gap: 12rpx;
		padding: 14rpx 0;
		border-bottom: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.tip-item:last-child {
		border-bottom: none;
	}

	.tip-index {
		font-size: 24rpx;
		font-weight: 700;
		font-style: italic;
		color: var(--cxk-accent, #0e7490);
		line-height: 1.4;
	}

	.tip-text {
		flex: 1;
		font-size: 24rpx;
		line-height: 1.75;
		color: var(--cxk-text-sub, #3b5978);
	}

	.article-item {
		display: flex;
		padding: 16rpx 0;
		border-bottom: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.article-item:last-child {
		border-bottom: none;
	}

	.article-cover {
		width: 170rpx;
		height: 130rpx;
		border-radius: 14rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
		flex-shrink: 0;
	}

	.article-body {
		flex: 1;
		min-width: 0;
		margin-left: 16rpx;
	}

	.article-meta {
		display: flex;
		align-items: center;
		gap: 10rpx;
	}

	.article-tag {
		font-size: 19rpx;
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
	}

	.article-min {
		font-size: 19rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.article-title {
		margin-top: 8rpx;
		font-size: 26rpx;
		font-weight: 600;
		line-height: 1.4;
		color: var(--cxk-text-main, #0f2942);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
	}

	.article-summary {
		margin-top: 6rpx;
		font-size: 20rpx;
		line-height: 1.5;
		color: var(--cxk-text-muted, #647d96);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 1;
		overflow: hidden;
	}

	.filter-row {
		white-space: nowrap;
		margin-bottom: 18rpx;
	}

	.filter-chip {
		display: inline-flex;
		align-items: center;
		height: 54rpx;
		padding: 0 22rpx;
		margin-right: 12rpx;
		border-radius: 999rpx;
		font-size: 22rpx;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.filter-chip.active {
		color: var(--cxk-chip-active-text, #ffffff);
		font-weight: 600;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
	}

	.species-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 16rpx;
	}

	.species-card {
		border-radius: 18rpx;
		overflow: hidden;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.species-img {
		width: 100%;
		height: 210rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.species-info {
		padding: 14rpx 16rpx 16rpx;
	}

	.species-name-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8rpx;
	}

	.species-name {
		font-size: 26rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.species-latin {
		margin-top: 4rpx;
		font-size: 19rpx;
		font-style: italic;
		color: var(--cxk-text-muted, #647d96);
	}

	.empty-tip {
		padding: 40rpx 0;
		text-align: center;
		font-size: 23rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.load-more {
		margin-top: 22rpx;
		height: 76rpx;
		line-height: 76rpx;
		text-align: center;
		border-radius: 999rpx;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		color: var(--cxk-chip-active-text, #ffffff);
		font-size: 25rpx;
		font-weight: 600;
	}

	.load-end {
		margin-top: 22rpx;
		text-align: center;
		font-size: 21rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.page-sign {
		margin-top: 30rpx;
		text-align: center;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}
	/* 播放态：右上角收起胶囊 */
	/* 播放态右上角控制区：原声开关 + 收起，并排不重叠；顶距由 heroControlTop 计算 */
	.hero-controls {
		position: absolute;
		right: 24rpx;
		display: flex;
		align-items: center;
		gap: 12rpx;
	}

	.hero-collapse {
		padding: 8rpx 20rpx;
		border-radius: 999rpx;
		background-color: rgba(3, 12, 20, 0.62);
		border: 1rpx solid rgba(255, 255, 255, 0.28);
	}

	.hero-audio {
		padding: 8rpx 20rpx;
		border-radius: 999rpx;
		background-color: rgba(14, 140, 158, 0.72);
		border: 1rpx solid rgba(111, 211, 227, 0.6);
	}

	.hero-audio-text {
		font-size: 21rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	.info-credit {
		margin-top: 6rpx;
	}

	.info-credit-text {
		font-size: 17rpx;
		color: rgba(200, 236, 243, 0.62);
	}

	.hero-collapse-text {
		font-size: 21rpx;
		color: #FFFFFF;
	}

	/* 播放态信息条：视频下方的独立行，不压进度条 */
	.hero-info-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 18rpx;
		padding: 20rpx 24rpx;
		background: linear-gradient(135deg, #0A2438 0%, #0C4A60 100%);
	}

	.info-main {
		flex: 1;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 6rpx;
	}

	.info-title-row {
		display: flex;
		align-items: center;
		gap: 12rpx;
	}

	.info-name {
		font-size: 32rpx;
		font-weight: 700;
		color: #FFFFFF;
	}

	.info-badge {
		font-size: 18rpx;
		color: rgba(255, 255, 255, 0.9);
		background-color: rgba(255, 255, 255, 0.18);
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
	}

	.info-meta {
		display: flex;
		gap: 12rpx;
	}

	.info-pill {
		font-size: 19rpx;
		color: rgba(255, 255, 255, 0.78);
	}

	/* 食物链：竖向时间线；收录物种为带缩略图的胶囊，未收录为灰字 */
	.chain-node {
		display: flex;
		gap: 16rpx;
	}

	.chain-rail {
		display: flex;
		flex-direction: column;
		align-items: center;
		width: 44rpx;
		flex-shrink: 0;
	}

	.chain-dot {
		font-size: 28rpx;
		line-height: 40rpx;
	}

	.chain-line {
		flex: 1;
		width: 2rpx;
		margin: 6rpx 0;
		background-color: rgba(111, 211, 227, 0.45);
	}

	.chain-body {
		flex: 1;
		min-width: 0;
		padding-bottom: 20rpx;
	}

	.chain-level {
		display: block;
		font-size: 26rpx;
		font-weight: 700;
		line-height: 40rpx;
		color: #38E8DF;
	}

	.chain-pills {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 12rpx;
		margin-top: 8rpx;
	}

	.chain-pill {
		display: flex;
		align-items: center;
		gap: 8rpx;
	}

	.chain-pill.linked {
		padding: 6rpx 18rpx 6rpx 6rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.94);
	}

	.chain-thumb {
		width: 44rpx;
		height: 44rpx;
		border-radius: 50%;
		background-color: #cfe8ee;
	}

	.chain-name {
		font-size: 22rpx;
		color: rgba(255, 255, 255, 0.5);
	}

	.chain-pill.linked .chain-name {
		font-weight: 600;
		color: #0A2438;
	}

	.chain-desc {
		display: block;
		margin-top: 8rpx;
		font-size: 20rpx;
		color: rgba(200, 236, 243, 0.82);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* 关键短语着色 */
	.hl-num {
		background: var(--cxk-highlight-bg, linear-gradient(transparent 58%, rgba(56, 189, 248, 0.24) 58%));
		color: var(--cxk-highlight-color, #0b4f6c);
		font-weight: 700;
	}

	.hl-protect {
		color: #D95D1E;
		font-weight: 700;
	}

	.hl-warn {
		color: #E04F2E;
		font-weight: 700;
	}

	/* 深渊夜览：红橙在深蓝底上会发闷，提亮两级 */
	[data-texture="abyss"] .hl-protect {
		color: #FFB067;
	}

	[data-texture="abyss"] .hl-warn {
		color: #FF8C80;
	}

</style>
