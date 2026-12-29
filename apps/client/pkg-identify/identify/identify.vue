<template>
	<view class="recognize-container">
		<!-- 顶部说明卡片 + 历史按钮 -->
		<view class="info-card">
			<view class="info-text">
				<view class="info-title">拍照识别海洋生物</view>
				<view class="info-desc">支持识别海鱼鲸豚、潮间带生物（藤壶 / 寄居蟹 / 蟹贝）、珊瑚海葵、滨海飞鸟与红树海藻</view>
			</view>
			<view class="history-btn" @click="goToHistory">
				<image class="history-icon" src="/static/icons/history.svg" mode="aspectFit"></image>
				<text>历史</text>
			</view>
		</view>

		<!-- WP19 当前地理与海况先验校准条 -->
		<view class="scene-strip">
			<view class="scene-strip-main" @click="goScene">
				<text class="scene-strip-loc">📍 {{ locationStore.displayLocation }}</text>
				<text class="scene-strip-weather">{{ sceneBriefText }}</text>
			</view>
			<view class="scene-strip-ops">
				<view class="scene-toggle" :class="{ active: locationStore.aiLinkEnabled }" @click="toggleGeoLink">
					<text>{{ locationStore.aiLinkEnabled ? '地理校准:开' : '地理校准:关' }}</text>
				</view>
				<text class="scene-switch" @click="goScene">切位置 ›</text>
			</view>
		</view>

		<!-- 相机 / 相册用途说明：首次点击选图前提示一次（U4 合规项） -->
		<view class="camera-notice" v-if="showCameraNotice">
			<image class="notice-icon" src="/static/icons/camera.svg" mode="aspectFit"></image>
			<view class="notice-body">
				<view class="notice-title">关于相机与相册</view>
				<view class="notice-text">用于拍摄或读取海洋生物照片以进行物种识别，不会在未经操作时后台调用相机；图片只在本机转换后提交识别，不做其他用途。</view>
			</view>
			<text class="notice-close" @click="showCameraNotice = false">✕</text>
		</view>

		<!-- 未登录门禁守卫卡（内测算力保护） -->
		<view class="auth-guard-card" v-if="!isLoggedIn">
			<view class="guard-badge">🔒 内测算力保护</view>
			<view class="guard-title">登录后开启 AI 双引擎识物</view>
			<view class="guard-desc">支持百度动植物快认 + 阿里百炼多模态视觉精认，内测期间请先登录账号或凭邀请码注册。</view>
			<view class="guard-features">
				<text class="guard-feat">📸 毫秒级图库特征比对</text>
				<text class="guard-feat">🧬 300 种图鉴实时匹配</text>
				<text class="guard-feat">🛡️ 毒刺安全预警同步提示</text>
			</view>
			<view class="guard-actions">
				<view class="guard-btn primary" @click="goLogin">⚡ 立即登录（支持演示账号）</view>
				<view class="guard-btn secondary" @click="goRegister">🎟️ 凭邀请码注册</view>
			</view>
		</view>

		<!-- 图片预览区 -->
		<view class="preview-box" @click="chooseImage" v-if="isLoggedIn && !resultData">
			<image v-if="imagePath" class="preview-img" :src="imagePath" mode="aspectFit"></image>
			<view v-else class="preview-placeholder">
				<image class="placeholder-icon" src="/static/icons/camera.svg" mode="aspectFit"></image>
				<text class="text">点击拍照或上传图片</text>
			</view>
		</view>

		<!-- 操作区域 -->
		<view class="action-area" v-if="isLoggedIn && !resultData">
			<view class="status-tip warning" v-if="!imagePath"><text>请先选择一张海洋生物的照片</text></view>
			<view class="status-tip success" v-else-if="imagePath && !isRecognizing"><text>图片已准备就绪</text></view>
			<view class="status-tip recognizing" v-else-if="isRecognizing"><text>AI 正在努力识别中…</text></view>

			<view class="btn-group">
				<view class="btn primary" v-if="!imagePath" @click="chooseImage">选择图片</view>
				<view class="btn recognize-btn" v-else-if="!isRecognizing" @click="startRecognize">
					<image class="btn-icon" src="/static/icons/sparkle.svg" mode="aspectFit"></image>
					<text>开始识别</text>
				</view>
				<view class="btn secondary" v-if="imagePath && !isRecognizing" @click="resetImage">重新选择</view>
			</view>
		</view>

		<!-- ================= 识别结果区域 ================= -->
		<view class="result-area" v-if="resultData && !isRecognizing">
			<!-- 最佳匹配：已收录本库物种 -->
			<view class="best-match-card" v-if="!resultData.best.unknown">
				<view class="best-title">
					<text class="best-title-text">最佳匹配</text>
					<IucnBadge v-if="resultData.best.iucn" :code="resultData.best.iucn.code" :label="resultData.best.iucn.label"
						size="sm"></IucnBadge>
				</view>
				<view class="best-content">
					<view class="best-left">
						<image class="best-img" :src="resultData.best.image" mode="aspectFill" @error="onBestImgError"></image>
						<view class="best-info">
							<view class="best-name">{{ resultData.best.name }}</view>
							<view class="best-cat" v-if="resultData.best.latinName">{{ resultData.best.latinName }}</view>
							<view class="best-cat" v-else>{{ resultData.best.category }}</view>
							<view class="best-tags">
								<text class="best-zone" v-if="resultData.best.habitatZone">{{ resultData.best.habitatZone.name }}</text>
								<text class="best-geo-tag" v-if="resultData.best.geoTag">📍 {{ resultData.best.geoTag }}</text>
								<text class="best-safety" v-if="resultData.best.safety && resultData.best.safety.level !== 'safe'"
									:style="{ color: resultData.best.safety.color, backgroundColor: resultData.best.safety.bg }">
									{{ resultData.best.safety.label }}
								</text>
							</view>
						</view>
					</view>
					<view class="best-score">
						<view class="score-num">{{ resultData.best.score }}</view>
						<view class="score-label">% 置信度</view>
					</view>
				</view>
				<view class="best-actions">
					<view class="best-btn primary" @click="goToSpeciesDetail(resultData.best.id)">查看图鉴详情</view>
					<view class="best-btn ai" @click="askAi(resultData.best.name)">
						<image class="btn-icon" src="/static/icons/sparkle.svg" mode="aspectFit"></image>
						<text>问问 AI</text>
					</view>
					<view class="best-tts">
						<TtsButton compact :tts-id="'identify-' + (resultData.best.id || resultData.best.name)"
							:text="readText(resultData.best)" label="朗读"></TtsButton>
					</view>
				</view>

				<view class="best-safety-tip" v-if="resultData.best.safety">
					<text class="best-safety-label" :style="{ color: resultData.best.safety.color }">{{ resultData.best.safety.label }}</text>
					<text class="best-safety-text">{{ resultData.best.safety.tip }}</text>
				</view>

				<!-- 本次识图观测地点与当时天气海况记录 -->
				<view class="obs-card" v-if="resultData.sceneContext">
					<view class="obs-head">
						<text class="obs-title">🧭 本次观测地点与海况</text>
						<view class="obs-check" :class="{ on: recordGeoObs }" @click="toggleRecordGeoObs">
							<text>{{ recordGeoObs ? '✓ 已记录本次观测场景' : '+ 记录地点与海况' }}</text>
						</view>
					</view>
					<text class="obs-line">地点：{{ resultData.sceneContext.locationName }}{{ resultData.sceneContext.nearestSpotName ? '（近 ' + resultData.sceneContext.nearestSpotName + ' ' + resultData.sceneContext.nearestDistanceText + '）' : '' }}</text>
					<text class="obs-line" v-if="resultData.sceneContext.weatherText">海况：{{ resultData.sceneContext.weatherText }}{{ resultData.sceneContext.suitabilityLabel ? ' · ' + resultData.sceneContext.suitabilityLabel : '' }}</text>
					<text class="obs-link" @click="goScene">查看此地完整潮汐与周边观察点 ›</text>
				</view>
			</view>

			<!-- 最佳匹配：本库暂未收录 -->
			<view class="best-match-card unknown" v-else>
				<view class="best-title">
					<text class="best-title-text">识别结果</text>
					<text class="unknown-tag">暂未收录</text>
				</view>
				<view class="best-content">
					<view class="best-left">
						<image class="best-img" :src="resultData.best.image" mode="aspectFill"></image>
						<view class="best-info">
							<view class="best-name">{{ resultData.best.name }}</view>
							<view class="best-cat">知识库暂未收录该物种详细词条</view>
						</view>
					</view>
					<view class="best-score">
						<view class="score-num">{{ resultData.best.score }}</view>
						<view class="score-label">% 置信度</view>
					</view>
				</view>
				<view class="best-actions">
					<view class="best-btn ai wide" @click="askAi(resultData.best.name)">
						<image class="btn-icon" src="/static/icons/sparkle.svg" mode="aspectFit"></image>
						<text>向 AI 了解「{{ resultData.best.name }}」</text>
					</view>
					<view class="best-tts">
						<TtsButton compact :tts-id="'identify-unknown-' + resultData.best.name"
							:text="readText(resultData.best)" label="朗读"></TtsButton>
					</view>
				</view>
			</view>

			<!-- 其他可能 -->
			<view class="other-title" v-if="resultData.others.length > 0">其他可能</view>
			<view class="other-list" v-if="resultData.others.length > 0">
				<view class="other-item" v-for="(item, index) in resultData.others" :key="item.id || index"
					@click="goToSpeciesDetail(item.id)">
					<text class="item-index">{{ index + 2 }}</text>
					<image class="item-img" :src="item.image" mode="aspectFill"></image>
					<text class="item-name">{{ item.name }}</text>
					<view class="item-progress">
						<view class="progress-bar" :style="{ width: item.score + '%' }"></view>
					</view>
					<text class="item-score">{{ item.score }}%</text>
				</view>
			</view>

			<view class="btn-group retry-group">
				<view class="btn secondary" @click="resetImage">重新选择</view>
			</view>
		</view>

		<!-- 识别失败：说明原因并可直接重试，不白屏 -->
		<view class="error-card error-shake" v-if="errorMessage && !isRecognizing">
			<view class="error-text">⚠️ {{ errorMessage }}</view>
			<view class="btn-group retry-group">
				<view class="btn primary" v-if="imagePath" @click="startRecognize">重试识别</view>
				<view class="btn secondary" @click="resetImage">重新选择</view>
			</view>
		</view>

		<!-- 底部温馨提示 -->
		<view class="tips-box" v-if="!resultData">
			<view class="tips-title">温馨提示</view>
			<view class="tips-item">· 请尽量拍摄清晰的生物照片</view>
			<view class="tips-item">· 照片需包含完整的物种特征</view>
		</view>
	</view>
