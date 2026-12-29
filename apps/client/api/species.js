import { AUTH_MODE, API_BASE } from '@/config/app.js'
import { SERVER_ORIGIN } from '@/config/env.js'
import { request } from '@/utils/request.js'
import { bannerList, speciesList, getSpeciesDetail } from '@/mock/data.js'

/**
 * 物种知识库接口层。
 *
 * 一个函数两套数据源：
 *   1. AUTH_MODE === 'http' 时先请求后端 /api/species/*；
 *   2. 请求失败、超时、后端还没实现（404）或返回结构不认识时，静默回退到本地数据集。
 *
 * 本地数据集由 mock/data.js 的 25 条记录**包装**成与后端一致的契约结构，
 * 再补上 4 个任务指定但 mock 里没有的福建沿海代表物种，保证：
 *   - 在线时展示后端下发的 150 种完整知识库；
 *   - 断网、后端未升级或 WP6b 尚未合并时，页面照常可用，不白屏、不弹错。
 *
 * 页面只认这里导出的契约字段，不直接读 mock。
 */

/* ============================ 契约常量 ============================ */

import { GROUP_DEFS, GROUP_NAME, IUCN_LABEL, LEGACY_META, LEGACY_LOCAL_IDS, LOCAL_ONLY } from '@/mock/species-fallback.js'
import { LOCAL_ARTICLES } from '@/mock/articles-fallback.js'
import { BIOME_PROFILES, BIOME_BY_KEY, BIOME_ARTICLE_TAGS } from '@/mock/biomes-fallback.js'

/* ============================ 工具函数 ============================ */

