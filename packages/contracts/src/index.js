/**
 * 观海识物 OceanLens · 客户端与管理端单源共享接口契约（v4.0）。
 *
 * 所有相对路径均以服务端 /api 为前缀，客户端与管理端统一引用本文件，
 * 杜绝两份拷贝漂移与路径手写拼错。
 */

export const API_HEADERS = {
	DEVICE_ID: 'X-Device-Id',
	REQUEST_ID: 'X-Request-Id',
	AUTHORIZATION: 'Authorization'
}

/** 用户端（apps/client）业务接口契约 */
export const API_CONTRACTS = {
	HEALTH: '/health',
	AUTH: {
		LOGIN: '/auth/login',
		REGISTER: '/auth/register',
		ME: '/auth/me',
		LOGOUT: '/auth/logout',
		CHECK_USERNAME: '/auth/check-username'
	},
	USER: {
		PROFILE: '/user/profile',
		STATS: '/user/stats',
		PASSWORD: '/user/password',
		/**
		 * DELETE，普通用户 Bearer + { password: string }，允许停用账号本人验密。
		 * 200 data.deleted=true，旧会话失效，demo 同事务重建。保留匿名统计与邀请码核销计数。
		 * 清理分组、标签、个人权限和控制记录。合并来源保持只读，解除目标关联。
		 * 关联作业清空双方账号，已完成的保留 completed，其余归为 cancelled。
		 * 审计保留管理员、动作、时间和操作编号，脱敏摘要 accountDeleted=true 表示“已注销账号”。
		 * 403 封禁期间禁止本人注销，已合并来源的旧凭证失效。
		 * 400 参数/密码错误，401 凭证失效或重复注销，409 data.relatedCount 关联冲突，
		 * 429 验密限流。清理失败整体回滚。
		 */
		ACCOUNT: '/user/account'
	},
	FAVORITES: {
		LIST: '/user/favorites',
		CLEAR: '/user/favorites',
		ITEM: (speciesId) => '/user/favorites/' + encodeURIComponent(speciesId)
	},
	RECOGNITIONS: {
		LIST: '/user/recognitions',
		CREATE: '/user/recognitions',
		CLEAR: '/user/recognitions',
		ITEM: (id) => '/user/recognitions/' + encodeURIComponent(id)
	},
	SPECIES: {
		LIST: '/species',
		GROUPS: '/species/groups',
		HOME: '/species/home',
		FEED: '/species/feed',
		DETAIL: (id) => '/species/' + encodeURIComponent(id)
	},
	BIOMES: {
		LIST: '/species/biomes',
		DETAIL: (key) => '/species/biomes/' + encodeURIComponent(key)
	},
	ARTICLES: {
		LIST: '/species/articles',
		DETAIL: (id) => '/species/articles/' + encodeURIComponent(id)
	},
	AI: {
		MODELS: '/ai/models',
		CHAT: '/ai/chat',
		IDENTIFY: '/ai/identify',
		TTS: '/ai/tts',
		WS: '/api/ai/ws',
		PROVIDER_MODELS: '/ai/provider-models',
		PROVIDER_TEST: '/ai/provider-test'
	},
	FEEDBACK: {
		CREATE: '/feedback'
	},
	SPOTS: {
		LIST: '/spots',
		DETAIL: (id) => '/spots/' + encodeURIComponent(id),
		GUIDES: (id) => '/spots/' + encodeURIComponent(id) + '/guides',
		FAVORITE: (id) => '/spots/' + encodeURIComponent(id) + '/favorite'
	},
	CHECKINS: {
		CREATE: '/checkins',
		MINE: '/checkins/mine'
	},
	GEO: {
		COASTAL_CONTEXT: '/geo/coastal-context',
		NEARBY_SPOTS: '/geo/nearby-spots',
		SEARCH: '/geo/search',
		ROUTE: '/geo/route'
	}
}

/** 独立管理端（apps/admin）管理接口契约 */
export const API = {
	health: '/health',
	adminLogin: '/admin/login',
	adminMe: '/admin/me',
	adminLogout: '/admin/logout',
	adminPassword: '/admin/me/password',
	// 累计量含注销汇总。近 24 小时、待办、明细和导出仅计现存记录。
	// privacyConflictCount 为打卡和观察点收藏的身份冲突记录数。物种排行仅合入累计至少 5 次的归档类别。
	adminOverview: '/admin/overview',
	adminTelemetry: '/admin/telemetry',
	adminAiLogs: '/admin/ai-logs',
	adminAiLogsExport: '/admin/ai-logs/export',
	adminFeedbacks: '/admin/feedbacks',
	adminFeedbackById: (id) => `/admin/feedbacks/${id}`,
	adminUsers: '/admin/users',
	// GET，管理员专用。data.user 包含脱敏资料、现存识别记录数和物种收藏数。
	adminUserById: (id) => `/admin/users/${encodeURIComponent(id)}`,
	adminUserStatus: (id) => `/admin/users/${encodeURIComponent(id)}/status`,
	adminInvites: '/admin/invites',
	adminUpload: '/admin/upload',
	adminSpots: '/admin/spots',
	adminSpotById: (id) => `/admin/spots/${id}`,
	adminSpotStatus: (id) => `/admin/spots/${id}/status`,
	adminSpotSort: (id) => `/admin/spots/${id}/sort`,
	adminGuides: '/admin/guides',
	adminGuideById: (id) => `/admin/guides/${id}`,
	adminSpecies: '/admin/species',
	adminSpeciesById: (id) => `/admin/species/${id}`,
	adminSpeciesStatus: (id) => `/admin/species/${id}/status`,
	adminSpeciesSort: (id) => `/admin/species/${id}/sort`,
	adminArticles: '/admin/articles',
	adminArticleById: (id) => `/admin/articles/${id}`,
	adminArticleStatus: (id) => `/admin/articles/${id}/status`,
	adminCheckins: '/admin/checkins',
	adminCheckinsExport: '/admin/checkins/export',
	adminChatLogs: '/admin/chat-logs',
	adminChatLogById: (id) => `/admin/chat-logs/${id}`,
	adminChatLogBad: (id) => `/admin/chat-logs/${id}/bad`
}

export default API_CONTRACTS
