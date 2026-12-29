/**
 * 全部页面路径常量。
 * 页面跳转只从这里取路径，不在页面里手写 /pages/... 字符串。
 */
export const ROUTES = {
	HOME: '/pages/index/index',
	BIOME_TAB: '/pages/biome/biome',
	DISCOVER: '/pages/discover/discover',
	LIST: '/pages/list/list',
	PROFILE: '/pages/profile/profile',
	DETAIL: '/pkg-species/detail/detail',
	ARTICLE: '/pkg-species/article/article',
	BIOME: '/pkg-species/biome/biome',
	MODEL3D_VIEWER: '/pkg-species/viewer/viewer',
	IDENTIFY: '/pkg-identify/identify/identify',
	CHAT: '/pkg-chat/chat/chat',
	LOGIN: '/pkg-user/login/login',
	REGISTER: '/pkg-user/register/register',
	EDIT: '/pkg-user/edit/edit',
	SECURITY: '/pkg-user/security/security',
	HISTORY: '/pkg-user/history/history',
	PRIVACY: '/pkg-user/legal/privacy',
	TERMS: '/pkg-user/legal/terms',
	FEEDBACK: '/pkg-user/feedback/feedback',
	ABOUT: '/pkg-user/about/about',
	SPOTS: '/pkg-checkin/spots/spots',
	SPOT_DETAIL: '/pkg-checkin/detail/detail',
	CHECKIN_MINE: '/pkg-checkin/mine/mine',
	SCENE: '/pkg-checkin/scene/scene'
}

/** tabBar 五项，顺序与 pages.json 的 tabBar.list 一致 */
export const TAB_PAGES = [ROUTES.HOME, ROUTES.BIOME_TAB, ROUTES.DISCOVER, ROUTES.LIST, ROUTES.PROFILE]

/** 去掉 ? 之后的 query 再比较，因为 switchTab 不能带参数 */
export function isTabPage(url) {
	if (!url) return false
	const raw = String(url)
	const index = raw.indexOf('?')
	const path = index < 0 ? raw : raw.slice(0, index)
	return TAB_PAGES.indexOf(path) >= 0
}