/** 图片地址归一：后端下发的 /media/... 要补服务端来源，空值按 id 回退本地图 */
export function resolveMediaUrl(url, fallbackId) {
	const id = Number(fallbackId) || 0
	const fallback = '/static/species/placeholder-1.png'
	if (!url) return fallback

	let text = String(url)
	if (/^\d+-\d+(-thumb)?\.(jpg|jpeg|png|webp)$/i.test(text)) text = '/media/' + text
	if (text.indexOf('/media/') !== 0) return text

	// App 端 API_BASE 是绝对地址，媒体同样直连服务器
	if (/^https?:\/\//i.test(API_BASE)) return SERVER_ORIGIN + text

	// H5：同源托管在 3000 / 3100 时直接可用；开发端口（如 5180）要补服务器来源
	if (typeof location !== 'undefined' && location && location.port) {
		const port = String(location.port)
		if (port !== '3000' && port !== '3100') return SERVER_ORIGIN + text
	}
	return text
}

/**
 * 模型资源地址归一：/model-assets/... 由服务端只读托管，解析规则与媒体一致。
 * 成对出现的原因是真机 App 没有同源概念，相对路径在 App 里会直接取不到（下载按钮也会失败）。
 */
export function resolveModelAssetUrl(url) {
	if (!url) return ''
	const text = String(url)
	if (text.indexOf('/model-assets/') !== 0) return text

	// App 端 API_BASE 是绝对地址，模型资源同样直连服务器
	if (/^https?:\/\//i.test(API_BASE)) return SERVER_ORIGIN + text

	// H5：同源托管在 3000 / 3100 时用相对路径，开发端口补服务器来源
	if (typeof location !== 'undefined' && location && location.port) {
		const port = String(location.port)
		if (port !== '3000' && port !== '3100') return SERVER_ORIGIN + text
	}
	return text
}

/**
 * 独立三维查看器页地址：/model-assets/viewer/viewer.html?model=...&preview=...&meta=...
 *
 * 三件套地址由调用方传进来（normalizeModel3d 已经按本端口径归一过），查看器页本身再沿用同一套来源规则：
 * App 用 SERVER_ORIGIN 绝对地址，H5 同源时留相对路径。这样任何一端都不必写死 IP 或域名。
 */
export function buildModelViewerUrl(model3d, speciesName) {
	if (!model3d || !model3d.modelUrl) return ''
	const base = resolveModelAssetUrl('/model-assets/viewer/viewer.html')
	const parts = ['model=' + encodeURIComponent(model3d.modelUrl)]
	if (model3d.previewUrl) parts.push('preview=' + encodeURIComponent(model3d.previewUrl))
	if (model3d.metadataUrl) parts.push('meta=' + encodeURIComponent(model3d.metadataUrl))
	const name = speciesName || model3d.speciesName || ''
	if (name) parts.push('name=' + encodeURIComponent(name))
	return base + '?' + parts.join('&')
}

/**
 * 类群通用视频黑名单。
 *
 * 素材库里的 /media/videos/<group>.mp4 是"按类群拍的通用短片"（cetacean.mp4 就是海豚在游），
 * 它是群系页可用的环境影像，但绝不能当成某个物种的专属视频——否则会出现
 * 「蓝鲸详情页放海豚视频」这种挂羊头卖狗肉的问题（真机反馈 6.jpg）。
 */
const GROUP_VIDEO_NAMES = [
	'cetacean.mp4',
	'pinniped.mp4',
	'shark_ray.mp4',
	'fish.mp4',
	'reptile.mp4',
	'seabird.mp4',
	'cephalopod.mp4',
	'mollusc.mp4',
	'crustacean.mp4',
	'cnidarian.mp4',
	'echinoderm.mp4',
	'other.mp4',
	'ocean-default.mp4'
]

/** 取路径末端的文件名（去掉 query），用于判断是不是类群通用片 */
function videoFileName(rawUrl) {
	const text = String(rawUrl || '').split('?')[0].split('#')[0]
	const index = text.lastIndexOf('/')
	return index >= 0 ? text.slice(index + 1) : text
}

function isGroupVideo(rawUrl) {
	const name = videoFileName(rawUrl).toLowerCase()
	return GROUP_VIDEO_NAMES.indexOf(name) >= 0
}

/**
 * 物种专属视频解析。
 *
 * 只有真的存在「某个物种自己的短片」时才返回可播地址：
 *   - 没有 rawUrl → 返回 ''（**不再拼 /media/videos/<group>.mp4 兜底**）；
 *   - rawUrl 指向类群通用片 → 返回 ''（脏缓存里带进来的也要挡掉）；
 *   - 其余情况按 resolveMediaUrl 的规则补齐服务端来源。
 */
export function resolveSpeciesVideoUrl(rawUrl, id) {
	if (!rawUrl) return ''
	if (isGroupVideo(rawUrl)) return ''
	const text = String(rawUrl)
	if (/^https?:\/\//i.test(text)) return text
	if (text.indexOf('/media/') === 0) return resolveMediaUrl(text, id)
	// 形如 '2.mp4' 的裸文件名：物种视频也放 /media/videos 下
	if (/^[A-Za-z0-9._-]+\.(mp4|m4v|webm|mov)$/i.test(text)) return resolveMediaUrl('/media/videos/' + text, id)
	return text
}

/**
 * 群系影像解析。
 *
 * 群系专题页允许（也应该）用类群通用短片当环境影像，所以这里保留
 * 「没有就按 videoGroup 拼 /media/videos/<group>.mp4」的兜底逻辑。
 */
export function resolveBiomeVideoUrl(rawUrl, videoGroup, id) {
	const key = String(videoGroup || '').trim() || 'ocean-default'
	const fallback = '/media/videos/' + key + '.mp4'
	const source = rawUrl && !isGroupVideo(rawUrl) ? String(rawUrl) : fallback
	// 后端可能只给裸文件名（如 biome-intertidal.mp4）：补上视频目录再走媒体解析
	const normalized = /^[A-Za-z0-9._-]+\.(mp4|m4v|webm|mov)$/i.test(source) && source.indexOf('/') < 0
		? '/media/videos/' + source
		: source
	return resolveMediaUrl(normalized, id)
}

/**
 * 兼容旧签名的导出：`resolveVideoUrl(rawUrl, group, id)`。
 * 历史上物种与群系共用它，正是"物种挂类群视频"的根源；
 * 现在统一转给群系口径，**物种侧请改用 resolveSpeciesVideoUrl**。
 */
export function resolveVideoUrl(rawUrl, group, id) {
	return resolveBiomeVideoUrl(rawUrl, group, id)
}

/**
 * 图片去重用的 key：优先取文件名，取不到就退回整条 URL。
 * 后端可能用 /media/1-1.jpg、/media/1-3.jpg 指向同一张图，
 * 这里按文件名归一，避免缩略条里出现两张一模一样的图。
 */
function imageKeyOf(url) {
	const text = String(url || '').trim()
	if (!text) return ''
	const clean = text.split('?')[0].split('#')[0]
	const index = clean.lastIndexOf('/')
	return (index >= 0 ? clean.slice(index + 1) : clean).toLowerCase()
}

/** '无危 LC' / '国家二级保护' → { code, label } */
function parseIucn(raw) {
	const text = String(raw || '')
	const hit = text.match(/\b(EX|EW|CR|EN|VU|NT|LC|DD|NE)\b/i)
	if (hit) {
		const code = hit[1].toUpperCase()
		return { code: code, label: IUCN_LABEL[code] || code }
	}
	return { code: 'NE', label: IUCN_LABEL.NE }
}

function groupNameOf(key) {
	return GROUP_NAME[key] || '其他'
}

function toArray(value) {
	return Array.isArray(value) ? value : []
}

/** 后端列表可能叫 data / list / items，统一成数组 */
function pickList(payload) {
	if (Array.isArray(payload)) return payload
	if (!payload) return []
	return toArray(payload.data || payload.list || payload.items || payload.records)
}

/**
 * 后端单条 → 页面契约。
 * 兼容 WP6b 的目标结构，也兼容还没升级时缺字段的旧结构（例如只有 name/category）。
 */
/* ============================ 四生境与野外安全 ============================ */

/**
 * 四生境分区：把 150 种从"海里"扩到"从潮间带到深海"的完整视野。
 * 后端（WP8a）如果下发 habitatZone 就直接用；没下发时前端按名称关键词 + 类群推导，
 * 保证任何时候卡片上都有生境标签，不出现空白。
 */
export const HABITAT_ZONES = [
	{ key: 'intertidal', name: '潮间带与滩涂', sub: '藤壶 · 寄居蟹 · 贝蟹 · 红树林', badge: '赶海常见' },
	{ key: 'coastal_air', name: '滨海湿地与海空', sub: '白鹭 · 黑脸琵鹭 · 海鸥 · 海兽', badge: '观鸟湿地' },
	{ key: 'reef_shallow', name: '珊瑚礁与浅海', sub: '珊瑚 · 海葵 · 小丑鱼 · 海龟', badge: '浅海潜游' },
	{ key: 'pelagic_deep', name: '远洋与深海', sub: '蓝鲸 · 虎鲸 · 鲨鳐 · 大王乌贼', badge: '深海巨兽' }
]

const ZONE_BY_KEY = HABITAT_ZONES.reduce((map, item) => {
	map[item.key] = item
	return map
}, {})

/** 名称关键词 → 生境，命中优先级高于类群兜底 */
const ZONE_KEYWORDS = [
	{
		zone: 'intertidal',
		words: ['藤壶', '寄居蟹', '牡蛎', '蛤', '蛏', '蚶', '贻贝', '扇贝', '螺', '蟹', '鲎', '文昌鱼', '海鞘', '石莼', '紫菜', '海带', '秋茄', '弹涂鱼', '沙蚕', '沙蟹', '招潮']
	},
	{
		zone: 'coastal_air',
		words: ['白鹭', '琵鹭', '鸥', '燕鸥', '鲣鸟', '海雀', '鹈鹕', '军舰鸟', '鸻', '鹬', '鹭', '海豹', '海狮', '海象', '海獭', '中华白海豚', '江豚']
	},
	{
		zone: 'reef_shallow',
		words: ['珊瑚', '海葵', '小丑鱼', '蝴蝶鱼', '海马', '海龟', '海星', '海胆', '海参', '章鱼', '乌贼', '砗磲', '龙虾', '石斑鱼', '雀鲷', '海兔', '海蛞蝓', '海蛇尾']
	},
	{
		zone: 'pelagic_deep',
		words: ['鲸', '海豚', '鲨', '鳐', '鲼', '金枪鱼', '旗鱼', '剑鱼', '大王乌贼', '水母', '翻车鱼', '带鱼', '鲭', '鲣']
	}
]

/** 类群兜底：关键词都没命中时按大类放进最贴近的生境 */
const ZONE_BY_GROUP = {
	cetacean: 'pelagic_deep',
	pinniped: 'coastal_air',
	seabird: 'coastal_air',
	shark_ray: 'pelagic_deep',
	fish: 'pelagic_deep',
	reptile: 'reef_shallow',
	cnidarian: 'reef_shallow',
	echinoderm: 'reef_shallow',
	cephalopod: 'reef_shallow',
	crustacean: 'intertidal',
	mollusc: 'intertidal',
	other: 'intertidal'
}

/** 按名称与类群推导生境，返回 HABITAT_ZONES 里的完整条目 */
export function deriveHabitatZone(name, group) {
	const text = String(name || '')
	for (const rule of ZONE_KEYWORDS) {
		if (rule.words.some((word) => text.indexOf(word) >= 0)) return ZONE_BY_KEY[rule.zone]
	}
	return ZONE_BY_KEY[ZONE_BY_GROUP[group] || 'intertidal']
}

/** 按 key 取生境定义，页面与接口共用 */
export function getHabitatZone(key) {
	return ZONE_BY_KEY[String(key || '')] || null
}

/**
 * 野外观察与接触安全提示。
 * 分三档：剧毒/高危严禁触碰、可能夹刺需留意、性情温和仍建议远观。
 */
const SAFETY_LEVELS = {
	danger: {
		level: 'danger',
		label: '高危 · 严禁触碰',
		color: '#D92D20',
		bg: '#FEF3F2',
		tip: '含剧毒刺细胞或毒素，赶海、潜水时请保持距离，不要徒手触碰、不要捡拾活体；若不慎受伤请立即用海水冲洗并尽快就医。'
	},
	caution: {
		level: 'caution',
		label: '留意 · 避免夹刺',
		color: '#B54708',
		bg: '#FFFAEB',
		tip: '可能夹伤、刺伤或蜇伤。翻石、抓取时戴厚手套并穿包脚鞋，不要把手伸进石缝与洞穴，离开时把石头放回原处。'
	},
	safe: {
		level: 'safe',
		label: '温和 · 远观为宜',
		color: '#027A48',
		bg: '#ECFDF3',
		tip: '性情温和，但仍应保持距离观察：不追逐、不投喂、不带走活体，随手带走垃圾与废弃渔网。'
	}
}

const DANGER_WORDS = ['箱水母', '僧帽水母', '芋螺', '河豚', '河鲀', '石头鱼', '毒鲉', '蓝环章鱼', '蓑鲉', '火珊瑚', '海蛇']
const CAUTION_WORDS = ['水母', '海蜇', '蟹', '龙虾', '虾蛄', '海胆', '魟', '鲼', '鲎', '海葵', '章鱼', '乌贼', '鲨', '鳐', '海鳝', '藤壶', '牡蛎', '贻贝']

/** 按名称推导安全等级；后端下发 safety 时以服务端为准 */
export function deriveSafety(name) {
	const text = String(name || '')
	if (DANGER_WORDS.some((word) => text.indexOf(word) >= 0)) return Object.assign({}, SAFETY_LEVELS.danger)
	if (CAUTION_WORDS.some((word) => text.indexOf(word) >= 0)) return Object.assign({}, SAFETY_LEVELS.caution)
	return Object.assign({}, SAFETY_LEVELS.safe)
}

/**
 * 三维模型登记表：目前只有中华白海豚（服务端 speciesId=3）有真实样片，
 * 三个地址对应服务端 /model-assets/ 只读托管，登记值与 metadata.json 一致。
 *
 * 带上 speciesName 是必要的：离线兜底数据集的 id 顺序与后端不同
 * （本地 mock 的 id=3 是大白鲨），不校验名称就会出现"鲨鱼页挂海豚模型"。
 */
const MODEL3D_REGISTRY = {
	3: {
		speciesName: '中华白海豚',
		version: 'v1',
		status: 'draft',
		modelUrl: '/model-assets/species/3/v1/model.glb',
		previewUrl: '/model-assets/species/3/v1/preview.png',
		metadataUrl: '/model-assets/species/3/v1/metadata.json',
		fileSize: 225048,
		sha256: '46AEE9B1B1532343F9FB41C1CA511719692DE757C15EB3EF82F714FC6F86A3C5',
		sourceNote: 'Blender 5.1.2 课程级写实展示样片',
		licenseNote: '原创课程演示模型，源工程由项目组内部保管'
	}
}

/** 按 id + 物种名登记匹配；名称对不上就返回 null，宁可不展示也不张冠李戴 */
function model3dFallback(id, name) {
	const entry = MODEL3D_REGISTRY[Number(id)]
	if (!entry) return null
	if (entry.speciesName && String(name || '').trim() !== entry.speciesName) return null

	const model3d = Object.assign({}, entry)
	delete model3d.speciesName
	return model3d
}

/** 模型三段地址都归一成真机可取到的地址；后端下发的相对路径同样处理 */
function normalizeModel3d(raw, fallbackId, name) {
	const source = raw || model3dFallback(fallbackId, name)
	if (!source) return null

	const result = Object.assign({}, source)
	for (const key of ['modelUrl', 'previewUrl', 'metadataUrl']) {
		if (source[key]) result[key] = resolveModelAssetUrl(source[key])
	}
	return result
}

function normalizeSpecies(raw, fallbackId) {
	if (!raw || typeof raw !== 'object') return null
	const id = raw.id !== undefined ? raw.id : fallbackId
	const meta = LEGACY_META[id] || {}
	const group = raw.group || raw.groupKey || meta.group || ''
	const latinName = raw.latinName || raw.latin || meta.latinName || ''
	const enName = raw.enName || raw.englishName || meta.enName || ''

	const iucnSource = raw.iucn
	const iucn = iucnSource && iucnSource.code
		? { code: String(iucnSource.code).toUpperCase(), label: iucnSource.label || IUCN_LABEL[String(iucnSource.code).toUpperCase()] || '' }
		: parseIucn(raw.iucnCode || raw.protectionLevel)

	const images = toArray(raw.images)
	const rawMediaImages = images.map((item, index) => {
		if (typeof item === 'string') {
			return {
				thumb: resolveMediaUrl(item, id),
				large: resolveMediaUrl(item, id),
				author: raw.imageAuthor || '课程演示素材',
				license: raw.imageLicense || '仅用于课程演示',
				licenseUrl: '',
				sourceUrl: ''
			}
		}
		const thumb = resolveMediaUrl(item.thumbUrl || item.thumb || item.largeUrl || item.large || item.url, id)
		return {
			thumb: thumb,
			large: resolveMediaUrl(item.largeUrl || item.large || item.thumbUrl || item.thumb || item.url, id),
			author: item.author || item.creator || '未标注',
			license: item.license || '未标注',
			licenseUrl: item.licenseUrl || '',
			sourceUrl: item.sourceUrl || item.descriptionUrl || ''
		}
	})

	// 同一张图可能以不同 URL（如 1-1 与 1-3 指向同一源）重复下发：按文件名去重
	const seenMedia = {}
	const mediaImages = rawMediaImages.filter((item) => {
		const key = imageKeyOf(item.large || item.thumb)
		if (!key) return true
		if (seenMedia[key]) return false
		seenMedia[key] = true
		return true
	})

	const legacyImages = mediaImages.length
		? mediaImages.map((item) => item.large)
		: [resolveMediaUrl(raw.image, id), '/static/species/placeholder-1.png']

	const speciesVideoUrl = resolveSpeciesVideoUrl(raw.videoUrl || raw.video, id)

	return Object.assign({}, raw, {
		id: id,
		name: raw.name || '',
		aliases: toArray(raw.aliases),
		latinName: latinName,
		enName: enName,
		group: group,
		groupName: raw.groupName || groupNameOf(group),
		local: raw.local === true,
		taxonomy: raw.taxonomy || { phylum: '', class: '', order: '', family: '', gbifKey: 0 },
		iucn: iucn,
		stats: raw.stats || {},
		summary: raw.summary || raw.desc || '',
		intro: raw.intro || '',
		morphology: raw.morphology || '',
		habits: toArray(raw.habits),
		conservation: raw.conservation || '',
		funFacts: toArray(raw.funFacts),
		identifyTips: toArray(raw.identifyTips),
		similar: toArray(raw.similarSpecies || raw.similar).map((s) => (s && typeof s === 'object' ? Object.assign({}, s, { thumb: resolveMediaUrl(s.thumb || s.image, s.id), image: resolveMediaUrl(s.image || s.thumb, s.id) }) : s)),
		image: resolveMediaUrl(raw.image || raw.thumb || (mediaImages[0] && mediaImages[0].thumb), id),
		thumb: resolveMediaUrl(raw.thumb || raw.image || (mediaImages[0] && mediaImages[0].thumb), id),
		bigImage: resolveMediaUrl(raw.bigImage || raw.heroImage || raw.image || (mediaImages[0] && mediaImages[0].large), id),
		videoUrl: speciesVideoUrl,
		// 真实时长与开源实拍署名：后端有就原样透传，没有则按有无视频给一个合理默认
		videoDuration: String(raw.videoDuration || raw.durationText || raw.duration || (speciesVideoUrl ? '00:15' : '')),
		videoAuthor: String(raw.videoAuthor || ''),
		videoLicense: String(raw.videoLicense || ''),
		images: mediaImages.length ? legacyImages : toArray(raw.images),
		mediaImages: mediaImages,
		sources: toArray(raw.sources),
		descriptionNodes: raw.descriptionNodes || null,
		legacyStats: raw.legacyStats || null,
		// 生境与安全：服务端下发就用服务端的，没下发按名称/类群推导
		habitatZone: raw.habitatZone || deriveHabitatZone(raw.name, group),
		safety: raw.safety || deriveSafety(raw.name),
		model3d: normalizeModel3d(raw.model3d, id, raw.name)
	})
}

/* ============================ 本地数据集 ============================ */

/** mock 的 stats 是中文键，映射到契约字段 */
function mapLegacyStats(stats) {
	const source = stats || {}
	return {
		length: source['体长'] || '',
		weight: source['体重'] || '',
		lifespan: source['寿命'] || '',
		depth: source['深度'] || source['栖息深度'] || '',
		distribution: source['分布'] || '',
		habitat: source['栖息环境'] || source['栖息地'] || '',
		diet: source['食性'] || ''
	}
}

/** 从 rich-text 节点里还原纯文本 */
function nodesToText(nodes) {
	if (!nodes) return ''
	if (typeof nodes === 'string') return nodes.replace(/<[^>]+>/g, '')
	if (!Array.isArray(nodes)) return ''
	return nodes
		.map((node) => {
			if (!node) return ''
			if (typeof node === 'string') return node
			if (node.type === 'text') return node.text || ''
			if (node.children) return nodesToText(node.children)
			return ''
		})
		.join('')
		.replace(/\s+/g, ' ')
		.trim()
}

/**
 * mock 的详情正文是一串「小标题 + 段落」节点，这里按小标题拆成结构化字段。
 * 拆开之后详情页的「物种介绍 / 形态特征 / 生活习性 / 保护现状」各就各位，
 * 不会出现同一段文字既在介绍里又在形态里重复一遍。
 */
function splitDescriptionNodes(nodes) {
	const result = { intro: '', morphology: '', habits: '', conservation: '', sections: [] }
	if (!Array.isArray(nodes)) return result

	let current = ''
	let buffer = []
	const flush = () => {
		const text = nodesToText(buffer).replace(/\s+/g, ' ').trim()
		if (text) {
			result.sections.push({ title: current, text: text })
			if (/简介|介绍/.test(current)) result.intro = text
			else if (/形态/.test(current)) result.morphology = text
			else if (/习性|行为/.test(current)) result.habits = text
			else if (/保护/.test(current)) result.conservation = text
		}
		buffer = []
	}

	nodes.forEach((node) => {
		const isHeading = node && (node.name === 'h3' || node.name === 'h4')
		if (isHeading) {
			flush()
			current = nodesToText([node]).trim()
			return
		}
		buffer.push(node)
	})
	flush()
	return result
}

/** 专题物种（中华白海豚 / 大黄鱼 / 中国鲎 / 文昌鱼）直接按契约结构返回 */
function buildLocalOnlyDetail(item) {
	const mediaImages = [{
		thumb: item.image,
		large: item.image,
		author: '课程演示素材',
		license: '仅用于课程演示',
		licenseUrl: '',
		sourceUrl: ''
	}]
	return {
		id: item.id,
		name: item.name,
		aliases: [],
		latinName: item.latinName || '',
		enName: item.enName || '',
		group: item.group || 'other',
		groupName: groupNameOf(item.group),
		local: true,
		taxonomy: { phylum: '', class: '', order: '', family: '', gbifKey: 0 },
		iucn: item.iucn || parseIucn(''),
		stats: Object.assign({ length: '', weight: '', lifespan: '', depth: '', distribution: '', habitat: '', diet: '' }, item.stats || {}),
		summary: item.desc || '',
		intro: item.desc || '',
		morphology: (item.stats && item.stats.length ? '成体规格：' + item.stats.length + '。' : '') + (item.desc || ''),
		habits: toArray(item.habits),
		conservation: '',
		funFacts: toArray(item.funFacts),
		identifyTips: toArray(item.identifyTips),
		similar: [],
		image: item.image,
		thumb: item.image,
		bigImage: item.image,
		images: [item.image],
		mediaImages: mediaImages,
		sources: toArray(item.sources),
		descriptionNodes: null,
		legacyStats: null,
		isHot: false,
		// 离线兜底也保持字段齐全：有登记才给模型，没有就是 null（详情页据此显示"暂未提供"）
		model3d: normalizeModel3d(null, item.id, item.name),
		updatedAt: ''
	}
}

/** 把 mock 的 25 条包成契约结构（详情级） */
function buildLocalDetail(id) {
	const only = LOCAL_ONLY.find((item) => Number(item.id) === Number(id))
	if (only) return buildLocalOnlyDetail(only)

	const raw = getSpeciesDetail(id)
	const meta = LEGACY_META[raw.id] || {}
	const profile = raw.stats || {}
	const sections = splitDescriptionNodes(raw.descriptionNodes)
	const stats = mapLegacyStats(profile)
	const habits = toArray(raw.habits)

	// mock 没单独给食性字段时，从 habits 的"食性"一项里取
	if (!stats.diet && habits.length) {
		const pair = habits.find((item) => Array.isArray(item) && item[0] === '食性')
		if (pair) stats.diet = pair[1]
	}

	const iucn = parseIucn(profile['保护等级'])
	const mediaImages = toArray(raw.images).map((url) => ({
		thumb: url,
		large: url,
		author: '课程演示素材',
		license: '仅用于课程演示',
		licenseUrl: '',
		sourceUrl: ''
	}))

	return {
		id: raw.id,
		name: raw.name,
		aliases: [],
		latinName: meta.latinName || '',
		enName: meta.enName || '',
		group: meta.group || '',
		groupName: groupNameOf(meta.group),
		local: LEGACY_LOCAL_IDS.indexOf(raw.id) >= 0,
		taxonomy: { phylum: '', class: raw.category || '', order: '', family: '', gbifKey: 0 },
		iucn: iucn,
		stats: stats,
		summary: raw.desc || '',
		intro: sections.intro || raw.desc || '',
		morphology: sections.morphology || '',
		habits: splitHabits(sections.habits) || habits,
		conservation: sections.conservation || '',
		funFacts: [],
		identifyTips: [],
		similar: [],
		image: raw.image,
		thumb: raw.image,
		bigImage: raw.bigImage,
		images: toArray(raw.images),
		mediaImages: mediaImages,
		sources: [],
		descriptionNodes: raw.descriptionNodes || null,
		legacyStats: profile,
		isHot: raw.isHot === true,
		// 离线兜底也保持字段齐全：有登记才给模型，没有就是 null（详情页据此显示"暂未提供"）
		model3d: normalizeModel3d(null, raw.id, raw.name),
		updatedAt: ''
	}
}

/**
 * mock 的「生活习性」是一整段连写（食性：…活动：…社会性：…），
 * 按这几个标签拆成多行，详情页读起来才像词条而不是一段流水账。
 */
function splitHabits(text) {
	const raw = String(text || '').trim()
	if (!raw) return null
	const labels = ['食性', '活动', '社会性', '繁殖', '分布', '习性']
	const pattern = new RegExp('(' + labels.join('|') + ')：', 'g')
	const parts = []
	let lastIndex = 0
	let match
	let lastLabel = ''
	while ((match = pattern.exec(raw)) !== null) {
		if (lastLabel) {
			parts.push([lastLabel, raw.slice(lastIndex, match.index).trim()])
		} else if (match.index > 0) {
			// 第一个标签之前的引导句，单独留一行
			const lead = raw.slice(0, match.index).trim()
			if (lead) parts.push(['概述', lead])
		}
		lastLabel = match[1]
		lastIndex = match.index + match[0].length
	}
	if (lastLabel) parts.push([lastLabel, raw.slice(lastIndex).trim()])
	return parts.filter((item) => item[1]).length ? parts.filter((item) => item[1]) : null
}

/** 卡片级精简结构，列表页不用拉详情 */
function toCard(detail) {
	return {
		id: detail.id,
		name: detail.name,
		latinName: detail.latinName,
		enName: detail.enName,
		group: detail.group,
		groupName: detail.groupName,
		local: detail.local,
		iucn: detail.iucn,
		summary: detail.summary,
		desc: detail.summary,
		image: detail.image,
		thumb: detail.thumb,
		isHot: detail.isHot === true,
		habitatZone: detail.habitatZone || deriveHabitatZone(detail.name, detail.group),
		safety: detail.safety || deriveSafety(detail.name)
	}
}

/** 同组相似物种：详情页没有后端 similar 时用来兜底 */
function localSimilar(detail, limit = 3) {
	return getLocalCards()
		.filter((item) => item.id !== detail.id && item.group && item.group === detail.group)
		.slice(0, limit)
		.map((item) => ({ id: item.id, name: item.name, latinName: item.latinName, thumb: item.thumb, iucn: item.iucn }))
}

/**
 * 离线兜底卡片（惰性单例）。
 *
 * 以前这里是顶层常量，模块一被 import 就要把 25 个物种的富文本详情全部构建一遍——
 * 哪怕这次访问走的是在线接口、一次都用不到。改成第一次真正需要兜底时才计算，
 * 之后复用同一份结果，首屏解析阶段就不用为离线数据买单。
 */
let localCardsCache = null

function getLocalCards() {
	if (localCardsCache) return localCardsCache
	localCardsCache = speciesList.map((item) => toCard(buildLocalDetail(item.id))).concat(
		LOCAL_ONLY.map((item) => toCard(normalizeSpecies(item, item.id)))
	)
	return localCardsCache
}

function localHome() {
	const localCards = getLocalCards().filter((item) => item.local)
	// "每日一物种"按日期取模，同一天进来看到的是同一个，跨天会换
	const dayIndex = Math.floor(Date.now() / 86400000) % getLocalCards().length
	return {
		banners: bannerList.slice(),
		dailySpecies: getLocalCards()[dayIndex] ? buildLocalDetail(getLocalCards()[dayIndex].id) : null,
		hotSpecies: getLocalCards().filter((item) => item.isHot).slice(0, 6),
		localSpecies: localCards.slice(0, 4),
		totalSpecies: getLocalCards().length,
		localTotal: localCards.length
	}
}

function localGroups() {
	const counts = {}
	getLocalCards().forEach((item) => {
		if (item.group) counts[item.group] = (counts[item.group] || 0) + 1
	})
	return GROUP_DEFS.map((item) => Object.assign({}, item, { count: counts[item.key] || 0 }))
}

function localList(options) {
	const opts = options || {}
	const page = Math.max(1, Number(opts.page) || 1)
	const pageSize = Math.max(1, Number(opts.pageSize) || 10)
	const keyword = String(opts.keyword || '').trim()
	const group = String(opts.group || '').trim()
	const iucn = String(opts.iucn || '').trim().toUpperCase()
	const local = opts.local === true
	const zone = String(opts.zone || '').trim()

	const filtered = getLocalCards().filter((item) => {
		if (local && !item.local) return false
		if (group && item.group !== group) return false
		if (iucn && (!item.iucn || item.iucn.code !== iucn)) return false
		if (zone && (!item.habitatZone || item.habitatZone.key !== zone)) return false
		if (keyword) {
			const haystack = [item.name, item.latinName, item.groupName, item.summary].join(' ')
			if (haystack.indexOf(keyword) < 0) return false
		}
		return true
	})

	const start = (page - 1) * pageSize
	const data = filtered.slice(start, start + pageSize)
	return {
		data: data,
		total: filtered.length,
		page: page,
		pageSize: pageSize,
		hasMore: start + data.length < filtered.length
	}
}

function localPickByIds(ids) {
	return toArray(ids)
		.map((id) => getLocalCards().find((item) => String(item.id) === String(id)))
		.filter(Boolean)
}

/* ============================ 远端请求 ============================ */

const useHttp = () => AUTH_MODE === 'http'

/**
 * 后端物种接口是否已经上线。
 *
 * WP6b（server/routes/species.js 与 /api/species/* 五个接口）还没合进 master，
 * 现在请求只会拿到 404/502，浏览器控制台会记一条 "Failed to load resource"，
 * 而页面拿到的仍然是本地数据。所以这一阶段先不发起请求：
 *   - WP6b 合并后，把下面这个常量改成 true 即可切到在线数据；
 *   - 代码路径（契约字段、分页、筛选、详情、兜底）已经全部写好，不需要再改。
 */
const SPECIES_API_READY = true

/** 运行期熔断：一次失败后本次会话不再重试，避免每翻一页都报一次网络错误 */
let remoteDisabled = false

/**
 * GET /species/... ；任何异常都返回 null，由调用方回退本地数据。
 * 物种数据不涉及登录态，可以匿名取，避免未登录时被 401 打断。
 */
async function getRemote(path, data) {
	if (!SPECIES_API_READY || remoteDisabled) return null
	if (!useHttp()) return null
	try {
		const payload = await request({ url: path, method: 'GET', data: data, auth: false, timeout: 8000 })
		return payload === undefined ? null : payload
	} catch (error) {
		// 404 / 5xx / 断网都说明后端这一刻用不了，本次会话直接走本地数据
		remoteDisabled = true
		return null
	}
}

/* ============================ 对外接口 ============================ */

/** 首页聚合数据：轮播 + 每日一物种 + 热门 + 福建沿海 + 总数 */
async function fetchHomeDataRaw() {
	const remote = await getRemote('/species/home')
	if (remote && (remote.dailySpecies || remote.hotSpecies || remote.localSpecies || remote.banners)) {
		const fallback = localHome()
		return {
			banners: toArray(remote.banners).length ? toArray(remote.banners) : fallback.banners,
			dailySpecies: normalizeSpecies(remote.dailySpecies, remote.dailySpecies && remote.dailySpecies.id),
			hotSpecies: pickList(remote.hotSpecies).map((item) => normalizeSpecies(item, item.id)).filter(Boolean),
			localSpecies: pickList(remote.localSpecies).map((item) => normalizeSpecies(item, item.id)).filter(Boolean),
			totalSpecies: Number(remote.totalSpecies) || getLocalCards().length,
			localTotal: Number(remote.localTotal) || getLocalCards().filter((item) => item.local).length
		}
	}
	return localHome()
}

/** 兼容 WP2 的旧调用点 */
export async function fetchBanners() {
	const home = await fetchHomeData()
	return home.banners
}

/** 兼容 WP2 的旧调用点 */
export async function fetchHotSpecies(limit = 6) {
	const home = await fetchHomeData()
	const list = home.hotSpecies.length ? home.hotSpecies : getLocalCards().filter((item) => item.isHot)
	return list.slice(0, limit)
}

/** 一次拉全量物种池，供后端不支持的筛选（生境）在本地兜底；同一会话只拉一次 */
let zonePoolPromise = null

async function fetchZonePool() {
	if (zonePoolPromise) return zonePoolPromise
	zonePoolPromise = (async () => {
		const all = []
		// 后端单页上限 50，最多翻 4 页拿满 150 条
		for (let page = 1; page <= 4; page++) {
			const remote = await getRemote('/species', { page: page, pageSize: 50 })
			const list = pickList(remote)
			if (!list.length) break
			list.forEach((item) => {
				const normalized = normalizeSpecies(item, item.id)
				if (normalized) all.push(normalized)
			})
			if (list.length < 50) break
		}
		return all
	})().catch(() => [])
	return zonePoolPromise
}

/** 与后端同口径的本地筛选：关键词 / 类群 / 福建沿海 / 保护等级 */
function matchLocalFilters(item, opts) {
	const keyword = String(opts.keyword || '').trim()
	const group = String(opts.group || '').trim()
	const iucn = String(opts.iucn || '').trim().toUpperCase()
	if (opts.local === true && item.local !== true) return false
	if (group && item.group !== group) return false
	if (iucn && (!item.iucn || item.iucn.code !== iucn)) return false
	if (keyword) {
		const haystack = [item.name, item.latinName, item.groupName, item.summary].join(' ')
		if (haystack.indexOf(keyword) < 0) return false
	}
	return true
}

/** 12 个类群及其物种数 */
async function fetchSpeciesGroupsRaw() {
	const remote = await getRemote('/species/groups')
	const list = pickList(remote)
	if (list.length) {
		return list
			.map((item) => ({
				key: item.key || item.group || '',
				name: item.name || groupNameOf(item.key || item.group),
				order: Number(item.order) || 0,
				count: Number(item.count) || 0
			}))
			.filter((item) => item.key)
			.sort((a, b) => a.order - b.order)
	}
	return localGroups()
}

/**
 * 物种列表（分页 + 关键词 + 类群 + 福建沿海 + 保护等级 + 生境）。
 * 旧签名 fetchSpeciesList(page, pageSize, keyword) 也兼容：只传三个数字/字符串时自动识别。
 */
export async function fetchSpeciesList(pageOrOptions = {}, pageSizeArg, keywordArg) {
	// 新签名传对象；老调用点传 (page, pageSize, keyword) 也认
	const opts = typeof pageOrOptions === 'number' || typeof pageOrOptions === 'string'
		? { page: pageOrOptions, pageSize: pageSizeArg, keyword: keywordArg }
		: (pageOrOptions || {})
	const page = Math.max(1, Number(opts.page) || 1)
	const pageSize = Math.max(1, Number(opts.pageSize) || 10)
	const zone = String(opts.zone || '').trim()

	const params = { page: page, pageSize: pageSize }
	if (opts.keyword) params.keyword = String(opts.keyword).trim()
	if (opts.group) params.group = opts.group
	if (opts.local === true) params.local = 1
	if (opts.iucn) params.iucn = String(opts.iucn).toUpperCase()
	if (zone) params.zone = zone

	const remote = await getRemote('/species', params)
	const list = pickList(remote)

	if (zone) {
		const data = list.map((item) => normalizeSpecies(item, item.id)).filter(Boolean)
		if (remote && remote.total !== undefined) {
			const total = Number(remote.total) || 0
			const unfilteredTotal = remote.unfilteredTotal !== undefined ? Number(remote.unfilteredTotal) : total
			return {
				data: data,
				total: total,
				unfilteredTotal: unfilteredTotal,
				page: page,
				pageSize: pageSize,
				hasMore: remote.hasMore !== undefined ? remote.hasMore === true : page * pageSize < total
			}
		}

		const pool = await fetchZonePool()
		const filtered = pool.filter((item) =>
			item.habitatZone && item.habitatZone.key === zone && matchLocalFilters(item, opts)
		)
		const start = (page - 1) * pageSize
		const pageData = filtered.slice(start, start + pageSize)
		return {
			data: pageData,
			total: filtered.length,
			unfilteredTotal: filtered.length,
			page: page,
			pageSize: pageSize,
			hasMore: start + pageData.length < filtered.length
		}
	}

	if (list.length || (remote && Number(remote.total) >= 0)) {
		const data = list.map((item) => normalizeSpecies(item, item.id)).filter(Boolean)
		const total = Number(remote && (remote.total !== undefined ? remote.total : remote.count)) || data.length
		const unfilteredTotal = remote && remote.unfilteredTotal !== undefined ? Number(remote.unfilteredTotal) : total
		const hasMore = remote && remote.hasMore !== undefined
			? remote.hasMore === true
			: page * pageSize < total
		return { data: data, total: total, unfilteredTotal: unfilteredTotal, page: page, pageSize: pageSize, hasMore: hasMore }
	}
	return localList({ page, pageSize, keyword: opts.keyword, group: opts.group, local: opts.local, iucn: opts.iucn, zone: zone })
}

/** 物种详情：后端没有或字段不全时用本地同 id 兜底 */
async function fetchSpeciesDetailRaw(id) {
	const remote = await getRemote('/species/' + encodeURIComponent(id))
	const normalized = normalizeSpecies(remote, id)
	if (normalized && (normalized.summary || normalized.intro || normalized.latinName || normalized.mediaImages.length)) {
		if (!normalized.similar.length) normalized.similar = localSimilar(normalized)
		return normalized
	}

	const numericId = Number(id)
	const localCard = getLocalCards().find((item) => Number(item.id) === numericId)
	if (localCard) {
		const detail = buildLocalDetail(numericId)
		detail.similar = localSimilar(detail)
		return detail
	}
	// 后端有这条但字段很薄、本地也没有：返回已经归一过的对象，页面按缺字段渲染
	if (normalized) {
		normalized.similar = localSimilar(normalized)
		return normalized
	}
	return null
}

/** 按 id 批量取卡片（异步）：后端支持 ids 批量参数就用它，否则本地兜底 */
export async function fetchSpeciesByIds(ids) {
	const list = toArray(ids).filter((id) => id !== undefined && id !== null && id !== '')
	if (!list.length) return []
	const remote = await getRemote('/species', { ids: list.join(',') })
	const data = pickList(remote).map((item) => normalizeSpecies(item, item.id)).filter(Boolean)
	if (data.length) return data
	return localPickByIds(list)
}

/** 同步本地兜底，history.vue 这类不能 await 的调用点继续可用 */
export function pickSpeciesByIds(ids) {
	return localPickByIds(ids)
}

/**
 * 识别结果按名称找词条：中文名、别名、学名都算命中，双向包含以兼容
 * "中华白海豚"↔"白海豚"、"Tursiops truncatus"↔"宽吻海豚"这类差异。
 */
export function findLocalSpeciesByName(name) {
	const key = String(name || '').trim()
	if (!key) return null
	const lower = key.toLowerCase()

	const hit = getLocalCards().find((item) => {
		const names = [item.name, item.latinName].concat(item.aliases || [])
		return names.some((value) => {
			if (!value) return false
			const text = String(value)
			return text === key || text.toLowerCase() === lower || text.indexOf(key) >= 0 || key.indexOf(text) >= 0
		})
	})
	return hit || null
}

/** 供页面判断当前数据来自后端还是本地，用于提示条 */
export function isOfflineMode() {
	return !(SPECIES_API_READY && useHttp()) || remoteDisabled
}

/* ============================ 海洋科普微专栏 ============================ */

/**
 * 12 篇科普专栏的离线兜底数据。
 * 优先请求后端 /species/articles，拿不到就用这份内置富图文内容，
 * 保证专栏入口任何时候都能点开、都有实拍配图与本节要点可读。
 * 前 6 篇顺序与后端 id: 1..6 严格一一对应，7..12 与后端 id: 7..12 对齐，确保 slugIdx + 1 映射零错位；
 * related / speciesId 对应 server/seed/species.json 的真实物种 id，配图均已核验存在于 server/seed/media/。
 */
// 离线 12 篇专栏数据已独立抽离至 @/mock/articles-fallback.js

/**
 * 统一归一化专栏单节结构：
 * - 在线接口与离线 LOCAL_ARTICLES 共用，保证图文配图、CC 署名、物种直达与本节要点字段零丢弃。
 */
function normalizeArticleSection(section) {
	const s = section && typeof section === 'object' ? section : {}
	const paragraphs = Array.isArray(s.paragraphs) && s.paragraphs.length
		? s.paragraphs
		: String(s.body || '').split(/\n+/).filter(Boolean)
	return {
		title: s.title || s.heading || '',
		paragraphs: paragraphs,
		image: s.image ? resolveMediaUrl(s.image) : '',
		caption: s.caption || '',
		author: s.author || '',
		license: s.license || '',
		speciesId: s.speciesId ? Number(s.speciesId) : null,
		speciesName: s.speciesName || '',
		keyPoint: s.keyPoint || ''
	}
}

function countArticleImages(cover, sections) {
	const coverCount = cover ? 1 : 0
	return coverCount + toArray(sections).filter((s) => s && s.image).length
}

function toLocalArticleSummary(item) {
	return {
		id: item.id,
		title: item.title,
		subtitle: item.subtitle || item.summary || '',
		summary: item.summary,
		category: item.category,
		minutes: item.minutes,
		cover: resolveMediaUrl(item.cover),
		imageCount: countArticleImages(item.cover, item.sections)
	}
}

function normalizeArticleSummary(item) {
	const raw = item && typeof item === 'object' ? item : {}
	const rawCover = raw.cover || raw.coverImage
	return {
		id: raw.id || raw.slug || '',
		title: raw.title || '',
		subtitle: raw.subtitle || raw.summary || '',
		summary: raw.summary || raw.subtitle || raw.excerpt || '',
		category: raw.category || '海洋科普',
		minutes: Number(raw.minutes || raw.readMinutes) || 5,
		cover: rawCover ? resolveMediaUrl(rawCover) : '/static/species/placeholder-1.png',
		imageCount: Number(raw.imageCount) || (rawCover ? 1 : 0)
	}
}

/**
 * 后端是否已经提供专栏接口（WP8a 的 /species/articles）。
 * 没上线前不发起请求：既避免每次进首页都留一条 404，也保证专栏内容随时可读。
 * WP8a 合并后改 true，就会优先用后端文章。
 */
const ARTICLES_API_READY = true

/** 专栏列表：优先后端，失败回退内置 12 篇 */
async function fetchArticlesRaw() {
	const remote = ARTICLES_API_READY ? await getRemote('/species/articles') : null
	const list = remote && Array.isArray(remote.list) ? remote.list : pickList(remote)
	if (list.length) {
		return list.map(normalizeArticleSummary)
	}
	return LOCAL_ARTICLES.map(toLocalArticleSummary)
}

/** 专栏详情：优先后端，失败回退内置正文 */
async function fetchArticleDetailRaw(id) {
	const key = String(id || '')
	if (!key) return null
	const slugIdx = LOCAL_ARTICLES.findIndex((item) => String(item.id) === key)
	const apiId = /^\d+$/.test(key) ? key : (slugIdx >= 0 ? String(slugIdx + 1) : key)
	const remote = ARTICLES_API_READY ? await getRemote('/species/articles/' + encodeURIComponent(apiId)) : null
	if (remote && remote.title) {
		const sections = toArray(remote.sections).map(normalizeArticleSection)
		const related = toArray(remote.related || remote.relatedSpecies).map((r) => ({
			id: r.id,
			name: r.name,
			latinName: r.latinName || '',
			groupName: r.groupName || '',
			iucn: r.iucn || null,
			thumb: resolveMediaUrl(r.thumb || r.image, r.id)
		}))
		const rawCover = remote.cover || remote.coverImage
		return {
			id: remote.id || key,
			title: remote.title,
			subtitle: remote.subtitle || remote.summary || '',
			summary: remote.summary || '',
			category: remote.category || '海洋科普',
			minutes: Number(remote.minutes || remote.readMinutes) || 5,
			cover: rawCover ? resolveMediaUrl(rawCover) : '/static/species/placeholder-1.png',
			imageCount: Number(remote.imageCount) || countArticleImages(rawCover, sections),
			author: remote.author || '观海识物编辑部',
			lead: remote.lead || remote.summary || remote.subtitle || '',
			ttsText: remote.ttsText || '',
			sections: sections,
			related: related
		}
	}
	const numIdx = /^\d+$/.test(key) ? Number(key) - 1 : -1
	const local = (slugIdx >= 0 ? LOCAL_ARTICLES[slugIdx] : null) || (numIdx >= 0 && LOCAL_ARTICLES[numIdx] ? LOCAL_ARTICLES[numIdx] : LOCAL_ARTICLES[0])
	const sections = toArray(local.sections).map(normalizeArticleSection)
	return Object.assign({}, local, {
		subtitle: local.subtitle || local.summary || '',
		cover: resolveMediaUrl(local.cover),
		imageCount: countArticleImages(local.cover, sections),
		sections: sections,
		related: toArray(local.related)
	})
}

/* ============================ 五大生物群系 ============================ */

/**
 * 后端群系与信息流接口（/api/species/biomes、/biomes/:key、/feed）已与 WP10a 联调开通，
 * 优先请求服务端数据；断网或异常时静默回退到内置档案与本地物种池。
 */
const BIOME_API_READY = true

/**
 * 群系/信息流用的静默请求：失败只返回 null，**不触发全局熔断**。
 * 物种接口的 getRemote 一旦失败会关掉整个会话的远端请求，
 * 如果让 404 的群系接口也走它，会把 /api/species 列表一起带崩（实测物种卡片全空）。
 */
async function getOptionalRemote(path, data) {
	if (!BIOME_API_READY) return null
	try {
		const payload = await request({ url: path, method: 'GET', data: data, auth: false, timeout: 8000 })
		return payload === undefined ? null : payload
	} catch (error) {
		return null
	}
}

/**
 * 五大群系档案。
 *
 * 视频用的是按类群生成的分类短片（/media/videos/<group>.mp4）：目前素材库按类群出片，
 * 没有逐群系的纪录片，所以每个群系挑一部最贴近的类群短片当"群系影像"，
 * 文案里也写清楚它是类群短片，不假装是群系专属纪录片。
 */
// 五大群系离线档案已独立抽离至 @/mock/biomes-fallback.js

/**
 * 食物链归一。
 *
 * 后端不同版本返回的字段名不一致：新的是 { icon, level, names, desc }，
 * 旧的是 { role, name, desc }。前端只读 level/names 时，旧数据就会变成
 * 4 个只有序号的空白条目（真机 9.jpg）。这里把两种字段名统一成一套。
 */
function normalizeFoodChain(list) {
	const fallbackIcons = ['☀️', '🐚', '🐟', '🦈']
	return toArray(list).slice(0, 4).map((node, index) => {
		const item = node && typeof node === 'object' ? node : { names: String(node || '') }
		return {
			icon: item.icon || fallbackIcons[index] || '🌊',
			level: item.level || item.role || ('营养级 ' + (index + 1)),
			names: item.names || item.name || '',
			desc: item.desc || ''
		}
	})
}

/** 环境指标归一：老数据可能没有 icon，按固定顺序补默认图标 */
function normalizeEnvMetrics(list) {
	const fallbackIcons = ['🌊', '☀️', '🪨', '🔥']
	return toArray(list).slice(0, 4).map((node, index) => {
		const item = node && typeof node === 'object' ? node : { value: String(node || '') }
		return {
			icon: item.icon || fallbackIcons[index] || '🌊',
			label: item.label || '',
			value: item.value || ''
		}
	})
}

/** 把档案补成对外契约：视频地址、物种数、环境指标等 */
function biomeCard(profile, speciesCount) {
	if (!profile) return null
	return {
		key: profile.key,
		name: profile.name,
		subtitle: profile.subtitle,
		badge: profile.badge,
		coverImage: resolveMediaUrl(profile.coverImage),
		videoUrl: resolveBiomeVideoUrl('', profile.videoGroup),
		// 群系纪录片时长与开源实拍来源：内置档案没有就按 45~70 秒的片长给 00:48
		durationText: String(profile.durationText || profile.videoDuration || '00:48'),
		videoSources: toArray(profile.videoSources),
		depthLabel: profile.depthLabel,
		intro: profile.intro,
		ttsText: profile.ttsText,
		envMetrics: normalizeEnvMetrics(profile.envMetrics),
		foodChain: normalizeFoodChain(profile.foodChain),
		observationTips: toArray(profile.observationTips),
		speciesCount: Number(speciesCount) || 0
	}
}

/** 某个群系下的物种（本地池筛选；fujian_coast 用 local 标记） */
function biomeSpecies(biomeKey, list) {
	const source = Array.isArray(list) ? list : []
	if (biomeKey === 'fujian_coast') return source.filter((item) => item.local === true)
	return source.filter((item) => item.habitatZone && item.habitatZone.key === biomeKey)
}

/** 五大群系总览：后端优先，404/断网回退内置档案 */
async function fetchBiomesRaw() {
	const remote = await getOptionalRemote('/species/biomes')
	const remoteList = pickList(remote)
	if (remoteList.length) {
		return remoteList.map((item) => {
			const key = item.key || item.id || ''
			const local = BIOME_BY_KEY[key]
			const count = Number(item.speciesCount) || 0
			if (local) {
				return Object.assign(biomeCard(local, count), {
					name: item.name || local.name,
					subtitle: item.subtitle || local.subtitle,
					badge: item.badge || local.badge,
					coverImage: item.coverImage ? resolveMediaUrl(item.coverImage) : resolveMediaUrl(local.coverImage),
					videoUrl: resolveBiomeVideoUrl(item.videoUrl, local.videoGroup),
					durationText: String(item.durationText || item.videoDuration || local.durationText || '00:48'),
					videoSources: toArray(item.videoSources),
					intro: item.intro || local.intro,
					ttsText: item.ttsText || local.ttsText,
					envMetrics: normalizeEnvMetrics(toArray(item.envMetrics).length ? item.envMetrics : local.envMetrics),
					foodChain: normalizeFoodChain(toArray(item.foodChain).length ? item.foodChain : local.foodChain),
					observationTips: toArray(item.observationTips).length ? toArray(item.observationTips) : toArray(local.observationTips),
					speciesCount: count
				})
			}
			return {
				key: key,
				name: item.name || key,
				subtitle: item.subtitle || '',
				badge: item.badge || '',
				coverImage: item.coverImage ? resolveMediaUrl(item.coverImage) : '/static/zones/zone-intertidal.jpg',
				videoUrl: resolveBiomeVideoUrl(item.videoUrl, item.videoGroup),
				durationText: String(item.durationText || item.videoDuration || '00:48'),
				videoSources: toArray(item.videoSources),
				depthLabel: item.depthLabel || (item.envMetrics && item.envMetrics[0] ? item.envMetrics[0].value : ''),
				intro: item.intro || '',
				ttsText: item.ttsText || item.intro || '',
				envMetrics: normalizeEnvMetrics(item.envMetrics),
				foodChain: normalizeFoodChain(item.foodChain),
				observationTips: toArray(item.observationTips),
				speciesCount: count
			}
		})
	}
	const pool = await fetchZonePool()
	return BIOME_PROFILES.map((profile) => biomeCard(profile, biomeSpecies(profile.key, pool).length))
}

/** 群系深度专题：档案 + 该群系物种分页 + 关联专栏 */
async function fetchBiomeDetailRaw(key, options = {}) {
	const opts = options || {}
	const biomeKey = String(key || 'intertidal')
	const page = Math.max(1, Number(opts.page) || 1)
	const pageSize = Math.max(1, Number(opts.pageSize) || 12)
	const iucn = String(opts.iucn || '').trim().toUpperCase()

	const remote = await getOptionalRemote('/species/biomes/' + encodeURIComponent(biomeKey), {
		page: page,
		pageSize: pageSize,
		iucn: iucn
	})
	const profile = BIOME_BY_KEY[biomeKey] || BIOME_BY_KEY.intertidal

	if (remote && remote.name && Array.isArray(remote.speciesList)) {
		const count = Number(remote.speciesCount) || Number(remote.total) || remote.speciesList.length
		// 先算基础档案：下面 Object.assign 里要引用它的默认时长/来源，
		// 直接引用 detail 会踩 const 的暂时性死区（TDZ），页面会静默白屏
		const baseDetail = biomeCard(profile, count)
		const detail = Object.assign({}, baseDetail, {
			key: remote.key || biomeKey,
			name: remote.name || profile.name,
			subtitle: remote.subtitle || profile.subtitle,
			badge: remote.badge || profile.badge,
			intro: remote.intro || profile.intro,
			ttsText: remote.ttsText || profile.ttsText,
			coverImage: remote.coverImage ? resolveMediaUrl(remote.coverImage) : resolveMediaUrl(profile.coverImage),
			videoUrl: resolveBiomeVideoUrl(remote.videoUrl, profile.videoGroup),
			durationText: String(remote.durationText || remote.videoDuration || baseDetail.durationText || '00:48'),
			videoSources: toArray(remote.videoSources).length ? toArray(remote.videoSources) : baseDetail.videoSources,
			envMetrics: normalizeEnvMetrics(toArray(remote.envMetrics).length ? remote.envMetrics : profile.envMetrics),
			foodChain: normalizeFoodChain(toArray(remote.foodChain).length ? remote.foodChain : profile.foodChain),
			observationTips: toArray(remote.observationTips).length ? toArray(remote.observationTips) : toArray(profile.observationTips),
			speciesCount: count
		})
		const remoteArticles = toArray(remote.articles).map(normalizeArticleSummary)
		const list = remote.speciesList.map((s) => toCard(normalizeSpecies(s, s.id)))
		const total = Number(remote.total) || list.length
		return Object.assign({}, detail, {
			species: {
				list: list,
				total: total,
				page: Number(remote.page) || page,
				pageSize: Number(remote.pageSize) || pageSize,
				hasMore: remote.hasMore === true
			},
			articles: remoteArticles.length ? remoteArticles : LOCAL_ARTICLES.slice(0, 2).map(toLocalArticleSummary)
		})
	}

	const pool = await fetchZonePool()
	let detail = biomeCard(profile, biomeSpecies(biomeKey, pool).length)
	if (remote && remote.name) {
		detail = Object.assign({}, detail, {
			name: remote.name || detail.name,
			subtitle: remote.subtitle || detail.subtitle,
			intro: remote.intro || detail.intro,
			ttsText: remote.ttsText || detail.ttsText,
			coverImage: remote.coverImage ? resolveMediaUrl(remote.coverImage) : detail.coverImage,
			videoUrl: remote.videoUrl ? resolveBiomeVideoUrl(remote.videoUrl, profile.videoGroup) : detail.videoUrl,
			envMetrics: normalizeEnvMetrics(toArray(remote.envMetrics).length ? remote.envMetrics : detail.envMetrics),
			foodChain: normalizeFoodChain(toArray(remote.foodChain).length ? remote.foodChain : detail.foodChain),
			observationTips: toArray(remote.observationTips).length ? toArray(remote.observationTips) : detail.observationTips
		})
	}

	let species = biomeSpecies(biomeKey, pool)
	if (iucn) species = species.filter((item) => item.iucn && item.iucn.code === iucn)
	const start = (page - 1) * pageSize
	const list = species.slice(start, start + pageSize)

	const tags = BIOME_ARTICLE_TAGS[biomeKey] || []
	const articles = LOCAL_ARTICLES
		.filter((item) => tags.some((tag) => String(item.category || '').indexOf(tag) >= 0 || String(item.title || '').indexOf(tag) >= 0))
		.slice(0, 3)
		.map(toLocalArticleSummary)

	return Object.assign({}, detail, {
		species: {
			list: list,
			total: species.length,
			page: page,
			pageSize: pageSize,
			hasMore: start + list.length < species.length
		},
		articles: articles.length ? articles : LOCAL_ARTICLES.slice(0, 2).map(toLocalArticleSummary)
	})
}

/* ============================ 首页混合信息流 ============================ */

/** 稳定的小哈希随机数：同一个 seed 每次洗出同样的顺序，便于复现问题 */
function seededRandom(seed) {
	let state = (Number(seed) || 1) >>> 0
	return function next() {
		state = (state + 0x6d2b79f5) >>> 0
		let t = state
		t = Math.imul(t ^ (t >>> 15), t | 1)
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

function shuffleWith(list, random) {
	const copy = list.slice()
	for (let i = copy.length - 1; i > 0; i--) {
		const j = Math.floor(random() * (i + 1))
		const tmp = copy[i]
		copy[i] = copy[j]
		copy[j] = tmp
	}
	return copy
}

/**
 * 生态影像卡。
 *
 * 只产出两类卡：
 *   1. 五大群系的环境影像（biomeKey 非空、speciesId 为 0，允许用类群通用短片）；
 *   2. 真的拥有专属短片（pool 里 videoUrl 非空）的物种。
 * 绝不给没有专属视频的物种配一条类群短片来"凑数"——那正是蓝鲸放海豚视频的来源。
 */
function buildVideoCards(pool) {
	const cards = BIOME_PROFILES.map((profile, index) => ({
		cardType: 'video',
		id: 'video-biome-' + profile.key,
		title: profile.name + '生态影像',
		subtitle: profile.subtitle,
		cover: profile.coverImage,
		videoUrl: resolveBiomeVideoUrl('', profile.videoGroup),
		duration: profile.durationText || '00:48',
		biomeKey: profile.key,
		speciesId: 0,
		groupName: profile.name,
		sortKey: index
	}))

	const withVideo = pool.filter((item) => item && item.videoUrl)
	withVideo.forEach((item, index) => {
		cards.push({
			cardType: 'video',
			id: 'video-species-' + item.id,
			title: item.name + '实拍短片',
			subtitle: item.summary || '',
			cover: item.thumb || item.image || '',
			videoUrl: item.videoUrl,
			duration: item.videoDuration || '00:15',
			biomeKey: '',
			speciesId: item.id,
			groupName: item.groupName || '',
			sortKey: 100 + index
		})
	})
	return cards
}

/** 群系卡 */
function buildBiomeCards(pool) {
	return BIOME_PROFILES.map((profile, index) => {
		const count = biomeSpecies(profile.key, pool).length
		return {
			cardType: 'biome',
			id: 'biome-' + profile.key,
			biomeKey: profile.key,
			title: profile.name,
			subtitle: profile.subtitle,
			badge: profile.badge,
			cover: profile.coverImage,
			depthLabel: profile.depthLabel,
			speciesCount: count,
			sortKey: 200 + index
		}
	})
}

/** 专栏卡 */
function buildArticleCards() {
	return LOCAL_ARTICLES.map((item, index) => ({
		cardType: 'article',
		id: item.id,
		title: item.title,
		subtitle: item.subtitle || item.summary,
		badge: '约 ' + item.minutes + ' 分钟',
		category: item.category,
		cover: resolveMediaUrl(item.cover),
		imageCount: countArticleImages(item.cover, item.sections),
		sortKey: 300 + index
	}))
}

/** 物种奇趣卡：带一张真实图 + 一条冷知识 */
function buildSpeciesCards(pool) {
	return pool.map((item) => ({
		cardType: 'species',
		id: item.id,
		title: item.name,
		subtitle: (Array.isArray(item.funFacts) && item.funFacts[0]) || item.summary || '',
		latinName: item.latinName,
		cover: item.thumb || item.image,
		iucn: item.iucn,
		local: item.local === true,
		groupName: item.groupName,
		sortKey: 400 + item.id
	}))
}

/** 归一化后端 /api/species/feed 返回的四类卡片字段，对齐首页瀑布流模板契约 */
function normalizeRemoteFeedCard(item) {
	if (!item || typeof item !== 'object') return null
	const type = item.cardType || 'species'
	if (type === 'video') {
		const spId = Number(item.speciesId !== undefined ? item.speciesId : item.id) || 0
		const bKey = item.biomeKey || (item.habitatZone && item.habitatZone.key) || ''
		const vUrl = (!spId && bKey)
			? resolveBiomeVideoUrl(item.videoUrl, item.videoGroup || 'cetacean')
			: resolveSpeciesVideoUrl(item.videoUrl, spId || item.id)
		return {
			cardType: 'video',
			id: item.feedId || ('vid-' + item.id),
			speciesId: spId,
			biomeKey: bKey,
			title: item.title || item.name || '',
			subtitle: item.subtitle || item.funFact || item.summary || '',
			cover: resolveMediaUrl(item.cover || item.heroImage || item.thumb, spId || item.id),
			videoUrl: vUrl,
			duration: item.duration || item.durationText || '00:15',
			groupName: item.groupName || '',
			viewsText: item.viewsText || ''
		}
	}
	if (type === 'biome') {
		const bKey = item.biomeKey || item.key || 'intertidal'
		const localBiome = BIOME_BY_KEY[bKey]
		return {
			cardType: 'biome',
			id: item.feedId || ('biome-' + bKey),
			biomeKey: bKey,
			title: item.title || item.name || '',
			subtitle: item.subtitle || '',
			badge: item.badge || (localBiome && localBiome.badge) || '群系专题',
			cover: resolveMediaUrl(item.cover || item.coverImage || (localBiome && localBiome.coverImage)),
			depthLabel: item.depthLabel || (localBiome && localBiome.depthLabel) || item.metricPreview || '',
			speciesCount: Number(item.speciesCount) || 0
		}
	}
	if (type === 'article') {
		const mins = Number(item.readMinutes || item.minutes) || 5
		return {
			cardType: 'article',
			id: item.id,
			title: item.title || '',
			subtitle: item.subtitle || item.summary || '',
			category: item.category || '海洋科普',
			badge: item.badge || ('约 ' + mins + ' 分钟'),
			cover: resolveMediaUrl(item.cover || item.coverImage)
		}
	}
	return {
		cardType: 'species',
		id: item.id,
		title: item.title || item.name || '',
		subtitle: item.subtitle || item.funFact || item.summary || '',
		latinName: item.latinName || '',
		cover: resolveMediaUrl(item.cover || item.thumb || item.heroImage || item.image, item.id),
		iucn: item.iucn || parseIucn(''),
		local: item.local === true,
		groupName: item.groupName || ''
	}
}

/**
 * 首页混合信息流。
 * tab: all | video | biome | article | local
 * 后端 /species/feed 优先，404 或断网时用本地池按 seed 洗牌混排并分页。
 */
async function fetchHomeFeedRaw(options = {}) {
	const opts = options || {}
	const tab = String(opts.tab || 'all')
	const page = Math.max(1, Number(opts.page) || 1)
	const pageSize = Math.max(1, Number(opts.pageSize) || 12)
	const seed = Number(opts.seed) || 0

	const remote = await getOptionalRemote('/species/feed', { tab: tab, page: page, pageSize: pageSize, seed: seed })
	if (remote && Array.isArray(remote.list || remote.data)) {
		const rawList = pickList(remote)
		const normalized = rawList.map(normalizeRemoteFeedCard).filter(Boolean)
		return {
			list: normalized,
			page: Number(remote.page) || page,
			total: Number(remote.total) || normalized.length,
			hasMore: remote.hasMore !== undefined ? remote.hasMore === true : normalized.length === pageSize
		}
	}

	const pool = await fetchZonePool()
	let cards = []
	if (tab === 'video') cards = buildVideoCards(pool)
	else if (tab === 'biome') cards = buildBiomeCards(pool)
	else if (tab === 'article') cards = buildArticleCards()
	else if (tab === 'local') cards = buildSpeciesCards(pool.filter((item) => item.local === true))
	else {
		// 综合推荐：四类卡交错混排，保证第一页就能同时看到四种卡
		const speciesPool = pool.filter((item) => item.thumb && item.thumb.indexOf('placeholder') < 0)
		cards = [].concat(
			buildBiomeCards(pool),
			buildVideoCards(pool),
			buildArticleCards(),
			buildSpeciesCards(speciesPool.length ? speciesPool : pool)
		)
	}

	// 用 seed 稳定洗牌；同一 seed + 同一 tab 顺序可复现
	const random = seededRandom(seed || 1)
	let ordered = shuffleWith(cards, random)

	// 综合推荐做"分层交错"：每 4 张里至少各有一张群系/视频/专栏/物种
	if (tab === 'all') {
		const buckets = {
			biome: ordered.filter((c) => c.cardType === 'biome'),
			video: ordered.filter((c) => c.cardType === 'video'),
			article: ordered.filter((c) => c.cardType === 'article'),
			species: ordered.filter((c) => c.cardType === 'species')
		}
		const mixed = []
		let i = 0
		while (mixed.length < ordered.length) {
			const order = ['video', 'biome', 'species', 'species', 'article', 'species']
			const pickType = order[i % order.length]
			const bucket = buckets[pickType]
			if (bucket && bucket.length) mixed.push(bucket.shift())
			else {
				// 该类型取完了就从还有货的桶里挑一个，避免死循环
				const fallbackKey = Object.keys(buckets).find((k) => buckets[k].length)
				if (!fallbackKey) break
				mixed.push(buckets[fallbackKey].shift())
			}
			i++
		}
		ordered = mixed
	}

	const start = (page - 1) * pageSize
	const list = ordered.slice(start, start + pageSize)
	return {
		list: list,
		page: page,
		total: ordered.length,
		hasMore: start + list.length < ordered.length
	}
}

/* ============================ 只读请求缓存层（SWR + 并发合并） ============================ */

/**
 * 新鲜期：60 秒内再次打开同一个页面直接用内存里的结果，不发请求。
 * 选 60s 是因为项目数据是"图鉴"类近乎静态的内容，一分钟内变化可忽略，
 * 又能保证用户下拉刷新/换一批之后不会看到过时数据太久。
 */
const CACHE_TTL = 60 * 1000

/** 缓存条目上限：超了就淘汰最早写入的一条，防止长时间使用内存一直涨 */
const CACHE_LIMIT = 120

const cacheStore = new Map()
const inflightMap = new Map()

function cacheGet(key) {
	const hit = cacheStore.get(key)
	if (!hit) return undefined
	if (Date.now() - hit.time > CACHE_TTL) {
		cacheStore.delete(key)
		return undefined
	}
	// 命中后移到队尾，实现最简单的 LRU
	cacheStore.delete(key)
	cacheStore.set(key, hit)
	return hit.value
}

function cacheSet(key, value) {
	if (cacheStore.size >= CACHE_LIMIT) {
		const oldest = cacheStore.keys().next().value
		cacheStore.delete(oldest)
	}
	cacheStore.set(key, { time: Date.now(), value: value })
}

/**
 * 带缓存的请求。
 *
 * - 命中新鲜缓存：立刻返回，0 网络耗时；
 * - 同一个 key 已有请求在飞：直接复用那个 Promise（首屏多个组件同时要首页数据时只发一次）；
 * - 都没有：真正发一次，成功后写入缓存。
 */
function cachedRequest(key, loader) {
	const hit = cacheGet(key)
	if (hit !== undefined) return Promise.resolve(hit)
	if (inflightMap.has(key)) return inflightMap.get(key)
	const task = Promise.resolve()
		.then(loader)
		.then((value) => {
			cacheSet(key, value)
			return value
		})
		.finally(() => {
			inflightMap.delete(key)
		})
	inflightMap.set(key, task)
	return task
}

/** 首页聚合数据（轮播/每日物种/热门/福建沿海/总数） */
export function fetchHomeData() {
	return cachedRequest('home', () => fetchHomeDataRaw())
}

/** 类群分类与计数 */
export function fetchSpeciesGroups() {
	return cachedRequest('groups', () => fetchSpeciesGroupsRaw())
}

/** 物种详情：按 id 分 key，不同物种互不影响 */
export function fetchSpeciesDetail(id) {
	return cachedRequest('detail:' + String(id), () => fetchSpeciesDetailRaw(id))
}

/** 科普专栏列表 */
export function fetchArticles() {
	return cachedRequest('articles', () => fetchArticlesRaw())
}

/** 单篇专栏：注意 id 里可能带 slug，统一转字符串当 key */
export function fetchArticleDetail(id) {
	return cachedRequest('article:' + String(id), () => fetchArticleDetailRaw(id))
}

/** 五大群系总览 */
export function fetchBiomes() {
	return cachedRequest('biomes', () => fetchBiomesRaw())
}

/**
 * 群系详情：key 里带上分页与 IUCN 过滤条件。
 * 这三个参数不同，结果就不同，必须分开缓存，否则翻到第 2 页会拿到第 1 页的数据。
 */
export function fetchBiomeDetail(key, options = {}) {
	const opts = options || {}
	const cacheKey = 'biome:' + String(key) + ':' + (Number(opts.page) || 1) + ':' + (Number(opts.pageSize) || 12) + ':' + String(opts.iucn || '')
	return cachedRequest(cacheKey, () => fetchBiomeDetailRaw(key, options))
}

/**
 * 首页混合信息流。
 * seed 参与 key：用户点「换一批」会换 seed，等于换了一个缓存 key，
 * 所以每次洗牌都能立刻拿到新顺序，而同一个 seed 翻页则复用已算好的流。
 */
export function fetchHomeFeed(options = {}) {
	const opts = options || {}
	const cacheKey = 'feed:' + String(opts.tab || 'all') + ':' + (Number(opts.page) || 1) + ':' + (Number(opts.pageSize) || 12) + ':' + (Number(opts.seed) || 0)
	return cachedRequest(cacheKey, () => fetchHomeFeedRaw(options))
}