import { defineStore } from 'pinia'
import { KEYS, readJSON, writeJSON } from '@/utils/storage.js'
import { SERVER_ORIGIN } from '@/config/env.js'

/**
 * 三档字号：默认 1.00 留白舒展不拥挤，大字/关怀档平滑放大。
 * scale 会写进 CSS 变量 --cxk-font-scale，全站 font-size 都乘上它。
 */
export const FONT_SIZES = [
	{ id: 'md', label: '舒适标准', hint: '默认 · 清爽舒展', scale: 1.0 },
	{ id: 'lg', label: '舒展大字', hint: '阅读轻松', scale: 1.12 },
	{ id: 'xl', label: '关怀特大', hint: '长辈 / 投影清晰', scale: 1.26 }
]

/**
 * 三套博物排印字体方案（雅而不乱）：
 * - editorial：霞鹜文楷主标题与物种名 + 清晰无衬线正文 + Cormorant 拉丁斜体 + Outfit 几何数字
 * - classic：思源宋体典籍阅读 + Cormorant 拉丁斜体 + Outfit 几何数字
 * - modern：极简现代无衬线 + Outfit 几何数字
 */
export const FONT_STYLES = [
	{ id: 'editorial', label: '🖋️ 博物雅韵', desc: '文楷标题 · 清透正文 · 博物学名' },
	{ id: 'classic', label: '📜 典籍书卷', desc: '思源宋体 · 沉静耐读 · 纸质书感' },
	{ id: 'modern', label: '✨ 现代清透', desc: '纯净无衬线 · 极速干练' }
]

export const THEME_TEXTURES = [
	{ id: 'caustics', label: '🌊 深海流光', desc: '流光焦散光斑与波动暗纹' },
	{ id: 'pearl', label: '🐚 珍珠浅海', desc: '柔和珍珠浅调生态肌理' },
	{ id: 'abyss', label: '🌌 静谧深渊', desc: '静谧深邃海沟深渊暗夜' }
]

const DEFAULT_SETTINGS = {
	fontSize: 'md', // 默认舒适标准 (100%)，留白充足不拥挤
	fontStyle: 'editorial', // 默认博物雅韵多字体排印
	themeTexture: 'caustics', // 默认深海流光
	soundEnabled: true, // 交互轻音效默认开启，音量克制在 20%–35%
	hapticEnabled: true // 触感微震动默认开启
}

const FONT_IDS = FONT_SIZES.map((f) => f.id)
const FONT_STYLE_IDS = FONT_STYLES.map((f) => f.id)
const TEXTURE_IDS = THEME_TEXTURES.map((t) => t.id)

/** 解析中文字体 WOFF2 基地址：生产同源走 /media/fonts，App-Plus 或本地开发端口自动指向后端 */
function resolveWebFontBase() {
	// #ifdef APP-PLUS
	return String(SERVER_ORIGIN || '').replace(/\/+$/, '') + '/media/fonts'
	// #endif
	// #ifdef H5
	try {
		if (typeof location !== 'undefined' && location && location.port) {
			const port = String(location.port)
			if (port !== '3000' && port !== '3100' && SERVER_ORIGIN) {
				return String(SERVER_ORIGIN).replace(/\/+$/, '') + '/media/fonts'
			}
		}
	} catch (e) {}
	return '/media/fonts'
	// #endif
	return '/media/fonts'
}

function buildWebFontCss() {
	const base = resolveWebFontBase()
	return [
		`@font-face{font-family:'OceanWenKai';src:url('${base}/ocean-wenkai.woff2') format('woff2');font-weight:400 700;font-style:normal;font-display:swap;}`,
		`@font-face{font-family:'OceanSerif';src:url('${base}/ocean-serif.woff2') format('woff2');font-weight:400 700;font-style:normal;font-display:swap;}`
	].join('')
}

const TAB_BAR_ROUTES = [
	'pages/index/index',
	'pages/biome/biome',
	'pages/discover/discover',
	'pages/list/list',
	'pages/profile/profile'
]

const TAB_BAR_PALETTE = {
	abyss: { backgroundColor: '#071E2E', color: '#7AA5B8', selectedColor: '#38BDF8', borderStyle: 'black' },
	pearl: { backgroundColor: '#FCFBF9', color: '#7C93A0', selectedColor: '#16808F', borderStyle: 'white' },
	caustics: { backgroundColor: '#FFFFFF', color: '#9AABB3', selectedColor: '#0E8C9E', borderStyle: 'white' }
}

