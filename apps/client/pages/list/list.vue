<template>
	<view class="content">
		<view class="top-bar">
			<view class="search-box">
				<image class="search-icon" src="/static/icons/search.svg" mode="aspectFit"></image>
				<input class="search-input" type="text" placeholder="搜索物种名称 / 学名，如：海豚" v-model="searchText"
					confirm-type="search" @input="onSearchInput" @confirm="handleSearch" />
				<text class="search-clear" v-if="searchText" @click="clearSearch">✕</text>
			</view>
			<view class="chat-entry" @click="goToChat">
				<image class="chat-entry-icon" src="/static/icons/chat.svg" mode="aspectFit"></image>
				<text class="chat-entry-text">AI问答</text>
			</view>
		</view>

		<!-- 筛选吸顶区：半透明冰青毛玻璃 -->
		<view class="filter-dock">
		<!-- 第一行：全部 + 福建沿海 + 12 个类群 -->
		<!-- 生境快筛：从潮间带到深海 -->
		<scroll-view class="filter-bar zone-bar" scroll-x enable-flex :show-scrollbar="false">
			<view class="zone-chip" :class="{ active: !activeZone }" @click="selectZone('')">全部生境</view>
			<view class="zone-chip" v-for="item in zoneOptions" :key="item.key" :class="{ active: activeZone === item.key }"
				@click="selectZone(item.key)">
				<text class="zone-chip-emoji">{{ item.emoji }}</text>
				<text>{{ item.short }}</text>
			</view>
		</scroll-view>

		<scroll-view class="filter-bar" scroll-x enable-flex :show-scrollbar="false">
			<view class="filter-chip" :class="{ active: isAllGroups }" @click="selectGroup('')">全部</view>
			<view class="filter-chip local" :class="{ active: activeLocal }" @click="toggleLocal">
				<text class="chip-emoji">🔥</text>
				<text>福建沿海</text>
			</view>
			<view class="filter-chip" v-for="item in groups" :key="item.key"
				:class="{ active: activeGroup === item.key }" @click="selectGroup(item.key)">
				{{ item.name }}
			</view>
		</scroll-view>

		<!-- 第二行：保护等级 -->
		<scroll-view class="filter-bar sub" scroll-x enable-flex :show-scrollbar="false">
			<view class="level-chip" :class="{ active: !activeIucn }" @click="selectIucn('')">全部等级</view>
			<view class="level-chip" v-for="item in iucnOptions" :key="item.code" :class="{ active: activeIucn === item.code }"
				:style="activeIucn === item.code ? { backgroundColor: item.color, borderColor: item.color, color: '#FFFFFF' } : {}"
				@click="selectIucn(item.code)">
				{{ item.code }} {{ item.label }}
			</view>
		</scroll-view>

		<!-- 结果统计条 -->
		<view class="result-bar">
			<text class="result-text">{{ resultSummary }}</text>
			<text class="reset-btn" v-if="hasFilter" @click="resetFilter">重置筛选</text>
		</view>

		<!-- 当关键词被额外的等级/类群/生境条件过滤掉部分物种时，主动提示一键展开全库匹配 -->
		<view class="hidden-match-banner" v-if="keyword && hasExtraFilter && unfilteredTotal > total" @click="clearExtraFilters">
			<text class="hidden-match-text">💡 受当前筛选条件限制仅显示 {{ total }} 种，全库共收录 </text>
			<text class="hidden-match-num">{{ unfilteredTotal }} 种</text>
			<text class="hidden-match-text">「{{ keyword }}」相关生物</text>
			<text class="hidden-match-action">查看全部 ›</text>
		</view>
		</view>

		<!-- 首屏骨架屏 -->
		<SkeletonList v-if="isLoading && !list.length" :count="4" variant="card"></SkeletonList>

		<!-- 错误可重试态 -->
		<view v-else-if="errorMsg && !list.length" class="list-error-card">
			<text class="list-error-icon">⚠️</text>
			<text class="list-error-title">物种列表加载失败</text>
			<text class="list-error-desc">{{ errorMsg }}</text>
			<view class="list-retry-btn" @click="() => retryLoad()">重新加载</view>
		</view>

		<view v-else-if="list.length">
			<SpeciesCard v-for="item in list" :key="item.id" :item="item" :favorited="!!favoriteMap[item.id]"
				:name-nodes="item.nameHtml" :desc-nodes="item.descHtml" @select="goToDetail"></SpeciesCard>

			<view class="load-more" v-if="loadingMore">加载中…</view>
			<view class="load-more" v-else-if="loadMoreError">
				<text class="load-more-error" @click="() => retryLoadMore()">{{ loadMoreError }}，点击重试</text>
			</view>
			<view class="load-more" v-else-if="!hasMore">没有更多了~</view>
		</view>

		<EmptyState v-else title="没有找到相关物种" :description="emptyDesc" action-text="清空搜索与筛选"
			@action="() => resetFilter()"></EmptyState>
	</view>