</template>

<script>
	import { ROUTES } from '@/config/routes.js'
	import { go } from '@/utils/router.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { useLocationStore } from '@/stores/location.js'
	import { addRecord } from '@/utils/recognitions.js'
	import { identify } from '@/api/ai.js'
	import { findLocalSpeciesByName, deriveSafety, deriveHabitatZone, resolveMediaUrl } from '@/api/species.js'
	import { stop } from '@/utils/tts.js'
	import { playFeedback } from '@/utils/sound.js'
	import { logWarn } from '@/utils/logger.js'

	export default {
		setup() {
			return {
				userStore: useUserStore(),
				settingsStore: useSettingsStore(),
				locationStore: useLocationStore()
			}
		},
		data() {
			return {
				imagePath: '',
				thumbData: '', // 缩略图 dataURL（持久，供识别历史列表显示）
				base64Data: '',
				isRecognizing: false,
				errorMessage: '',
				resultData: null,
				recordGeoObs: true,
				// 进程内只提示一次相机/相册用途，之后不再打扰
				cameraNoticeShown: false,
				showCameraNotice: false
			}
		},
		computed: {
			isLoggedIn() {
				return !!(this.userStore && this.userStore.isLogin)
			},
			sceneBriefText() {
				if (this.locationStore.shortWeatherText) return this.locationStore.shortWeatherText
				return this.locationStore.loading ? '正在刷新实时海况…' : '点击可切换定位点与海况'
			}
		},
		onLoad() {
			// 递增页面代次：同一实例重新进入时也不与旧选图/读取/识别回调撞号
			this._pageGen = (this._pageGen || 0) + 1
			this._pageUnloaded = false
			// 新一轮显式初始化本轮状态：复用实例时不能被上一轮未收尾的 isRecognizing 卡死；
			// 旧请求的 finally 仍因代次不匹配而不会改动新一轮。
			this._imageSeq = (this._imageSeq || 0) + 1
			this.isRecognizing = false
			this.errorMessage = ''
			this.resultData = null
			this.imagePath = ''
			this.thumbData = ''
			this.base64Data = ''
		},
		onShow() {
			this.settingsStore.applyToDom()
			this.locationStore.ensureContext()
		},
		onHide() {
			// 切走页面立即停播，避免识别结果的朗读在后台继续响
			stop()
		},
		onUnload() {
			// 识别请求/图片读取可能仍在飞：离开页面必须收起全局 loading，
			// 否则返回键回到上一页后遮罩会一直挡到请求超时。
			this._pageUnloaded = true
			this._pageGen = (this._pageGen || 0) + 1
			try {
				uni.hideLoading()
			} catch (e) {}
		},
		methods: {
			isPageGone(gen) {
				return this._pageUnloaded || gen !== this._pageGen
			},
			goLogin() {
				go(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(ROUTES.IDENTIFY))
			},
			goRegister() {
				go(ROUTES.REGISTER + '?redirect=' + encodeURIComponent(ROUTES.IDENTIFY))
			},
			goScene() {
				go(ROUTES.SCENE)
			},
			toggleGeoLink() {
				const next = !this.locationStore.aiLinkEnabled
				this.locationStore.setAiLinkEnabled(next)
				uni.showToast({ title: next ? '已开启地理海况辅助校准' : '已关闭地理校准', icon: 'none' })
			},
			toggleRecordGeoObs() {
				this.recordGeoObs = !this.recordGeoObs
				uni.showToast({ title: this.recordGeoObs ? '已记录本次观测地点与海况' : '已取消观测地点附记', icon: 'none' })
			},
			chooseImage() {
				if (!this.isLoggedIn) {
					uni.showToast({ title: '请先登录后使用 AI 拍照识物', icon: 'none' })
					this.goLogin()
					return
				}
				if (this.isRecognizing) return;
				// 首次点选图先说明相机与相册用途，用户看过后不再重复
				if (!this.cameraNoticeShown) {
					this.cameraNoticeShown = true
					this.showCameraNotice = true
				}
				this.openPicker();
			},

			/** 真正拉起相机 / 相册 */
			openPicker() {
				if (this._pageUnloaded) return
				const gen = this._pageGen
				uni.chooseImage({
					count: 1,
					sizeType: ['compressed'],
					sourceType: ['camera', 'album'],
					success: (res) => {
						if (this.isPageGone(gen)) return
						const tempFilePath = res.tempFilePaths[0];
						const fileObj = res.tempFiles && res.tempFiles[0];
						this.imagePath = tempFilePath;
						this.thumbData = ''; // 换图后先清空，等编码完成再写入
						this.base64Data = '';
						this.errorMessage = '';
						this.resultData = null;
						this.prepareImage(tempFilePath, fileObj);
					}
				});
			},

			// 选图后按端转成 base64：H5 用 FileReader，App 用 plus.io，小程序用文件系统 API
			prepareImage(filePath, fileObj) {
				if (this._pageUnloaded) return
				const gen = this._pageGen
				const imageGen = (this._imageSeq || 0) + 1
				this._imageSeq = imageGen
				const isImageGone = () => this.isPageGone(gen) || imageGen !== this._imageSeq
				uni.showLoading({ title: '处理图片中...' });

				// #ifdef H5
				if (!fileObj) {
					if (isImageGone()) return
					uni.hideLoading();
					this.fail('图片读取失败');
					return;
				}
				const reader = new FileReader();
				reader.onload = async (e) => {
					if (isImageGone()) return
					this.base64Data = String((e && e.target && e.target.result) || '');
					// 生成持久缩略图（H5 的 blob 地址刷新即失效，不能存历史）
					// 先用局部变量接结果，确认仍属于当前页面/当前选图后才能写入
					const thumb = await this.makeThumb(fileObj);
					if (isImageGone()) return
					this.thumbData = thumb;
					uni.hideLoading();
				};
				reader.onerror = () => {
					if (isImageGone()) return
					uni.hideLoading();
					this.fail('图片读取失败');
				};
				reader.readAsDataURL(fileObj);
				// #endif

				// #ifdef APP-PLUS
				this.compressAndRead(filePath, (compressedPath, dataUrl) => {
					if (isImageGone()) return
					this.imagePath = compressedPath;
					this.base64Data = dataUrl;
					// 240px 缩略图：历史列表里的 data URL 必须足够小
					uni.compressImage({
						src: compressedPath,
						compressedWidth: 240,
						quality: 70,
						success: (thumbRes) => {
							if (isImageGone()) return
							this.readAsFileUrl(thumbRes.tempFilePath, (thumbUrl) => {
								if (isImageGone()) return
								this.thumbData = thumbUrl;
								uni.hideLoading();
							}, () => {
								if (isImageGone()) return
								this.thumbData = '';
								uni.hideLoading();
							});
						},
						fail: () => {
							if (isImageGone()) return
							this.thumbData = '';
							uni.hideLoading();
						}
					});
				}, () => {
					if (isImageGone()) return
					uni.hideLoading();
					this.fail('图片读取失败');
				});
				// #endif

				// #ifdef MP
				this.compressAndRead(filePath, (compressedPath, dataUrl) => {
					if (isImageGone()) return
					this.imagePath = compressedPath;
					this.base64Data = dataUrl;
					this.thumbData = '';
					uni.hideLoading();
				}, () => {
					if (isImageGone()) return
					uni.hideLoading();
					this.fail('图片读取失败');
				});
				// #endif
			},

			// #ifndef H5
			// App / 小程序：先压缩，再按端读成 data URL
			compressAndRead(filePath, onSuccess, onFail) {
				const gen = this._pageGen
				uni.compressImage({
					src: filePath,
					quality: 80,
					success: (res) => {
						if (this.isPageGone(gen)) return
						const compressedPath = res.tempFilePath;
						// #ifdef APP-PLUS
						this.readAsFileUrl(compressedPath, (dataUrl) => {
							if (this.isPageGone(gen)) return
							onSuccess(compressedPath, dataUrl)
						}, () => {
							if (this.isPageGone(gen)) return
							onFail()
						});
						// #endif
						// #ifdef MP
						uni.getFileSystemManager().readFile({
							filePath: compressedPath,
							encoding: 'base64',
							success: (r) => {
								if (this.isPageGone(gen)) return
								onSuccess(compressedPath, 'data:image/jpeg;base64,' + r.data)
							},
							fail: () => {
								if (this.isPageGone(gen)) return
								onFail()
							}
						});
						// #endif
					},
					fail: () => {
						if (this.isPageGone(gen)) return
						onFail()
					}
				});
			},
			// #endif

			// #ifdef APP-PLUS
			// App：plus.io 读文件并转成 data URL
			readAsFileUrl(filePath, onSuccess, onFail) {
				const gen = this._pageGen
				plus.io.resolveLocalFileSystemURL(filePath, (entry) => {
					if (this.isPageGone(gen)) return
					entry.file((file) => {
						if (this.isPageGone(gen)) return
						const reader = new plus.io.FileReader();
						reader.onloadend = (event) => {
							if (this.isPageGone(gen)) return
							const result = String((event && event.target && event.target.result) || '');
							if (result) onSuccess(result);
							else if (onFail) onFail();
						};
						reader.onerror = () => {
							if (this.isPageGone(gen)) return
							if (onFail) onFail();
						};
						reader.readAsDataURL(file);
					}, () => {
						if (this.isPageGone(gen)) return
						if (onFail) onFail();
					});
				}, () => {
					if (this.isPageGone(gen)) return
					if (onFail) onFail();
				});
			},
			// #endif

			// #ifdef H5
			// H5 用 canvas 生成 240px 缩略图 dataURL
			makeThumb(fileObj) {
				return new Promise((resolve) => {
					if (!fileObj) return resolve('');
					const objUrl = URL.createObjectURL(fileObj);
					const img = new Image();
					img.onload = () => {
						const max = 240;
						const scale = Math.min(1, max / Math.max(img.width, img.height));
						const canvas = document.createElement('canvas');
						canvas.width = Math.max(1, Math.round(img.width * scale));
						canvas.height = Math.max(1, Math.round(img.height * scale));
						canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
						URL.revokeObjectURL(objUrl);
						resolve(canvas.toDataURL('image/jpeg', 0.7));
					};
					img.onerror = () => {
						URL.revokeObjectURL(objUrl);
						resolve('');
					};
					img.src = objUrl;
				});
			},
			// #endif

			fail(message) {
				this.errorMessage = message || '识别失败，请重试';
				playFeedback('error', { haptic: true });
				uni.showToast({ title: this.errorMessage, icon: 'none' });
			},

			// 调后端识别接口（百度 Key 只在服务端，强登录守卫兜底）
			async startRecognize() {
				if (!this.isLoggedIn) {
					uni.showToast({ title: '请先登录后再发起识别', icon: 'none' })
					this.goLogin()
					return
				}
				if (!this.imagePath || this.isRecognizing) return;
				if (!this.base64Data) {
					uni.showToast({ title: '图片还没处理好，请稍候', icon: 'none' });
					return;
				}
				const gen = this._pageGen
				this.isRecognizing = true;
				this.errorMessage = '';
				this.resultData = null;
				uni.showLoading({ title: 'AI 识别中...', mask: true });

				try {
					const geoPayload = this.locationStore.aiGeoPayload
					const data = await identify(this.base64Data, geoPayload);
					if (this.isPageGone(gen)) return
					const list = (data && data.results) || [];

					if (list.length > 0) {
						const best = this.decorate(this.matchSpecies(list[0]));
						const others = list.slice(1).map(item => this.decorate(this.matchSpecies(item)));

						this.resultData = {
							best,
							others,
							sceneContext: (data && data.sceneContext) || null
						};
						// 识图成功：柔和声纳回响 + 轻震，随后写入识别历史
						playFeedback('sonar', { haptic: true });
						// 识别成功后才写历史，避免"选过图"被当成"识别过"
						await this.saveHistory(this.resultData);
						if (this.isPageGone(gen)) return
						uni.hideLoading();
						uni.showToast({ title: '识别完成', icon: 'success' });
					} else {
						uni.hideLoading();
						this.errorMessage = '没有识别出海洋生物，换一张清晰的照片试试';
						playFeedback('error', { haptic: true });
					}
				} catch (error) {
					if (this.isPageGone(gen)) return
					uni.hideLoading();
					if (error && (error.code === 1004 || error.statusCode === 401)) {
						this.userStore.clearSession();
						this.fail('登录已失效，请重新登录后使用 AI 识物');
						return;
					}
					this.fail((error && error.message) || '识别失败，请重试');
				} finally {
					if (gen === this._pageGen) this.isRecognizing = false;
				}
			},

			// 把识别结果对到知识库词条：优先后端返回的 matched，其次本地按名称与别名匹配
			matchSpecies(resultItem) {
				const remote = resultItem && resultItem.matched;
				if (remote && (remote.id !== undefined && remote.id !== null)) {
					return {
						id: remote.id,
						name: remote.name || resultItem.name || '未知物种',
						latinName: remote.latinName || '',
						category: remote.groupName || remote.category || '',
						iucn: remote.iucn || null,
						geoTag: resultItem.geoTag || '',
						// 后端给的是相对地址（/media/xxx.jpg），App 端必须补服务端来源，否则整张图裂开
						image: resolveMediaUrl(remote.thumb || remote.image, remote.id),
						score: resultItem.score
					};
				}

				const name = String((resultItem && resultItem.name) || '');
				const local = findLocalSpeciesByName(name);

				if (local) {
					return {
						id: local.id,
						name: local.name,
						latinName: local.latinName,
						category: local.groupName || local.category || '',
						iucn: local.iucn || null,
						image: local.thumb || local.image,
						score: resultItem.score
					};
				}

				// 本地未收录：不伪造 id，避免点进错误的物种详情
				return {
					id: null,
					name: name || '未知物种',
					latinName: '',
					category: '暂未收录',
					iucn: null,
					image: '/static/species/placeholder-1.png',
					score: resultItem ? resultItem.score : '',
					unknown: true
				};
			},

			onBestImgError() {
				if (this.resultData && this.resultData.best) {
					this.resultData.best.image = '/static/species/placeholder-1.png';
				}
			},

			/** 给识别结果补生境与安全提示；后端未下发时按名称推导 */
			decorate(item) {
				if (!item) return item;
				const name = item.name || '';
				return Object.assign({}, item, {
					habitatZone: item.habitatZone || deriveHabitatZone(name, item.group),
					safety: item.safety || deriveSafety(name)
				});
			},

			/** 朗读文本：名称 + 学名 + 分类 + 简介 + 置信度 + 安全提示 */
			readText(item) {
				if (!item) return '';
				const parts = [item.name || '未知物种'];
				if (item.latinName) parts.push('，学名 ' + item.latinName);
				if (item.category && item.category !== '暂未收录') parts.push('，属于' + item.category);
				if (item.summary) parts.push('。' + item.summary);
				if (item.score) parts.push('。识别置信度 ' + item.score + '%');
				if (item.unknown) parts.push('。该物种知识库暂未收录详细词条，可以向 AI 了解');
				if (item.safety && item.safety.level !== 'safe') {
					parts.push('。安全提示：' + item.safety.label + '。' + item.safety.tip);
				}
				return parts.join('');
			},

			/** 结果页 → AI 对话页，把识别出来的物种名带过去自动提问 */
			askAi(name) {
				if (!name) return;
				go(ROUTES.CHAT + '?ask=' + encodeURIComponent(name));
			},

			goToSpeciesDetail(id) {
				if (!id) {
					uni.showToast({ title: '该物种暂未收录，无法查看详情', icon: 'none' });
					return;
				}
				go(ROUTES.DETAIL + '?id=' + id);
			},

			// 写入识别历史：本地缓存、超配额降级、http 上报全交给 utils/recognitions.js
			async saveHistory(resultData) {
				if (!this.imagePath && !this.base64Data) return;

				const best = (resultData && resultData.best) || {};
				const newRecord = {
					id: Date.now(),
					// #ifdef H5
					imagePath: '', // H5 临时地址不落盘
					// #endif
					// #ifndef H5
					imagePath: this.imagePath, // 小程序 / App 临时路径，端内可用
					// #endif
					thumb: this.thumbData || '', // 缩略图 dataURL（持久，历史列表显示用）
					base64Data: this.base64Data,
					createdAt: Date.now(),
					resultId: best.id || null,
					resultName: best.name || '',
					resultScore: best.score || ''
				};

				const owner = this.userStore.isLogin && this.userStore.userInfo ? this.userStore.userInfo.id : '';
				const result = await addRecord(owner, newRecord);
				if (!result.ok) {
					uni.showToast({ title: '历史记录保存失败', icon: 'none' });
					return;
				}
				if (result.tip) {
					uni.showToast({ title: result.tip, icon: 'none' });
				}
				if (result.cloudError) {
					logWarn('[recognitions] 云端同步失败', result.cloudError);
					uni.showToast({ title: '已保存本机，云端同步失败', icon: 'none' });
				}
			},

			goToHistory() {
				go(ROUTES.HISTORY);
			},

			resetImage() {
				if (this.isRecognizing) return;
				// 释放上一个 blob 临时地址，避免内存泄漏
				// #ifdef H5
				if (this.imagePath && this.imagePath.indexOf('blob:') === 0) {
					try { URL.revokeObjectURL(this.imagePath); } catch (err) {}
				}
				// #endif
				this.imagePath = '';
				this.base64Data = '';
				this.thumbData = '';
				this.errorMessage = '';
				this.resultData = null;
				this.isRecognizing = false;
				uni.showToast({ title: '已清空，请重新选择', icon: 'none' });
			}
		}
	}