const NATIVE_NAV_PALETTE = {
	'pages/list/list': {
		light: { frontColor: '#000000', backgroundColor: '#F8F8F8' },
		abyss: { frontColor: '#ffffff', backgroundColor: '#071E2E' }
	},
	'pages/biome/biome': {
		light: { frontColor: '#ffffff', backgroundColor: '#071E2E' },
		abyss: { frontColor: '#ffffff', backgroundColor: '#071E2E' }
	},
	'pages/discover/discover': {
		light: { frontColor: '#ffffff', backgroundColor: '#071E2E' },
		abyss: { frontColor: '#ffffff', backgroundColor: '#071E2E' }
	},
	'pkg-species/article/article': {
		light: { frontColor: '#ffffff', backgroundColor: '#0B293B' },
		abyss: { frontColor: '#ffffff', backgroundColor: '#071E2E' }
	},
	'pkg-identify/identify/identify': {
		light: { frontColor: '#ffffff', backgroundColor: '#1A4B5C' },
		abyss: { frontColor: '#ffffff', backgroundColor: '#071E2E' }
	},
	'pkg-user/history/history': {
		light: { frontColor: '#ffffff', backgroundColor: '#1A4B5C' },
		abyss: { frontColor: '#ffffff', backgroundColor: '#071E2E' }
	}
}

/** 按当前激活路由安全同步 TabBar 与原生导航栏外观，非 TabBar/自定义导航页跳过，杜绝异步失败日志 */
function syncSystemBars(texture) {
	if (typeof uni === 'undefined') return
	try {
		const pages = typeof getCurrentPages === 'function' ? getCurrentPages() : []
		const currentPage = pages && pages.length ? pages[pages.length - 1] : null
		const route = String((currentPage && currentPage.route) || '').replace(/^\/+/, '')
		if (!route) return

		if (TAB_BAR_ROUTES.includes(route) && typeof uni.setTabBarStyle === 'function') {
			const palette = TAB_BAR_PALETTE[texture] || TAB_BAR_PALETTE.caustics
			try {
				const task = uni.setTabBarStyle({
					backgroundColor: palette.backgroundColor,
					color: palette.color,
					selectedColor: palette.selectedColor,
					borderStyle: palette.borderStyle,
					fail: () => {}
				})
				Promise.resolve(task).catch(() => {})
			} catch (e) {}
		}

		const navConf = NATIVE_NAV_PALETTE[route]
		if (navConf && typeof uni.setNavigationBarColor === 'function') {
			const target = texture === 'abyss' ? navConf.abyss : navConf.light
			try {
				const task = uni.setNavigationBarColor({
					frontColor: target.frontColor,
					backgroundColor: target.backgroundColor,
					animation: { duration: 150, timingFunc: 'easeIn' },
					fail: () => {}
				})
				Promise.resolve(task).catch(() => {})
			} catch (e) {}
		}
	} catch (e) {}
}

/** 按 id 取字号系数，认不出来的回落到默认 1.00 */
export function resolveFontScale(id) {
	const item = FONT_SIZES.find((f) => f.id === id)
	return item ? item.scale : 1.0
}