</template>

<script>
	import { fetchSpeciesList, fetchSpeciesGroups, HABITAT_ZONES } from '@/api/species.js'
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { debounce } from '@/utils/debounce.js'
	import { highlight } from '@/utils/highlight.js'
	import { listFavorites } from '@/utils/favorites.js'
	import { useSearchStore } from '@/stores/search.js'
	import { useUserStore } from '@/stores/user.js'

	/** 类群筛选项拿不到后端数据时用的兜底，与 api/species.js 的 GROUP_DEFS 一致 */
	const FALLBACK_GROUPS = [
		{ key: 'cetacean', name: '鲸豚' },
		{ key: 'pinniped', name: '鳍足与海兽' },
		{ key: 'shark_ray', name: '鲨鳐' },
		{ key: 'fish', name: '硬骨鱼' },
		{ key: 'reptile', name: '海龟与海蛇' },
		{ key: 'seabird', name: '海鸟' },
		{ key: 'cephalopod', name: '头足类' },
		{ key: 'mollusc', name: '贝螺' },
		{ key: 'crustacean', name: '甲壳类' },
		{ key: 'cnidarian', name: '水母珊瑚' },
		{ key: 'echinoderm', name: '棘皮动物' },
		{ key: 'other', name: '其他' }
	]

	/** 生境快筛：短名与 emoji 只用于这一行，完整名称在 api/species.js 的 HABITAT_ZONES 里 */
	const ZONE_OPTIONS = [
		{ key: 'intertidal', emoji: '🏖️', short: '潮间带赶海' },
		{ key: 'coastal_air', emoji: '🪶', short: '滨海飞羽' },
		{ key: 'reef_shallow', emoji: '🪸', short: '珊瑚礁浅海' },
		{ key: 'pelagic_deep', emoji: '🌊', short: '远洋深海' }
	]

	const IUCN_OPTIONS = [
		{ code: 'CR', label: '极危', color: '#D92D20' },
		{ code: 'EN', label: '濒危', color: '#F04438' },
		{ code: 'VU', label: '易危', color: '#F79009' },
		{ code: 'NT', label: '近危', color: '#669F2A' },
		{ code: 'LC', label: '无危', color: '#12B76A' }
	]

	export default {
		setup() {
			return { searchStore: useSearchStore(), userStore: useUserStore() }
		},
		data() {
			return {
				list: [],
				total: 0,
				unfilteredTotal: 0,
				groups: FALLBACK_GROUPS,
				zoneOptions: ZONE_OPTIONS,
				zones: HABITAT_ZONES,
				iucnOptions: IUCN_OPTIONS,
				searchText: '',
				keyword: '',
				activeGroup: '',
				activeLocal: false,
				activeIucn: '',
				activeZone: '',
				page: 1,
				pageSize: 10,
				isLoading: false,
				loadingMore: false,
				errorMsg: '',
				loadMoreError: '',
				hasMore: true,
				// 首次进入才自动加载，从别的 tab 切回来不重复请求
				loaded: false,
				// 已收藏的物种 id 集合，用来在卡片上打 ♥
				favoriteMap: {},
			}
		},
		computed: {
			isAllGroups() {
				return !this.activeGroup && !this.activeLocal
			},
			hasExtraFilter() {
				return !!(this.activeGroup || this.activeLocal || this.activeIucn || this.activeZone)
			},
			hasFilter() {
				return !!(this.keyword || this.hasExtraFilter)
			},
			resultSummary() {
				const parts = []
				if (this.keyword) parts.push('关键词「' + this.keyword + '」')
				if (this.activeLocal) parts.push('福建沿海')
				if (this.activeZone) {
					const zone = this.zones.find((item) => item.key === this.activeZone)
					parts.push(zone ? zone.name : this.activeZone)
				}
				if (this.activeGroup) {
					const group = this.groups.find((item) => item.key === this.activeGroup)
					parts.push(group ? group.name : this.activeGroup)
				}
				if (this.activeIucn) parts.push(this.activeIucn + ' 等级')
				const condition = parts.length ? parts.join(' · ') : '全部物种'
				return condition + '，共 ' + this.total + ' 种'
			},
			emptyDesc() {
				return this.keyword ? '试试其他名称，或换个类群看看' : '换个筛选条件看看'
			}
		},
		created() {
			// 防抖句柄与请求序号只服务内部控制，不放进 data()，避免每次赋值都触发视图层同步
			this._searchTask = null
			this._reqSeq = 0
		},
		onLoad(options) {
			const query = options || {}
			if (query.keyword) {
				try {
					this.keyword = decodeURIComponent(query.keyword)
				} catch (e) {
					this.keyword = query.keyword
				}
				this.searchText = this.keyword
			}
			// 停止输入 300ms 后才发起搜索，回车和按钮仍然立即搜
			this._searchTask = debounce(() => {
				this.applyKeyword(this.searchText.trim())
			}, 300)
			this.refreshFavorites()
			this.loadGroups()
		},
		onShow() {
			// 从详情页返回时收藏状态可能已变，回来就刷新标记
			this.refreshFavorites()

			// 首页"福建沿海专题"或类群入口：整组筛选条件
			const filter = this.searchStore.consumeFilter()
			if (filter) {
				this.applyFilter(filter)
				return
			}

			// 首页搜索走的是 switchTab，带不了 query，关键词从 search store 取；清空旧筛选保证全库命中
			const pending = this.searchStore.consume()
			if (pending) {
				this.applyFilter({ keyword: pending })
				return
			}
			if (!this.loaded) {
				this.loaded = true
				this.reload()
			}
		},
		onHide() {
			if (this._searchTask) this._searchTask.cancel()
		},
		onUnload() {
			this._reqSeq++
			if (this._searchTask) this._searchTask.cancel()
			this._searchTask = null
		},
		async onPullDownRefresh() {
			try {
				await this.reload()
			} finally {
				uni.stopPullDownRefresh()
			}
		},
		onReachBottom() {
			if (!this.hasMore || this.isLoading || this.loadingMore) return
			this.loadMoreData()
		},
		methods: {
			goToChat() {
				go(ROUTES.CHAT)
			},
			goToDetail(item) {
				if (!item || !item.id) return
				go(ROUTES.DETAIL + '?id=' + item.id)
			},
			/** 类群筛选项：后端给了就用后端的名称与数量 */
			async loadGroups() {
				try {
					const groups = await fetchSpeciesGroups()
					if (Array.isArray(groups) && groups.length) this.groups = groups
				} catch (e) {
					this.groups = FALLBACK_GROUPS
				}
			},
			/** 输入即搜：防抖 300ms */
			onSearchInput(event) {
				this.searchText = event && event.detail ? event.detail.value : this.searchText
				if (this._searchTask) this._searchTask()
			},
			/** 回车 / 点按钮：取消等待中的防抖，立即搜 */
			handleSearch() {
				if (this._searchTask) this._searchTask.cancel()
				this.applyKeyword(this.searchText.trim())
			},
			clearSearch() {
				if (this._searchTask) this._searchTask.cancel()
				this.searchText = ''
				this.applyKeyword('')
			},
			applyKeyword(keyword) {
				const next = String(keyword === undefined || keyword === null ? '' : keyword)
				// 关键词没变且当前非失败态就不重复请求，避免点两次搜索闪一下
				if (next === this.keyword && this.list.length > 0 && !this.errorMsg) return
				this.keyword = next
				this.reload()
			},
			/** 把一组筛选条件一次性写进页面状态并重载 */
			applyFilter(filter) {
				const next = filter || {}
				this.keyword = String(next.keyword || '')
				this.searchText = this.keyword
				this.activeGroup = String(next.group || '')
				this.activeLocal = next.local === true
				this.activeIucn = String(next.iucn || '').toUpperCase()
				this.activeZone = String(next.zone || '')
				this.loaded = true
				this.reload()
			},
			selectGroup(key) {
				this.activeGroup = key
				if (key) this.activeLocal = false
				this.reload()
			},
			toggleLocal() {
				this.activeLocal = !this.activeLocal
				if (this.activeLocal) this.activeGroup = ''
				this.reload()
			},
			selectZone(zone) {
				this.activeZone = this.activeZone === zone ? '' : zone
				this.reload()
			},
			selectIucn(code) {
				this.activeIucn = this.activeIucn === code ? '' : code
				this.reload()
			},
			clearExtraFilters() {
				this.activeGroup = ''
				this.activeLocal = false
				this.activeIucn = ''
				this.activeZone = ''
				this.reload()
			},
			resetFilter() {
				if (this._searchTask) this._searchTask.cancel()
				this.searchText = ''
				this.keyword = ''
				this.activeGroup = ''
				this.activeLocal = false
				this.activeIucn = ''
				this.activeZone = ''
				this.unfilteredTotal = 0
				this.reload()
			},
			/** 收藏标记：只拼一次 map，模板里 O(1) 判断 */
			refreshFavorites() {
				const user = this.userStore.userInfo
				const ids = this.userStore.isLogin && user ? listFavorites(user.id) : []
				const map = {}
				ids.forEach((id) => {
					map[String(id)] = true
				})
				this.favoriteMap = map
			},
			/** 首屏/切筛选条件重载：抢占递增 _reqSeq，不被旧请求 loading 锁死 */
			async reload() {
				const current = ++this._reqSeq
				this.page = 1
				this.list = []
				this.total = 0
				this.unfilteredTotal = 0
				this.hasMore = true
				this.errorMsg = ''
				this.loadMoreError = ''
				this.isLoading = true
				this.loadingMore = false
				try {
					const res = await fetchSpeciesList({
						page: 1,
						pageSize: this.pageSize,
						keyword: this.keyword,
						group: this.activeGroup,
						local: this.activeLocal,
						iucn: this.activeIucn,
						zone: this.activeZone
					})
					if (current !== this._reqSeq) return
					const items = Array.isArray(res && res.data)
						? res.data
						: (Array.isArray(res && res.list) ? res.list : [])
					this.list = this.decorate(items)
					this.total = Number(res && res.total) || 0
					this.unfilteredTotal = res && res.unfilteredTotal !== undefined ? res.unfilteredTotal : this.total
					this.hasMore = !!(res && res.hasMore)
					if (this.hasMore) this.page = 2
				} catch (error) {
					if (current !== this._reqSeq) return
					this.errorMsg = (error && error.message) || '物种数据加载失败，请检查网络后重试'
					this.hasMore = false
				} finally {
					if (current === this._reqSeq) this.isLoading = false
				}
			},
			/** 名称与描述预先算好高亮 HTML，不在模板里逐帧算 */
			decorate(items) {
				const keyword = this.keyword
				return (items || []).map((item) => Object.assign({}, item, {
					nameHtml: keyword ? highlight(item.name, keyword) : '',
					descHtml: keyword && item.desc ? highlight(item.desc, keyword) : ''
				}))
			},
			async loadMoreData() {
				if (this.isLoading || this.loadingMore || !this.hasMore) return
				// 每次请求领一个序号；回来时序号变了说明用户又切了筛选，这条结果直接丢弃
				const current = ++this._reqSeq
				this.loadingMore = true
				this.loadMoreError = ''
				try {
					const res = await fetchSpeciesList({
						page: this.page,
						pageSize: this.pageSize,
						keyword: this.keyword,
						group: this.activeGroup,
						local: this.activeLocal,
						iucn: this.activeIucn,
						zone: this.activeZone
					})
					if (current !== this._reqSeq) return
					const items = Array.isArray(res && res.data)
						? res.data
						: (Array.isArray(res && res.list) ? res.list : [])
					this.list = this.list.concat(this.decorate(items))
					this.total = Number(res && res.total) || this.total
					this.unfilteredTotal = res && res.unfilteredTotal !== undefined ? res.unfilteredTotal : this.total
					this.hasMore = !!(res && res.hasMore) && items.length > 0
					if (this.hasMore) this.page++
				} catch (error) {
					if (current !== this._reqSeq) return
					this.loadMoreError = (error && error.message) || '加载更多失败'
					uni.showToast({ title: this.loadMoreError, icon: 'none' })
				} finally {
					// 只有最新那次请求才允许解锁，否则旧请求会把新请求的加载态放掉
					if (current === this._reqSeq) this.loadingMore = false
				}
			},
			retryLoad() {
				this.reload()
			},
			retryLoadMore() {
				this.loadMoreError = ''
				this.loadMoreData()
			}
		}
	}
