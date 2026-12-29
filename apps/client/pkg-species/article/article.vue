<template>
	<view class="article-page">
		<!-- 封面：深海渐变 + 大图 + 分类与阅读时长 -->
		<view class="article-hero" v-if="article">
			<image class="hero-img" :src="article.cover" mode="aspectFill" @error="onCoverError"></image>
			<view class="hero-mask"></view>
			<view class="hero-content">
				<view class="hero-meta">
					<text class="hero-tag">{{ article.category }}</text>
					<text class="hero-dot">·</text>
					<text class="hero-time">阅读约 {{ article.minutes }} 分钟</text>
				</view>
				<view class="hero-title">{{ article.title }}</view>
				<view class="hero-sub" v-if="article.subtitle">{{ article.subtitle }}</view>
				<view class="hero-author">{{ article.author }}</view>
			</view>
		</view>

		<!-- 全局朗读控制条：长文阅读时吸顶（本页为默认导航，52px 让开原生标题栏） -->
		<TtsFloatBar :top="52"></TtsFloatBar>

		<view class="body-wrap" v-if="article">
			<!-- 导语引言框 + 听全文 -->
			<view class="lead-card">
				<view class="lead-quote">“</view>
				<view class="lead-text">{{ article.lead }}</view>
				<view class="lead-actions">
					<TtsButton :tts-id="'article-' + article.id" :text="articleTtsText" :title="article.title" label="听全文"></TtsButton>
					<text class="lead-tip">语音由设备合成，离线也能听</text>
				</view>
			</view>

			<!-- 分节正文：首段 → 本节配图（含图注/署名/物种直达） → 后续段落 → 本节要点 -->
			<view class="section-card" v-for="(section, index) in renderSections" :key="'sec' + index">
				<view class="section-head">
					<text class="section-index">{{ pad(index + 1) }}</text>
					<text class="section-title">{{ section.title }}</text>
				</view>

				<view class="paragraph" v-if="section.first">
					<text v-for="(part, pi) in section.first" :key="'f' + pi" :class="'hl-' + part.type">{{ part.text }}</text>
				</view>

				<!-- 首段之后插一张真实生态大图，把整块文字切成"看字—看图"的呼吸节奏 -->
				<view class="section-figure" v-if="section.image">
					<image class="figure-img" :src="section.image" mode="aspectFill" lazy-load
						@click="previewSectionImage(section)"></image>
					<view class="figure-meta" v-if="section.caption || section.credit">
						<text class="figure-caption" v-if="section.caption">{{ section.caption }}</text>
						<text class="figure-credit" v-if="section.credit">{{ section.credit }}</text>
					</view>
					<view class="species-jump-pill" v-if="section.speciesId" @click.stop="goSectionSpecies(section)">
						<text class="species-jump-text">🐟 查看关联物种：{{ section.speciesName || '生物图鉴' }} ›</text>
					</view>
				</view>

				<view class="paragraph" v-for="(para, pi) in section.rest" :key="'r' + pi">
					<text v-for="(part, ti) in para" :key="'rt' + ti" :class="'hl-' + part.type">{{ part.text }}</text>
				</view>

				<!-- 本节要点：整节的科学结论单独拎出来，方便答辩时一句话讲清 -->
				<view class="keypoint-box" v-if="section.keyPoint">
					<text class="keypoint-icon">💡</text>
					<text class="keypoint-text">本节要点：{{ section.keyPoint }}</text>
				</view>
			</view>

			<!-- 关联物种 -->
			<view class="related-block" v-if="relatedList.length">
				<view class="related-title">本文关联物种</view>
				<view class="related-grid">
					<view class="related-card" v-for="item in relatedList" :key="item.id" @click="goSpecies(item)">
						<image class="related-img" :src="item.thumb || item.image || '/static/species/placeholder-1.png'"
							mode="aspectFill" @error="onRelatedError(item)"></image>
						<view class="related-info">
							<view class="related-name">{{ item.name }}</view>
							<view class="related-latin" v-if="item.latinName">{{ item.latinName }}</view>
						</view>
					</view>
				</view>
			</view>

			<view class="article-footer">观海识物 · 海洋科普微专栏 · 内容用于课程演示</view>
		</view>

		<EmptyState v-if="!article && loaded" title="文章走丢了" description="换个专栏再看看" action-text="返回首页"
			@action="goHome"></EmptyState>
	</view>
</template>