export const useSettingsStore = defineStore('settings', {
	state: () => ({
		fontSize: DEFAULT_SETTINGS.fontSize,
		fontStyle: DEFAULT_SETTINGS.fontStyle,
		themeTexture: DEFAULT_SETTINGS.themeTexture,
		soundEnabled: DEFAULT_SETTINGS.soundEnabled,
		hapticEnabled: DEFAULT_SETTINGS.hapticEnabled,
		loaded: false
	}),
	getters: {
		currentFontScale: (state) => resolveFontScale(state.fontSize),
		currentFontScaleStr() {
			return String(this.currentFontScale)
		},
		fontSizeLabel: (state) => {
			const item = FONT_SIZES.find((f) => f.id === state.fontSize)
			return item ? item.label : '舒适标准'
		},
		fontStyleLabel: (state) => {
			const item = FONT_STYLES.find((f) => f.id === state.fontStyle)
			return item ? item.label : '🖋️ 博物雅韵'
		},
		themeTextureLabel: (state) => {
			const item = THEME_TEXTURES.find((t) => t.id === state.themeTexture)
			return item ? item.label : '🌊 深海流光'
		}
	},
	actions: {
		load() {
			if (this.loaded) {
				this.applyToDom()
				return
			}
			const saved = readJSON(KEYS.UI_SETTINGS, null)
			if (saved && typeof saved === 'object') {
				if (saved.fontSize && FONT_IDS.includes(saved.fontSize)) {
					this.fontSize = saved.fontSize
				}
				if (saved.fontStyle && FONT_STYLE_IDS.includes(saved.fontStyle)) {
					this.fontStyle = saved.fontStyle
				}
				if (saved.themeTexture && TEXTURE_IDS.includes(saved.themeTexture)) {
					this.themeTexture = saved.themeTexture
				}
				if (typeof saved.soundEnabled === 'boolean') {
					this.soundEnabled = saved.soundEnabled
				}
				if (typeof saved.hapticEnabled === 'boolean') {
					this.hapticEnabled = saved.hapticEnabled
				}
			}
			this.loaded = true
			this.applyToDom()
		},
		save() {
			writeJSON(KEYS.UI_SETTINGS, {
				fontSize: this.fontSize,
				fontStyle: this.fontStyle,
				themeTexture: this.themeTexture,
				soundEnabled: this.soundEnabled,
				hapticEnabled: this.hapticEnabled
			})
		},
		setFontSize(level) {
			if (!FONT_IDS.includes(level)) return
			this.fontSize = level
			this.save()
			this.applyToDom()
		},
		setFontStyle(styleId) {
			if (!FONT_STYLE_IDS.includes(styleId)) return
			this.fontStyle = styleId
			this.save()
			this.applyToDom()
		},
		setThemeTexture(texture) {
			if (!TEXTURE_IDS.includes(texture)) return
			this.themeTexture = texture
			this.save()
			this.applyToDom()
		},
		setSoundEnabled(enabled) {
			this.soundEnabled = !!enabled
			this.save()
		},
		setHapticEnabled(enabled) {
			this.hapticEnabled = !!enabled
			this.save()
		},
		syncSystemBars(texture) {
			syncSystemBars(texture || this.themeTexture)
		},
		/**
		 * 把当前字号系数、字体风格、主题纹理与按需子集化开源字体注入 DOM，并按路由同步系统栏。
		 */
		applyToDom() {
			const scaleStr = String(this.currentFontScale)
			const fontSize = this.fontSize
			const fontStyle = this.fontStyle || 'editorial'
			const texture = this.themeTexture
			const fontCss = buildWebFontCss()

			// #ifdef H5
			if (typeof document !== 'undefined' && document.documentElement) {
				const root = document.documentElement
				root.dataset.fontSize = fontSize
				root.dataset.fontStyle = fontStyle
				root.dataset.texture = texture
				root.style.setProperty('--cxk-font-scale', scaleStr)
				if (document.body) {
					document.body.style.setProperty('--cxk-font-scale', scaleStr)
				}
				if (document.head && !document.getElementById('cxk-webfonts-css')) {
					const styleEl = document.createElement('style')
					styleEl.id = 'cxk-webfonts-css'
					styleEl.textContent = fontCss
					document.head.appendChild(styleEl)
				}
			}
			// #endif

			// #ifdef APP-PLUS
			try {
				const views = (typeof plus !== 'undefined' && plus.webview && plus.webview.all) ? plus.webview.all() : []
				const safeCss = JSON.stringify(fontCss)
				const script = `
					try {
						var root = document.documentElement;
						if (root) {
							root.dataset.fontSize = '${fontSize}';
							root.dataset.fontStyle = '${fontStyle}';
							root.dataset.texture = '${texture}';
							root.style.setProperty('--cxk-font-scale', '${scaleStr}');
						}
						if (document.body) {
							document.body.style.setProperty('--cxk-font-scale', '${scaleStr}');
						}
						if (document.head && !document.getElementById('cxk-webfonts-css')) {
							var st = document.createElement('style');
							st.id = 'cxk-webfonts-css';
							st.textContent = ${safeCss};
							document.head.appendChild(st);
						}
					} catch (err) {}
				`
				views.forEach((view) => {
					try {
						view.evalJS(script)
					} catch (e) {}
				})
			} catch (e) {}
			// #endif

			syncSystemBars(texture)
		}
	}
})
