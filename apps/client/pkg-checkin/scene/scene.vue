<template>
	<view class="scene-page">
		<CxkNavbar title="海况定位与生态场景">
			<template #right>
				<view class="nav-spots-btn" @click="goSpots">打卡</view>
			</template>
		</CxkNavbar>

		<!-- 顶部定位状态与快速搜城 -->
		<view class="top-shell">
			<view class="loc-banner">
				<view class="loc-main">
					<view class="loc-title-row">
						<text class="loc-pin">📍</text>
						<text class="loc-name">{{ displayLocation }}</text>
						<text class="loc-badge" :class="'src-' + locationStore.source">{{ sourceBadge }}</text>
					</view>
					<text class="loc-sub">{{ formattedSubLocation }}</text>
				</view>
				<view class="loc-actions">
				<view class="loc-gps-btn" :class="{ busy: locationStore.locating }" @click="handleGpsLocate">
					<text>{{ locationStore.locating ? '定位中…' : '🎯 重新定位' }}</text>
				</view>
				<text class="loc-switch" @click="showPicker = !showPicker">{{ showPicker ? '收起地点 ▴' : '切换地点 ▾' }}</text>
				</view>
			</view>

			<view class="gps-notice" v-if="locationStore.gpsTip">
				<text class="gps-notice-text">💡 {{ locationStore.gpsTip }}</text>
			</view>

			<view v-if="showPicker">
			<!-- 搜索任意沿海城市或观海地标 -->
			<view class="search-bar">
				<image class="search-icon" src="/static/icons/search.svg" mode="aspectFit"></image>
				<input
					class="search-input"
					type="text"
					v-model="searchKeyword"
					placeholder="搜沿海城市或观海地标（如：石狮祥芝、平潭、厦门环岛路）"
					confirm-type="search"
					@confirm="handleSearch"
				/>
				<text class="search-clear" v-if="searchKeyword" @click="clearSearch">✕</text>
				<view class="search-submit" @click="handleSearch">搜点</view>
			</view>

			<!-- 搜索结果面板 -->
			<view class="search-panel" v-if="searchDone || searching">
				<view class="search-panel-head">
					<text class="search-panel-title">{{ searching ? '正在搜索沿海地标…' : '选择切换观测位置' }}</text>
					<text class="search-panel-close" @click="clearSearch">收起</text>
				</view>
				<view class="search-empty" v-if="!searching && !searchResults.length">
					<text>未找到匹配地标，可尝试输入城市名或下方热门预设点</text>
				</view>
				<view class="search-list" v-else>
					<view
						class="search-item"
						v-for="(item, idx) in searchResults"
						:key="item.key || idx"
						@click="pickSearchItem(item)"
					>
						<view class="search-item-info">
							<view class="search-item-name">
								<text class="search-tag" :class="item.isDb ? 'db' : 'amap'">{{ item.isDb ? '精选观察点' : '高德地标' }}</text>
								<text class="search-name-text">{{ item.name }}</text>
							</view>
							<text class="search-item-addr">{{ item.address || item.district }}</text>
						</view>
						<text class="search-item-go">切换 ›</text>
					</view>
				</view>
			</view>

			<!-- 热门沿海预设观测点胶囊 -->
			<scroll-view class="preset-scroll" scroll-x enable-flex :show-scrollbar="false">
				<view class="preset-row">
					<view
						class="preset-chip"
						v-for="p in presets"
						:key="p.id"
						:class="{ active: isPresetActive(p) }"
						@click="selectPreset(p)"
					>
						<text>{{ p.name }}</text>
					</view>
				</view>
			</scroll-view>
			</view>
		</view>

		<!-- 气象灾害预警横幅（仅当上游返回真实预警时展示） -->
		<view class="warning-wrap" v-if="warnings.length">
			<view class="warning-card" v-for="(w, wi) in warnings" :key="w.id || wi">
				<view class="warning-head">
					<text class="warning-icon">🚨</text>
					<text class="warning-title">{{ w.title || (w.typeName + w.level + '预警') }}</text>
				</view>
				<text class="warning-desc">{{ w.text }}</text>
			</view>
		</view>

		<!-- 实时海况 + 潮汐赶海适宜度主卡 -->
		<view class="card-section">
			<view class="sea-card" :class="'level-' + suitabilityLevel">
				<view class="sea-top">
					<view class="sea-temp-block" v-if="weatherNow">
						<text class="sea-temp">{{ weatherNow.temp }}°</text>
						<view class="sea-meta">
							<text class="sea-cond">{{ weatherNow.text }} · 体感 {{ weatherNow.feelsLike }}℃</text>
							<text class="sea-wind">{{ weatherNow.windDir }} {{ weatherNow.windScale }}级</text>
						</view>
					</view>
					<view class="sea-temp-block" v-else>
						<text class="sea-temp">--</text>
						<view class="sea-meta">
							<text class="sea-cond">{{ loading ? '正在获取实时海况…' : '实时天气暂降级' }}</text>
							<text class="sea-wind">{{ weatherDegradedReason || '基础定位与生态物种推荐不受影响' }}</text>
						</view>
					</view>
					<view class="suit-pill" :class="'pill-' + suitabilityLevel">
						<text>{{ suitability ? suitability.badge : '海况评估' }}</text>
					</view>
				</view>

				<view class="suit-box" v-if="suitability">
					<view class="suit-label">{{ suitability.label }}</view>
					<text class="suit-summary">{{ suitability.summary }}</text>
				</view>

				<!-- 日出日落 + 干潮/满潮速览 -->
				<view class="quick-grid">
					<view class="q-cell">
						<text class="q-label">最近干潮 (赶海参考)</text>
						<text class="q-val">{{ nextLowTideText }}</text>
					</view>
					<view class="q-cell">
						<text class="q-label">日落</text>
						<text class="q-val">{{ sunsetText }}</text>
					</view>
				</view>

				<view class="detail-toggle" @click="showDetail = !showDetail">
					<text>{{ showDetail ? '收起详细数据 ▴' : '详细数据 ▾' }}</text>
				</view>
				<view v-if="showDetail">
				<view class="detail-lines">
					<text class="detail-line" v-if="weatherNow">湿度 {{ weatherNow.humidity }}% · 能见度 {{ weatherNow.vis }}km</text>
					<text class="detail-line">最近满潮 {{ nextHighTideText }} · 日出 / 日落 {{ sunText }}</text>
				</view>
					<view class="suit-tips" v-if="suitability && suitability.tips && suitability.tips.length">
						<text class="suit-tip" v-for="(tip, ti) in suitability.tips" :key="ti">· {{ tip }}</text>
					</view>
				<!-- 未来逐小时简要预报 -->
				<scroll-view class="hourly-scroll" scroll-x enable-flex :show-scrollbar="false" v-if="hourly24.length">
					<view class="hourly-row">
						<view class="hour-item" v-for="(h, hi) in hourly24.slice(0, 8)" :key="hi">
							<text class="hour-time">{{ formatHour(h.fxTime) }}</text>
							<text class="hour-text">{{ h.text }}</text>
							<text class="hour-temp">{{ h.temp }}°</text>
							<text class="hour-wind">{{ h.windScale }}级</text>
						</view>
					</view>
				</scroll-view>

				<!-- 海洋潮汐 24h 曲线柱图（有真实潮汐数据时渲染，否则诚实显示降级原因） -->
				<view class="tide-block">
					<view class="tide-head">
						<text class="tide-title">🌊 海洋潮汐表{{ tideStationName ? ' · ' + tideStationName + '站' : '' }}</text>
						<text class="tide-sub" v-if="tideTable.length">{{ tideTableSummary }}</text>
					</view>
					<view class="tide-bars" v-if="tideBars.length">
						<view class="tide-bar-col" v-for="(bar, bi) in tideBars" :key="bi">
							<text class="tide-bar-val">{{ bar.height }}</text>
							<view class="tide-bar-track">
								<view class="tide-bar-fill" :class="{ low: bar.isLow }" :style="{ height: bar.pct + '%' }"></view>
							</view>
							<text class="tide-bar-time">{{ bar.hour }}</text>
						</view>
					</view>
					<view class="tide-degraded" v-else>
						<text>{{ tideDegradedText }}</text>
					</view>
				</view>
				</view>
			</view>
		</view>

		<!-- 一键联动业务入口：带当前海况识图 / 问 AI -->
		<view class="card-section">
			<view class="linkage-row">
				<view class="link-btn identify" @click="goIdentifyWithScene">
					<text class="link-emoji">📷</text>
					<view class="link-text-wrap">
						<text class="link-title">结合此地海况识图</text>
					</view>
				</view>
				<view class="link-btn chat" @click="goChatWithScene">
					<text class="link-emoji">🐬</text>
					<view class="link-text-wrap">
						<text class="link-title">结合海况问 AI</text>
					</view>
				</view>
			</view>
		</view>

		<!-- 数据库地理比对：此刻此地推荐生物 -->
		<view class="card-section" v-if="recommendedSpecies.length">
			<view class="sec-head">
				<view>
					<text class="sec-title">🐠 此刻附近推荐观察生物</text>
					<text class="sec-desc">基于经纬度 + 观察点 + 实时海况从 300 种图鉴库综合筛选</text>
				</view>
			</view>
			<scroll-view class="rec-scroll" scroll-x enable-flex :show-scrollbar="false">
				<view class="rec-row">
					<view class="rec-card" v-for="sp in recommendedSpecies" :key="sp.id" @click="goSpeciesDetail(sp.id)">
						<view class="rec-cover">
							<image lazy-load class="rec-img" :src="sp.thumb || sp.image" mode="aspectFill" @error="onSpeciesImgErr(sp)"></image>
							<view class="rec-badge" v-if="sp.iucn">
								<IucnBadge :code="sp.iucn.code" :label="sp.iucn.label" size="sm"></IucnBadge>
							</view>
						</view>
						<view class="rec-body">
							<view class="rec-name">{{ sp.name }}</view>
							<view class="rec-reason">{{ sp.primaryReason }}</view>
							<view class="rec-zone">{{ (sp.habitatZone && sp.habitatZone.name) || sp.groupName }}</view>
						</view>
					</view>
				</view>
			</scroll-view>
		</view>

		<!-- 交互式海岸生态地图（大视口、支持拖动缩放与全屏，兼容 H5 瓦片 + App 原生 map） -->
		<view class="card-section">
			<view class="sec-head">
				<view>
					<text class="sec-title">🗺️ 周边海岸生态实景地图</text>
					<text class="sec-desc">单指拖动 · 双指/按钮缩放 · 点击标点查耗时并唤起高德导航</text>
				</view>
				<view class="map-expand-btn" @click="toggleFullscreenMap">
					<text>{{ fullscreenMap ? '退出全屏' : '⤢ 全屏' }}</text>
				</view>
			</view>

			<view class="map-shell" :class="{ fullscreen: fullscreenMap }">
				<view class="map-full-bar" v-if="fullscreenMap">
					<text class="map-full-title">🗺️ {{ displayLocation }} 周边生态地图</text>
					<view class="map-full-close" @click="toggleFullscreenMap">完成 ✕</view>
				</view>

				<!-- 双端统一零 SDK 交互式高德瓦片地图（免原生 Maps 模块与 Android AppKey，杜绝打包报错） -->
				<view
					class="tile-map"
					:class="{ 'is-full': fullscreenMap }"
					@touchstart.stop="onMapTouchStart"
					@touchmove.stop.prevent="onMapTouchMove"
					@touchend.stop="onMapTouchEnd"
					@mousedown.stop="onMapMouseDown"
					@mousemove.stop="onMapMouseMove"
					@mouseup.stop="onMapMouseUp"
					@mouseleave="onMapMouseUp"
				>
					<image
						v-for="tile in mapTiles"
						:key="tile.key"
						class="map-tile"
						:src="tile.url"
						:style="{ left: tile.left + 'px', top: tile.top + 'px', width: '256px', height: '256px' }"
						mode="scaleToFill"
					></image>

					<!-- 地图标记点 -->
					<view
						v-for="m in screenMarkers"
						:key="m.key"
						class="map-pin"
						:class="['pin-' + m.kind, { selected: selectedPoi && selectedPoi.key === m.key }]"
						:style="{ left: m.x + 'px', top: m.y + 'px' }"
						@click.stop="selectMapMarker(m)"
					>
						<text class="pin-dot">{{ m.emoji }}</text>
						<text class="pin-label">{{ m.shortName }}</text>
					</view>

					<!-- 缩放与复位控制条 -->
					<view class="map-controls">
						<view class="map-ctrl-btn" @click.stop="zoomMap(1)">＋</view>
						<view class="map-ctrl-btn" @click.stop="zoomMap(-1)">－</view>
						<view class="map-ctrl-btn" @click.stop="resetMapCenter">◎</view>
					</view>
				</view>

				<!-- 选中标点浮卡：路线耗时 + 一键高德导航 -->
				<view class="map-selected-card" v-if="selectedPoi">
					<view class="sel-head">
						<view class="sel-info">
							<text class="sel-name">{{ selectedPoi.name }}</text>
							<text class="sel-meta">{{ selectedPoi.meta }}</text>
						</view>
						<text class="sel-close" @click="selectedPoi = null">✕</text>
					</view>
					<view class="sel-route" v-if="routeSummary">
						<text>🚗 {{ routeSummary }}</text>
					</view>
					<view class="sel-actions">
						<view class="sel-btn" @click="loadRouteForSelected('driving')">
							<text>{{ routeLoading ? '估算中…' : '🚗 驾车耗时' }}</text>
						</view>
						<view class="sel-btn" @click="loadRouteForSelected('walking')">
							<text>🚶 步行耗时</text>
						</view>
						<view class="sel-btn primary" @click="openExternalNav(selectedPoi)">
							<text>🧭 高德导航</text>
						</view>
						<view class="sel-btn" v-if="selectedPoi.dbSpotId" @click="goSpotDetail(selectedPoi.dbSpotId)">
							<text>📌 去打卡</text>
						</view>
					</view>
				</view>
			</view>
		</view>

		<!-- 周边实景探索 Tab：高德实景海岸 POI / 本站精选 12 处观察点 -->
		<view class="card-section">
			<view class="tab-bar">
				<view class="tab-btn" :class="{ active: nearbyTab === 'amap' }" @click="nearbyTab = 'amap'">
					<text>🏖️ 周边实景海滩/湿地 ({{ amapPois.length }})</text>
				</view>
				<view class="tab-btn" :class="{ active: nearbyTab === 'db' }" @click="nearbyTab = 'db'">
					<text>📌 精选打卡观察点 ({{ dbSpots.length }})</text>
				</view>
			</view>

			<!-- 高德周边实景 POI -->
			<view v-if="nearbyTab === 'amap'">
				<view class="degraded-banner" v-if="nearbyDegradedReason">
					<text>⚠️ {{ nearbyDegradedReason }}</text>
				</view>
				<view class="poi-list" v-if="amapPois.length">
					<view class="poi-card" v-for="poi in amapPois" :key="poi.id" @click="focusAmapPoi(poi)">
						<image
							v-if="poi.photo"
							lazy-load
							class="poi-photo"
							:src="poi.photo"
							mode="aspectFill"
							@error="poi.photo = ''"
						></image>
						<view v-else class="poi-photo placeholder"><text>🌊</text></view>
						<view class="poi-body">
							<view class="poi-title-row">
								<text class="poi-name">{{ poi.name }}</text>
								<text class="poi-dist">{{ formatDist(poi.distanceM) }}</text>
							</view>
							<text class="poi-addr">{{ poi.address || poi.district }}</text>
							<view class="poi-tags">
								<text class="poi-tag" v-if="poi.type">{{ poi.type }}</text>
								<text class="poi-tag time" v-if="poi.openTime">🕒 {{ poi.openTime }}</text>
								<text class="poi-tag rate" v-if="poi.rating">★ {{ poi.rating }}</text>
							</view>
							<view class="poi-foot">
								<text class="poi-action" @click.stop="switchToPoi(poi)">切换至此地看海况</text>
								<text class="poi-action nav" @click.stop="openExternalNav({ name: poi.name, gcj02: poi.gcj02, nav: poi.nav })">🧭 导航</text>
							</view>
						</view>
					</view>
				</view>
				<view class="empty-tip" v-else-if="!nearbyLoading">
					<text>周边 15km 暂无更多海岸实景 POI，可切换到「精选打卡观察点」或搜其他沿海城市</text>
				</view>
			</view>

			<!-- 本站 12 处精选海岸生态观察点 -->
			<view v-else>
				<view class="poi-list" v-if="dbSpots.length">
					<view class="poi-card" v-for="spot in dbSpots" :key="spot.id" @click="goSpotDetail(spot.id)">
						<image lazy-load class="poi-photo" :src="spot.image" mode="aspectFill" @error="spot.image = '/static/species/placeholder-1.png'"></image>
						<view class="poi-body">
							<view class="poi-title-row">
								<text class="poi-name">{{ spot.name }}</text>
								<text class="poi-dist">{{ spot.distanceText }}</text>
							</view>
							<text class="poi-addr">{{ spot.summary }}</text>
							<view class="poi-tags">
								<text class="poi-tag">{{ spot.category }}</text>
								<text class="poi-tag">{{ spot.district }}</text>
								<text class="poi-tag ok" v-if="spot.withinCheckinRadius">✓ 围栏内可打卡</text>
							</view>
							<view class="poi-foot">
								<text class="poi-action" @click.stop="switchToDbSpot(spot)">查看此点海况</text>
								<text class="poi-action nav" @click.stop="goSpotDetail(spot.id)">详情与打卡 ›</text>
							</view>
						</view>
					</view>
				</view>
			</view>
		</view>

		<view class="bottom-pad"></view>
	</view>
