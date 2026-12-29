<template>
	<view class="detail-content">
		<!-- 自定义导航：路由已配置 navigationStyle: custom，避免与系统导航叠加 -->
		<view class="custom-nav" :class="{ 'is-immersive': scrolled }" :style="{ paddingTop: statusBarHeight + 'px' }">
			<view class="nav-bar">
				<view class="nav-side" @click="goBack">
					<text class="nav-back">‹</text>
				</view>
				<view class="nav-title" :class="{ visible: scrolled }">{{ detail ? detail.name : '' }}</view>
				<view class="nav-side"></view>
			</view>
		</view>
		<view class="nav-spacer" :style="{ height: (statusBarHeight + 44) + 'px' }"></view>

		<!-- 全局朗读控制条：吸在导航栏下方，长页面滚到哪里都能暂停/重听/停止 -->
		<TtsFloatBar :top="statusBarHeight + 56"></TtsFloatBar>

		<!-- 加载态：详情骨架屏 -->
		<SkeletonList v-if="!detail && loading" :count="1" variant="detail"></SkeletonList>

		<EmptyState v-else-if="!detail" title="没找到这个物种" description="词条可能已被移除，换个物种看看"
			action-text="返回百科列表" @action="goBack"></EmptyState>

		<template v-else>
			<!-- 1. 双模沉浸式剧场：生态视频 / 高清图集 -->
			<view class="theater">
				<view class="theater-stage">
					<!-- 视频模式 -->
					<video v-if="hasVideo && mediaMode === 'video'" class="hero-video" :src="detail.videoUrl"
						:poster="detail.bigImage || detail.image" controls autoplay loop :muted="videoMuted" show-mute-btn
						object-fit="cover" @play="onVideoPlay" @error="onVideoError"></video>

					<!-- 图集模式 -->
					<swiper v-else class="gallery-swiper" :current="currentImage" circular @change="onSwiperChange">
						<swiper-item v-for="(img, index) in galleryImages" :key="index">
							<image class="hero-img" :class="{ 'ken-burns': index === currentImage }" :src="img.url" mode="aspectFill"
								@error="onGalleryError(index)" @click="previewGallery(index)"></image>
						</swiper-item>
					</swiper>

					<!-- 毛玻璃切换胶囊：只有存在专属短片时才露出「生态视频」 -->
					<view class="mode-capsule" v-if="hasVideo">
						<view class="mode-pill" :class="{ active: mediaMode === 'video' }" @click="switchMode('video')">
							🎬 生态实拍{{ detail.videoDuration ? ' (' + detail.videoDuration + ')' : '' }}
						</view>
						<view class="mode-pill" :class="{ active: mediaMode === 'gallery' }" @click="switchMode('gallery')">
							🖼️ 高清图集 ({{ galleryImages.length }})
						</view>
					</view>

					<!-- 图集圆点：半透明深色胶囊包裹，安稳停在舞台内部底部，不与下方任何条带重叠 -->
					<view class="gallery-dots" v-if="mediaMode !== 'video' && galleryImages.length > 1">
						<view class="dot" v-for="(img, index) in galleryImages" :key="index"
							:class="{ active: index === currentImage }"></view>
					</view>
				</view>

				<!--
					剧场信息条：原声开关 / 全屏预览按钮 / 图片或视频署名全部搬到这里。
					它们原本绝对定位在舞台左下角，正好压住 <video> 原生播放按钮与进度时间，
					现在改为贴着舞台底部的独立条带，宽度自适应、允许换行，永不吃掉原生控件。
				-->
				<view class="theater-meta-bar">
					<view v-if="hasVideo && mediaMode === 'video'" class="video-audio-btn" @click="toggleVideoMuted">
						<text class="video-audio-text">{{ videoMuted ? '🔇 开启原声' : '🔊 播放原声' }}</text>
					</view>
					<view v-else class="gallery-zoom-btn" @click="previewGallery(currentImage)">
						<text class="gallery-zoom-text">🔍 点击图片全屏预览 ({{ currentImage + 1 }}/{{ galleryImages.length }})</text>
					</view>
					<text class="meta-credit" v-if="metaCredit">{{ metaCredit }}</text>
				</view>

				<!-- 缩略图：2~4 张等分铺满整行（真机 7.jpg 的右侧黑底空洞），>=5 张退回横向胶片 -->
				<view v-if="mediaMode !== 'video' && galleryImages.length >= 2 && galleryImages.length <= 4"
					class="film-grid">
					<view class="film-card" v-for="(img, index) in galleryImages" :key="'g' + index"
						:class="{ active: index === currentImage }" @click="currentImage = index">
						<image class="film-card-img" :src="img.url" mode="aspectFill"></image>
						<view class="film-card-meta">
							<text class="film-card-index">图 {{ pad(index + 1) }}</text>
							<text class="film-card-credit">{{ img.license || '课程演示素材' }}</text>
						</view>
					</view>
				</view>

				<scroll-view v-else-if="mediaMode !== 'video' && galleryImages.length > 4" class="film-strip" scroll-x
					enable-flex :show-scrollbar="false">
					<view class="film-item" v-for="(img, index) in galleryImages" :key="'s' + index"
						:class="{ active: index === currentImage }" @click="currentImage = index">
						<image class="film-thumb" :src="img.url" mode="aspectFill"></image>
						<text class="film-thumb-index">{{ pad(index + 1) }}</text>
					</view>
				</scroll-view>
			</view>

			<!-- 三维物种模型：真实样片由服务端 /model-assets/ 托管，校验后进独立 web-view 查看器，也可下载 -->
			<view class="model3d-panel">
				<view class="section-title model3d-title">
					<text class="section-bar"></text>
					<text>三维物种模型</text>
					<text class="model3d-badge">{{ model3dBadgeText }}</text>
				</view>
				<view class="model3d-stage">
					<image
						v-if="model3dPreview"
						class="model3d-preview"
						:src="model3dPreview"
						mode="aspectFit"
						@error="onModel3dPreviewError"
					></image>
					<image
						v-else
						class="model3d-preview model3d-placeholder"
						src="/static/species/placeholder-1.png"
						mode="aspectFit"
					></image>
					<view class="model3d-overlay">
						<text class="model3d-status">{{ model3dStatusText }}</text>
						<text class="model3d-hint" v-if="model3dHintText">{{ model3dHintText }}</text>
					</view>
				</view>
				<view class="model3d-actions" v-if="hasModel3d">
					<view
						class="model3d-action primary"
						:class="{ busy: model3dState === 'loading' }"
						@click="openModel3dViewer"
					>
						<text>{{ model3dActionLabel }}</text>
					</view>
					<view class="model3d-action" @click="downloadModel3d">
						<text>下载模型</text>
					</view>
				</view>
				<text class="model3d-credit" v-if="model3dCredit">{{ model3dCredit }}</text>
			</view>

			<!-- 2. 暗色流光物种铭牌 -->
			<view class="nameplate">
				<view class="nameplate-glow"></view>
				<view class="nameplate-main">
					<view class="nameplate-title-row">
						<text class="species-name">{{ detail.name }}</text>
						<text class="local-badge" v-if="detail.local">闽海特色</text>
					</view>

					<view class="alias-row" v-if="aliases.length">
						<text class="alias-pill" v-for="item in aliases" :key="item">{{ item }}</text>
					</view>

					<view class="latin-row" v-if="detail.latinName || detail.enName">
						<text class="latin" v-if="detail.latinName">{{ detail.latinName }}</text>
						<!-- 139 个物种的 enName 与拉丁学名完全相同（如藤壶 Balanus balanus），字母一个不差就只显示一次 -->
						<text class="en-name"
							v-if="detail.enName && detail.enName.trim().toLowerCase() !== String(detail.latinName || '').trim().toLowerCase()">{{ detail.enName }}</text>
					</view>

					<view class="nameplate-meta">
						<view class="zone-tag" v-if="detail.habitatZone" @click="goZone">
							<text>{{ detail.habitatZone.name }}</text>
							<text class="zone-tag-badge">{{ detail.habitatZone.badge || detail.habitatZone.desc }}</text>
						</view>
						<IucnBadge :code="detail.iucn && detail.iucn.code" :label="detail.iucn && detail.iucn.label"
							size="md"></IucnBadge>
					</view>

					<view class="tts-row">
						<TtsButton :tts-id="'detail-' + detail.id" :text="ttsSummaryText" label="语音讲解" :title="detail.name"></TtsButton>
						<text class="tts-tip">离开本页会自动停止播报</text>
					</view>
				</view>
			</view>

			<!-- 3. 核心操作栏 -->
			<view class="action-bar">
				<view class="action-item" @click="toggleFavorite">
					<image class="action-icon" :class="{ 'fav-pop': favoritePulse }"
						:src="favorited ? '/static/icons/heart-fill.svg' : '/static/icons/heart.svg'" mode="aspectFit"></image>
					<text class="action-text" :class="{ active: favorited }">{{ favorited ? '已收藏' : '收藏' }}</text>
				</view>
				<view class="action-item ai" @click="askAi">
					<image class="action-icon" src="/static/icons/sparkle.svg" mode="aspectFit"></image>
					<text class="action-text">问问 AI</text>
				</view>
				<view class="action-item" @click="shareSpecies">
					<image class="action-icon" src="/static/icons/share.svg" mode="aspectFit"></image>
					<text class="action-text">分享</text>
				</view>
			</view>

			<!-- 4. 核心体征巨字焦点带（首屏黄金位置） -->
			<view class="kpi-board" v-if="kpiItems.length">
				<view class="kpi-grid">
					<view class="kpi-cell" v-for="item in kpiItems" :key="item.label">
						<text class="kpi-icon">{{ item.icon }}</text>
						<text class="kpi-value">{{ item.value }}</text>
						<text class="kpi-label">{{ item.label }}</text>
					</view>
				</view>
				<view class="kpi-quick" v-if="quickFacts.length">
					<view class="quick-item" v-for="item in quickFacts" :key="item.label">
						<text class="quick-icon">{{ item.icon }}</text>
						<text class="quick-label">{{ item.label }}</text>
						<text class="quick-value">{{ item.value }}</text>
					</view>
				</view>
			</view>

			<!-- 5. 博物志一句话高光导读 -->
			<view class="spotlight" v-if="detail.summary">
				<text class="spotlight-quote">❝</text>
				<view class="spotlight-text">
					<text v-for="(part, index) in summaryParts" :key="'s' + index" :class="'hl-' + part.type">{{ part.text }}</text>
				</view>
			</view>

			<!-- 6. 3 秒野外辨认焦点卡（从长文区提权到首屏） -->
			<view class="section focus-section" v-if="identifyTips.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>3 秒野外辨认</text>
					<text class="focus-hint">看这几处就够了</text>
				</view>
				<view class="tip-compare">
					<view class="tip-card" v-for="(tip, index) in identifyTips" :key="index">
						<view class="tip-head">
							<text class="tip-badge">辨认点 {{ pad(index + 1) }}</text>
							<text class="tip-tag">{{ index === 0 ? '最容易注意到' : '进一步确认' }}</text>
						</view>
						<text class="tip-text">{{ tip }}</text>
					</view>
				</view>
			</view>

			<!-- 7. 野外观察与接触安全提示 -->
			<view class="safety-banner" v-if="safety" :style="{ borderColor: safety.color }">
				<view class="safety-head">
					<view class="safety-mark" :style="{ backgroundColor: safety.color }">
						<text class="safety-mark-text">!</text>
					</view>
					<text class="safety-label" :style="{ color: safety.color }">{{ safety.label }}</text>
				</view>
				<view class="safety-tip">{{ safety.tip }}</view>
			</view>

			<!-- 5. IUCN 红色名录 7 级游标尺 -->
			<view class="section" v-if="iucnScale.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>IUCN 红色名录等级</text>
				</view>
				<view class="iucn-ruler">
					<view class="iucn-track">
						<view class="iucn-stop" v-for="(item, index) in iucnScale" :key="item.code"
							:class="{ current: index === iucnIndex, passed: iucnIndex >= 0 && index < iucnIndex }">
							<view class="iucn-dot" :style="{ backgroundColor: item.color }"></view>
							<text class="iucn-code">{{ item.code }}</text>
							<text class="iucn-name">{{ item.label }}</text>
						</view>
					</view>
					<view class="iucn-cursor" v-if="iucnIndex >= 0" :style="{ left: iucnCursorLeft }">
						<view class="iucn-cursor-tri"></view>
					</view>
				</view>
				<view class="iucn-note" v-if="iucnIndex >= 0" :style="{ color: currentIucn.color }">
					{{ detail.name }}目前评估为「{{ detail.iucn.code }} · {{ detail.iucn.label }}」：{{ currentIucn.desc }}
				</view>
				<view class="iucn-note" v-else>
					该物种尚未被 IUCN 评估（DD 数据缺乏 / NE 未评估），暂无等级游标。
				</view>
			</view>

			<!-- 6. 核心属性网格 -->
			<view class="section" v-if="statItems.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>核心档案</text>
				</view>
				<view class="stats-grid">
					<view class="stat-cell" v-for="item in statItems" :key="item.label">
						<view class="stat-value">{{ item.value }}</view>
						<view class="stat-label">{{ item.label }}</view>
					</view>
				</view>
			</view>

			<!-- 7. 海洋垂直水深剖面标尺 -->
			<view class="section" v-if="depthMeters > 0">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>在海洋中的垂直位置</text>
				</view>
				<view class="depth-chart">
					<view class="depth-scale">
						<view class="depth-zone" v-for="band in depthBands" :key="band.label"
							:style="{ height: band.height + '%', background: band.bg }">
							<text class="depth-zone-label">{{ band.label }}</text>
							<text class="depth-zone-meter">{{ band.meter }}</text>
						</view>
					</view>
					<view class="depth-cursor" :style="{ top: depthPercent + '%' }">
						<view class="depth-cursor-line"></view>
						<view class="depth-cursor-tag">
							<text class="depth-cursor-value">{{ depthLabel }}</text>
						</view>
					</view>
				</view>
				<view class="depth-desc">{{ depthText }}</view>
			</view>

			<!-- 8. 科学分类阶元横向树 -->
			<view class="section" v-if="taxonomyChain.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>科学分类</text>
					<text class="gbif-badge" v-if="detail.taxonomy && detail.taxonomy.gbifKey">GBIF 认证 · {{ detail.taxonomy.gbifKey }}</text>
				</view>
				<scroll-view class="taxonomy-scroll" scroll-x enable-flex :show-scrollbar="false">
					<view class="taxonomy-chain">
						<template v-for="(node, index) in taxonomyChain" :key="node.label">
							<view class="taxon-node">
								<text class="taxon-rank">{{ node.rank }}</text>
								<text class="taxon-name">{{ node.value }}</text>
							</view>
							<text class="taxon-arrow" v-if="index < taxonomyChain.length - 1">›</text>
						</template>
					</view>
				</scroll-view>
			</view>


			<!-- 10. 详细介绍等文字段 -->
			<view class="section" v-if="introText || detail.descriptionNodes">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>物种介绍</text>
				</view>
				<template v-if="introText">
					<view class="paragraph" v-for="(para, pIndex) in introParagraphs" :key="'ip' + pIndex">
						<text v-for="(part, index) in para" :key="'i' + index" :class="'hl-' + part.type">{{ part.text }}</text>
					</view>
					<!-- 科普正文第一张生态实拍：直接用图集第 2 张，封面图不再重复出现 -->
					<view class="inline-figure-card" v-if="introFigure">
						<image class="inline-figure-img" :src="introFigure.url" mode="aspectFill" lazy-load
							@click="previewGallery(introFigure.index)"></image>
						<view class="inline-figure-meta">
							<text class="inline-figure-caption">{{ introFigure.caption }}</text>
							<text class="inline-figure-credit" v-if="introFigure.credit">{{ introFigure.credit }}</text>
						</view>
					</view>
				</template>
				<rich-text v-else :nodes="detail.descriptionNodes"></rich-text>
			</view>

			<view class="section" v-if="detail.morphology">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>形态特征</text>
				</view>
				<view class="paragraph" v-for="(para, pIndex) in morphologyParagraphs" :key="'mp' + pIndex">
					<text v-for="(part, index) in para" :key="'m' + index" :class="'hl-' + part.type">{{ part.text }}</text>
				</view>
				<!-- 形态细节实拍：只有图集凑够 3 张才穿插，2 张的物种不会与上方插图重复 -->
				<view class="inline-figure-card" v-if="morphologyFigure">
					<image class="inline-figure-img" :src="morphologyFigure.url" mode="aspectFill" lazy-load
						@click="previewGallery(morphologyFigure.index)"></image>
					<view class="inline-figure-meta">
						<text class="inline-figure-caption">{{ morphologyFigure.caption }}</text>
						<text class="inline-figure-credit" v-if="morphologyFigure.credit">{{ morphologyFigure.credit }}</text>
					</view>
				</view>
			</view>

			<view class="section" v-if="habitPairs.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>生活习性</text>
				</view>
				<view class="habit-row" v-for="(pair, index) in habitPairs" :key="index">
					<text class="habit-label">{{ pair[0] }}</text>
					<text class="habit-text">{{ pair[1] }}</text>
				</view>
			</view>

			<view class="section" v-if="detail.conservation">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>保护现状</text>
				</view>
				<view class="paragraph" v-for="(para, pIndex) in conservationParagraphs" :key="'cp' + pIndex">
					<text v-for="(part, index) in para" :key="'c' + index" :class="'hl-' + part.type">{{ part.text }}</text>
				</view>
			</view>

			<!-- 11. 深海流光趣味冷知识 -->
			<view class="section facts-section" v-if="funFacts.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>趣味冷知识</text>
				</view>
				<view class="fact-card" v-for="(fact, index) in funFacts" :key="index">
					<text class="fact-badge">💡 NO.{{ index + 1 }}</text>
					<text class="fact-text">{{ fact }}</text>
				</view>
			</view>

			<!-- 12. 相似物种画廊 -->
			<view class="section" v-if="similarList.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>相似物种</text>
				</view>
				<scroll-view class="similar-scroll" scroll-x enable-flex :show-scrollbar="false">
					<view class="similar-card" v-for="item in similarList" :key="item.id" @click="goSimilar(item)">
						<image class="similar-img" :src="item.thumb || '/static/species/placeholder-1.png'" mode="aspectFill"
							@error="onSimilarError(item)"></image>
						<view class="similar-name">{{ item.name }}</view>
						<view class="similar-latin">{{ item.latinName }}</view>
					</view>
				</scroll-view>
			</view>

			<!-- 13. 资料来源与 CC 版权署名 -->
			<view class="section source-section" v-if="imageCredits.length || sourceList.length">
				<view class="section-title">
					<text class="section-bar"></text>
					<text>资料来源与图片许可</text>
				</view>
				<view class="credit-item" v-for="(item, index) in imageCredits" :key="'c' + index">
					<text class="credit-badge">CC</text>
					<text class="credit-text">{{ item.author }} · {{ item.license }}</text>
				</view>
				<view class="credit-item" v-for="(item, index) in sourceList" :key="'s' + index">
					<text class="credit-text">资料：{{ item.title }}</text>
				</view>
			</view>

			<view class="page-sign">内容用于课程演示 · 生物信息以野外观察为准</view>
		</template>

		<!-- 物种科普名片分享弹层 -->
		<view class="share-mask" v-if="shareVisible" @click="closeShare">
			<view class="share-sheet" @click.stop>
				<view class="share-head">
					<text class="share-title">物种科普名片</text>
					<text class="share-close" @click="closeShare">✕</text>
				</view>

				<!-- 名片预览 -->
				<view class="card-preview">
					<image class="card-cover" :src="detail.bigImage || detail.image" mode="aspectFill"
						@error="onCardCoverError"></image>
					<view class="card-mask"></view>
					<view class="card-top">
						<view class="card-brand">观海识物</view>
						<IucnBadge :code="detail.iucn && detail.iucn.code" :label="detail.iucn && detail.iucn.label"
							size="sm"></IucnBadge>
					</view>
					<view class="card-info">
						<text class="card-name">{{ detail.name }}</text>
						<text class="card-latin">{{ detail.latinName }}</text>
						<view class="card-pills">
							<text class="card-pill" v-if="detail.habitatZone">{{ detail.habitatZone.name }}</text>
							<text class="card-pill" v-if="cardLength">体长 {{ cardLength }}</text>
							<text class="card-pill" v-if="cardDepth">水深 {{ cardDepth }}</text>
						</view>
					</view>
				</view>

				<view class="card-fact" v-if="shareFact">
					<text class="fact-mark">💡</text>
					<text class="fact-line">{{ shareFact }}</text>
				</view>

				<!-- 专属直达链接预览栏 -->
				<view class="share-link-box" @click="copyShareLinkOnly">
					<view class="share-link-head">
						<text class="share-link-tag">🔗 专属分享链接</text>
						<text class="share-link-copy-hint">点此复制 URL</text>
					</view>
					<text class="share-link-url" selectable>{{ shareUrl }}</text>
				</view>

				<view class="card-sign">观海识物 · 潮间带至深海 AI 生态图鉴</view>

				<view class="share-actions">
					<view class="share-btn ghost" @click="copyShareCard">
						<text>📋 复制完整名片</text>
					</view>
					<view class="share-btn primary" @click="shareWithLink">
						<text>🔗 生成分享链接</text>
					</view>
				</view>
			</view>
		</view>
	</view>