<script>
	import { fetchArticleDetail, fetchSpeciesByIds } from '@/api/species.js'
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { stop } from '@/utils/tts.js'

	/**
	 * 把一整块长正文切成手机上更好读的短段落。
	 *
	 * 与物种详情页同一套规则：先按换行切块，超过 125 字的块在「第 60~125 字」之间的
	 * 中文句末标点（。！？）下刀，最多切 3 段，尾巴短于 40 字就并回上一段。
	 * 专栏正文里单段动辄两三百字，不分段读者手指一划就过去了。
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

	/**
	 * 把一段正文拆成「普通 / 数字 / 保护 / 警示」四类片段。
	 * 和详情页同样只做纯字符串切分，最后用 <text :class> 渲染——正文来自后端，
	 * 任何 HTML 拼接都是 XSS 风险，所以这里绝不产出 v-html。
	 */
	const HIGHLIGHT_RULES = [
		{ type: 'warn', pattern: /(剧毒|严禁触碰|严禁采集|严禁|切勿|禁止|就医|刺细胞|致命|不可食用|白化)/g },
		{ type: 'protect', pattern: /(国家一级|国家二级|国家三级|极危|濒危|易危|近危|附录[一二三]|红皮书|保护动物|保护区)/g },
		{ type: 'num', pattern: /(\d+(?:\.\d+)?\s*(?:–|-|~|至)?\s*\d*(?:\.\d+)?\s*(?:毫米|厘米|米|千米|公里|公斤|千克|克|吨|年|小时|分钟|天|%|％|℃|种|余种|尾|头|摄氏度))/g }
	]

	function highlightKeyPhrases(text) {
		const source = String(text || '')
		if (!source) return []
		const kinds = new Array(source.length).fill('')
		HIGHLIGHT_RULES.forEach((rule) => {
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
	}

	/**
	 * 海洋科普微专栏阅读页。
	 * 排版按杂志走：封面大图 → 导语引言 → 分节正文（图文交替）→ 关联物种，
	 * 顶部提供「听全文」，正文用的是 utils/tts.js 的全局单例播报器。
	 */
	export default {
		data() {
			return {
				articleId: '',
				article: null,
				loaded: false,
				relatedList: []
			}
		},
		computed: {
			/** 朗读全文：标题 + 导语 + 各节标题与正文，控制在合理长度内 */
			articleTtsText() {
				const article = this.article
				if (!article) return ''
				const parts = [article.title, article.lead || '']
				;(article.sections || []).forEach((section) => {
					if (section.title) parts.push(section.title + '。')
					;(section.paragraphs || []).forEach((text) => parts.push(text))
				})
				return parts.join('。')
			},
			/**
			 * 每节的渲染数据一次性算好：
			 * 段落先智能分段再着色，节省模板里反复调用函数的开销；
			 * 富图文字段（image / caption / author / license / speciesId / keyPoint）
			 * 全部按"有就渲染、没有就整块不渲染"处理，后端还没下发时页面零变化。
			 */
			renderSections() {
				const sections = (this.article && Array.isArray(this.article.sections)) ? this.article.sections : []
				return sections.map((section) => {
					const texts = []
					const rawParagraphs = Array.isArray(section.paragraphs) ? section.paragraphs : []
					rawParagraphs.forEach((raw) => {
						splitReadableParagraphs(raw).forEach((para) => texts.push(para))
					})
					const paragraphs = texts.map((para) => highlightKeyPhrases(para))
					const author = section.author || ''
					const license = section.license || ''
					return {
						title: section.title || '',
						first: paragraphs.length ? paragraphs[0] : null,
						rest: paragraphs.slice(1),
						image: section.image || '',
						caption: section.caption || '',
						credit: (author || license) ? '📷 ' + (author || 'Wikimedia Commons') + (license ? ' · ' + license : '') : '',
						speciesId: section.speciesId || null,
						speciesName: section.speciesName || '',
						keyPoint: section.keyPoint || ''
					}
				})
			}
		},
		onHide() {
			// 离开阅读页立即停播，防止「听全文」在后台继续念
			stop()
		},
		onLoad(options) {
			const id = (options && options.id) || ''
			this.articleId = String(id)
			this.loadArticle(this.articleId)
		},
		methods: {
			pad(n) {
				return n < 10 ? '0' + n : String(n)
			},
			async loadArticle(id) {
				try {
					const detail = await fetchArticleDetail(id)
					this.article = detail
					await this.loadRelated(detail && detail.related)
				} catch (e) {
					this.article = null
					uni.showToast({ title: '文章加载失败', icon: 'none' })
				} finally {
					this.loaded = true
				}
			},
			/** 关联物种：先用文章里给的 id/name 兜底列表，再尽量补全缩略图 */
			async loadRelated(related) {
				const base = (related || []).filter((item) => item && (item.id || item.name))
				this.relatedList = base.map((item) => ({
					id: item.id || null,
					name: item.name || '关联物种',
					latinName: item.latinName || '',
					thumb: item.thumb || ''
				}))
				const ids = base.map((item) => item.id).filter(Boolean)
				if (!ids.length) return
				try {
					const cards = await fetchSpeciesByIds(ids)
					if (!Array.isArray(cards) || !cards.length) return
					this.relatedList = this.relatedList.map((item) => {
						const hit = cards.find((card) => String(card.id) === String(item.id))
						if (!hit) return item
						return {
							id: item.id,
							name: hit.name || item.name,
							latinName: hit.latinName || item.latinName,
							thumb: hit.thumb || hit.image || item.thumb
						}
					})
				} catch (e) {
					// 关联卡片拿不到图不影响阅读
				}
			},
			onCoverError() {
				if (this.article && this.article.cover !== '/static/species/placeholder-1.png') {
					this.article.cover = '/static/species/placeholder-1.png'
				}
			},
			onRelatedError(item) {
				if (item) item.thumb = '/static/species/placeholder-1.png'
			},
			/** 章节配图全屏查看：单图也给左右滑动的手感，方便对细节抠图 */
			previewSectionImage(section) {
				if (!section || !section.image) return
				uni.previewImage({ current: section.image, urls: [section.image] })
			},
			/** 章节配图下方的物种直达胶囊：只认 speciesId，没有就由模板整块隐藏 */
			goSectionSpecies(section) {
				if (!section || !section.speciesId) return
				stop()
				go(ROUTES.DETAIL + '?id=' + section.speciesId)
			},
			goSpecies(item) {
				if (!item || !item.id) {
					uni.showToast({ title: '该词条暂未收录详情', icon: 'none' })
					return
				}
				go(ROUTES.DETAIL + '?id=' + item.id)
			},
			goHome() {
				go(ROUTES.HOME)
			}
		}
	}
</script>

<style scoped>
	.article-page {
		min-height: 100vh;
		/* 底色交给 App.vue 的 [data-texture] 海洋纹理，这里保持透明 */
		background: transparent;
		background-color: transparent;
		padding-bottom: 40rpx;
	}

	/* 封面：高度自适应，标题再长也不会被下面正文吃掉 */
	.article-hero {
		position: relative;
		min-height: 440rpx;
		height: auto;
		background: var(--cxk-hero-bg, linear-gradient(135deg, #0b4f6c 0%, #0e7490 55%, #1496b7 100%));
		overflow: hidden;
	}

	.hero-img {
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
		bottom: 0;
		top: 0;
		background: linear-gradient(180deg, rgba(7, 30, 46, 0.15) 0%, rgba(7, 30, 46, 0.88) 100%);
	}

	/* 不再绝对定位：内容有多高，头图就撑多高，彻底没有"字被切一半"这回事 */
	.hero-content {
		position: relative;
		z-index: 2;
		display: flex;
		flex-direction: column;
		justify-content: flex-end;
		min-height: 440rpx;
		padding: 96rpx 30rpx 44rpx;
		box-sizing: border-box;
	}

	.hero-meta {
		display: flex;
		align-items: center;
		gap: 10rpx;
		flex-wrap: wrap;
	}

	.hero-tag {
		font-size: 19rpx;
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.22);
		color: #FFFFFF;
	}

	.hero-dot {
		color: rgba(255, 255, 255, 0.5);
	}

	.hero-time {
		font-size: 20rpx;
		color: rgba(255, 255, 255, 0.78);
	}

	.hero-title {
		margin-top: 14rpx;
		font-family: var(--cxk-font-display);
		font-size: 42rpx;
		font-weight: 700;
		line-height: 1.4;
		letter-spacing: 1rpx;
		color: #FFFFFF;
		text-shadow: 0 4rpx 18rpx rgba(0, 0, 0, 0.3);
	}

	.hero-sub {
		margin-top: 12rpx;
		font-size: 24rpx;
		line-height: 1.6;
		color: rgba(255, 255, 255, 0.86);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.hero-author {
		margin-top: 10rpx;
		font-size: 21rpx;
		color: rgba(255, 255, 255, 0.72);
	}

	.body-wrap {
		padding: 0 24rpx;
		/* 原来是 -28rpx：正文卡片向上顶进头图，把分类徽章与副标题压掉半行 */
		margin-top: 16rpx;
		position: relative;
	}

	/* 导语 */
	.lead-card {
		padding: 28rpx 26rpx 22rpx;
		border-radius: 22rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
		position: relative;
	}

	.lead-quote {
		font-size: 56rpx;
		line-height: 1;
		color: var(--cxk-accent, #0e7490);
		opacity: 0.3;
		font-weight: 700;
	}

	.lead-text {
		margin-top: -10rpx;
		font-size: 26rpx;
		line-height: 1.8;
		color: var(--cxk-text-sub, #3b5978);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.lead-actions {
		display: flex;
		align-items: center;
		gap: 14rpx;
		margin-top: 20rpx;
		padding-top: 18rpx;
		border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.lead-tip {
		font-size: 19rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	/* 分节 */
	.section-card {
		margin-top: 20rpx;
		padding: 28rpx;
		border-radius: 20rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.section-head {
		display: flex;
		align-items: baseline;
		gap: 12rpx;
		margin-bottom: 16rpx;
	}

	.section-index {
		font-size: 26rpx;
		font-weight: 700;
		font-style: italic;
		color: var(--cxk-accent, #0e7490);
		opacity: 0.55;
	}

	.section-title {
		font-size: 31rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.paragraph {
		font-size: 26rpx;
		line-height: 1.9;
		color: var(--cxk-text-sub, #3b5978);
		margin-bottom: 18rpx;
	}

	.paragraph:last-child {
		margin-bottom: 0;
	}

	/* 章节内联插图 */
	.section-figure {
		margin: 12rpx 0 22rpx;
		border-radius: 18rpx;
		overflow: hidden;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.figure-img {
		display: block;
		width: 100%;
		height: 360rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.figure-meta {
		display: flex;
		flex-direction: column;
		gap: 6rpx;
		padding: 14rpx 18rpx 16rpx;
	}

	.figure-caption {
		font-size: 21rpx;
		font-weight: 600;
		line-height: 1.6;
		color: var(--cxk-text-main, #0f2942);
	}

	.figure-credit {
		font-size: 18rpx;
		line-height: 1.55;
		color: var(--cxk-text-muted, #647d96);
	}

	/* 图卡底部的一键直达物种胶囊 */
	.species-jump-pill {
		display: flex;
		align-items: center;
		justify-content: center;
		margin: 0 16rpx 16rpx;
		padding: 12rpx 18rpx;
		border-radius: 999rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.species-jump-pill:active {
		opacity: 0.8;
	}

	.species-jump-text {
		font-size: 21rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
	}

	/* 本节要点提醒框 */
	.keypoint-box {
		display: flex;
		align-items: flex-start;
		gap: 10rpx;
		margin-top: 18rpx;
		padding: 16rpx 18rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border-left: 6rpx solid var(--cxk-accent, #0e7490);
	}

	.keypoint-icon {
		font-size: 22rpx;
		line-height: 1.6;
	}

	.keypoint-text {
		flex: 1;
		font-size: 23rpx;
		line-height: 1.7;
		color: var(--cxk-text-main, #0f2942);
	}

	/* 关联物种 */
	.related-block {
		margin-top: 28rpx;
		padding: 24rpx;
		border-radius: 20rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.related-title {
		font-size: 28rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 18rpx;
	}

	.related-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 16rpx;
	}

	.related-card {
		display: flex;
		align-items: center;
		padding: 12rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
	}

	.related-card:active {
		opacity: 0.86;
	}

	.related-img {
		width: 84rpx;
		height: 84rpx;
		border-radius: 12rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
		flex-shrink: 0;
	}

	.related-info {
		flex: 1;
		min-width: 0;
		margin-left: 12rpx;
	}

	.related-name {
		font-size: 25rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.related-latin {
		font-size: 19rpx;
		font-style: italic;
		color: var(--cxk-text-muted, #647d96);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.article-footer {
		margin-top: 30rpx;
		text-align: center;
		font-size: 19rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	/* 正文关键词微高亮：数字划一道主题下划线，保护与警示词换色 */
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
		color: #D92D20;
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