</template>

<script>
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { useLocationStore } from '@/stores/location.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { fetchNearbySpots, searchGeoPlaces, fetchRouteEstimate } from '@/api/geo.js'
	import { resolveMediaUrl } from '@/api/species.js'

	const TILE_SIZE = 256
	const MAP_VIEW_W = 360
	const MAP_VIEW_H = 290

	function lngLatToWorldPx(lng, lat, zoom) {
		const scale = TILE_SIZE * Math.pow(2, zoom)
		const x = ((lng + 180) / 360) * scale
		const sinLat = Math.sin((lat * Math.PI) / 180)
		const clamped = Math.min(0.9999, Math.max(-0.9999, sinLat))
		const y = (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * scale
		return { x, y }
	}

	function worldPxToLngLat(x, y, zoom) {
		const scale = TILE_SIZE * Math.pow(2, zoom)
		const lng = (x / scale) * 360 - 180
		const n = Math.PI - (2 * Math.PI * y) / scale
		const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
		return { lat, lng }
	}

	export default {
		setup() {
			return {
				locationStore: useLocationStore(),
				settingsStore: useSettingsStore()
			}
		},
		data() {
			return {
				searchKeyword: '',
				showPicker: false,
				showDetail: false,
				searching: false,
				searchDone: false,
				searchResults: [],
				nearbyTab: 'amap',
				nearbyLoading: false,
				nearbyDegradedReason: '',
				amapPois: [],
				dbSpots: [],
				mapCenter: { lat: 24.957, lng: 118.674 },
				mapZoom: 12,
				fullscreenMap: false,
				selectedPoi: null,
				routeLoading: false,
				routeSummary: '',
				_dragActive: false,
				_lastTouchX: 0,
				_lastTouchY: 0,
				_pinchDist: 0,
				_nearbySeq: 0
			}
		},
		computed: {
			/** 主卡只放日落：从“日出 / 日落”文本里取后半段 */
			sunsetText() {
				return String(this.sunText).split('/').pop().trim()
			},
			presets() {
				return this.locationStore.presets
			},
			loading() {
				return this.locationStore.loading
			},
			displayLocation() {
				return this.locationStore.displayLocation
			},
			sourceBadge() {
				if (this.locationStore.source === 'gps') return 'GPS 实测'
				if (this.locationStore.source === 'manual') return '手动选点'
				return '精选海岸'
			},
			formattedSubLocation() {
				const ctx = this.locationStore.context
				if (ctx && ctx.location && ctx.location.formattedAddress) {
					return ctx.location.formattedAddress
				}
				return `坐标 ${Number(this.locationStore.lat).toFixed(4)}°N, ${Number(this.locationStore.lng).toFixed(4)}°E`
			},
			weatherNow() {
				return this.locationStore.weatherNow
			},
			weatherDegradedReason() {
				const ctx = this.locationStore.context
				return (ctx && ctx.weather && ctx.weather.reason) || ''
			},
			warnings() {
				return this.locationStore.warnings
			},
			suitability() {
				return this.locationStore.suitability
			},
			suitabilityLevel() {
				return (this.suitability && this.suitability.level) || 'unknown'
			},
			hourly24() {
				const ctx = this.locationStore.context
				return (ctx && ctx.weather && Array.isArray(ctx.weather.hourly24)) ? ctx.weather.hourly24 : []
			},
			todaySun() {
				const ctx = this.locationStore.context
				return (ctx && ctx.weather && ctx.weather.today) || null
			},
			sunText() {
				if (!this.todaySun || !this.todaySun.sunrise) return '--'
				return `${this.todaySun.sunrise} / ${this.todaySun.sunset}`
			},
			tide() {
				return this.locationStore.tide
			},
			tideStationName() {
				return (this.tide && this.tide.station && this.tide.station.name) || ''
			},
			tideTable() {
				return (this.tide && Array.isArray(this.tide.tideTable)) ? this.tide.tideTable : []
			},
			tideTableSummary() {
				return this.tideTable
					.slice(0, 4)
					.map((t) => `${t.type === 'L' ? '干' : '满'} ${this.formatHour(t.fxTime)}`)
					.join(' · ')
			},
			tideBars() {
				const hourly = (this.tide && Array.isArray(this.tide.tideHourly)) ? this.tide.tideHourly : []
				if (!hourly.length) return []
				// 每隔 2 小时取一个柱子（12 柱清晰展示全天潮汐起伏）
				const picked = hourly.filter((_, idx) => idx % 2 === 0).slice(0, 12)
				const nums = picked.map((p) => Number(p.height)).filter(Number.isFinite)
				if (!nums.length) return []
				const maxH = Math.max(...nums)
				const minH = Math.min(...nums)
				const span = Math.max(0.4, maxH - minH)
				return picked.map((p) => {
					const h = Number(p.height) || 0
					const pct = Math.round(18 + ((h - minH) / span) * 76)
					return {
						hour: this.formatHour(p.fxTime).slice(0, 2) + '时',
						height: h.toFixed(1) + 'm',
						pct,
						isLow: h <= minH + span * 0.35
					}
				})
			},
			tideDegradedText() {
				if (this.loading) return '正在获取附近潮汐站与当日潮位…'
				if (this.tide && this.tide.reason) return '说明：' + this.tide.reason
				return '当前位置 50km 内暂无公开海洋潮汐观测站，仅展示实时风力与天气。'
			},
			nextLowTideText() {
				const low = this.suitability && this.suitability.nextLowTide
				if (low && low.time) return `${low.time} (${low.height}m)`
				return this.tide && this.tide.permissionDenied ? '暂未开通' : '暂无潮汐站'
			},
			nextHighTideText() {
				const high = this.suitability && this.suitability.nextHighTide
				if (high && high.time) return `${high.time} (${high.height}m)`
				return '--'
			},
			recommendedSpecies() {
				return this.locationStore.recommendedSpecies
			},
			allMapMarkers() {
				const list = []
				const ctx = this.locationStore.context
				const myGcj = (ctx && ctx.coords && ctx.coords.gcj02) || { lat: this.locationStore.lat, lng: this.locationStore.lng }
				list.push({
					key: 'me',
					kind: 'me',
					emoji: '📍',
					name: this.displayLocation,
					shortName: '当前位置',
					meta: '当前选定观测中心',
					gcj02: myGcj,
					nav: {
						webUrl: `https://uri.amap.com/marker?position=${myGcj.lng},${myGcj.lat}&name=${encodeURIComponent(this.displayLocation)}&coordinate=gaode&callnative=1`,
						androidUri: `androidamap://viewMap?sourceApplication=OceanLens&poiname=${encodeURIComponent(this.displayLocation)}&lat=${myGcj.lat}&lon=${myGcj.lng}&dev=0`
					}
				})
				;(this.dbSpots || []).slice(0, 6).forEach((s) => {
					if (!s.gcj02) return
					list.push({
						key: 'db-' + s.id,
						kind: 'db',
						emoji: '📌',
						name: s.name,
						shortName: s.name.slice(0, 6),
						meta: `${s.category} · 距此 ${s.distanceText}`,
						gcj02: s.gcj02,
						nav: s.nav,
						dbSpotId: s.id
					})
				})
				;(this.amapPois || []).slice(0, 8).forEach((p, idx) => {
					if (!p.gcj02) return
					list.push({
						key: 'amap-' + (p.id || idx),
						kind: 'amap',
						emoji: '🏖️',
						name: p.name,
						shortName: p.name.slice(0, 6),
						meta: `${p.type} · 距此 ${this.formatDist(p.distanceM)}`,
						gcj02: p.gcj02,
						nav: p.nav
					})
				})
				return list
			},
			nativeMapMarkers() {
				return this.allMapMarkers.map((m, idx) => ({
					id: idx + 1,
					latitude: m.gcj02.lat,
					longitude: m.gcj02.lng,
					title: m.name,
					callout: {
						content: m.shortName,
						display: m.kind === 'me' ? 'ALWAYS' : 'BYCLICK',
						padding: 6,
						borderRadius: 6
					}
				}))
			},
			mapViewportSize() {
				if (this.fullscreenMap) {
					return { w: 420, h: 560 }
				}
				return { w: MAP_VIEW_W, h: MAP_VIEW_H }
			},
			mapTiles() {
				const z = this.mapZoom
				const centerPx = lngLatToWorldPx(this.mapCenter.lng, this.mapCenter.lat, z)
				const vw = this.mapViewportSize.w
				const vh = this.mapViewportSize.h
				const originX = centerPx.x - vw / 2
				const originY = centerPx.y - vh / 2
				const minTx = Math.floor(originX / TILE_SIZE)
				const maxTx = Math.floor((originX + vw) / TILE_SIZE)
				const minTy = Math.floor(originY / TILE_SIZE)
				const maxTy = Math.floor((originY + vh) / TILE_SIZE)
				const maxIdx = Math.pow(2, z)
				const tiles = []
				for (let tx = minTx; tx <= maxTx; tx += 1) {
					for (let ty = minTy; ty <= maxTy; ty += 1) {
						if (ty < 0 || ty >= maxIdx) continue
						const wrapX = ((tx % maxIdx) + maxIdx) % maxIdx
						const sub = ((wrapX + ty) % 4) + 1
						tiles.push({
							key: `${z}-${tx}-${ty}`,
							url: `https://webrd0${sub}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${wrapX}&y=${ty}&z=${z}`,
							left: Math.round(tx * TILE_SIZE - originX),
							top: Math.round(ty * TILE_SIZE - originY)
						})
					}
				}
				return tiles
			},
			screenMarkers() {
				const z = this.mapZoom
				const centerPx = lngLatToWorldPx(this.mapCenter.lng, this.mapCenter.lat, z)
				const vw = this.mapViewportSize.w
				const vh = this.mapViewportSize.h
				const originX = centerPx.x - vw / 2
				const originY = centerPx.y - vh / 2
				return this.allMapMarkers
					.map((m) => {
						const p = lngLatToWorldPx(m.gcj02.lng, m.gcj02.lat, z)
						return Object.assign({}, m, {
							x: Math.round(p.x - originX),
							y: Math.round(p.y - originY)
						})
					})
					.filter((m) => m.x >= -24 && m.x <= vw + 24 && m.y >= -24 && m.y <= vh + 24)
			}
		},
		onLoad() {
			this._searchSeq = 0
			this.locationStore.loadSaved()
			this.initScene()
		},
		onShow() {
			this.settingsStore.applyToDom()
		},
		onPullDownRefresh() {
			this.refreshAll().finally(() => {
				uni.stopPullDownRefresh()
			})
		},
		methods: {
			async initScene() {
				await this.locationStore.ensureContext()
				this.syncMapToCurrent()
				await this.loadNearby()
			},
			async refreshAll() {
				await this.locationStore.refreshContext()
				this.syncMapToCurrent()
				await this.loadNearby()
			},
			syncMapToCurrent() {
				const ctx = this.locationStore.context
				const gcj = (ctx && ctx.coords && ctx.coords.gcj02) || { lat: this.locationStore.lat, lng: this.locationStore.lng }
				this.mapCenter = { lat: Number(gcj.lat), lng: Number(gcj.lng) }
			},
			async loadNearby() {
				const seq = ++this._nearbySeq
				this.nearbyLoading = true
				this.nearbyDegradedReason = ''
				try {
					const data = await fetchNearbySpots({
						lat: this.locationStore.lat,
						lng: this.locationStore.lng,
						datum: this.locationStore.datum,
						radius: 15000
					})
					if (seq !== this._nearbySeq) return
					this.amapPois = Array.isArray(data && data.amapPois) ? data.amapPois : []
					this.dbSpots = Array.isArray(data && data.dbSpots)
						? data.dbSpots.map((s) => Object.assign({}, s, { image: resolveMediaUrl(s.image) }))
						: []
					this.nearbyDegradedReason = (data && data.degraded && data.reason) ? data.reason : ''
				} catch (err) {
					if (seq !== this._nearbySeq) return
					this.nearbyDegradedReason = (err && err.message) || '周边实景加载失败'
				} finally {
					if (seq === this._nearbySeq) this.nearbyLoading = false
				}
			},
			async handleGpsLocate() {
				if (this.locationStore.locating) return
				const res = await this.locationStore.locateByGps()
				this.syncMapToCurrent()
				await this.loadNearby()
				if (res.ok) {
					uni.showToast({ title: '已定位并刷新周边海况', icon: 'success' })
				} else {
					// 定位失败时展开地点列表，方便手动选点
					this.showPicker = true
					uni.showToast({ title: res.reason || '定位失败，已保留当前观测点', icon: 'none', duration: 2500 })
				}
			},
			isPresetActive(preset) {
				return Math.abs(Number(this.locationStore.lat) - preset.lat) < 0.005 &&
					Math.abs(Number(this.locationStore.lng) - preset.lng) < 0.005
			},
			async selectPreset(preset) {
				this.showPicker = false
				this.selectedPoi = null
				this.routeSummary = ''
				await this.locationStore.selectLocation({
					lat: preset.lat,
					lng: preset.lng,
					datum: preset.datum,
					label: preset.name,
					source: 'preset',
					spotId: preset.spotId
				})
				this.syncMapToCurrent()
				await this.loadNearby()
			},
			async handleSearch() {
				const kw = String(this.searchKeyword || '').trim()
				if (!kw) {
					uni.showToast({ title: '请输入城市或观海地标', icon: 'none' })
					return
				}
				const seq = ++this._searchSeq
				this.searching = true
				this.searchDone = true
				this.searchResults = []
				try {
					const data = await searchGeoPlaces({ keyword: kw })
					if (seq !== this._searchSeq) return
					const merged = []
					const dbList = Array.isArray(data && data.dbSpots) ? data.dbSpots : []
					dbList.forEach((s) => {
						merged.push({
							key: 's-' + s.id,
							isDb: true,
							spotId: s.id,
							name: s.name,
							district: s.district,
							address: s.address || s.summary,
							lat: s.wgs84.lat,
							lng: s.wgs84.lng,
							datum: 'WGS84'
						})
					})
					const amapList = Array.isArray(data && data.amapPois) ? data.amapPois : []
					amapList.forEach((p, i) => {
						merged.push({
							key: 'p-' + (p.id || i),
							isDb: false,
							spotId: null,
							name: p.name,
							district: p.district || p.city,
							address: p.address,
							lat: p.gcj02.lat,
							lng: p.gcj02.lng,
							datum: 'GCJ02'
						})
					})
					this.searchResults = merged
				} catch (err) {
					if (seq !== this._searchSeq) return
					uni.showToast({ title: (err && err.message) || '搜索失败', icon: 'none' })
				} finally {
					if (seq === this._searchSeq) this.searching = false
				}
			},
			clearSearch() {
				// 收起/清空输入时让仍在飞的旧搜索失效，避免它迟到后又把结果写回来
				this._searchSeq = (this._searchSeq || 0) + 1
				this.searching = false
				this.searchKeyword = ''
				this.searchDone = false
				this.searchResults = []
			},
			async pickSearchItem(item) {
				this.showPicker = false
				this.clearSearch()
				this.selectedPoi = null
				this.routeSummary = ''
				await this.locationStore.selectLocation({
					lat: item.lat,
					lng: item.lng,
					datum: item.datum,
					label: item.name,
					source: 'manual',
					spotId: item.spotId
				})
				this.syncMapToCurrent()
				await this.loadNearby()
				uni.showToast({ title: '已切换至 ' + item.name, icon: 'none' })
			},
			async switchToPoi(poi) {
				if (!poi || !poi.gcj02) return
				await this.locationStore.selectLocation({
					lat: poi.gcj02.lat,
					lng: poi.gcj02.lng,
					datum: 'GCJ02',
					label: poi.name,
					source: 'manual',
					spotId: null
				})
				this.syncMapToCurrent()
				await this.loadNearby()
				uni.showToast({ title: '已切换场景至 ' + poi.name, icon: 'none' })
			},
			async switchToDbSpot(spot) {
				await this.locationStore.selectLocation({
					lat: spot.lat,
					lng: spot.lng,
					datum: 'WGS84',
					label: spot.name,
					source: 'preset',
					spotId: spot.id
				})
				this.syncMapToCurrent()
				await this.loadNearby()
				uni.showToast({ title: '已切换至 ' + spot.name, icon: 'none' })
			},
			focusAmapPoi(poi) {
				if (!poi || !poi.gcj02) return
				this.mapCenter = { lat: poi.gcj02.lat, lng: poi.gcj02.lng }
				this.selectedPoi = {
					key: 'amap-' + poi.id,
					name: poi.name,
					meta: `${poi.type} · 距此 ${this.formatDist(poi.distanceM)}`,
					gcj02: poi.gcj02,
					nav: poi.nav
				}
				this.routeSummary = ''
			},
			selectMapMarker(marker) {
				this.selectedPoi = marker
				this.routeSummary = ''
			},
			onNativeMarkerTap(e) {
				const id = Number(e && e.detail && e.detail.markerId)
				const hit = this.allMapMarkers[id - 1]
				if (hit) this.selectMapMarker(hit)
			},
			async loadRouteForSelected(mode) {
				if (!this.selectedPoi || !this.selectedPoi.gcj02 || this.routeLoading) return
				this.routeLoading = true
				this.routeSummary = ''
				try {
					const res = await fetchRouteEstimate({
						fromLat: this.locationStore.lat,
						fromLng: this.locationStore.lng,
						toLat: this.selectedPoi.gcj02.lat,
						toLng: this.selectedPoi.gcj02.lng,
						datum: this.locationStore.datum,
						mode
					})
					if (res && res.route && res.route.summary) {
						this.routeSummary = res.route.summary
					} else {
						this.routeSummary = (res && res.reason) || '暂无法估算该路线耗时'
					}
				} catch (err) {
					this.routeSummary = (err && err.message) || '路线估算失败'
				} finally {
					this.routeLoading = false
				}
			},
			openExternalNav(target) {
				if (!target || !target.gcj02) return
				const name = target.name || '观海目标点'
				const lat = target.gcj02.lat
				const lng = target.gcj02.lng
				const webUrl = (target.nav && target.nav.webUrl) ||
					`https://uri.amap.com/marker?position=${lng},${lat}&name=${encodeURIComponent(name)}&coordinate=gaode&callnative=1`

				const androidUri = (target.nav && target.nav.androidUri) ||
					`androidamap://viewMap?sourceApplication=OceanLens&poiname=${encodeURIComponent(name)}&lat=${lat}&lon=${lng}&dev=0`

				// #ifdef APP-PLUS
				try {
					if (typeof plus !== 'undefined' && plus.runtime && typeof plus.runtime.openURL === 'function') {
						plus.runtime.openURL(androidUri, () => {
							plus.runtime.openURL(webUrl)
						})
						return
					}
				} catch (e) {}
				// #endif

				// #ifdef H5
				if (typeof window !== 'undefined') {
					window.open(webUrl, '_blank', 'noopener,noreferrer')
					return
				}
				// #endif

				uni.setClipboardData({
					data: webUrl,
					success: () => uni.showToast({ title: '已复制高德导航链接', icon: 'none' })
				})
			},
			toggleFullscreenMap() {
				this.fullscreenMap = !this.fullscreenMap
			},
			zoomMap(delta) {
				this.mapZoom = Math.min(16, Math.max(8, this.mapZoom + delta))
			},
			resetMapCenter() {
				this.syncMapToCurrent()
				this.mapZoom = 12
			},
			// H5 地图单指拖动 + 双指捏合缩放（不与页面滚动冲突）
			onMapTouchStart(e) {
				const touches = e.touches || []
				if (touches.length === 2) {
					const dx = touches[0].clientX - touches[1].clientX
					const dy = touches[0].clientY - touches[1].clientY
					this._pinchDist = Math.hypot(dx, dy)
					this._dragActive = false
				} else if (touches.length === 1) {
					this._dragActive = true
					this._lastTouchX = touches[0].clientX
					this._lastTouchY = touches[0].clientY
				}
			},
			onMapTouchMove(e) {
				const touches = e.touches || []
				if (touches.length === 2 && this._pinchDist > 0) {
					const dx = touches[0].clientX - touches[1].clientX
					const dy = touches[0].clientY - touches[1].clientY
					const dist = Math.hypot(dx, dy)
					if (dist - this._pinchDist > 42) {
						this.zoomMap(1)
						this._pinchDist = dist
					} else if (this._pinchDist - dist > 42) {
						this.zoomMap(-1)
						this._pinchDist = dist
					}
					return
				}
				if (this._dragActive && touches.length === 1) {
					const dx = touches[0].clientX - this._lastTouchX
					const dy = touches[0].clientY - this._lastTouchY
					this._lastTouchX = touches[0].clientX
					this._lastTouchY = touches[0].clientY
					this.panByPixels(dx, dy)
				}
			},
			onMapTouchEnd() {
				this._dragActive = false
				this._pinchDist = 0
			},
			onMapMouseDown(e) {
				this._dragActive = true
				this._lastTouchX = e.clientX
				this._lastTouchY = e.clientY
			},
			onMapMouseMove(e) {
				if (!this._dragActive) return
				const dx = e.clientX - this._lastTouchX
				const dy = e.clientY - this._lastTouchY
				this._lastTouchX = e.clientX
				this._lastTouchY = e.clientY
				this.panByPixels(dx, dy)
			},
			onMapMouseUp() {
				this._dragActive = false
			},
			panByPixels(dx, dy) {
				const cur = lngLatToWorldPx(this.mapCenter.lng, this.mapCenter.lat, this.mapZoom)
				const next = worldPxToLngLat(cur.x - dx, cur.y - dy, this.mapZoom)
				this.mapCenter = {
					lat: Math.min(54, Math.max(3, Number(next.lat.toFixed(6)))),
					lng: Math.min(136, Math.max(73, Number(next.lng.toFixed(6))))
				}
			},
			formatHour(iso) {
				const m = String(iso || '').match(/T(\d{2}:\d{2})/)
				return m ? m[1] : String(iso || '').slice(11, 16)
			},
			formatDist(m) {
				const n = Number(m)
				if (!Number.isFinite(n)) return ''
				if (n < 1000) return `${Math.round(n)} m`
				return `${(n / 1000).toFixed(1)} km`
			},
			onSpeciesImgErr(sp) {
				if (sp) {
					sp.thumb = '/static/species/placeholder-1.png'
					sp.image = '/static/species/placeholder-1.png'
				}
			},
			goSpeciesDetail(id) {
				if (!id) return
				go(ROUTES.DETAIL + '?id=' + encodeURIComponent(id))
			},
			goSpots() {
				go(ROUTES.SPOTS)
			},
			goSpotDetail(id) {
				if (!id) return
				go(ROUTES.SPOT_DETAIL + '?id=' + encodeURIComponent(id))
			},
			goIdentifyWithScene() {
				this.locationStore.setAiLinkEnabled(true)
				go(ROUTES.IDENTIFY)
			},
			goChatWithScene() {
				this.locationStore.setAiLinkEnabled(true)
				const q = `我目前在「${this.displayLocation}」，结合当前天气和潮汐，附近最值得观察哪些海洋生物？要注意什么安全事项？`
				go(ROUTES.CHAT + '?q=' + encodeURIComponent(q))
			}
		}
	}
</script>

<style scoped>
	.scene-page {
		min-height: 100vh;
		background: var(--cxk-page-bg, #F2F7FA);
		color: var(--cxk-text, #0F172A);
	}
	.nav-spots-btn {
		padding: 8rpx 20rpx;
		border-radius: 999rpx;
		font-size: 24rpx;
		font-weight: 600;
		white-space: nowrap;
		flex-shrink: 0;
		line-height: 1.2;
		background: rgba(14, 140, 158, 0.14);
		color: var(--cxk-accent, #0E8C9E);
	}
	.top-shell {
		padding: 20rpx 24rpx 8rpx;
	}
	.loc-banner {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16rpx;
		background: var(--cxk-card-bg, #FFFFFF);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
		border-radius: 22rpx;
		padding: 20rpx 22rpx;
		box-shadow: 0 6rpx 18rpx rgba(11, 41, 59, 0.06);
	}
	.loc-main {
		flex: 1;
		min-width: 0;
	}
	.loc-title-row {
		display: flex;
		align-items: center;
		gap: 8rpx;
		flex-wrap: wrap;
	}
	.loc-pin { font-size: 28rpx; }
	.loc-name {
		font-family: var(--cxk-font-display);
		font-size: 32rpx;
		font-weight: 700;
		letter-spacing: 0.5rpx;
		color: var(--cxk-text, #0F172A);
	}
	.loc-badge {
		font-size: 20rpx;
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
		font-weight: 700;
	}
	.loc-badge.src-gps { background: rgba(16, 185, 129, 0.16); color: #059669; }
	.loc-badge.src-manual { background: rgba(59, 130, 246, 0.15); color: #2563EB; }
	.loc-badge.src-preset { background: rgba(14, 140, 158, 0.14); color: #0E8C9E; }
	.loc-sub {
		display: block;
		margin-top: 6rpx;
		font-size: 22rpx;
		color: var(--cxk-muted, #64748B);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.loc-gps-btn {
		flex-shrink: 0;
		padding: 12rpx 20rpx;
		border-radius: 999rpx;
		background: linear-gradient(135deg, #0E8C9E, #0284C7);
		color: #FFFFFF;
		font-size: 23rpx;
		font-weight: 700;
	}
	.loc-gps-btn.busy { opacity: 0.7; }
	.gps-notice {
		margin-top: 12rpx;
		padding: 12rpx 16rpx;
		border-radius: 14rpx;
		background: rgba(245, 158, 11, 0.12);
		border: 1rpx solid rgba(245, 158, 11, 0.3);
	}
	.gps-notice-text { font-size: 22rpx; color: #B45309; }

	.search-bar {
		margin-top: 14rpx;
		display: flex;
		align-items: center;
		gap: 10rpx;
		background: var(--cxk-card-bg, #FFFFFF);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
		border-radius: 999rpx;
		padding: 8rpx 12rpx 8rpx 20rpx;
	}
	.search-icon { width: 28rpx; height: 28rpx; opacity: 0.65; }
	.search-input {
		flex: 1;
		font-size: 24rpx;
		color: var(--cxk-text, #0F172A);
		height: 54rpx;
	}
	.search-clear { padding: 6rpx 10rpx; font-size: 24rpx; color: var(--cxk-muted, #64748B); }
	.search-submit {
		padding: 10rpx 22rpx;
		border-radius: 999rpx;
		background: #0E8C9E;
		color: #FFFFFF;
		font-size: 23rpx;
		font-weight: 700;
	}
	.search-panel {
		margin-top: 12rpx;
		background: var(--cxk-card-bg, #FFFFFF);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.1));
		border-radius: 18rpx;
		padding: 16rpx;
	}
	.search-panel-head {
		display: flex;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 10rpx;
	}
	.search-panel-title { font-size: 24rpx; font-weight: 700; color: var(--cxk-text, #0F172A); }
	.search-panel-close { font-size: 22rpx; color: #0E8C9E; }
	.search-empty { font-size: 23rpx; color: var(--cxk-muted, #64748B); padding: 14rpx 0; }
	.search-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14rpx 0;
		border-bottom: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.06));
	}
	.search-item:last-child { border-bottom: none; }
	.search-item-info { flex: 1; min-width: 0; padding-right: 12rpx; }
	.search-item-name { display: flex; align-items: center; gap: 8rpx; }
	.search-tag { font-size: 19rpx; padding: 2rpx 10rpx; border-radius: 8rpx; font-weight: 700; flex-shrink: 0; }
	.search-tag.db { background: rgba(16, 185, 129, 0.16); color: #059669; }
	.search-tag.amap { background: rgba(14, 165, 233, 0.16); color: #0284C7; }
	.search-name-text { font-size: 26rpx; font-weight: 700; color: var(--cxk-text, #0F172A); }
	.search-item-addr { display: block; margin-top: 4rpx; font-size: 22rpx; color: var(--cxk-muted, #64748B); }
	.search-item-go { font-size: 23rpx; color: #0E8C9E; font-weight: 700; }

	.preset-scroll { margin-top: 14rpx; width: 100%; }
	.preset-row { display: flex; gap: 12rpx; padding: 4rpx 2rpx; }
	.preset-chip {
		flex-shrink: 0;
		padding: 10rpx 20rpx;
		border-radius: 999rpx;
		font-size: 23rpx;
		background: var(--cxk-card-bg, #FFFFFF);
		color: var(--cxk-text-sub, #334155);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
	}
	.preset-chip.active {
		background: #0E8C9E;
		color: #FFFFFF;
		border-color: #0E8C9E;
		font-weight: 700;
	}

	.warning-wrap { padding: 12rpx 24rpx 0; }
	.warning-card {
		background: linear-gradient(135deg, #FEF2F2, #FEE2E2);
		border: 1rpx solid #FCA5A5;
		border-radius: 18rpx;
		padding: 16rpx 18rpx;
		margin-bottom: 10rpx;
	}
	.warning-head { display: flex; align-items: center; gap: 8rpx; margin-bottom: 6rpx; }
	.warning-icon { font-size: 28rpx; }
	.warning-title { font-size: 26rpx; font-weight: 800; color: #991B1B; }
	.warning-desc { font-size: 22rpx; color: #7F1D1D; line-height: 1.5; }

	.card-section { padding: 16rpx 24rpx 0; }
	.sea-card {
		background: linear-gradient(145deg, #072A47 0%, #0C4A6E 58%, #0F766E 100%);
		color: #FFFFFF;
		border-radius: 26rpx;
		padding: 24rpx;
		box-shadow: 0 12rpx 28rpx rgba(7, 42, 71, 0.22);
	}
	.sea-card.level-danger {
		background: linear-gradient(145deg, #450A0A 0%, #7F1D1D 60%, #991B1B 100%);
	}
	.sea-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 14rpx; }
	.sea-temp-block { display: flex; align-items: center; gap: 16rpx; flex: 1; }
	.sea-temp { font-family: var(--cxk-font-num); font-variant-numeric: tabular-nums; font-size: 74rpx; font-weight: 700; line-height: 1; }
	.sea-meta { display: flex; flex-direction: column; gap: 6rpx; }
	.sea-cond { font-size: 26rpx; font-weight: 700; color: #F8FAFC; }
	.sea-wind { font-family: var(--cxk-font-num); font-size: 22rpx; line-height: 1.45; color: #BAE6FD; }
	.suit-pill {
		flex-shrink: 0;
		padding: 8rpx 16rpx;
		border-radius: 999rpx;
		font-size: 22rpx;
		font-weight: 800;
		background: rgba(255, 255, 255, 0.18);
		border: 1rpx solid rgba(255, 255, 255, 0.35);
	}
	.suit-pill.pill-optimal { background: rgba(16, 185, 129, 0.32); border-color: #6EE7B7; }
	.suit-pill.pill-caution { background: rgba(245, 158, 11, 0.34); border-color: #FCD34D; }
	.suit-pill.pill-danger { background: rgba(239, 68, 68, 0.42); border-color: #FCA5A5; }

	.suit-box {
		margin-top: 18rpx;
		padding: 16rpx 18rpx;
		border-radius: 16rpx;
		background: rgba(255, 255, 255, 0.11);
	}
	.suit-label { font-family: var(--cxk-font-display); font-size: 28rpx; font-weight: 700; letter-spacing: 0.5rpx; color: #FFFFFF; }
	.suit-summary { display: block; margin-top: 8rpx; font-size: 23rpx; color: #E0F2FE; line-height: 1.62; }
	.suit-tips { margin-top: 10rpx; display: flex; flex-direction: column; gap: 6rpx; }
	.suit-tip { font-size: 21rpx; line-height: 1.5; color: #BAE6FD; }

	.loc-actions { display: flex; flex-direction: column; align-items: center; flex-shrink: 0; }
	.loc-switch { padding: 16rpx 12rpx 0; font-size: 24rpx; color: #0f7c8c; }
	.detail-toggle { margin-top: 20rpx; padding: 18rpx 0; text-align: center; font-size: 26rpx; color: rgba(255, 255, 255, 0.85); }
	.detail-line { display: block; font-size: 24rpx; line-height: 1.8; color: rgba(255, 255, 255, 0.8); }

	.quick-grid {
		margin-top: 16rpx;
		display: grid;
		grid-template-columns: repeat(2, 1fr);
		gap: 10rpx;
	}
	.q-cell {
		background: rgba(255, 255, 255, 0.1);
		border-radius: 14rpx;
		padding: 14rpx 10rpx;
		text-align: center;
	}
	.q-label { display: block; font-size: 19rpx; color: #BAE6FD; }
	.q-val { display: block; margin-top: 6rpx; font-family: var(--cxk-font-num); font-variant-numeric: tabular-nums; font-size: 23rpx; font-weight: 700; color: #FFFFFF; }

	.hourly-scroll { margin-top: 16rpx; width: 100%; }
	.hourly-row { display: flex; gap: 10rpx; }
	.hour-item {
		flex-shrink: 0;
		width: 112rpx;
		background: rgba(255, 255, 255, 0.1);
		border-radius: 14rpx;
		padding: 10rpx 6rpx;
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4rpx;
	}
	.hour-time { font-family: var(--cxk-font-num); font-size: 20rpx; color: #BAE6FD; }
	.hour-text { font-size: 20rpx; color: #FFFFFF; }
	.hour-temp { font-family: var(--cxk-font-num); font-size: 26rpx; font-weight: 700; }
	.hour-wind { font-size: 19rpx; color: #CBD5E1; }

	.tide-block {
		margin-top: 18rpx;
		padding-top: 16rpx;
		border-top: 1rpx solid rgba(255, 255, 255, 0.16);
	}
	.tide-head { display: flex; justify-content: space-between; align-items: center; gap: 10rpx; flex-wrap: wrap; }
	.tide-title { font-size: 25rpx; font-weight: 800; }
	.tide-sub { font-size: 20rpx; color: #BAE6FD; }
	.tide-bars {
		margin-top: 14rpx;
		display: grid;
		grid-template-columns: repeat(12, 1fr);
		gap: 6rpx;
		align-items: end;
		height: 154rpx;
	}
	.tide-bar-col {
		display: flex;
		flex-direction: column;
		align-items: center;
		height: 100%;
		justify-content: flex-end;
	}
	.tide-bar-val { font-size: 16rpx; color: #E0F2FE; margin-bottom: 4rpx; }
	.tide-bar-track {
		width: 100%;
		height: 92rpx;
		background: rgba(255, 255, 255, 0.12);
		border-radius: 8rpx;
		display: flex;
		align-items: flex-end;
		overflow: hidden;
	}
	.tide-bar-fill {
		width: 100%;
		background: linear-gradient(180deg, #38BDF8, #0284C7);
		border-radius: 8rpx;
	}
	.tide-bar-fill.low {
		background: linear-gradient(180deg, #34D399, #059669);
	}
	.tide-bar-time { font-size: 17rpx; color: #BAE6FD; margin-top: 4rpx; }
	.tide-degraded {
		margin-top: 10rpx;
		font-size: 22rpx;
		color: #E0F2FE;
		background: rgba(255, 255, 255, 0.1);
		padding: 12rpx 14rpx;
		border-radius: 12rpx;
	}

	.linkage-row {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 14rpx;
	}
	.link-btn {
		display: flex;
		align-items: center;
		gap: 12rpx;
		padding: 18rpx;
		border-radius: 20rpx;
		background: var(--cxk-card-bg, #FFFFFF);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
		box-shadow: 0 6rpx 16rpx rgba(11, 41, 59, 0.05);
	}
	.link-emoji { font-size: 38rpx; }
	.link-text-wrap { display: flex; flex-direction: column; gap: 4rpx; }
	.link-title { font-size: 25rpx; font-weight: 800; color: var(--cxk-text, #0F172A); }
	.link-sub { font-size: 20rpx; color: var(--cxk-muted, #64748B); }

	.sec-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		margin-bottom: 14rpx;
	}
	.sec-title { display: block; font-family: var(--cxk-font-display); font-size: 30rpx; font-weight: 700; letter-spacing: 0.5rpx; color: var(--cxk-text, #0F172A); }
	.sec-desc { display: block; margin-top: 6rpx; font-size: 21rpx; line-height: 1.45; color: var(--cxk-muted, #64748B); }

	.rec-scroll { width: 100%; }
	.rec-row { display: flex; gap: 16rpx; padding-bottom: 8rpx; }
	.rec-card {
		flex-shrink: 0;
		width: 294rpx;
		background: var(--cxk-card-bg, #FFFFFF);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
		border-radius: 22rpx;
		overflow: hidden;
		box-shadow: 0 6rpx 16rpx rgba(11, 41, 59, 0.06);
	}
	.rec-cover { position: relative; width: 100%; height: 174rpx; background: #0C4A6E; }
	.rec-img { width: 100%; height: 174rpx; display: block; }
	.rec-badge { position: absolute; top: 10rpx; right: 10rpx; }
	.rec-body { padding: 16rpx 18rpx 18rpx; }
	.rec-name {
		font-family: var(--cxk-font-display);
		font-size: 28rpx;
		font-weight: 700;
		line-height: 1.35;
		color: var(--cxk-text, #0F172A);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rec-reason {
		margin-top: 8rpx;
		font-size: 21rpx;
		color: var(--cxk-text-sub, #3b5978);
		line-height: 1.5;
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}
	.rec-zone {
		margin-top: 8rpx;
		font-size: 19rpx;
		color: #0E8C9E;
		font-weight: 600;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.map-expand-btn {
		flex-shrink: 0;
		white-space: nowrap;
		padding: 10rpx 20rpx;
		border-radius: 999rpx;
		font-size: 22rpx;
		font-weight: 700;
		background: rgba(14, 140, 158, 0.14);
		color: #0E8C9E;
	}
	.map-shell {
		position: relative;
		border-radius: 22rpx;
		overflow: hidden;
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.1));
		background: #DCEEF8;
	}
	.map-shell.fullscreen {
		position: fixed;
		inset: 0;
		z-index: 999;
		border-radius: 0;
		display: flex;
		flex-direction: column;
		background: #DCEEF8;
	}
	.map-full-bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 20rpx 24rpx;
		background: #072A47;
		color: #FFFFFF;
	}
	.map-full-title { font-size: 27rpx; font-weight: 800; }
	.map-full-close { padding: 8rpx 18rpx; border-radius: 999rpx; background: rgba(255, 255, 255, 0.2); font-size: 23rpx; }
	.native-map { width: 100%; height: 580rpx; }
	.native-map.is-full { flex: 1; height: 100%; }
	.tile-map {
		position: relative;
		width: 100%;
		height: 580rpx;
		overflow: hidden;
		touch-action: none;
		user-select: none;
	}
	.tile-map.is-full { flex: 1; height: 100%; }
	.map-tile { position: absolute; pointer-events: none; }
	.map-pin {
		position: absolute;
		transform: translate(-50%, -100%);
		display: flex;
		align-items: center;
		gap: 4rpx;
		padding: 4rpx 10rpx;
		border-radius: 999rpx;
		background: rgba(255, 255, 255, 0.95);
		border: 2rpx solid #0E8C9E;
		box-shadow: 0 4rpx 12rpx rgba(15, 23, 42, 0.2);
		z-index: 5;
	}
	.map-pin.pin-me { border-color: #2563EB; background: #2563EB; color: #FFFFFF; z-index: 8; }
	.map-pin.pin-db { border-color: #059669; }
	.map-pin.pin-amap { border-color: #EA580C; }
	.map-pin.selected { transform: translate(-50%, -100%) scale(1.1); z-index: 10; }
	.pin-dot { font-size: 20rpx; }
	.pin-label { font-size: 19rpx; font-weight: 700; white-space: nowrap; }
	.map-controls {
		position: absolute;
		right: 16rpx;
		top: 16rpx;
		display: flex;
		flex-direction: column;
		gap: 10rpx;
		z-index: 12;
	}
	.map-ctrl-btn {
		width: 64rpx;
		height: 64rpx;
		border-radius: 14rpx;
		background: rgba(255, 255, 255, 0.94);
		color: #0F172A;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 30rpx;
		font-weight: 800;
		box-shadow: 0 4rpx 12rpx rgba(15, 23, 42, 0.16);
	}
	.map-selected-card {
		background: var(--cxk-card-bg, #FFFFFF);
		padding: 18rpx 20rpx;
		border-top: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
	}
	.sel-head { display: flex; justify-content: space-between; align-items: flex-start; }
	.sel-info { flex: 1; }
	.sel-name { display: block; font-size: 27rpx; font-weight: 800; color: var(--cxk-text, #0F172A); }
	.sel-meta { display: block; margin-top: 4rpx; font-size: 22rpx; color: var(--cxk-muted, #64748B); }
	.sel-close { font-size: 26rpx; color: var(--cxk-muted, #64748B); padding: 4rpx 8rpx; }
	.sel-route {
		margin-top: 10rpx;
		padding: 8rpx 14rpx;
		border-radius: 10rpx;
		background: rgba(14, 140, 158, 0.12);
		color: #0E8C9E;
		font-size: 22rpx;
		font-weight: 700;
	}
	.sel-actions { margin-top: 14rpx; display: flex; flex-wrap: wrap; gap: 10rpx; }
	.sel-btn {
		padding: 10rpx 18rpx;
		border-radius: 999rpx;
		font-size: 22rpx;
		font-weight: 700;
		background: var(--cxk-surface, #F1F5F9);
		color: var(--cxk-text, #0F172A);
	}
	.sel-btn.primary { background: #0E8C9E; color: #FFFFFF; }

	.tab-bar {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 10rpx;
		margin-bottom: 14rpx;
	}
	.tab-btn {
		text-align: center;
		padding: 14rpx 10rpx;
		border-radius: 16rpx;
		font-size: 23rpx;
		font-weight: 700;
		background: var(--cxk-card-bg, #FFFFFF);
		color: var(--cxk-muted, #64748B);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
	}
	.tab-btn.active { background: #0E8C9E; color: #FFFFFF; border-color: #0E8C9E; }
	.degraded-banner {
		margin-bottom: 12rpx;
		padding: 12rpx 16rpx;
		border-radius: 14rpx;
		background: rgba(245, 158, 11, 0.12);
		font-size: 22rpx;
		color: #B45309;
	}
	.poi-list { display: flex; flex-direction: column; gap: 14rpx; }
	.poi-card {
		display: flex;
		gap: 16rpx;
		padding: 16rpx;
		border-radius: 20rpx;
		background: var(--cxk-card-bg, #FFFFFF);
		border: 1rpx solid var(--cxk-border, rgba(15, 23, 42, 0.08));
		box-shadow: 0 4rpx 14rpx rgba(11, 41, 59, 0.05);
	}
	.poi-photo { width: 154rpx; height: 154rpx; border-radius: 14rpx; flex-shrink: 0; background: #E2E8F0; }
	.poi-photo.placeholder { display: flex; align-items: center; justify-content: center; font-size: 46rpx; background: linear-gradient(135deg, #E0F2FE, #CCFBF1); }
	.poi-body { flex: 1; min-width: 0; display: flex; flex-direction: column; justify-content: space-between; }
	.poi-title-row { display: flex; justify-content: space-between; align-items: center; gap: 8rpx; }
	.poi-name { font-size: 27rpx; font-weight: 800; color: var(--cxk-text, #0F172A); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.poi-dist { flex-shrink: 0; font-size: 22rpx; font-weight: 700; color: #0E8C9E; }
	.poi-addr { font-size: 22rpx; color: var(--cxk-muted, #64748B); margin-top: 4rpx; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	.poi-tags { display: flex; flex-wrap: wrap; gap: 8rpx; margin-top: 8rpx; }
	.poi-tag { font-size: 19rpx; padding: 3rpx 10rpx; border-radius: 8rpx; background: rgba(14, 140, 158, 0.1); color: #0E8C9E; }
	.poi-tag.time { background: rgba(59, 130, 246, 0.1); color: #2563EB; }
	.poi-tag.rate { background: rgba(245, 158, 11, 0.14); color: #D97706; }
	.poi-tag.ok { background: rgba(16, 185, 129, 0.14); color: #059669; font-weight: 700; }
	.poi-foot { display: flex; justify-content: flex-end; gap: 16rpx; margin-top: 10rpx; }
	.poi-action { font-size: 22rpx; font-weight: 700; color: var(--cxk-text-sub, #334155); }
	.poi-action.nav { color: #0E8C9E; }
	.empty-tip { text-align: center; padding: 36rpx 20rpx; font-size: 23rpx; color: var(--cxk-muted, #64748B); }
	.bottom-pad { height: 60rpx; }
</style>