</template>

<script>
	import { fetchSpeciesDetail, buildModelViewerUrl } from '@/api/species.js'
	import { APP_INFO } from '@/config/app.js'
	import { SERVER_ORIGIN } from '@/config/env.js'
	import { ROUTES } from '@/config/routes.js'
	import { go, back } from '@/utils/router.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSearchStore } from '@/stores/search.js'
	import { requireLogin } from '@/utils/auth-guard.js'
	import { isFavorite, toggleFavorite } from '@/utils/favorites.js'
	import { toast } from '@/utils/toast.js'
	import { stop } from '@/utils/tts.js'
	import { playFeedback } from '@/utils/sound.js'


	/* ==================== 三维模型资源工具 ==================== */

	/**
	 * uni.request 的 Promise 包装：成功返回响应对象，断网/超时返回 null。
	 * 三维资源校验不需要区分"网络失败"和"服务端没给"，一律由调用方给出明确失败文案。
	 */
	function modelRequestOnce(options) {
		return new Promise((resolve) => {
			let settled = false
			const finish = (value) => {
				if (settled) return
				settled = true
				resolve(value)
			}
			uni.request(Object.assign({ timeout: 8000 }, options, {
				success: (res) => finish(res || null),
				fail: () => finish(null)
			}))
		})
	}

	/** metadata.json 有的平台预解析成对象、有的给字符串，两种都吃 */
	function parseModelMetadata(data) {
		if (!data) return null
		if (typeof data === 'object') return data
		try {
			const parsed = JSON.parse(String(data))
			return parsed && typeof parsed === 'object' ? parsed : null
		} catch (e) {
			return null
		}
	}

	/** 从响应头里取文件体积（服务端 HEAD 给了 Content-Length），取不到返回 0 */
	function headerContentLength(header) {
		if (!header || typeof header !== 'object') return 0
		const keys = Object.keys(header)
		for (let i = 0; i < keys.length; i++) {
			if (keys[i].toLowerCase() !== 'content-length') continue
			const size = Number(header[keys[i]])
			return Number.isFinite(size) && size > 0 ? size : 0
		}
		return 0
	}

	/** 体积文案：225048 → 「219.8 KB」 */
	function formatModelSize(bytes) {
		const size = Number(bytes) || 0
		if (size <= 0) return ''
		if (size < 1024) return size + ' B'
		if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB'
		return (size / (1024 * 1024)).toFixed(1) + ' MB'
	}

	/** 下载文件名：从模型地址取最后一段，取不到用兜底名 */
	function modelFileName(url, fallback) {
		const text = String(url || '').split('?')[0].split('#')[0]
		const tail = text.substring(text.lastIndexOf('/') + 1)
		return tail || fallback || 'model.glb'
	}

	/**
	 * 把一段正文拆成「普通 / 数字 / 保护 / 警示」四类片段。
	 *
	 * 做法是纯字符串切分，最后用 <text :class> 渲染，不拼 innerHTML——
	 * 正文来自后端，任何 HTML 拼接都是 XSS 风险。
	 */
	const HIGHLIGHT_RULES = [
		{ type: 'warn', pattern: /(剧毒|严禁触碰|严禁采集|严禁|切勿|禁止|就医|刺细胞|致命|不可食用)/g },
		{ type: 'protect', pattern: /(国家一级|国家二级|国家三级|极危|濒危|易危|近危|附录[一二三]|红皮书|保护动物)/g },
		{ type: 'num', pattern: /(\d+(?:\.\d+)?\s*(?:–|-|~|至)?\s*\d*(?:\.\d+)?\s*(?:毫米|厘米|米|千米|公里|公斤|千克|克|吨|年|小时|分钟|天|%|％|℃|余种|种|尾|头))/g }
	]

	function highlightKeyPhrases(text) {
		const source = String(text || '')
		if (!source) return []
		// 先在一张字符表里标记每个位置属于哪一类，再按类连续切段，避免正则互相打断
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
	 * 把一整块长正文切成手机上更好读的短段落。
	 *
	 * 起因：后端下发的简介里有一条段落长达 200 多字（宽吻海豚 265 字、藤壶 232 字），
	 * 在宽度只有 375pt 的 6 寸屏上连成一大坨灰字，读者第一反应是直接划过去。
	 * 这里不引入分词库、也不改后端数据，纯字符串处理：
	 *   1. 先按换行切块，本来就有空行的地方尊重原有分段；
	 *   2. 超过 125 字的块，在「第 60~125 字」之间找最靠后的中文句末标点（。！？）下手，
	 *      最多切成 3 段，保证每段都停在一句话说完的地方，不会把"宽吻海豚"劈成两半；
	 *   3. 切出来的尾巴少于 40 字就并回上一段，避免屏幕上出现孤零零一小行。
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
			// 先记下每个中文句末标点之后的位置，这些才是允许下刀的地方
			const sentenceEnds = []
			for (let i = 0; i < block.length; i++) {
				const char = block[i]
				if (char === '。' || char === '！' || char === '？') sentenceEnds.push(i + 1)
			}
			if (sentenceEnds.length < 2) {
				// 连两个句号都没有，硬切只会切坏专有名词，原样保留
				paragraphs.push(block)
				return
			}
			const pieces = []
			let start = 0
			// pieces 最多攒 2 段，剩下的一律作为第 3 段收尾，所以总段数不超过 3
			while (block.length - start > PARAGRAPH_MAX && pieces.length < 2) {
				let cut = -1
				sentenceEnds.forEach((end) => {
					const size = end - start
					if (size >= PARAGRAPH_MIN && size <= PARAGRAPH_MAX) cut = end
				})
				if (cut <= start) {
					// 区间里没有句末（一长串数字或拉丁名），退到之后最近的一个句末，保证循环一定推进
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

	/** IUCN 七个等级（从轻到重），用于横向游标尺 */
	const IUCN_SCALE = [
		{ code: 'LC', label: '无危', color: '#12B76A', desc: '种群稳定，暂无灭绝风险' },
		{ code: 'NT', label: '近危', color: '#669F2A', desc: '接近受威胁标准，需持续监测' },
		{ code: 'VU', label: '易危', color: '#F79009', desc: '野外种群面临较高的灭绝风险' },
		{ code: 'EN', label: '濒危', color: '#F04438', desc: '面临很高的灭绝风险，需优先保护' },
		{ code: 'CR', label: '极危', color: '#D92D20', desc: '面临极高的灭绝风险，随时可能野外灭绝' },
		{ code: 'EW', label: '野外灭绝', color: '#7A271A', desc: '仅存人工饲养个体' },
		{ code: 'EX', label: '灭绝', color: '#101828', desc: '最后一个个体已经死亡' }
	]

	/** 水深标尺的分层：0 / 50 / 200 / 1000 / 2000 米 */
	const DEPTH_BANDS = [
		{ label: '潮间带', meter: '0m', from: 0, to: 50, height: 22, bg: 'linear-gradient(180deg,#A7E8F0 0%,#6FD3E3 100%)' },
		{ label: '浅海礁区', meter: '50m', from: 50, to: 200, height: 22, bg: 'linear-gradient(180deg,#6FD3E3 0%,#2E90FA 100%)' },
		{ label: '透光层下限', meter: '200m', from: 200, to: 1000, height: 26, bg: 'linear-gradient(180deg,#2E90FA 0%,#1A4B5C 100%)' },
		{ label: '中层带', meter: '1000m', from: 1000, to: 2000, height: 18, bg: 'linear-gradient(180deg,#1A4B5C 0%,#0C2233 100%)' },
		{ label: '深海', meter: '2000m+', from: 2000, to: 2000, height: 12, bg: 'linear-gradient(180deg,#0C2233 0%,#050B14 100%)' }
	]

	export default {
		setup() {
			return { userStore: useUserStore(), searchStore: useSearchStore() }
		},
		data() {
			return {
				statusBarHeight: uni.getSystemInfoSync().statusBarHeight || 0,
				detail: null,
				loading: true,
				brokenIndex: -1,
				currentImage: 0,
				favorited: false,
				favoritePulse: false,
				// 双模剧场：默认图集；有视频时用户可以切过去，视频报错自动退回
				mediaMode: 'gallery',
				videoFailed: false,
				// 自动播放先静音（移动端策略），用户点一下开原声
				videoMuted: true,
				model3dState: 'idle',
				// 从服务端 metadata.json 取到的真实登记信息（版本 / 体积 / 哈希 / 许可）
				model3dMeta: null,
				model3dError: '',
				model3dPreviewFailed: false,
				shareVisible: false,
				scrolled: false,
				iucnScale: IUCN_SCALE,
				depthBands: DEPTH_BANDS
			}
		},
		computed: {
			/** 有没有这个物种自己的短片：有才露出视频能力，没有就纯图集 */
			hasVideo() {
				return Boolean(this.detail && this.detail.videoUrl && !this.videoFailed)
			},
			/** 首屏四宫格硬指标：过滤空值与"资料暂缺" */
			kpiItems() {
				const stats = (this.detail && this.detail.stats) || {}
				const legacy = (this.detail && this.detail.legacyStats) || {}
				const pick = (value, legacyKey) => {
					if (value && String(value).trim() && String(value).trim() !== '资料暂缺') return String(value).trim()
					const fallback = legacyKey && legacy[legacyKey] ? String(legacy[legacyKey]).trim() : ''
					return fallback === '资料暂缺' ? '' : fallback
				}
				const items = [
					{ icon: '📏', label: '体长规格', value: pick(stats.length, '体长') },
					{ icon: '⚖️', label: '体重范围', value: pick(stats.weight, '体重') },
					{ icon: '🌊', label: '栖息深度', value: pick(stats.depth, '深度') },
					{ icon: '⏳', label: '自然寿命', value: pick(stats.lifespan, '寿命') }
				]
				return items.filter((item) => item.value)
			},
			/** 分布与食性速览条 */
			quickFacts() {
				const stats = (this.detail && this.detail.stats) || {}
				const legacy = (this.detail && this.detail.legacyStats) || {}
				const pick = (value, legacyKey) => {
					if (value && String(value).trim() && String(value).trim() !== '资料暂缺') return String(value).trim()
					const fallback = legacyKey && legacy[legacyKey] ? String(legacy[legacyKey]).trim() : ''
					return fallback === '资料暂缺' ? '' : fallback
				}
				const items = [
					{ icon: '🧭', label: '分布海域', value: pick(stats.habitat || stats.distribution, '分布') },
					{ icon: '🍽️', label: '食性特征', value: pick(stats.diet, '食性') }
				]
				return items.filter((item) => item.value)
			},
			/** 名片里的体长/水深亮点 */
			cardLength() {
				const stats = (this.detail && this.detail.stats) || {}
				return (stats.length && String(stats.length).trim()) || ''
			},
			cardDepth() {
				const stats = (this.detail && this.detail.stats) || {}
				return (stats.depth && String(stats.depth).trim()) || ''
			},
			/** 名片与分享文案里的一条精选冷知识 */
			shareFact() {
				const detail = this.detail
				if (!detail) return ''
				if (Array.isArray(detail.funFacts) && detail.funFacts.length) return detail.funFacts[0]
				return ''
			},
			/** 专属无 # 号直达分享链接（H5 线上同源优先，App 与本地开发回退公网线上地址） */
			shareUrl() {
				const id = (this.detail && this.detail.id) || 1
				let base = ''
				// #ifdef H5
				if (typeof location !== 'undefined' && location.origin && !/localhost|127\.0\.0\.1/i.test(location.origin)) {
					base = location.origin
				}
				// #endif
				if (!base) {
					const rawOrigin = String(SERVER_ORIGIN || '')
					base = (!rawOrigin || /localhost|127\.0\.0\.1/i.test(rawOrigin))
						? 'http://220.160.32.132:3000'
						: rawOrigin
				}
				return base.replace(/\/+$/, '') + '/pkg-species/detail/detail?id=' + encodeURIComponent(id)
			},
			aliases() {
				return (this.detail && Array.isArray(this.detail.aliases) ? this.detail.aliases : []).slice(0, 4)
			},
			/** 头图画廊：优先用带作者的 mediaImages，退回归一后的 images 字符串 */
			galleryImages() {
				const detail = this.detail
				if (!detail) return []
				const list = []
				const media = Array.isArray(detail.mediaImages) ? detail.mediaImages : []
				media.forEach((item) => {
					if (item && item.large) list.push({ url: item.large, author: item.author, license: item.license })
				})
				if (!list.length) {
					(Array.isArray(detail.images) ? detail.images : []).forEach((url) => {
						if (url && String(url).indexOf('gallery-3.png') < 0) list.push({ url: url, author: '', license: '' })
					})
				}
				if (!list.length) list.push({ url: '/static/species/placeholder-1.png', author: '', license: '' })
				// 同一张图可能以不同文件名重复下发，按文件名兜底去重，绝不展示两张一样的缩略图
				const seen = {}
				const unique = list.filter((item) => {
					const clean = String(item.url || '').split('?')[0].split('#')[0]
					const index = clean.lastIndexOf('/')
					const key = (index >= 0 ? clean.slice(index + 1) : clean).toLowerCase()
					if (!key) return true
					if (seen[key]) return false
					seen[key] = true
					return true
				})
				list.length = 0
				unique.forEach((item) => list.push(item))
				return list.map((item, index) => (index === this.brokenIndex ? Object.assign({}, item, {
					url: '/static/species/placeholder-1.png'
				}) : item))
			},
			safety() {
				return (this.detail && this.detail.safety) || null
			},
			/** 有没有登记三维模型：没有的物种只保留"暂未提供"的状态，不显示操作按钮 */
			hasModel3d() {
				return Boolean(this.detail && this.detail.model3d)
			},
			/** 真实预览图地址；加载失败后切换备用预览图，不显示破图 */
			model3dPreview() {
				if (this.model3dPreviewFailed) return ''
				return this.detail && this.detail.model3d && this.detail.model3d.previewUrl
					? this.detail.model3d.previewUrl
					: ''
			},
			/** 角标：优先用 metadata 里的真实版本与状态，未取到时用登记值 */
			model3dBadgeText() {
				const source = this.model3dMeta || (this.detail && this.detail.model3d)
				if (!source) return '暂未提供'
				const version = source.modelVersion || source.version || ''
				const status = source.status || ''
				const parts = [version, status].filter(Boolean)
				return parts.length ? parts.join(' · ') : '已登记'
			},
			/** 主状态文案：只描述真实发生的事，不用资源状态模糊说法 */
			model3dStatusText() {
				if (!this.hasModel3d) return '该物种暂未提供三维模型'
				switch (this.model3dState) {
					case 'loading':
						return '正在校验模型资源…'
					case 'ready':
						return '模型资源已就绪，可打开三维查看器'
					case 'error':
						return '模型资源校验失败'
					case 'preview-error':
						return '预览图加载失败，已切换备用预览图'
					default:
						return '三维模型样片 · 点击打开三维查看器'
				}
			},
			/** 副文案：展示真实登记信息（体积 / 哈希前缀 / 来源说明），不写死假数据 */
			model3dHintText() {
				if (!this.hasModel3d) return ''
				if (this.model3dState === 'error' && this.model3dError) return this.model3dError
				const source = this.model3dMeta || this.detail.model3d
				const parts = []
				const size = formatModelSize(source.fileSize)
				if (size) parts.push(size)
				if (this.model3dState === 'ready') {
					const sha = String(source.sha256 || '')
					if (sha) parts.push('sha256 ' + sha.slice(0, 8).toLowerCase())
					if (source.sourceNote) parts.push(source.sourceNote)
				}
				return parts.join(' · ')
			},
			/** 主按钮文案跟随状态走，校验中不允许重复点击 */
			model3dActionLabel() {
				if (this.model3dState === 'loading') return '校验中…'
				return '打开三维查看器'
			},
			/** 底部署名：优先用 metadata 里的真实许可说明 */
			model3dCredit() {
				const source = this.model3dMeta || (this.detail && this.detail.model3d)
				if (!source) return ''
				return [source.latinName || '', source.licenseNote || ''].filter(Boolean).join(' · ')
			},
			/** 朗读文本：名称 + 分类 + 学名 + 简介 + 形态 + 第一条冷知识 */
			ttsSummaryText() {
				const detail = this.detail
				if (!detail) return ''
				const parts = [detail.name]
				if (detail.groupName) parts.push('，属于' + detail.groupName)
				if (detail.latinName) parts.push('，学名 ' + detail.latinName)
				if (detail.summary) parts.push('。' + detail.summary)
				if (detail.morphology) parts.push('。形态特征：' + detail.morphology)
				const fact = Array.isArray(detail.funFacts) && detail.funFacts.length ? detail.funFacts[0] : ''
				if (fact) parts.push('。冷知识：' + fact)
				return parts.join('')
			},
			/** 2×3 属性网格：六个常看字段，空值不占格子 */
			statItems() {
				const stats = (this.detail && this.detail.stats) || {}
				const legacy = (this.detail && this.detail.legacyStats) || {}
				const pick = (value, legacyKey) => {
					if (value && String(value).trim()) return String(value).trim()
					return legacyKey && legacy[legacyKey] ? String(legacy[legacyKey]) : ''
				}
				const items = [
					{ label: '体长', value: pick(stats.length, '体长') },
					{ label: '体重', value: pick(stats.weight, '体重') },
					{ label: '寿命', value: pick(stats.lifespan, '寿命') },
					{ label: '栖息深度', value: pick(stats.depth, '深度') },
					{ label: '食性', value: pick(stats.diet, '食性') },
					{ label: '分布', value: pick(stats.habitat || stats.distribution, '分布') }
				]
				return items.filter((item) => item.value)
			},
			/** IUCN 游标位置；DD / NE 不在 7 级里，返回 -1 表示不画游标 */
			iucnIndex() {
				const code = this.detail && this.detail.iucn ? String(this.detail.iucn.code).toUpperCase() : ''
				return IUCN_SCALE.findIndex((item) => item.code === code)
			},
			currentIucn() {
				return this.iucnIndex >= 0 ? IUCN_SCALE[this.iucnIndex] : { color: '#829AB1', desc: '' }
			},
			iucnCursorLeft() {
				if (this.iucnIndex < 0) return '0%'
				// 7 个站点均分，游标落在当前站点的中心
				return (this.iucnIndex / (IUCN_SCALE.length - 1)) * 100 + '%'
			},
			/** 从 stats.depth 里抽取最深米数，用于水深尺 */
			depthMeters() {
				const stats = (this.detail && this.detail.stats) || {}
				const text = String(stats.depth || '')
				const numbers = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n > 0)
				if (!numbers.length) return 0
				return Math.max.apply(null, numbers)
			},
			depthText() {
				return ((this.detail && this.detail.stats) || {}).depth || ''
			},
			depthLabel() {
				return '约 ' + this.depthMeters + ' 米'
			},
			/** 把米数映射到 0–100 的纵向百分比（分段线性，避免深海把浅海压成一条线） */
			depthPercent() {
				const meters = this.depthMeters
				if (!meters) return 0
				const stops = [0, 50, 200, 1000, 2000]
				const tops = [0, 22, 44, 70, 88]
				if (meters <= stops[0]) return tops[0]
				for (let i = 1; i < stops.length; i++) {
					if (meters <= stops[i]) {
						const ratio = (meters - stops[i - 1]) / (stops[i] - stops[i - 1])
						return tops[i - 1] + ratio * (tops[i] - tops[i - 1])
					}
				}
				return 92
			},
			/** 分类阶元链：界 › 门 › 纲 › 目 › 科 */
			taxonomyChain() {
				const t = (this.detail && this.detail.taxonomy) || {}
				const kingdom = this.isPlant() ? '植物界' : '动物界'
				const chain = [{ rank: '界', value: kingdom }]
				if (t.phylum) chain.push({ rank: '门', value: t.phylum })
				if (t.class) chain.push({ rank: '纲', value: t.class })
				if (t.order) chain.push({ rank: '目', value: t.order })
				if (t.family) chain.push({ rank: '科', value: t.family })
				return chain
			},
			introText() {
				return (this.detail && this.detail.intro) || ''
			},
			/** 介绍/形态/保护现状：先智能分段，再逐段做关键词着色（数字亮青、保护等级琥珀、危险词朱红） */
			introParagraphs() {
				return splitReadableParagraphs(this.introText).map((para) => highlightKeyPhrases(para))
			},
			morphologyParagraphs() {
				return splitReadableParagraphs((this.detail && this.detail.morphology) || '').map((para) => highlightKeyPhrases(para))
			},
			conservationParagraphs() {
				return splitReadableParagraphs((this.detail && this.detail.conservation) || '').map((para) => highlightKeyPhrases(para))
			},
			/** 简介里穿插的生态实拍：取图集第 2 张（第 1 张是封面），少于 2 张整块不渲染 */
			introFigure() {
				const name = (this.detail && this.detail.name) || '本物种'
				return this.buildInlineFigure(1, '📸 ' + name + ' · 生态近观实拍（点击放大）')
			},
			/** 形态特征里穿插的细节实拍：取图集第 3 张，只有 2 张图的物种跳过，绝不与简介重复 */
			morphologyFigure() {
				return this.buildInlineFigure(2, '🔎 形态特征细节实拍 · 点击全屏查看')
			},
			/**
			 * 剧场信息条右侧的署名。
			 * 视频只认自己的 videoAuthor / videoLicense；图集则取当前这一张的摄影署名。
			 * 旧写法没判断 mediaMode，视频模式下会把图片作者挂到视频下面，属于张冠李戴。
			 */
			metaCredit() {
				const detail = this.detail
				if (!detail) return ''
				if (this.hasVideo && this.mediaMode === 'video') {
					if (!detail.videoAuthor && !detail.videoLicense) return ''
					return '🎬 实拍影像：' + (detail.videoAuthor || 'Wikimedia Commons') +
						(detail.videoLicense ? ' · ' + detail.videoLicense : '')
				}
				const current = this.galleryImages[this.currentImage]
				if (!current) return ''
				const author = current.author && current.author !== '未标注' ? current.author : ''
				const license = current.license && current.license !== '未标注' ? current.license : ''
				if (!author && !license) return ''
				return '📷 ' + (author || 'Wikimedia Commons') + (license ? ' · ' + license : '')
			},
			summaryParts() {
				return highlightKeyPhrases((this.detail && this.detail.summary) || '')
			},
			habitPairs() {
				const habits = this.detail && Array.isArray(this.detail.habits) ? this.detail.habits : []
				return habits.filter((item) => Array.isArray(item) && item.length >= 2)
			},
			identifyTips() {
				return (this.detail && Array.isArray(this.detail.identifyTips) ? this.detail.identifyTips : []).slice(0, 4)
			},
			funFacts() {
				return (this.detail && Array.isArray(this.detail.funFacts) ? this.detail.funFacts : []).slice(0, 3)
			},
			similarList() {
				return (this.detail && Array.isArray(this.detail.similar) ? this.detail.similar : []).slice(0, 6)
			},
			/** 图片署名去重：同一作者同一许可只出现一次 */
			imageCredits() {
				const seen = {}
				const list = []
				const media = (this.detail && Array.isArray(this.detail.mediaImages)) ? this.detail.mediaImages : []
				media.forEach((item) => {
					const author = item.author || '未标注'
					const license = item.license || '未标注'
					if (author === '课程演示素材') return
					const key = author + '|' + license
					if (seen[key]) return
					seen[key] = true
					list.push({ author: author, license: license })
				})
				return list
			},
			sourceList() {
				const list = (this.detail && Array.isArray(this.detail.sources)) ? this.detail.sources : []
				return list.slice(0, 4)
			}
		},
		onLoad(options) {
			const id = (options && options.id) || 1
			this.loadDetail(id)
			// #ifdef H5
			/*
			 * H5 端的滚动兜底。
			 * App.vue 给 html/body 设了 overflow-x: hidden，按 CSS 规范另一轴会自动变成 auto，
			 * 于是 body 成了真正的滚动容器，uni-app 的 onPageScroll 在 H5 下不会触发。
			 * 这里补一个原生 scroll 监听，让"滚过剧场 → 导航落成实心 + 标题渐显"在两端一致。
			 */
			this._scrollHandler = () => {
				const top = window.pageYOffset || document.body.scrollTop ||
					(document.documentElement && document.documentElement.scrollTop) || 0
				const next = top > 120
				if (next !== this.scrolled) this.scrolled = next
			}
			window.addEventListener('scroll', this._scrollHandler, { passive: true })
			this._scrollHandler()
			// #endif
		},
		onShow() {
			// 从登录页返回后，收藏状态可能已经可以显示了
			if (this.detail) this.syncFavorite()
		},
		onHide() {
			// 切走页面立即停播，避免语音讲解在后台继续响
			stop()
		},
		onPageScroll(event) {
			// 滚过剧场就落成实心导航并渐显标题；只在状态真的翻转时赋值，避免每帧都触发视图层同步
			const next = ((event && event.scrollTop) || 0) > 120
			if (next !== this.scrolled) this.scrolled = next
		},
		onUnload() {
			stop()
			if (this._favoritePulseTimer) {
				clearTimeout(this._favoritePulseTimer)
				this._favoritePulseTimer = null
			}
			// #ifdef H5
			// 页面销毁必须摘掉监听，否则来回进出详情页会累积多个 scroll 回调
			if (this._scrollHandler) {
				window.removeEventListener('scroll', this._scrollHandler)
				this._scrollHandler = null
			}
			// #endif
		},
		methods: {
			pad(n) {
				return n < 10 ? '0' + n : String(n)
			},
			/** 苔藓/藻类等归植物界，其余按动物界展示 */
			isPlant() {
				const group = (this.detail && this.detail.group) || ''
				return group === 'other' && (this.detail && /藻|菜|草/.test(this.detail.name))
			},
			async loadDetail(id) {
				this.loading = true
				this.model3dState = 'idle'
				this.model3dMeta = null
				this.model3dError = ''
				this.model3dPreviewFailed = false
				try {
					this.detail = await fetchSpeciesDetail(id)
					this.model3dState = this.detail && this.detail.model3d ? 'available' : 'unavailable'
					this.currentImage = 0
					this.videoFailed = false
					// 有专属短片才默认进视频模式，否则安静地展示图集
					this.mediaMode = this.detail && this.detail.videoUrl ? 'video' : 'gallery'
					this.syncFavorite()
				} catch (e) {
					this.detail = null
					uni.showToast({ title: '加载失败', icon: 'none' })
				} finally {
					this.loading = false
				}
			},
			/**
			 * 打开独立三维查看器（web-view）。
			 * 先走既有的资源校验（metadata 登记 + HEAD 可达），过了才跳转：校验没过就留在详情页，
			 * 错误已由 prepareModel3d 的 toast 与状态文案说清楚，不让用户跳到一个空白页。
			 * 查看器地址由 buildModelViewerUrl 按 SERVER_ORIGIN / 同源口径拼，页面里不写死域名。
			 */
			async openModel3dViewer() {
				const model3d = this.detail && this.detail.model3d
				if (!model3d) {
					toast('该物种暂无三维模型')
					return
				}
				if (this.model3dState !== 'ready') await this.prepareModel3d()
				if (this.model3dState !== 'ready') return

				const viewerUrl = buildModelViewerUrl(model3d, this.detail.name)
				if (!viewerUrl) {
					toast('模型资源地址缺失，暂无法打开查看器')
					return
				}
				// 查看器地址带三件套参数，必须编码后再进 query，否则 ? 和 & 会被外层 query 吃掉
				const query = 'url=' + encodeURIComponent(viewerUrl)
					+ '&name=' + encodeURIComponent(this.detail.name || '')
				go(ROUTES.MODEL3D_VIEWER + '?' + query)
			},
			/**
			 * 真动作：先取 metadata.json 拿到登记信息，再对 modelUrl 发一次 HEAD 确认可达。
			 * 只有两步都过了才置为就绪；任何一步失败都如实报错，不谎称成功。
			 */
			async prepareModel3d() {
				const model3d = this.detail && this.detail.model3d
				if (!model3d) {
					toast('该物种暂无三维模型')
					return
				}
				if (this.model3dState === 'loading') return

				const metadataUrl = model3d.metadataUrl || ''
				const modelUrl = model3d.modelUrl || ''
				const fail = (message) => {
					this.model3dError = message
					this.model3dState = 'error'
					toast(message)
				}
				if (!metadataUrl || !modelUrl) {
					fail('模型资源地址缺失，暂无法校验')
					return
				}

				this.model3dState = 'loading'
				this.model3dError = ''

				const metaResponse = await modelRequestOnce({ url: metadataUrl, method: 'GET', dataType: 'json' })
				const meta = metaResponse && metaResponse.statusCode === 200
					? parseModelMetadata(metaResponse.data)
					: null
				if (!meta) {
					fail('模型信息读取失败，请稍后重试')
					return
				}

				// 只发 HEAD，校验可达性不必把整个 glb 拉一遍
				const headResponse = await modelRequestOnce({ url: modelUrl, method: 'HEAD', timeout: 12000 })
				if (!headResponse || (headResponse.statusCode !== 200 && headResponse.statusCode !== 206)) {
					fail('模型文件当前不可达，请稍后重试')
					return
				}

				// 服务端给了 Content-Length 就与登记的 fileSize 对一次，挡住"登记信息过期"
				const declared = Number(meta.fileSize) || 0
				const actual = headerContentLength(headResponse.header)
				if (declared > 0 && actual > 0 && declared !== actual) {
					fail('模型文件与登记信息不一致（实际 ' + formatModelSize(actual) + '）')
					return
				}

				this.model3dMeta = meta
				this.model3dState = 'ready'
				toast('模型资源已就绪')
			},
			/** 真下载：H5 走浏览器存盘，App 走 uni.downloadFile + 本地保存，两端失败都要给提示 */
			downloadModel3d() {
				const model3d = this.detail && this.detail.model3d
				if (!model3d || !model3d.modelUrl) {
					toast('该物种暂无三维模型')
					return
				}
				const modelUrl = model3d.modelUrl
				const fileName = modelFileName(modelUrl, 'model.glb')

				// #ifdef H5
				/*
				 * H5：先按 blob 直取（跨域时 download 属性会被忽略，blob 方式两端都能真正存盘），
				 * 拉取失败再退回直链下载，至少不静默失败。
				 */
				const anchorDownload = (href) => {
					const link = document.createElement('a')
					link.href = href
					link.download = fileName
					link.rel = 'noopener'
					link.style.display = 'none'
					document.body.appendChild(link)
					link.click()
					document.body.removeChild(link)
				}
				const downloadByLink = () => {
					try {
						anchorDownload(modelUrl)
						toast('已开始下载 ' + fileName)
					} catch (e) {
						toast('模型下载失败，请检查网络后重试')
					}
				}
				if (typeof fetch === 'function' && typeof URL !== 'undefined' && URL.createObjectURL) {
					fetch(modelUrl)
						.then((response) => {
							if (!response.ok) throw new Error('HTTP ' + response.status)
							return response.blob()
						})
						.then((blob) => {
							const href = URL.createObjectURL(blob)
							anchorDownload(href)
							setTimeout(() => URL.revokeObjectURL(href), 10000)
							toast('已开始下载 ' + fileName)
						})
						.catch(downloadByLink)
				} else {
					downloadByLink()
				}
				// #endif

				// #ifdef APP-PLUS
				uni.showLoading({ title: '模型下载中…' })
				uni.downloadFile({
					url: modelUrl,
					success: (res) => {
						if (res.statusCode !== 200) {
							toast('模型下载失败（HTTP ' + res.statusCode + '）')
							return
						}
						uni.saveFile({
							tempFilePath: res.tempFilePath,
							success: (saved) => {
								// .glb 多数系统没有内置查看器，打不开也要把文件留在本地并给出路径
								uni.openDocument({
									filePath: saved.savedFilePath,
									showMenu: true,
									fail: () => toast('模型已保存：' + saved.savedFilePath, 'none', 2600)
								})
							},
							fail: () => {
								uni.openDocument({
									filePath: res.tempFilePath,
									showMenu: true,
									fail: () => toast('模型保存失败，请稍后重试')
								})
							}
						})
					},
					fail: () => toast('模型下载失败，请检查网络后重试'),
					complete: () => uni.hideLoading()
				})
				// #endif

				// #ifndef H5 || APP-PLUS
				toast('当前端暂不支持直接下载模型')
				// #endif
			},
			/** 预览图挂了就切换备用预览图，面板继续可用 */
			onModel3dPreviewError() {
				this.model3dPreviewFailed = true
				// 已校验就绪的模型不因为预览图挂掉而退回未就绪，免得抹掉校验结果
				if (this.hasModel3d && this.model3dState !== 'ready') this.model3dState = 'preview-error'
			},
			/** 切换「生态视频 / 高清图集」；视频不可用时给出提示并留在图集 */
			switchMode(mode) {
				if (mode === 'video') {
					if (!this.hasVideo) {
						uni.showToast({ title: '该物种暂无专属短片', icon: 'none' })
						return
					}
					stop()
				}
				this.mediaMode = mode
			},
			onCardCoverError() {
				// 名片封面失败时切换备用预览图，不影响分享
				if (this.detail) this.detail = Object.assign({}, this.detail, { bigImage: '/static/species/placeholder-1.png' })
			},
			/** 视频开播：自动停掉正在朗读的语音，避免两路声音打架 */
			onVideoPlay() {
				stop()
			},
			/** 原声开关：开声音时先停语音讲解，两条音轨绝不同时响 */
			toggleVideoMuted() {
				this.videoMuted = !this.videoMuted
				if (!this.videoMuted) stop()
			},
			/** 视频缺失或解码失败：平滑切回图集，不黑屏 */
			onVideoError() {
				if (this.videoFailed) return
				this.videoFailed = true
				this.mediaMode = 'gallery'
				uni.showToast({ title: '该物种视频暂不可用，已切回图集', icon: 'none' })
			},
			onSwiperChange(event) {
				const index = event && event.detail ? Number(event.detail.current) : 0
				this.currentImage = Number.isNaN(index) ? 0 : index
			},
			onGalleryError(index) {
				if (this.brokenIndex !== index) this.brokenIndex = index
			},
			onSimilarError(item) {
				if (item) item.thumb = '/static/species/placeholder-1.png'
			},
			syncFavorite() {
				if (!this.detail) return
				const user = this.userStore.userInfo
				const uid = user ? user.id : ''
				this.favorited = isFavorite(uid, this.detail.id)
			},
			/** 收藏成功：图标弹性 Pop + 清脆水滴 + 轻震（取消收藏不触发正向反馈） */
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
			toggleFavorite() {
				if (!this.detail) return
				if (!requireLogin(ROUTES.DETAIL + '?id=' + this.detail.id)) return
				const speciesId = String(this.detail.id)
				const result = toggleFavorite(this.userStore.userInfo.id, speciesId, (settled) => {
					// 远端同步失败会回滚本地缓存；页面图标要跟最终本地状态一致，不能停在乐观态
					if (this.detail && String(this.detail.id) === speciesId) this.favorited = !!settled
				})
				this.favorited = result
				if (result) {
					this.pulseFavoriteIcon()
					playFeedback('drop', { haptic: true })
				}
				toast(result ? '已加入收藏' : '已取消收藏')
			},
			/** 生境标签：跳到百科页并按该生境筛选 */
			goZone() {
				if (!this.detail || !this.detail.habitatZone) return
				this.searchStore.setPendingFilter({ zone: this.detail.habitatZone.key })
				go(ROUTES.LIST)
			},
			askAi() {
				if (!this.detail) return
				go(ROUTES.CHAT + '?ask=' + encodeURIComponent(this.detail.name))
			},
			goSimilar(item) {
				if (!item || !item.id) return
				go(ROUTES.DETAIL + '?id=' + item.id)
			},
			/** 打开物种科普名片弹层（不再直接调 uni.shareWithSystem，避免 HTML5+ share 模块报错） */
			shareSpecies() {
				if (!this.detail) return
				stop()
				this.shareVisible = true
			},
			closeShare() {
				this.shareVisible = false
			},
			/** 名片正文：排版整齐，粘贴到微信/QQ 也能直接看 */
			buildShareText() {
				const detail = this.detail
				if (!detail) return ''
				const lines = []
				lines.push('【观海识物 · 物种科普名片】')
				lines.push(detail.name + (detail.latinName ? '（' + detail.latinName + '）' : ''))
				if (detail.groupName) lines.push('分类：' + detail.groupName)
				if (detail.habitatZone) lines.push('生境：' + detail.habitatZone.name)
				if (detail.iucn && detail.iucn.code) lines.push('保护等级：' + detail.iucn.code + ' · ' + detail.iucn.label)
				const stats = detail.stats || {}
				if (stats.length) lines.push('体长：' + stats.length)
				if (stats.weight) lines.push('体重：' + stats.weight)
				if (stats.depth) lines.push('栖息深度：' + stats.depth)
				if (stats.lifespan) lines.push('寿命：' + stats.lifespan)
				if (this.shareFact) lines.push('冷知识：' + this.shareFact)
				if (detail.summary) lines.push('简介：' + detail.summary)
				lines.push('🔗 图鉴直达：' + this.shareUrl)
				lines.push('—— 观海识物 · 潮间带至深海 AI 生态图鉴')
				return lines.join('\n')
			},
			/** 精简版分享邀请链接文案（与左键长名片明确区分） */
			buildShareLinkInvite() {
				const detail = this.detail
				if (!detail) return this.shareUrl
				const badge = detail.iucn && detail.iucn.code ? ' [' + detail.iucn.code + '·' + detail.iucn.label + ']' : ''
				return '🌊 我在「观海识物」发现了【' + detail.name + (detail.latinName ? ' ' + detail.latinName : '') + '】' + badge + '，点击直达高清图鉴与生态影像 👉 ' + this.shareUrl
			},
			/** 点击链接预览框：仅复制纯 URL */
			copyShareLinkOnly() {
				uni.setClipboardData({
					data: this.shareUrl,
					success: () => toast('已复制图鉴直达链接：' + this.shareUrl),
					fail: () => toast('复制失败，可长按链接手动复制')
				})
			},
			/** 按钮一（左）：复制完整多行科普名片 */
			copyShareCard() {
				uni.setClipboardData({
					data: this.buildShareText(),
					success: () => toast('已复制完整物种科普名片！'),
					fail: () => toast('复制失败，可长按名片文字手动选择')
				})
			},
			/**
			 * 按钮二（右）：生成专属分享链接并唤起分享（H5 HTTP 下直接生成短邀请链接入剪贴板，App 下同步调起系统分享）。
			 */
			shareWithLink() {
				const invite = this.buildShareLinkInvite()
				// #ifdef APP-PLUS
				uni.setClipboardData({
					data: invite,
					complete: () => {
						const ok = this.shareByAndroidIntent(invite)
						if (!ok) toast('已生成专属分享链接并复制，快去发送给好友吧！')
					}
				})
				// #endif
				// #ifdef H5
				this.shareLinkInBrowser(invite)
				// #endif
				// #ifndef APP-PLUS || H5
				uni.setClipboardData({
					data: invite,
					success: () => toast('已生成专属分享链接并复制，快去发送给好友吧！')
				})
				// #endif
			},
			// #ifdef APP-PLUS
			/** Android 系统分享面板；返回 false 表示没成功，由调用方回退 */
			shareByAndroidIntent(text) {
				try {
					if (typeof plus === 'undefined' || !plus.android) return false
					const main = plus.android.runtimeMainActivity()
					const Intent = plus.android.importClass('android.content.Intent')
					const intent = new Intent()
					intent.setAction(Intent.ACTION_SEND)
					intent.setType('text/plain')
					intent.putExtra(Intent.EXTRA_TEXT, text)
					const chooser = Intent.createChooser(intent, '分享观海识物图鉴链接')
					main.startActivity(chooser)
					return true
				} catch (e) {
					return false
				}
			},
			// #endif
			// #ifdef H5
			/** 浏览器：先把精简分享链接写入剪贴板，若支持 Web Share API 再调起系统面板 */
			shareLinkInBrowser(invite) {
				const url = this.shareUrl
				const name = (this.detail && this.detail.name) || '观海识物'
				if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
					navigator.share({ title: '观海识物 · ' + name, text: invite, url: url }).catch(() => {})
					return
				}
				uni.setClipboardData({
					data: invite,
					success: () => toast('已生成专属分享链接并复制，快去粘贴发送吧！'),
					fail: () => toast('复制失败，请点击上方链接栏长按复制')
				})
			},
			// #endif
			/**
			 * 内联插图统一入口。
			 * index 从 1 开始是有意的：0 号是剧场封面，正文里再放一次就是浪费一屏。
			 * 图集张数不够、或该位置没有可用地址时返回 null，模板那边整块不渲染。
			 */
			buildInlineFigure(index, caption) {
				const list = this.galleryImages
				if (!Array.isArray(list) || index < 1 || list.length <= index) return null
				const image = list[index]
				if (!image || !image.url) return null
				const author = image.author && image.author !== '未标注' ? image.author : ''
				const license = image.license && image.license !== '未标注' ? image.license : ''
				const credit = (author || license)
					? '📷 ' + (author || 'Wikimedia Commons') + (license ? ' · ' + license : '')
					: ''
				return { index: index, url: image.url, caption: caption, credit: credit }
			},
			/** 展示图全屏预览：多图可左右切换，从点击的那张开始 */
			previewGallery(index) {
				const urls = this.galleryImages.map((item) => item.url).filter(Boolean)
				if (!urls.length) return
				uni.previewImage({ current: urls[index] || urls[0], urls: urls })
			},
			goBack() {
				back(ROUTES.LIST)
			}
		}
	}
</script>

<style scoped>
	.detail-content {
		min-height: 100vh;
		/* 底色交给 App.vue 的 [data-texture] 海洋纹理层，这里必须透明，否则整块把它盖死 */
		background: transparent;
		background-color: transparent;
		/* 手机浏览器底部工具栏会盖住最后一张卡片，这里留出安全垫 */
		padding-bottom: calc(96rpx + env(safe-area-inset-bottom));
	}

	/* 自定义导航 */
	.custom-nav {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		z-index: 99;
		/* 未滚动时是半透明深海磨砂：导航浮在页面底色之上，白字必须有这层底才看得见 */
		background-color: rgba(7, 30, 46, 0.86);
		backdrop-filter: blur(14px);
		border-bottom: 1rpx solid rgba(255, 255, 255, 0.08);
		transition: background-color 0.2s ease, border-color 0.2s ease;
	}

	/* 滚过剧场大图后落成实心的主题导航底色，文字同步换成主题色 */
	.custom-nav.is-immersive {
		background-color: var(--cxk-nav-bg, #f3f9fc);
		border-bottom-color: var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.nav-bar {
		display: flex;
		align-items: center;
		height: 44px;
	}

	.nav-side {
		width: 88rpx;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.nav-back {
		font-size: 46rpx;
		/* 透明态导航压在深色剧场上，只能是白字 */
		color: #FFFFFF;
		line-height: 1;
	}

	.custom-nav.is-immersive .nav-back {
		color: var(--cxk-nav-text, #0f2942);
	}

	.nav-title {
		flex: 1;
		text-align: center;
		font-size: 30rpx;
		font-weight: 600;
		color: #FFFFFF;
		/* 未滚动时头部有大图，标题先弱化；滚过大图再渐显 */
		opacity: 0;
		transition: opacity 0.2s ease;
	}

	.custom-nav.is-immersive .nav-title {
		color: var(--cxk-nav-text, #0f2942);
	}

	.nav-title.visible {
		opacity: 1;
	}

	/* ==================== 双模剧场 ==================== */
	.theater {
		background-color: #071E2E;
	}

	.theater-stage {
		position: relative;
		width: 100%;
		height: 520rpx;
		background-color: #071E2E;
		overflow: hidden;
	}

	.hero-video,
	.gallery-swiper,
	.hero-img {
		width: 100%;
		height: 520rpx;
	}

	/* 纪录片式微缩放：让静态大图也有呼吸感 */
	.hero-img.ken-burns {
		animation: kenBurns 12s ease-in-out infinite alternate;
	}

	@keyframes kenBurns {
		from {
			transform: scale(1);
		}

		to {
			transform: scale(1.06);
		}
	}

	.mode-capsule {
		position: absolute;
		right: 24rpx;
		top: 24rpx;
		display: flex;
		padding: 6rpx;
		border-radius: 999rpx;
		background-color: rgba(7, 30, 46, 0.42);
		border: 1rpx solid rgba(255, 255, 255, 0.28);
		backdrop-filter: blur(20rpx);
	}

	.mode-pill {
		padding: 10rpx 22rpx;
		font-size: 21rpx;
		color: rgba(255, 255, 255, 0.82);
		border-radius: 999rpx;
	}

	.mode-pill.active {
		background-color: rgba(255, 255, 255, 0.92);
		color: #0C4A60;
		font-weight: 600;
	}



	.gallery-dots {
		position: absolute;
		bottom: 18rpx;
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 10rpx;
		padding: 8rpx 18rpx;
		border-radius: 999rpx;
		/* 深色半透明胶囊打底：下面这张既是亮沙滩也是深海黑，圆点都不会糊掉 */
		background-color: rgba(7, 30, 46, 0.42);
		border: 1rpx solid rgba(255, 255, 255, 0.22);
		backdrop-filter: blur(8rpx);
	}

	.dot {
		width: 12rpx;
		height: 12rpx;
		border-radius: 50%;
		background-color: rgba(255, 255, 255, 0.5);
	}

	.dot.active {
		width: 28rpx;
		border-radius: 6rpx;
		background-color: #FFFFFF;
	}

	.film-strip {
		display: flex;
		flex-direction: row;
		white-space: nowrap;
		padding: 16rpx 24rpx;
		background-color: #071E2E;
	}

	.film-thumb {
		width: 120rpx;
		height: 84rpx;
		border-radius: 10rpx;
		margin-right: 14rpx;
		flex-shrink: 0;
		border: 2rpx solid rgba(255, 255, 255, 0.18);
		background-color: #0C2233;
	}

	.film-thumb.active {
		border-color: #6FD3E3;
		box-shadow: 0 0 18rpx rgba(111, 211, 227, 0.65);
	}

	/* ==================== 剧场信息条（替代原来的悬浮按钮与署名） ==================== */
	.theater-meta-bar {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 12rpx 20rpx;
		padding: 16rpx 24rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-bottom: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.video-audio-btn,
	.gallery-zoom-btn {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		padding: 8rpx 20rpx;
		border-radius: 999rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.video-audio-btn:active,
	.gallery-zoom-btn:active {
		opacity: 0.82;
	}

	.video-audio-text,
	.gallery-zoom-text {
		font-size: 21rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		white-space: nowrap;
	}

	.meta-credit {
		flex: 1;
		min-width: 0;
		font-size: 19rpx;
		line-height: 1.5;
		text-align: right;
		color: var(--cxk-text-muted, #647d96);
		/* 作者与协议可能很长，允许换行，绝不裁掉半截 */
		word-break: break-word;
	}

	/* ==================== 暗色流光铭牌 ==================== */
	.nameplate {
		position: relative;
		/* 原来的 margin-top: -28rpx 会向上顶进剧场，把视频原生进度栏、图集底部圆点
		   各吃掉半截。改成正常间距 + 四角圆角，改用留白做层次而不是负边距。 */
		margin: 18rpx 22rpx 0;
		padding: 30rpx 26rpx 26rpx;
		border-radius: 24rpx;
		background: var(--cxk-hero-card, linear-gradient(155deg, rgba(13, 59, 102, 0.96) 0%, rgba(14, 116, 144, 0.93) 100%));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		overflow: hidden;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.nameplate-glow {
		position: absolute;
		top: -120rpx;
		right: -80rpx;
		width: 320rpx;
		height: 320rpx;
		border-radius: 50%;
		background: radial-gradient(circle, rgba(111, 211, 227, 0.45) 0%, rgba(111, 211, 227, 0) 70%);
	}

	.nameplate-main {
		position: relative;
		z-index: 2;
	}

	.nameplate-title-row {
		display: flex;
		align-items: center;
		gap: 14rpx;
	}

	.species-name {
		font-family: var(--cxk-font-display);
		font-size: 52rpx;
		font-weight: 700;
		letter-spacing: 2rpx;
		color: #FFFFFF;
		text-shadow: 0 6rpx 24rpx rgba(0, 0, 0, 0.35);
	}

	.local-badge {
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
		font-size: 18rpx;
		font-weight: 600;
		color: #3B2500;
		background: linear-gradient(135deg, #FFE7A3 0%, #F5C451 100%);
		box-shadow: 0 4rpx 14rpx rgba(245, 196, 81, 0.4);
	}

	.alias-row {
		display: flex;
		flex-wrap: wrap;
		gap: 10rpx;
		margin-top: 14rpx;
	}

	.alias-pill {
		padding: 4rpx 16rpx;
		font-size: 20rpx;
		color: rgba(255, 255, 255, 0.86);
		background-color: rgba(255, 255, 255, 0.16);
		border-radius: 999rpx;
	}

	.latin-row {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 12rpx 18rpx;
		margin-top: 14rpx;
	}

	.latin {
		font-size: 30rpx;
		font-style: italic;
		line-height: 1.5;
		letter-spacing: 0.4rpx;
		font-family: var(--cxk-font-latin);
		color: #CFF3F7;
	}

	.en-name {
		font-size: 21rpx;
		line-height: 1.5;
		color: rgba(255, 255, 255, 0.66);
	}

	.nameplate-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 12rpx;
		margin-top: 18rpx;
	}

	.zone-tag {
		display: inline-flex;
		align-items: center;
		gap: 8rpx;
		padding: 6rpx 16rpx;
		border-radius: 999rpx;
		background-color: rgba(255, 255, 255, 0.16);
		color: #FFFFFF;
		font-size: 21rpx;
	}

	.zone-tag-badge {
		font-size: 18rpx;
		color: rgba(255, 255, 255, 0.7);
	}

	.tts-row {
		display: flex;
		align-items: center;
		gap: 14rpx;
		margin-top: 22rpx;
	}

	.tts-tip {
		font-size: 18rpx;
		color: rgba(255, 255, 255, 0.5);
	}

	/* 操作栏 */
	.action-bar {
		display: flex;
		align-items: center;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		padding: 20rpx 24rpx;
		gap: 16rpx;
	}

	.action-item {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8rpx;
		height: 76rpx;
		border-radius: 999rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.action-item.ai {
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
	}

	.action-item.ai .action-text {
		color: #FFFFFF;
		font-weight: 600;
	}

	.action-item.ai .action-icon {
		background-color: rgba(255, 255, 255, 0.94);
		border-radius: 50%;
		padding: 3rpx;
		box-sizing: border-box;
	}

	.action-icon {
		width: 32rpx;
		height: 32rpx;
	}

	.action-text {
		font-size: 26rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.action-text.active {
		color: #F2695A;
		font-weight: 600;
	}

	/* 安全横幅：安全色只留在左侧粗边、标签与感叹号上，
	   底色交给主题变量，这样深渊暗夜模式下不会出现一整块刺眼的浅色补丁 */
	.safety-banner {
		margin: 20rpx 22rpx 0;
		padding: 22rpx 24rpx;
		border-radius: 18rpx;
		border-left-width: 8rpx;
		border-left-style: solid;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-right: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-bottom: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.safety-head {
		display: flex;
		align-items: center;
		gap: 12rpx;
	}

	.safety-mark {
		width: 32rpx;
		height: 32rpx;
		border-radius: 50%;
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.safety-mark-text {
		color: #FFFFFF;
		font-size: 22rpx;
		font-weight: 700;
		line-height: 1;
	}

	.safety-label {
		font-size: 26rpx;
		font-weight: 700;
	}

	.safety-tip {
		margin-top: 10rpx;
		font-size: 23rpx;
		line-height: 1.7;
		color: var(--cxk-text-sub, #3b5978);
	}

	/* 通用区块 */
	.section {
		margin: 30rpx 22rpx 0;
		padding: 28rpx;
		border-radius: 22rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.section-title {
		display: flex;
		align-items: center;
		gap: 12rpx;
		font-size: 30rpx;
		font-weight: 700;
		line-height: 1.4;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 20rpx;
	}

	.section-bar {
		width: 8rpx;
		height: 30rpx;
		border-radius: 4rpx;
		background: linear-gradient(180deg, #0E8C9E 0%, #1A4B5C 100%);
	}

	.gbif-badge {
		margin-left: auto;
		font-size: 18rpx;
		font-weight: 500;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		padding: 4rpx 12rpx;
		border-radius: 999rpx;
	}

	/* IUCN 游标尺 */
	.iucn-ruler {
		position: relative;
		padding: 10rpx 0 34rpx;
	}

	.iucn-track {
		display: flex;
		justify-content: space-between;
	}

	.iucn-stop {
		flex: 1;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6rpx;
		opacity: 0.42;
	}

	.iucn-stop.current,
	.iucn-stop.passed {
		opacity: 1;
	}

	.iucn-dot {
		width: 16rpx;
		height: 16rpx;
		border-radius: 50%;
	}

	.iucn-stop.current .iucn-dot {
		width: 26rpx;
		height: 26rpx;
		box-shadow: 0 0 18rpx rgba(14, 140, 158, 0.7);
	}

	.iucn-code {
		font-size: 20rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.iucn-name {
		font-size: 18rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.iucn-cursor {
		position: absolute;
		bottom: 0;
		transform: translateX(-50%);
	}

	.iucn-cursor-tri {
		width: 0;
		height: 0;
		border-left: 12rpx solid transparent;
		border-right: 12rpx solid transparent;
		border-bottom: 16rpx solid #0E8C9E;
	}

	.iucn-note {
		margin-top: 10rpx;
		font-size: 22rpx;
		line-height: 1.6;
	}

	/* 属性网格 */
	.stats-grid {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 16rpx;
	}

	.stat-cell {
		padding: 20rpx 12rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border-radius: 16rpx;
		text-align: center;
	}

	.stat-value {
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
		line-height: 1.45;
	}

	.stat-label {
		margin-top: 10rpx;
		font-size: 20rpx;
		line-height: 1.4;
		color: var(--cxk-text-muted, #647d96);
	}

	/* 水深剖面 */
	.depth-chart {
		position: relative;
		display: flex;
		height: 340rpx;
		border-radius: 16rpx;
		overflow: hidden;
	}

	.depth-scale {
		flex: 1;
		display: flex;
		flex-direction: column;
	}

	.depth-zone {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 16rpx;
	}

	.depth-zone-label {
		font-size: 20rpx;
		color: #FFFFFF;
		opacity: 0.92;
	}

	.depth-zone-meter {
		font-size: 18rpx;
		color: rgba(255, 255, 255, 0.8);
	}

	.depth-cursor {
		position: absolute;
		left: 0;
		right: 0;
		display: flex;
		align-items: center;
		transform: translateY(-50%);
	}

	.depth-cursor-line {
		flex: 1;
		height: 2rpx;
		background: linear-gradient(90deg, rgba(255, 255, 255, 0.1) 0%, #F2695A 100%);
	}

	.depth-cursor-tag {
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
		background-color: #F2695A;
		box-shadow: 0 0 18rpx rgba(242, 105, 90, 0.6);
	}

	.depth-cursor-value {
		font-size: 18rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	.depth-desc {
		margin-top: 14rpx;
		font-size: 22rpx;
		line-height: 1.6;
		color: var(--cxk-text-sub, #3b5978);
	}

	/* 分类阶元链 */
	.taxonomy-scroll {
		display: flex;
		flex-direction: row;
		white-space: nowrap;
	}

	.taxonomy-chain {
		display: inline-flex;
		align-items: center;
		gap: 8rpx;
	}

	.taxon-node {
		display: inline-flex;
		flex-direction: column;
		padding: 10rpx 18rpx;
		border-radius: 14rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.taxon-rank {
		font-size: 17rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.taxon-name {
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.taxon-arrow {
		font-size: 26rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	/* 辨认特征对比卡 */
	.tip-compare {
		display: grid;
		grid-template-columns: 1fr;
		gap: 14rpx;
	}

	.tip-card {
		padding: 18rpx;
		border-radius: 16rpx;
		background: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.tip-head {
		display: flex;
		align-items: center;
		gap: 10rpx;
		margin-bottom: 8rpx;
	}

	.tip-index {
		font-size: 26rpx;
		font-weight: 700;
		font-style: italic;
		color: #F79009;
	}

	.tip-tag {
		font-size: 18rpx;
		color: #B54708;
		background-color: rgba(247, 144, 9, 0.14);
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
	}

	.tip-text {
		font-size: 24rpx;
		line-height: 1.7;
		color: var(--cxk-text-sub, #3b5978);
	}

	/* 正文段落：智能分段后一段一个 view，段间距保证手机上不糊成一片 */
	.paragraph {
		font-size: 26rpx;
		line-height: 1.9;
		color: var(--cxk-text-sub, #3b5978);
		margin-bottom: 18rpx;
	}

	.paragraph:last-child {
		margin-bottom: 0;
	}

	/* 正文里穿插的生态实拍卡：和文字同宽，圆角 + 图注 + 摄影署名 */
	.inline-figure-card {
		margin: 20rpx 0 4rpx;
		border-radius: 18rpx;
		overflow: hidden;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.inline-figure-img {
		display: block;
		width: 100%;
		height: 340rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.inline-figure-meta {
		display: flex;
		flex-direction: column;
		gap: 4rpx;
		padding: 12rpx 16rpx 14rpx;
	}

	.inline-figure-caption {
		font-size: 21rpx;
		font-weight: 600;
		line-height: 1.5;
		color: var(--cxk-text-main, #0f2942);
	}

	.inline-figure-credit {
		font-size: 18rpx;
		line-height: 1.5;
		color: var(--cxk-text-muted, #647d96);
	}

	.habit-row {
		display: flex;
		align-items: flex-start;
		margin-bottom: 14rpx;
	}

	.habit-label {
		width: 96rpx;
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		flex-shrink: 0;
	}

	.habit-text {
		flex: 1;
		font-size: 24rpx;
		line-height: 1.6;
		color: var(--cxk-text-sub, #3b5978);
	}

	/* 冷知识流光卡：保留深海渐变的仪式感，边框与投影跟主题走 */
	.facts-section {
		background: var(--cxk-hero-card, linear-gradient(155deg, rgba(13, 59, 102, 0.96) 0%, rgba(14, 116, 144, 0.93) 100%));
		border-color: var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.facts-section .section-title {
		color: #FFFFFF;
	}

	.facts-section .section-bar {
		background: linear-gradient(180deg, #6FD3E3 0%, #0E8C9E 100%);
	}

	.fact-card {
		display: flex;
		align-items: flex-start;
		padding: 16rpx;
		margin-bottom: 12rpx;
		border-radius: 14rpx;
		background-color: rgba(255, 255, 255, 0.08);
		border-left: 4rpx solid #6FD3E3;
	}

	.fact-card:last-child {
		margin-bottom: 0;
	}

	.fact-index {
		font-size: 30rpx;
		font-weight: 700;
		font-style: italic;
		color: #6FD3E3;
		margin-right: 14rpx;
		line-height: 1;
	}

	.fact-text {
		flex: 1;
		font-size: 23rpx;
		line-height: 1.7;
		color: rgba(255, 255, 255, 0.88);
	}

	/* 相似物种 */
	.similar-scroll {
		display: flex;
		flex-direction: row;
		white-space: nowrap;
	}

	.similar-card {
		display: inline-flex;
		flex-direction: column;
		width: 190rpx;
		margin-right: 16rpx;
		flex-shrink: 0;
	}

	.similar-img {
		width: 190rpx;
		height: 150rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
	}

	.similar-name {
		margin-top: 10rpx;
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.similar-latin {
		font-size: 20rpx;
		font-style: italic;
		color: var(--cxk-text-muted, #647d96);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* 署名 */
	.credit-item {
		display: flex;
		align-items: center;
		gap: 10rpx;
		margin-bottom: 8rpx;
	}

	.credit-badge {
		font-size: 16rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		padding: 2rpx 10rpx;
		border-radius: 6rpx;
	}

	.credit-text {
		font-size: 20rpx;
		line-height: 1.6;
		color: var(--cxk-text-muted, #647d96);
	}

	.page-sign {
		margin-top: 24rpx;
		text-align: center;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	/* ================= 核心体征巨字焦点带 ================= */
	.kpi-board {
		margin: 22rpx 22rpx 0;
		padding: 24rpx 22rpx 20rpx;
		border-radius: 22rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.kpi-grid {
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 14rpx;
	}

	.kpi-cell {
		display: flex;
		flex-direction: column;
		gap: 6rpx;
		padding: 20rpx 16rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.kpi-icon {
		font-size: 26rpx;
	}

	.kpi-value {
		font-size: 34rpx;
		font-weight: 700;
		line-height: 1.4;
		color: var(--cxk-accent, #0e7490);
		word-break: break-all;
	}

	.kpi-label {
		font-size: 20rpx;
		line-height: 1.45;
		color: var(--cxk-text-muted, #647d96);
	}

	.kpi-quick {
		display: flex;
		flex-wrap: wrap;
		gap: 20rpx;
		margin-top: 16rpx;
		padding-top: 16rpx;
		border-top: 1rpx dashed var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.quick-item {
		display: flex;
		align-items: baseline;
		gap: 8rpx;
		min-width: 0;
	}

	.quick-icon {
		font-size: 22rpx;
	}

	.quick-label {
		font-size: 20rpx;
		line-height: 1.45;
		color: var(--cxk-text-muted, #647d96);
		flex-shrink: 0;
	}

	.quick-value {
		font-size: 22rpx;
		font-weight: 600;
		line-height: 1.45;
		color: var(--cxk-text-sub, #3b5978);
	}

	/* ================= 一句话高光导读 ================= */
	.spotlight {
		position: relative;
		margin: 22rpx 22rpx 0;
		padding: 26rpx 26rpx 26rpx 34rpx;
		border-radius: 20rpx;
		overflow: hidden;
		background: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	/* 左侧青蓝渐变竖条 */
	.spotlight::before {
		content: '';
		position: absolute;
		left: 0;
		top: 0;
		bottom: 0;
		width: 6rpx;
		background: linear-gradient(180deg, #0E8C9E 0%, #6FD3E3 100%);
	}

	.spotlight-quote {
		font-size: 44rpx;
		line-height: 1;
		color: var(--cxk-accent, #0e7490);
		opacity: 0.34;
	}

	.spotlight-text {
		display: block;
		margin-top: 6rpx;
		font-size: 30rpx;
		font-weight: 600;
		line-height: 1.72;
		color: var(--cxk-text-main, #0f2942);
	}

	/* ================= 3 秒辨认焦点卡 ================= */
	.focus-section .focus-hint {
		margin-left: auto;
		font-size: 20rpx;
		font-weight: 500;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
	}

	.tip-badge {
		font-size: 21rpx;
		font-weight: 700;
		color: #FFFFFF;
		padding: 5rpx 16rpx;
		border-radius: 999rpx;
		background: linear-gradient(135deg, #0E8C9E 0%, #17606E 100%);
		box-shadow: 0 6rpx 14rpx rgba(14, 140, 158, 0.28);
	}

	/* 冷知识徽章 */
	.fact-badge {
		font-size: 20rpx;
		font-weight: 700;
		color: #08202F;
		background-color: rgba(111, 211, 227, 0.92);
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
		margin-right: 14rpx;
		flex-shrink: 0;
	}

	/* ================= 科普名片分享弹层 ================= */
	.share-mask {
		position: fixed;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		z-index: 999;
		display: flex;
		align-items: flex-end;
		background-color: rgba(3, 14, 22, 0.62);
	}

	.share-sheet {
		width: 100%;
		padding: 24rpx 26rpx 34rpx;
		border-radius: 28rpx 28rpx 0 0;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.share-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 18rpx;
	}

	.share-title {
		font-size: 30rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.share-close {
		font-size: 28rpx;
		color: var(--cxk-text-muted, #647d96);
		padding: 0 8rpx;
	}

	.card-preview {
		position: relative;
		height: 320rpx;
		border-radius: 20rpx;
		overflow: hidden;
		background-color: #0C4A60;
	}

	.card-cover {
		width: 100%;
		height: 320rpx;
	}

	.card-mask {
		position: absolute;
		left: 0;
		right: 0;
		top: 0;
		bottom: 0;
		background: linear-gradient(180deg, rgba(7, 30, 46, 0.15) 0%, rgba(7, 30, 46, 0.88) 100%);
	}

	.card-top {
		position: absolute;
		left: 20rpx;
		right: 20rpx;
		top: 18rpx;
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.card-brand {
		font-size: 20rpx;
		letter-spacing: 3rpx;
		color: rgba(255, 255, 255, 0.92);
		background-color: rgba(7, 30, 46, 0.4);
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
	}

	.card-info {
		position: absolute;
		left: 22rpx;
		right: 22rpx;
		bottom: 20rpx;
		display: flex;
		flex-direction: column;
		gap: 4rpx;
	}

	.card-name {
		font-size: 40rpx;
		font-weight: 700;
		color: #FFFFFF;
	}

	.card-latin {
		font-size: 21rpx;
		font-style: italic;
		color: rgba(255, 255, 255, 0.8);
	}

	.card-pills {
		display: flex;
		flex-wrap: wrap;
		gap: 10rpx;
		margin-top: 6rpx;
	}

	.card-pill {
		font-size: 18rpx;
		color: #EAF9FC;
		background-color: rgba(255, 255, 255, 0.18);
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
	}

	.card-fact {
		display: flex;
		gap: 10rpx;
		margin-top: 16rpx;
		padding: 16rpx 18rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.fact-mark {
		font-size: 22rpx;
	}

	.fact-line {
		flex: 1;
		font-size: 22rpx;
		line-height: 1.6;
		color: var(--cxk-text-sub, #3b5978);
	}

	.card-sign {
		margin-top: 14rpx;
		text-align: center;
		font-size: 19rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.share-actions {
		display: flex;
		gap: 16rpx;
		margin-top: 22rpx;
	}

	.share-btn {
		flex: 1;
		height: 86rpx;
		border-radius: 999rpx;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 24rpx;
		font-weight: 600;
	}

	.share-btn.ghost {
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.share-btn.primary {
		color: #FFFFFF;
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
		box-shadow: 0 10rpx 24rpx rgba(14, 140, 158, 0.3);
	}
	/* 2~4 张：等分铺满整行，右侧不留黑底空洞 */
	.film-grid {
		display: flex;
		gap: 14rpx;
		padding: 14rpx 20rpx 18rpx;
		background-color: #071E2E;
	}

	.film-card {
		flex: 1;
		min-width: 0;
		border-radius: 12rpx;
		overflow: hidden;
		border: 2rpx solid rgba(255, 255, 255, 0.14);
		background-color: rgba(12, 34, 51, 0.9);
	}

	.film-card.active {
		border-color: #6FD3E3;
		box-shadow: 0 0 16rpx rgba(111, 211, 227, 0.5);
	}

	.film-card-img {
		width: 100%;
		height: 92rpx;
		display: block;
	}

	.film-card-meta {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 6rpx;
		padding: 6rpx 10rpx 8rpx;
	}

	.film-card-index {
		font-size: 17rpx;
		color: #CFF3F7;
	}

	.film-card-credit {
		font-size: 15rpx;
		color: rgba(255, 255, 255, 0.5);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* >=5 张时的横向胶片条 */
	.film-item {
		position: relative;
		display: inline-block;
		margin-right: 12rpx;
		border-radius: 10rpx;
		overflow: hidden;
		border: 2rpx solid rgba(255, 255, 255, 0.14);
	}

	.film-item.active {
		border-color: #6FD3E3;
	}

	.film-thumb-index {
		position: absolute;
		right: 6rpx;
		bottom: 4rpx;
		font-size: 15rpx;
		color: #FFFFFF;
		background-color: rgba(7, 30, 46, 0.6);
		padding: 0 6rpx;
		border-radius: 6rpx;
	}

	/* ================= 关键短语着色（颜色即优先级） ================= */
	/* 数字用主题高亮底色，等于"铅笔划重点"，比单纯换字色更像讲义 */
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

	/* 深渊夜览：这两档红橙压在深蓝底上会发闷，提亮两级保证"警告必须一眼看见" */
	[data-texture="abyss"] .hl-protect {
		color: #FFB067;
	}

	[data-texture="abyss"] .hl-warn {
		color: #FF8C80;
	}

	/* 分享弹层专属直达链接栏 */
	.share-link-box {
		margin-top: 16rpx;
		padding: 16rpx 20rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.share-link-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 6rpx;
	}

	.share-link-tag {
		font-size: 22rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
	}

	.share-link-copy-hint {
		font-size: 20rpx;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		padding: 2rpx 12rpx;
		border-radius: 999rpx;
	}

	.share-link-url {
		display: block;
		font-size: 21rpx;
		color: var(--cxk-text-sub, #3b5978);
		word-break: break-all;
		line-height: 1.45;
	}

	/* ================= 三维物种模型 ================= */
	.model3d-panel {
		margin: 28rpx 22rpx 0;
		padding: 28rpx;
		border-radius: 24rpx;
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.model3d-title {
		margin-bottom: 18rpx;
	}

	.model3d-badge {
		margin-left: auto;
		padding: 4rpx 12rpx;
		border-radius: 999rpx;
		font-size: 18rpx;
		font-weight: 500;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.1));
	}

	.model3d-stage {
		position: relative;
		height: 420rpx;
		overflow: hidden;
		border-radius: 20rpx;
		background: radial-gradient(circle at 50% 35%, #164d66 0%, #08202f 58%, #041018 100%);
	}

	.model3d-preview {
		width: 100%;
		height: 100%;
		opacity: 0.94;
	}

	.model3d-placeholder {
		opacity: 0.28;
		filter: saturate(0.65);
	}

	/* 只留「状态 + 一行真实登记信息」，不再堆叠提示文案 */
	.model3d-overlay {
		position: absolute;
		left: 20rpx;
		right: 20rpx;
		bottom: 18rpx;
		display: flex;
		flex-direction: column;
		gap: 6rpx;
		padding: 14rpx 16rpx;
		border-radius: 14rpx;
		background-color: rgba(3, 12, 20, 0.62);
		backdrop-filter: blur(8rpx);
	}

	.model3d-status {
		font-size: 23rpx;
		font-weight: 600;
		color: #ffffff;
	}

	.model3d-hint {
		font-size: 19rpx;
		line-height: 1.45;
		color: rgba(255, 255, 255, 0.7);
		word-break: break-all;
	}

	.model3d-actions {
		display: flex;
		gap: 14rpx;
		margin-top: 20rpx;
	}

	.model3d-action {
		flex: 1;
		height: 68rpx;
		border-radius: 999rpx;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 22rpx;
		font-weight: 600;
		/* 次要动作只留描边，视觉上不与主按钮抢层级 */
		color: var(--cxk-accent, #0e7490);
		background-color: transparent;
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.model3d-action.primary {
		color: #ffffff;
		background: linear-gradient(135deg, #0e7490 0%, #0284c7 100%);
		border-color: transparent;
		box-shadow: 0 8rpx 22rpx rgba(14, 140, 158, 0.24);
	}

	.model3d-action.busy {
		opacity: 0.72;
	}

	.model3d-credit {
		display: block;
		margin-top: 14rpx;
		font-size: 18rpx;
		line-height: 1.5;
		color: var(--cxk-text-muted, #647d96);
	}
</style>