</script>

<style scoped>
	.content {
		padding: 20rpx;
		/* 手机浏览器底部工具栏遮挡兜底 */
		padding-bottom: calc(80rpx + env(safe-area-inset-bottom));
		/* 大块不透明浅灰渐变会把 App.vue 的海水纹理整片盖住，改由主题层出底色 */
		background: transparent;
		background-color: transparent;
		min-height: 100vh;
	}

	/* 吸顶筛选区：主题导航色 + 毛玻璃，滚动时内容从下方透过 */
	.filter-dock {
		position: sticky;
		top: 0;
		z-index: 20;
		margin: 0 -20rpx 6rpx;
		padding: 14rpx 20rpx 14rpx;
		background-color: var(--cxk-nav-bg, #f3f9fc);
		backdrop-filter: blur(18rpx);
		border-bottom: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.top-bar {
		display: flex;
		align-items: center;
		gap: 16rpx;
		margin-bottom: 20rpx;
	}

	.search-box {
		flex: 1;
		display: flex;
		align-items: center;
		height: 76rpx;
		padding: 0 20rpx;
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 999rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.search-icon {
		width: 30rpx;
		height: 30rpx;
		margin-right: 10rpx;
	}

	.search-input {
		flex: 1;
		height: 76rpx;
		font-size: 26rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.search-clear {
		padding: 0 10rpx;
		font-size: 24rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.chat-entry {
		display: flex;
		align-items: center;
		height: 76rpx;
		padding: 0 22rpx;
		background: linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%);
		border-radius: 999rpx;
		box-shadow: 0 8rpx 20rpx rgba(14, 140, 158, 0.24);
	}

	.chat-entry-icon {
		width: 30rpx;
		height: 30rpx;
		margin-right: 8rpx;
		/* 线性图标是深青色，放在深色按钮上需要提亮 */
		border-radius: 50%;
		background-color: rgba(255, 255, 255, 0.94);
		padding: 3rpx;
		box-sizing: border-box;
	}

	.chat-entry-text {
		font-size: 24rpx;
		font-weight: 600;
		color: #FFFFFF;
	}

	/* 筛选栏 */
	.filter-bar {
		display: flex;
		flex-direction: row;
		white-space: nowrap;
		margin-bottom: 16rpx;
	}

	.filter-bar.sub {
		margin-bottom: 2rpx;
	}

	.filter-chip {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		height: 60rpx;
		padding: 0 26rpx;
		margin-right: 16rpx;
		font-size: 24rpx;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999rpx;
	}

	.filter-chip.active {
		color: var(--cxk-chip-active-text, #ffffff);
		font-weight: 600;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
	}

	.filter-chip.local .chip-emoji {
		margin-right: 6rpx;
		font-size: 22rpx;
	}

	.filter-chip.local.active {
		background: linear-gradient(135deg, #F2695A 0%, #D92D20 100%);
	}

	.level-chip {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		height: 50rpx;
		padding: 0 22rpx;
		margin-right: 14rpx;
		font-size: 22rpx;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999rpx;
	}

	/*
	 * 等级筛选：选中态的背景色是脚本按 IUCN 等级（红/橙/绿）逐个注入的行内样式，
	 * 所以这里只能加粗、不能改文字颜色——否则「全部等级」这颗没有行内背景的胶囊
	 * 会变成白字白底，看上去像一颗空白胶囊。
	 */
	.level-chip.active {
		font-weight: 600;
	}

	/* 统计条 */
	.result-bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 14rpx 6rpx 18rpx;
	}

	.result-text {
		font-size: 24rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.reset-btn {
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
	}

	.load-more {
		padding: 28rpx 0;
		text-align: center;
		font-size: 24rpx;
		color: var(--cxk-text-muted, #647d96);
	}
	/* 生境快筛：比类群行更轻，作为"从潮间带到深海"的第一层入口 */
	.zone-bar {
		margin-bottom: 12rpx;
	}

	.zone-chip {
		display: inline-flex;
		align-items: center;
		flex-shrink: 0;
		height: 56rpx;
		padding: 0 24rpx;
		margin-right: 14rpx;
		font-size: 23rpx;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999rpx;
	}

	.zone-chip.active {
		color: var(--cxk-chip-active-text, #ffffff);
		font-weight: 600;
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
	}

	.zone-chip-emoji {
		margin-right: 6rpx;
		font-size: 22rpx;
	}

	/* 隐藏匹配提示条：暖色强调改成主题强调底，暗夜模式下不会整条泛白 */
	.hidden-match-banner {
		margin-top: 10rpx;
		padding: 14rpx 20rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		display: flex;
		align-items: center;
		flex-wrap: wrap;
	}

	.hidden-match-text {
		font-size: 23rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.hidden-match-num {
		font-size: 25rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
		margin: 0 4rpx;
	}

	.hidden-match-action {
		margin-left: auto;
		font-size: 23rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
	}

	.list-error-card {
		display: flex;
		flex-direction: column;
		align-items: center;
		margin-top: 20rpx;
		padding: 80rpx 36rpx;
		border-radius: 26rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
	}

	.list-error-icon {
		font-size: 64rpx;
		margin-bottom: 16rpx;
	}

	.list-error-title {
		font-size: 30rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 10rpx;
	}

	.list-error-desc {
		font-size: 24rpx;
		line-height: 1.6;
		color: var(--cxk-text-muted, #647d96);
		text-align: center;
		max-width: 520rpx;
	}

	.list-retry-btn {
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

</style>
