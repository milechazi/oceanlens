const fs = require('fs')
const path = require('path')
const uniModule = require('@dcloudio/vite-plugin-uni')
const uni = uniModule.default || uniModule

/**
 * 编译期字号缩放插件：把所有样式里数值型 font-size（rpx / rem / px）
 * 包一层 calc(<val> * var(--cxk-font-scale, 1))，只精确缩放字号，
 * 绝不改变 width / padding / 100vh / 固定底栏等布局尺寸。
 *
 * 为什么选 closeBundle（产物落盘后再改写）：
 * uni-app 的 rpx → rem 换算发生在 postcss 阶段，而且部分分包 CSS 由
 * vite:css-post 在用户插件 generateBundle 之后才写入产物，因此只有等
 * 所有文件都落盘后再统一改写，才能保证 H5 与 App-Plus 双端 100% 覆盖。
 */
// 数值可能是 .625rem（压缩后省略前导 0），所以整数部分要允许为空
const DECL_RE = /(font-size\s*:\s*)(-?(?:\d+(?:\.\d+)?|\.\d+)(?:rpx|rem|px))(\s*(?:!important)?\s*(?:;|(?=\})))/gi

function scaleFontSize(code) {
	return code.replace(DECL_RE, (full, prefix, val, suffix) => {
		// 0 保持原样，避免生成无意义的 calc(0 * ...)
		if (/^-?0(?:\.0+)?(?:rpx|rem|px)?$/i.test(val)) return full
		return `${prefix}calc(${val} * var(--cxk-font-scale, 1))${suffix}`
	})
}

/** 递归找出目录下所有 .css 文件 */
function collectCss(dir, list) {
	let entries = []
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true })
	} catch (e) {
		return list
	}
	entries.forEach((entry) => {
		const full = path.join(dir, entry.name)
		if (entry.isDirectory()) {
			collectCss(full, list)
		} else if (/\.css$/i.test(entry.name)) {
			list.push(full)
		}
	})
	return list
}

function cxkFontScalePlugin() {
	let outDir = ''

	return {
		name: 'cxk-font-scale',
		enforce: 'post',
		configResolved(config) {
			outDir = (config.build && config.build.outDir) || ''
		},
		transform(code, id) {
			if (!code || id.indexOf('node_modules') >= 0) return null
			const cleanId = id.split('?')[0]
			const isStyle = /\.(css|scss|sass|less|styl|postcss)$/i.test(cleanId) || /[?&]type=style\b/i.test(id)
			if (!isStyle || code.indexOf('font-size') < 0) return null
			const next = scaleFontSize(code)
			return next === code ? null : { code: next, map: null }
		},
		closeBundle() {
			if (!outDir) return
			const absOut = path.isAbsolute(outDir) ? outDir : path.resolve(process.cwd(), outDir)
			const files = collectCss(absOut, [])
			files.forEach((file) => {
				let text = ''
				try {
					text = fs.readFileSync(file, 'utf8')
				} catch (e) {
					return
				}
				if (text.indexOf('font-size') < 0) return
				const next = scaleFontSize(text)
				if (next === text) return
				try {
					fs.writeFileSync(file, next, 'utf8')
				} catch (e) {}
			})
		}
	}
}

// H5 的插槽更新依赖编译器配套的 shared，避免从管理端依赖中解析到其他版本。
const hxShared = process.env.UNI_PLATFORM === 'h5' && process.env.UNI_HBUILDERX_PLUGINS &&
	path.join(process.env.UNI_HBUILDERX_PLUGINS, 'uniapp-cli-vite/node_modules/@vue/shared/dist/shared.esm-bundler.js')

module.exports = {
	resolve: { alias: hxShared && fs.existsSync(hxShared) ? { '@vue/shared': hxShared } : {} },
	plugins: [uni(), cxkFontScalePlugin()]
}