</script>

<style scoped>
	.recognize-container {
		padding: 30rpx;
		background: transparent;
		background-color: transparent;
		min-height: 100vh;
		box-sizing: border-box;
	}
	.info-card {
		background: var(--cxk-hero-bg, linear-gradient(135deg, #0b4f6c 0%, #0e7490 55%, #1496b7 100%));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		padding: 40rpx;
		border-radius: 20rpx;
		margin-bottom: 30rpx;
		box-shadow: var(--cxk-surface-shadow, 0 8rpx 20rpx rgba(14, 140, 158, 0.2));
		display: flex;
		justify-content: space-between;
		align-items: center;
	}
	.info-text { flex: 1; padding-right: 20rpx; }
	.info-title { font-size: 36rpx; font-weight: bold; color: #fff; margin-bottom: 15rpx; }
	.info-desc { font-size: 26rpx; color: #A3DFEA; }
	.history-btn { display: flex; align-items: center; background-color: rgba(255, 255, 255, 0.2); padding: 10rpx 24rpx; border-radius: 40rpx; color: #fff; font-size: 26rpx; }
	.history-icon { width: 30rpx; height: 30rpx; margin-right: 8rpx; border-radius: 50%; background-color: rgba(255, 255, 255, 0.92); padding: 3rpx; box-sizing: border-box; }
	.camera-notice { display: flex; align-items: flex-start; padding: 22rpx 24rpx; margin-bottom: 24rpx; background-color: #FFF8EC; border: 1rpx solid #FAE2B8; border-left: 6rpx solid #F79009; border-radius: 16rpx; }
	[data-texture="abyss"] .camera-notice { background-color: rgba(247, 144, 9, 0.14); border-color: rgba(247, 144, 9, 0.36); }
	.notice-icon { width: 36rpx; height: 36rpx; margin-right: 14rpx; flex-shrink: 0; }
	.notice-body { flex: 1; min-width: 0; }
	.notice-title { font-size: 26rpx; font-weight: 600; color: #8A5A00; margin-bottom: 6rpx; }
	.notice-text { font-size: 22rpx; line-height: 1.6; color: #8A5A00; }
	.notice-close { padding: 0 6rpx; font-size: 24rpx; color: #B98A3A; }
	[data-texture="abyss"] .notice-title,
	[data-texture="abyss"] .notice-text { color: #FDE68A; }

	.auth-guard-card {
		background: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 24rpx;
		padding: 40rpx 32rpx;
		margin-bottom: 30rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
		text-align: center;
	}
	.guard-badge {
		display: inline-block;
		padding: 6rpx 20rpx;
		font-size: 22rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border-radius: 999rpx;
		margin-bottom: 18rpx;
	}
	.guard-title {
		font-size: 36rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 14rpx;
	}
	.guard-desc {
		font-size: 25rpx;
		line-height: 1.65;
		color: var(--cxk-text-sub, #3b5978);
		margin-bottom: 24rpx;
	}
	.guard-features {
		display: flex;
		flex-direction: column;
		gap: 10rpx;
		padding: 18rpx 24rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border-radius: 16rpx;
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		margin-bottom: 28rpx;
		text-align: left;
	}
	.guard-feat {
		font-size: 23rpx;
		color: var(--cxk-text-main, #0f2942);
	}
	.guard-actions {
		display: flex;
		flex-direction: column;
		gap: 16rpx;
	}
	.guard-btn {
		height: 88rpx;
		border-radius: 44rpx;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 28rpx;
		font-weight: 600;
	}
	.guard-btn.primary {
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		box-shadow: 0 10rpx 24rpx rgba(14, 140, 158, 0.28);
	}
	.guard-btn.secondary {
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-surface-elevated, #ffffff);
		border: 2rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
	}

	.preview-box {
		width: 100%;
		height: 500rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 2rpx dashed var(--cxk-chip-border, rgba(14, 116, 144, 0.25));
		border-radius: 20rpx;
		display: flex;
		justify-content: center;
		align-items: center;
		margin-bottom: 30rpx;
		overflow: hidden;
	}
	.preview-img { width: 100%; height: 100%; }
	.preview-placeholder { display: flex; flex-direction: column; align-items: center; color: var(--cxk-text-muted, #647d96); }
	.placeholder-icon { width: 96rpx; height: 96rpx; margin-bottom: 20rpx; opacity: 0.85; }
	.preview-placeholder .text { font-size: 28rpx; color: var(--cxk-text-sub, #3b5978); }
	.action-area { display: flex; flex-direction: column; align-items: center; margin-bottom: 40rpx; }
	.status-tip { font-size: 26rpx; padding: 15rpx 30rpx; border-radius: 40rpx; margin-bottom: 30rpx; width: 100%; text-align: center; box-sizing: border-box; }
	.status-tip.success { background-color: #e6f7e6; color: #28a745; }
	.status-tip.warning { background-color: #fff3cd; color: #856404; }
	.status-tip.recognizing { background-color: #e6f0ff; color: #007aff; }
	[data-texture="abyss"] .status-tip.success { background-color: rgba(18, 183, 106, 0.16); color: #6ee7b7; border: 1rpx solid rgba(18, 183, 106, 0.35); }
	[data-texture="abyss"] .status-tip.warning { background-color: rgba(247, 144, 9, 0.16); color: #fcd34d; border: 1rpx solid rgba(247, 144, 9, 0.35); }
	[data-texture="abyss"] .status-tip.recognizing { background-color: rgba(56, 189, 248, 0.16); color: #7dd3fc; border: 1rpx solid rgba(56, 189, 248, 0.35); }
	.btn-group { width: 100%; display: flex; flex-direction: column; gap: 20rpx; }
	.btn { height: 88rpx; border-radius: 44rpx; display: flex; justify-content: center; align-items: center; font-size: 30rpx; font-weight: bold; }
	.btn.primary { background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%)); color: var(--cxk-chip-active-text, #ffffff); }
	.btn.secondary { background-color: var(--cxk-surface-sub, #f0f8fb); color: var(--cxk-text-main, #0f2942); border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12)); }
	.btn.recognize-btn { background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%)); color: #fff; }
	.btn-icon { width: 30rpx; height: 30rpx; margin-right: 10rpx; }
	.btn.recognize-btn .btn-icon { background-color: rgba(255, 255, 255, 0.92); border-radius: 50%; padding: 3rpx; box-sizing: border-box; }
	.result-area { margin-top: 20rpx; }
	.best-match-card {
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 20rpx;
		padding: 30rpx;
		margin-bottom: 30rpx;
		box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06));
		position: relative;
	}
	.best-title { display: flex; align-items: center; justify-content: space-between; gap: 12rpx; margin-bottom: 20rpx; }
	.best-title-text { font-size: 28rpx; font-weight: 700; color: var(--cxk-text-main, #0f2942); }
	.unknown-tag { padding: 4rpx 16rpx; font-size: 20rpx; color: var(--cxk-chip-text, #0f2942); background-color: var(--cxk-surface-sub, #f0f8fb); border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16)); border-radius: 999rpx; }
	.best-actions { display: flex; gap: 16rpx; margin-top: 24rpx; padding-top: 22rpx; border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12)); }
	.best-btn { flex: 1; height: 80rpx; display: flex; align-items: center; justify-content: center; border-radius: 999rpx; font-size: 26rpx; font-weight: 600; }
	.best-btn.primary { background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%)); color: #FFFFFF; }
	.best-btn.ai { background: var(--cxk-hero-bg, linear-gradient(135deg, #0b4f6c 0%, #0e7490 55%, #1496b7 100%)); color: #FFFFFF; }
	.best-btn.ai .btn-icon { background-color: rgba(255, 255, 255, 0.92); border-radius: 50%; padding: 3rpx; box-sizing: border-box; }
	.best-btn.wide { flex: 1; }
	.best-content { display: flex; justify-content: space-between; align-items: center; }
	.best-left { display: flex; align-items: center; }
	.best-img { width: 100rpx; height: 100rpx; border-radius: 50%; margin-right: 20rpx; background-color: var(--cxk-skeleton-bg, #e2eef4); }
	.best-name { font-size: 40rpx; font-weight: bold; color: var(--cxk-text-main, #0f2942); }
	.best-cat { font-size: 26rpx; color: var(--cxk-text-muted, #647d96); margin-top: 6rpx; }
	.best-score { text-align: right; color: var(--cxk-text-main, #0f2942); }
	.score-num { font-size: 50rpx; font-weight: bold; color: var(--cxk-accent, #0e7490); }
	.score-label { font-size: 24rpx; color: var(--cxk-text-muted, #647d96); }
	.other-title { font-size: 30rpx; font-weight: bold; color: var(--cxk-text-main, #0f2942); margin-bottom: 20rpx; display: flex; align-items: center; }
	.other-list { background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94)); border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12)); border-radius: 20rpx; padding: 10rpx 20rpx; margin-bottom: 30rpx; box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06)); }
	.other-item { display: flex; align-items: center; padding: 20rpx 0; border-bottom: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12)); }
	.other-item:last-child { border-bottom: none; }
	.item-index { width: 40rpx; font-size: 28rpx; color: var(--cxk-text-muted, #647d96); }
	.item-img { width: 60rpx; height: 60rpx; border-radius: 50%; margin-right: 20rpx; background-color: var(--cxk-skeleton-bg, #e2eef4); }
	.item-name { flex: 1; font-size: 30rpx; color: var(--cxk-text-main, #0f2942); }
	.item-progress { width: 100rpx; height: 8rpx; background-color: var(--cxk-skeleton-bg, #e2eef4); border-radius: 4rpx; margin-right: 20rpx; overflow: hidden; }
	.progress-bar { height: 100%; background-color: var(--cxk-accent, #0e7490); border-radius: 4rpx; }
	.item-score { width: 80rpx; text-align: right; font-size: 26rpx; color: var(--cxk-text-sub, #3b5978); }
	.retry-group { margin-top: 40rpx; }
	.error-card { margin-top: 20rpx; padding: 30rpx; background-color: #fef3f2; border: 1rpx solid #fecdca; border-radius: 20rpx; }
	.error-text { font-size: 28rpx; line-height: 1.7; color: #b42318; }
	[data-texture="abyss"] .error-card { background-color: rgba(127, 29, 29, 0.36); border-color: rgba(248, 113, 113, 0.42); }
	[data-texture="abyss"] .error-text { color: #fca5a5; }
	.tips-box { background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94)); border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12)); padding: 30rpx; border-radius: 20rpx; box-shadow: var(--cxk-surface-shadow, 0 10rpx 28rpx rgba(13, 59, 102, 0.06)); }
	.tips-title { font-size: 28rpx; font-weight: bold; color: var(--cxk-text-main, #0f2942); margin-bottom: 15rpx; }
	.tips-item { font-size: 24rpx; color: var(--cxk-text-muted, #647d96); line-height: 1.8; }
	.best-tags {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 10rpx;
		margin-top: 8rpx;
	}

	.best-zone {
		font-size: 19rpx;
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
	}

	.best-safety {
		font-size: 19rpx;
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
		font-weight: 600;
	}

	.best-tts {
		display: flex;
		align-items: center;
	}

	.best-safety-tip {
		margin-top: 16rpx;
		padding: 16rpx 18rpx;
		border-radius: 14rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.best-safety-label {
		font-size: 23rpx;
		font-weight: 700;
	}

	.best-safety-text {
		display: block;
		margin-top: 6rpx;
		font-size: 21rpx;
		line-height: 1.6;
		color: var(--cxk-text-sub, #3b5978);
	}

	.scene-strip {
		margin-bottom: 20rpx;
		padding: 14rpx 18rpx;
		border-radius: 18rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.14));
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12rpx;
	}
	.scene-strip-main { flex: 1; min-width: 0; }
	.scene-strip-loc { display: block; font-size: 24rpx; font-weight: 700; color: var(--cxk-text-main, #0f2942); }
	.scene-strip-weather { display: block; margin-top: 4rpx; font-size: 20rpx; color: var(--cxk-text-muted, #647d96); }
	.scene-strip-ops { display: flex; align-items: center; gap: 10rpx; flex-shrink: 0; }
	.scene-toggle {
		padding: 6rpx 14rpx;
		border-radius: 999rpx;
		font-size: 20rpx;
		font-weight: 700;
		background: var(--cxk-surface-sub, #f1f5f9);
		color: var(--cxk-text-muted, #647d96);
	}
	.scene-toggle.active { background: rgba(14, 140, 158, 0.16); color: #0e8c9e; }
	.scene-switch { font-size: 21rpx; font-weight: 700; color: var(--cxk-accent, #0e7490); }
	.best-geo-tag {
		font-size: 19rpx;
		padding: 3rpx 12rpx;
		border-radius: 999rpx;
		font-weight: 700;
		color: #059669;
		background-color: rgba(16, 185, 129, 0.14);
	}
	.obs-card {
		margin-top: 16rpx;
		padding: 16rpx 18rpx;
		border-radius: 14rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.14));
	}
	.obs-head { display: flex; justify-content: space-between; align-items: center; gap: 10rpx; margin-bottom: 8rpx; }
	.obs-title { font-size: 23rpx; font-weight: 800; color: var(--cxk-text-main, #0f2942); }
	.obs-check {
		font-size: 20rpx;
		padding: 4rpx 14rpx;
		border-radius: 999rpx;
		background: rgba(100, 116, 139, 0.14);
		color: var(--cxk-text-muted, #647d96);
		font-weight: 700;
	}
	.obs-check.on { background: rgba(16, 185, 129, 0.16); color: #059669; }
	.obs-line { display: block; font-size: 21rpx; line-height: 1.55; color: var(--cxk-text-sub, #3b5978); }
	.obs-link { display: inline-block; margin-top: 8rpx; font-size: 21rpx; font-weight: 700; color: var(--cxk-accent, #0e7490); }
</style>
