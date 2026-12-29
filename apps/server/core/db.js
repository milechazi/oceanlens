const dbCore = require('./db-core')
const usersRepo = require('../repositories/users')
const adminsRepo = require('../repositories/admins')
const speciesRepo = require('../repositories/species')
const articlesRepo = require('../repositories/articles')
const feedbacksRepo = require('../repositories/feedbacks')
const aiLogsRepo = require('../repositories/ai-logs')

/**
 * 数据库薄门面（Facade）：
 * - 统一初始化连接、执行版本化 SQL 迁移并完成幂等种子导入；
 * - 聚合导出各分域 Repository，确保旧路由与测试无感兼容。
 */
function init(customPath) {
	const db = dbCore.init(customPath)
	adminsRepo.ensureDefaultAdmin()
	usersRepo.ensureDemoAccounts()
	usersRepo.importInviteCodes()
	speciesRepo.importSeedSpecies()
	articlesRepo.seedArticlesIfEmpty()
	return db
}

module.exports = {
	init,
	getDb: dbCore.getDb,
	transaction: dbCore.transaction,
	isInTransaction: dbCore.isInTransaction,
	getTxDepth: dbCore.getTxDepth,
	healthCheck: dbCore.healthCheck,
	close: dbCore.close,

	// 分域仓库引用
	usersRepo,
	adminsRepo,
	speciesRepo,
	articlesRepo,
	feedbacksRepo,
	aiLogsRepo,

	// 用户 / 邀请码 / 收藏 / 识别历史（兼容原有导出）
	DEMO_USERNAME: usersRepo.DEMO_USERNAME,
	DEMO_USER_ID: usersRepo.DEMO_USER_ID,
	isDemoUsername: usersRepo.isDemoUsername,
	maskDeviceId: usersRepo.maskDeviceId,
	toPublicUser: usersRepo.toPublicUser,
	findById: usersRepo.findById,
	findByUsername: usersRepo.findByUsername,
	createUser: usersRepo.createUser,
	createUserWithInvite: usersRepo.createUserWithInvite,
	importInviteCodes: usersRepo.importInviteCodes,
	touchLogin: usersRepo.touchLogin,
	touchDeviceId: usersRepo.touchDeviceId,
	updateProfile: usersRepo.updateProfile,
	updateUserStatus: usersRepo.updateUserStatus,
	updatePassword: usersRepo.updatePassword,
	bumpTokenVersion: usersRepo.bumpTokenVersion,
	deleteAccount: usersRepo.deleteAccount,
	resetDemoAccount: usersRepo.resetDemoAccount,
	listFavorites: usersRepo.listFavorites,
	listFavoriteItems: usersRepo.listFavoriteItems,
	addFavorite: usersRepo.addFavorite,
	removeFavorite: usersRepo.removeFavorite,
	clearFavorites: usersRepo.clearFavorites,
	countFavorites: usersRepo.countFavorites,
	toPublicRecognition: usersRepo.toPublicRecognition,
	findRecognition: usersRepo.findRecognition,
	insertRecognition: usersRepo.insertRecognition,
	listRecognitions: usersRepo.listRecognitions,
	countRecognitions: usersRepo.countRecognitions,
	trimRecognitions: usersRepo.trimRecognitions,
	deleteRecognition: usersRepo.deleteRecognition,
	clearRecognitions: usersRepo.clearRecognitions,
	listUsersAdmin: usersRepo.listUsersAdmin,
	listInvitesAdmin: usersRepo.listInvitesAdmin,

	// 多管理员仓库
	toPublicAdmin: adminsRepo.toPublicAdmin,
	findAdminById: adminsRepo.findById,
	findAdminByUsername: adminsRepo.findByUsername,
	countAdmins: adminsRepo.countAdmins,
	ensureDefaultAdmin: adminsRepo.ensureDefaultAdmin,
	touchAdminLogin: adminsRepo.touchLogin,
	updateAdminPasswordAndBumpVersion: adminsRepo.updatePasswordAndBumpVersion,
	bumpAdminTokenVersion: adminsRepo.bumpTokenVersion,
	updateAdminStatus: adminsRepo.updateAdminStatus,

	// 物种与类群
	countSpecies: speciesRepo.countSpecies,
	countLocalSpecies: speciesRepo.countLocalSpecies,
	listGroupRows: speciesRepo.listGroupRows,
	listAllSpeciesRows: speciesRepo.listAllSpeciesRows,
	getSpeciesRow: speciesRepo.getSpeciesRow,
	getSpeciesRowsByIds: speciesRepo.getSpeciesRowsByIds,
	listSpeciesRows: speciesRepo.listSpeciesRows,
	getActiveSpeciesSignature: speciesRepo.getActiveSpeciesSignature,

	// 科普专栏
	countArticles: articlesRepo.countArticles,
	seedArticlesIfEmpty: articlesRepo.seedArticlesIfEmpty,
	listPublishedArticles: articlesRepo.listPublishedArticles,
	getPublishedArticleById: articlesRepo.getPublishedArticleById,
	getPublishedArticlesByIds: articlesRepo.getPublishedArticlesByIds,
	getArticleById: articlesRepo.getArticleById,
	getPublishedArticlesSignature: articlesRepo.getPublishedArticlesSignature,

	// 反馈与后台总览
	insertFeedback: feedbacksRepo.insertFeedback,
	getAdminOverview: feedbacksRepo.getAdminOverview,
	listFeedbacksAdmin: feedbacksRepo.listFeedbacksAdmin,
	updateFeedbackAdmin: feedbacksRepo.updateFeedbackAdmin,

	// AI 遥测日志
	insertAiCallLog: aiLogsRepo.insertAiCallLog,
	getAiCallTelemetry: aiLogsRepo.getAiCallTelemetry,
	listAiCallLogsAdmin: aiLogsRepo.listAiCallLogsAdmin
}
