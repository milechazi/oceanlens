<template>
	<view class="chat-page">
		<!-- ================= 手机：整屏；电脑：居中卡片 ================= -->
		<view class="chat-shell" :style="shellDynamicStyle">
			<!-- 顶部：返回 + 标题 + 新建会话 / 设置 -->
			<view class="chat-header">
				<view class="header-side" @click="goBack"><text class="back-icon">‹</text></view>
				<view class="header-center">
					<view class="header-title">AI 问答</view>
					<view class="header-sub-row">
						<view class="ws-status-badge" :class="'is-' + wsStatusClass">
							<text class="ws-status-dot"></text>
							<text class="ws-status-text">{{ wsStatusText }}</text>
						</view>
						<text class="header-sub-sep">·</text>
						<text class="header-sub-text">{{ engineLabel }}</text>
					</view>
				</view>
				<view class="header-actions">
					<view class="header-side" title="新建会话" @click="newSession"><text class="header-icon">＋</text></view>
					<view class="header-side config-entry" title="设置" @click="openConfig"><text class="header-icon">⚙</text></view>
				</view>
			</view>

			<!-- WP19/v4.0 当前地理位置、海况联动与 Agent 工具开关条 -->
			<view class="chat-scene-bar">
				<view class="chat-scene-left" @click="goScene">
					<text class="chat-scene-pin">📍</text>
					<text class="chat-scene-text">{{ chatSceneLabel }}</text>
				</view>
				<view class="chat-scene-right">
					<text class="chat-scene-toggle" :class="{ active: config.enableTools }" @click="toggleTools">
						{{ config.enableTools ? '🔧工具:开' : '🔧工具:关' }}
					</text>
					<text class="chat-scene-toggle" :class="{ active: locationStore.aiLinkEnabled }" @click="toggleGeoLink">
						{{ locationStore.aiLinkEnabled ? '海况:开' : '海况:关' }}
					</text>
					<text class="chat-scene-go" @click="goScene">切换 ›</text>
				</view>
			</view>

			<!-- 消息列表：flex:1 + 高度锁死，撑满剩余空间 -->
			<scroll-view class="message-list" scroll-y :scroll-into-view="scrollTarget" :scroll-with-animation="true">
				<view class="list-pad"></view>
				<view class="message-item" v-for="item in messageList" :key="item.id" :id="'msg-' + item.id" :class="item.type">
					<view class="avatar">{{ item.type === 'user' ? '🧑' : '🐬' }}</view>
					<view class="message-content">
						<!-- AI 气泡顶部操作行：流内右对齐，避免遮挡思考卡展开开关或首行正文 -->
						<view class="bubble-head" v-if="item.type === 'ai' && item.content && !item.error && !item.welcome">
							<view class="bubble-tts">
								<TtsButton compact :tts-id="'chat-' + item.id" :text="item.content" label="朗读" :title="'AI 回答'"></TtsButton>
							</view>
						</view>

						<!-- v4.0 Agent 工具调用实时轨迹卡：调用中自动展开，开始流式正文后自动折叠 -->
						<view class="tools-card" v-if="item.type === 'ai' && item.toolCalls && item.toolCalls.length && !item.error">
							<view class="tools-head" @click="toggleToolsPanel(item)">
								<view class="tools-title-wrap">
									<text class="tools-title">🔧 工具调用</text>
									<text class="tools-badge">{{ toolSummaryBadge(item) }}</text>
								</view>
								<text class="tools-toggle">{{ item.toolsOpen ? '收起 ▲' : '展开 ▼' }}</text>
							</view>
							<view class="tools-list" v-if="item.toolsOpen">
								<view class="tool-row" v-for="tc in item.toolCalls" :key="tc.callId || tc.tool">
									<text class="tool-state" :class="'is-' + (tc.status || 'done')">
										{{ tc.status === 'running' ? '◌' : (tc.ok ? '✓' : '!') }}
									</text>
									<view class="tool-main">
										<view class="tool-top">
											<text class="tool-label">{{ tc.label || tc.tool }}</text>
											<text v-if="tc.argsSummary" class="tool-args">{{ tc.argsSummary }}</text>
											<text v-if="tc.status !== 'running'" class="tool-ms">
												{{ tc.cached ? '缓存 · ' : '' }}{{ tc.durationMs || 0 }}ms
											</text>
										</view>
										<view v-if="tc.summary" class="tool-summary">{{ tc.summary }}</view>
									</view>
								</view>
							</view>
						</view>

						<!-- 思考过程：生成中自动展开，正文出来后自动折叠 -->
						<view class="thinking-card" v-if="item.type === 'ai' && (item.reasoning || item.statusText) && !item.error">
							<view class="thinking-head" @click="toggleThinking(item)">
								<text class="thinking-title">💭 思考过程</text>
								<text class="thinking-toggle">{{ item.thinkingOpen ? '收起 ▲' : '展开 ▼' }}</text>
							</view>
							<text class="thinking-status" v-if="item.statusText">{{ item.statusText }}</text>
							<text class="thinking-body" v-if="item.thinkingOpen && item.reasoning" selectable>{{ item.reasoning }}</text>
						</view>

						<!-- AI 正文走轻量 Markdown 渲染；用户消息、错误信息保持纯文本 -->
						<view v-if="item.type === 'ai' && item.mdBlocks && item.mdBlocks.length && !item.error"
							class="message-text md-body" :class="{ 'is-typing': item.typing }">
							<block v-for="(block, bi) in item.mdBlocks" :key="'md' + bi">
								<text v-if="block.type === 'h'" class="md-h" selectable>
									<text v-for="(seg, si) in block.segments" :key="'hs' + si" :class="{ 'md-bold': seg.bold }">{{ seg.text }}</text>
								</text>
								<view v-else-if="block.type === 'li'" class="md-li">
									<text class="md-dot">•</text>
									<text class="md-li-text" selectable>
										<text v-for="(seg, si) in block.segments" :key="'ls' + si" :class="{ 'md-bold': seg.bold }">{{ seg.text }}</text>
									</text>
								</view>
								<text v-else class="md-p" selectable>
									<text v-for="(seg, si) in block.segments" :key="'ps' + si" :class="{ 'md-bold': seg.bold }">{{ seg.text }}</text>
								</text>
							</block>
						</view>

						<text v-else-if="item.content" class="message-text" :class="{ 'is-error': item.error, 'is-typing': item.typing }" selectable user-select>{{ item.content }}</text>
						<text v-else-if="item.stopped" class="message-text stopped-text">已停止</text>
						<!-- 知识库引用：AI 回答里提到的词条，点卡片直接进详情 -->
						<view v-if="item.refs && item.refs.length" class="refs-block">
							<view class="refs-title">参考图鉴词条</view>
							<view class="refs-list">
								<view class="ref-card" v-for="refItem in item.refs" :key="refItem.id" @click="goSpecies(refItem)">
									<image class="ref-img" :src="refItem.thumb" mode="aspectFill" @error="onRefImgError(refItem)"></image>
									<view class="ref-info">
										<view class="ref-name">{{ refItem.name }}</view>
										<IucnBadge v-if="refItem.iucn" :code="refItem.iucn.code" :label="refItem.iucn.label" size="sm"></IucnBadge>
									</view>
								</view>
							</view>
						</view>

						<!-- v4.0 联网权威参考来源：安全域名标注，点击直达外部网页 -->
						<view v-if="item.sources && item.sources.length" class="sources-block">
							<view class="sources-title">🌐 联网参考来源</view>
							<view class="sources-list">
								<view class="source-pill" v-for="src in item.sources" :key="src.url" @click="openExternalUrl(src.url, src.title)">
									<text class="source-idx">{{ src.index || '•' }}</text>
									<view class="source-info">
										<view class="source-name">{{ src.title }}</view>
										<view class="source-meta">{{ src.source || '外部百科' }} · {{ src.domain }}</view>
									</view>
									<text class="source-arrow">↗</text>
								</view>
							</view>
						</view>

						<!-- v4.0 客户端安全快捷动作卡片：App 内页面跳转 / 外部网页 / 高德导航 / 同步定位 -->
						<view v-if="item.actions && item.actions.length" class="actions-block">
							<view class="actions-title">🚀 快捷跳转与操作</view>
							<view class="actions-grid">
								<view class="action-chip-card" v-for="act in item.actions" :key="act.id || act.label"
									:class="'is-' + act.type" @click="handleClientAction(act)">
									<text class="action-chip-icon">{{ act.icon || '↗' }}</text>
									<view class="action-chip-body">
										<view class="action-chip-label">{{ act.label }}</view>
										<view class="action-chip-desc">{{ actionSubLabel(act) }}</view>
									</view>
									<text class="action-chip-arrow">{{ act.type === 'open_url' || act.type === 'open_nav' ? '↗' : '›' }}</text>
								</view>
							</view>
						</view>

						<text v-if="item.type === 'ai' && item.content && !item.error && !item.welcome"
							class="ai-disclaimer">AI 生成内容，仅供参考</text>

						<view class="message-meta">
							<text v-if="item.interrupted && item.content" class="stopped-tag">回复中断</text>
							<text v-if="item.stopped && item.content" class="stopped-tag">已停止</text>
							<text class="message-time">{{ item.createTime }}</text>
							<TtsButton v-if="item.type === 'ai' && item.content && !item.error && !item.welcome" compact
								:tts-id="'chat-' + item.id" :text="item.content" label="朗读" :title="'AI 回答'"></TtsButton>
						</view>
						<view v-if="item.error" class="error-actions">
							<text class="error-link" @click="retry(item)">重试</text>
							<text v-if="item.fallback" class="error-link" @click="useFallback(item)">改用本地复读</text>
						</view>
					</view>
				</view>

				<!-- 等待回复的占位气泡 -->
				<view v-if="typing" id="msg-typing" class="message-item ai">
					<view class="avatar">🐬</view>
					<view class="message-content">
						<text class="message-text typing-text">{{ typingText }}<text class="dot">·</text><text class="dot">·</text><text class="dot">·</text></text>
					</view>
				</view>
				<view class="list-pad"></view>
			</scroll-view>

			<!-- 全局朗读控制条：吸在输入栏上方，长回答滚到哪儿都能暂停/重听/停止 -->
			<TtsFloatBar :bottom="kbBottomPad > 0 ? kbBottomPad + 96 : 96"></TtsFloatBar>

			<!-- 建议问题：只在没聊过时出现 -->
			<view v-if="showSuggest" class="suggest-bar">
				<view class="suggest-head">
					<text class="suggest-label">试试问我：</text>
					<view class="suggest-refresh" @click="rotateSuggestions">↻ 换一批</view>
				</view>
				<view class="suggest-list">
					<view class="suggest-chip" v-for="(q, index) in suggestions" :key="index" @click="useSuggestion(q)">{{ q }}</view>
				</view>
			</view>

			<!-- 未登录内测算力门禁引导条 -->
			<view v-if="needLoginGuard" class="chat-login-guard">
				<view class="guard-row">
					<text class="guard-msg">🔒 内测专属 · 请先登录解锁 TCP 流式 AI 问答</text>
				</view>
				<view class="guard-btn-row">
					<view class="guard-btn primary" @click="goLogin">立即登录</view>
					<view class="guard-btn secondary" @click="goRegister">凭邀请码注册</view>
				</view>
			</view>

			<!-- AI 内容免责提示：常驻输入框上方，任何引擎与后端状态下都可见 -->
			<view class="compliance-bar">
				<text class="compliance-text">AI 生成内容，仅供参考</text>
			</view>

			<!-- 底部输入栏：flex-shrink:0 钉底；adjust-position 让键盘弹出时上推 -->
			<view class="input-bar">
				<input ref="chatInput" class="chat-input" type="text" v-model="inputText" :placeholder="placeholder"
					placeholder-class="cxk-placeholder"
					confirm-type="send" :maxlength="500" :adjust-position="false" cursor-spacing="16"
					@confirm="handleSendOrStop" @focus="onInputFocus" @blur="onInputBlur" />
				<view class="send-btn" :class="{ 'is-stop': isGenerating, 'is-disabled': !isGenerating && !canSend }" @click="handleSendOrStop">
					{{ isGenerating ? '停止' : '发送' }}
				</view>
			</view>

			<!-- ================= 设置抽屉：完整 AI 模型控制台 ================= -->
			<view class="config-mask" v-if="configVisible" @click="closeConfig"></view>
			<view class="config-panel" :class="{ 'is-open': configVisible }">
				<view class="panel-head">
					<view>
						<view class="panel-title">AI 对话设置</view>
						<view class="panel-tip">支持云端免密托管与 BYOK 自定义模型供应商</view>
					</view>
					<text class="panel-close" @click="closeConfig">✕</text>
				</view>

				<scroll-view class="panel-body" scroll-y>
					<view class="panel-inner">
						<!-- 第一区：回复引擎模式（3 选 1 卡片） -->
						<view class="field">
							<view class="field-label">回复引擎模式</view>
							<view class="engine-row mode-row">
								<view class="engine-card" :class="{ 'is-active': config.engine === 'llm' && config.providerMode === 'hosted' }" @click="switchMode('hosted')">
									<text class="engine-name">🌐 云端托管</text>
									<text class="engine-desc">官方精调 · 免填 Key</text>
								</view>
								<view class="engine-card" :class="{ 'is-active': config.engine === 'llm' && config.providerMode === 'custom' }" @click="switchMode('custom')">
									<text class="engine-name">🔑 自定义供应商</text>
									<text class="engine-desc">BYOK · 多协议兼容</text>
								</view>
								<view class="engine-card" :class="{ 'is-active': config.engine === 'echo' }" @click="switchMode('echo')">
									<text class="engine-name">🔊 本地复读</text>
									<text class="engine-desc">断网离线 · 极速兜底</text>
								</view>
							</view>
						</view>

						<!-- 第二区：自定义模型供应商配置（当 engine === 'llm' && providerMode === 'custom' 时展开） -->
						<view class="custom-provider-section" v-if="config.engine === 'llm' && config.providerMode === 'custom'">
							<!-- 供应商预设胶囊 -->
							<view class="field">
								<view class="field-label">预设供应商</view>
								<view class="preset-row">
									<view class="preset-chip" v-for="p in presets" :key="p.id"
										:class="{ 'is-active': config.providerPreset === p.id }"
										@click="applyPreset(p)">
										{{ p.name }}
									</view>
								</view>
							</view>

							<!-- 协议切换 -->
							<view class="field">
								<view class="field-label">接口协议</view>
								<view class="protocol-row">
									<view class="protocol-btn" :class="{ 'is-active': config.customProvider.protocol === 'openai' }"
										@click="config.customProvider.protocol = 'openai'">
										OpenAI 兼容 (/chat/completions)
									</view>
									<view class="protocol-btn" :class="{ 'is-active': config.customProvider.protocol === 'anthropic' }"
										@click="config.customProvider.protocol = 'anthropic'">
										Anthropic 兼容 (/v1/messages)
									</view>
								</view>
							</view>

							<!-- Base URL -->
							<view class="field">
								<view class="field-label">接口地址 (Base URL)</view>
								<view class="input-wrap">
									<input class="cfg-input" type="text" v-model="config.customProvider.baseUrl" placeholder="https://api.example.com/v1" placeholder-class="cxk-placeholder" />
								</view>
								<view class="field-tip">建议配置兼容 OpenAI 的接口根路径</view>
							</view>

							<!-- API Key 安全输入框（明文/掩码显隐） -->
							<view class="field">
								<view class="field-label">API Key</view>
								<view class="input-wrap key-wrap">
									<input class="cfg-input" :password="!showApiKey" type="text" v-model="rawApiKey" placeholder="sk-..." placeholder-class="cxk-placeholder" />
									<text class="eye-btn" @click="showApiKey = !showApiKey">{{ showApiKey ? '🙈' : '👁' }}</text>
								</view>
								<view class="field-tip">严守 N6 标准：Key 经设备专属密钥异或混淆后存储，绝不存明文</view>
							</view>

							<!-- 操作按钮：拉取模型列表 & 测试连通性 -->
							<view class="action-btn-row">
								<view class="action-btn" :class="{ 'is-loading': fetchingProviderModels }" @click="handleFetchProviderModels">
									{{ fetchingProviderModels ? '正在拉取…' : '🔄 拉取模型列表' }}
								</view>
								<view class="action-btn" :class="{ 'is-loading': testingConnection }" @click="handleTestConnection">
									{{ testingConnection ? '测试中…' : '⚡ 测试连通性' }}
								</view>
							</view>

							<!-- 连通性测试结果状态条 -->
							<view v-if="testResult" class="test-status-bar" :class="testResult.ok ? 'is-success' : 'is-fail'">
								<text class="test-icon">{{ testResult.ok ? '✅' : '❌' }}</text>
								<text class="test-text">{{ testResult.text }}</text>
							</view>
						</view>

						<!-- 云端托管模式下的连通性测试 -->
						<view class="field" v-if="config.engine === 'llm' && config.providerMode === 'hosted'">
							<view class="action-btn-row">
								<view class="action-btn primary-action" :class="{ 'is-loading': testingConnection }" @click="handleTestConnection">
									{{ testingConnection ? '测试中…' : '⚡ 测试云端网关连通性' }}
								</view>
							</view>
							<view v-if="testResult" class="test-status-bar" :class="testResult.ok ? 'is-success' : 'is-fail'">
								<text class="test-icon">{{ testResult.ok ? '✅' : '❌' }}</text>
								<text class="test-text">{{ testResult.text }}</text>
							</view>
						</view>

						<!-- 第三区：模型选择与生成参数（当 engine === 'llm' 时显示） -->
						<view class="llm-params-section" v-if="config.engine === 'llm'">
							<!-- 模型选择 -->
							<view class="field">
								<view class="field-label">
									当前模型 <text class="field-value">{{ currentModel }}</text>
								</view>
								<view class="style-row" v-if="currentModelList.length">
									<view class="style-chip" v-for="m in currentModelList" :key="m"
										:class="{ 'is-active': currentModel === m }"
										@click="selectModel(m)">
										{{ m }}
									</view>
								</view>
								<!-- 手写输入自定义模型名（仅自定义供应商模式显示） -->
								<view class="custom-model-input-wrap" v-if="config.providerMode === 'custom'">
									<input class="cfg-input custom-model-input" type="text"
										v-model="config.customModelInput"
										placeholder="手写输入自定义模型名（如 deepseek-chat）"
										placeholder-class="cxk-placeholder"
										@input="onCustomModelInput" />
								</view>
							</view>

							<!-- 知识库增强开关 -->
							<view class="field switch-field">
								<view class="switch-left">
									<view class="field-label no-margin">📚 300 种海洋生物与海岸观察点知识库 RAG 增强</view>
									<view class="field-tip">自动从本地物种百科与讲解词库检索要点并注入上下文</view>
								</view>
								<switch :checked="config.enableRag" color="#0E8C9E" @change="config.enableRag = $event.detail.value" />
							</view>

							<!-- v4.0 智能工具与受控联网开关 -->
							<view class="field switch-field">
								<view class="switch-left">
									<view class="field-label no-margin">🔧 智能工具与联网检索（Agent Tool-Use）</view>
									<view class="field-tip">按需调取海况潮汐、高德海岸地标、权威公开百科与安全网页跳转卡片</view>
								</view>
								<switch :checked="config.enableTools" color="#0E8C9E" @change="onToolsSwitchChange" />
							</view>

							<!-- 采样温度 (Temperature) -->
							<view class="field">
								<view class="field-label">
									采样温度 (Temperature)
									<text class="field-value">{{ (config.temperature).toFixed(1) }}</text>
								</view>
								<slider class="delay-slider" :value="config.temperature * 10" :min="0" :max="15" :step="1"
									block-size="20" activeColor="#0E8C9E" backgroundColor="rgba(148, 178, 198, 0.30)"
									@changing="onTempChanging" @change="onTempChange" />
								<view class="slider-labels">
									<text>0.0 严谨科普</text>
									<text>0.7 默认均衡</text>
									<text>1.5 发散创意</text>
								</view>
							</view>

							<!-- 单次最大回复 (Max Tokens) -->
							<view class="field">
								<view class="field-label">
									单次最大回复 (Max Tokens)
									<text class="field-value">{{ config.maxTokens }} 字/词</text>
								</view>
								<view class="style-row token-row">
									<view class="style-chip" v-for="tk in maxTokensTiers" :key="tk"
										:class="{ 'is-active': config.maxTokens === tk }"
										@click="config.maxTokens = tk">
										{{ tk }}
									</view>
								</view>
							</view>

							<!-- 自定义系统提示词 (System Prompt) -->
							<view class="field">
								<view class="prompt-header">
									<view class="field-label no-margin">自定义系统提示词 (System Prompt)</view>
									<view class="reset-prompt-btn" @click="resetPrompt">重置默认人设</view>
								</view>
								<view class="textarea-wrap">
									<textarea class="prompt-textarea" v-model="config.systemPrompt" maxlength="500" auto-height placeholder="请输入自定义 System Prompt..." placeholder-class="cxk-placeholder" />
								</view>
								<view class="field-tip">{{ config.systemPrompt.length }}/500 字 · 塑造助手专属人设与回答口吻</view>
							</view>
						</view>

						<!-- 本地复读设置（当 engine === 'echo'） -->
						<view class="echo-params-section" v-if="config.engine === 'echo'">
							<view class="field">
								<view class="field-label">复读风格</view>
								<view class="style-row">
									<view class="style-chip" v-for="s in styles" :key="s.id" :class="{ 'is-active': config.echo.style === s.id }" @click="selectStyle(s.id)">{{ s.name }}</view>
								</view>
								<view class="field-preview">效果预览：{{ echoPreview }}</view>
							</view>

							<view class="field">
								<view class="field-label">回复延迟 <text class="field-value">{{ config.echo.delay }} ms</text></view>
								<slider class="delay-slider" :value="config.echo.delay" :min="0" :max="2500" :step="50" block-size="20"
									activeColor="#0E8C9E" backgroundColor="rgba(148, 178, 198, 0.30)" @changing="onDelayChanging" @change="onDelayChange" />
								<view class="field-tip">调大延迟能看到「正在复读」的气泡，0ms 则瞬间回复</view>
							</view>
						</view>
					</view>
				</scroll-view>

				<view class="panel-foot">
					<view class="foot-btn ghost" @click="clearMessages">清空会话</view>
					<view class="foot-btn ghost" @click="restoreDefaults">恢复默认</view>
					<view class="foot-btn primary" @click="closeConfig">完成</view>
				</view>
			</view>
		</view>
	</view>
</template>

<script>
	import { chat as requestChat, createChatSocketClient, fetchModels, fetchProviderModels, testProviderConnection } from '@/api/ai.js'
	import { back, go } from '@/utils/router.js'
	import { ROUTES } from '@/config/routes.js'
	import { resolveMediaUrl } from '@/api/species.js'
	import { KEYS, read, write } from '@/utils/storage.js'
	import { encodeSecret, decodeSecret } from '@/utils/secure-store.js'
	import { stop as stopTts } from '@/utils/tts.js'
	import { playFeedback } from '@/utils/sound.js'
	import { useUserStore } from '@/stores/user.js'
	import { useSettingsStore } from '@/stores/settings.js'
	import { useLocationStore } from '@/stores/location.js'
	import {
		STYLES,
		PRESET_PROVIDERS,
		DEFAULT_SYSTEM_PROMPT,
		HOSTED_WHITELIST,
		QUICK_POOL,
		MAX_TOKENS_TIERS,
		normalizeConfig,
		parseMarkdown,
		parseInline,
		safeDecode
	} from './chat-helpers.js'

	// 打字机节奏：每 28ms 上屏 2 个字符，长回复也能在几秒内读完
	const TYPE_INTERVAL = 28
	const TYPE_CHUNK = 2

	// 上下文：最近 10 条有效消息，总字数超过 6000 从最早的开始丢
	const HISTORY_LIMIT = 10
	const HISTORY_CHARS = 6000

	// 客户端安全跳转路由白名单（严格对齐 config/routes.js，禁止任何未登记路径）
	const SAFE_ACTION_ROUTES = {
		species_detail: { path: ROUTES.DETAIL, requireId: true },
		article_detail: { path: ROUTES.ARTICLE, requireId: true },
		spot_detail: { path: ROUTES.SPOT_DETAIL, requireId: true },
		biome_detail: { path: ROUTES.BIOME, requireKey: true },
		spots_list: { path: ROUTES.SPOTS },
		scene: { path: ROUTES.SCENE },
		identify: { path: ROUTES.IDENTIFY },
		checkin_mine: { path: ROUTES.CHECKIN_MINE },
		species_list: { path: ROUTES.LIST }
	}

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
				placeholder: '聊聊海洋生物…',
				inputText: '',
				messageList: [],
				nextId: 1,
				typing: false,
				typingId: 0,
				requesting: false,
				currentTask: null,
				typingTimer: null,
				echoTimer: null,
				scrollTarget: '',
				inputFocus: false,
				configVisible: false,
				config: normalizeConfig(null),
				presets: PRESET_PROVIDERS,
				rawApiKey: '',
				showApiKey: false,
				models: [],
				providerModels: [],
				loadingModels: false,
				fetchingProviderModels: false,
				testingConnection: false,
				testResult: null,
				modelError: '',
				viewportHeight: 0,
				kbBottomPad: 0,
				initialWinHeight: 0,
				styles: STYLES,
				maxTokensTiers: MAX_TOKENS_TIERS,
				wsStatus: 'closed',
				wasLoggedIn: false,
				pendingAsk: '',
				// 高频科普与 Agent 工具示例问题，每次展示 4 条，点「换一批」轮换
				quickPool: QUICK_POOL,
				suggestionOffset: 0
			}
		},
		created() {
			// 回复代次：停止后仍在等待握手的旧异步流程，凭代次不匹配直接退出
			this._replyGeneration = 0
		},
		computed: {
			isLoggedIn() {
				return !!(this.userStore && this.userStore.isLogin)
			},
			needLoginGuard() {
				return !this.isLoggedIn && this.config.engine === 'llm'
			},
			shellDynamicStyle() {
				const style = {}
				if (this.viewportHeight > 0) {
					style.height = this.viewportHeight + 'px'
				}
				if (this.kbBottomPad > 0) {
					style.paddingBottom = this.kbBottomPad + 'px'
				}
				return style
			},
			currentModel() {
				if (this.config.providerMode === 'custom') {
					return this.config.customModelInput || this.config.customModel || 'deepseek-chat'
				}
				return this.config.hostedModel || 'deepseek-v4.1-flash'
			},
			currentModelList() {
				if (this.config.providerMode === 'custom') {
					if (this.providerModels && this.providerModels.length) return this.providerModels
					const p = PRESET_PROVIDERS.find(item => item.id === this.config.providerPreset)
					return (p && p.models) || []
				}
				return (this.models && this.models.length) ? this.models : HOSTED_WHITELIST
			},
			engineLabel() {
				if (this.config.engine === 'echo') {
					const style = STYLES.find((s) => s.id === this.config.echo.style)
					return '本地复读 · ' + (style ? style.name : '原样复读')
				}
				if (this.config.providerMode === 'custom') {
					const p = PRESET_PROVIDERS.find(item => item.id === this.config.providerPreset)
					const name = p ? p.name : '自定义'
					return '自定义 · ' + name + ' (' + this.currentModel + ')'
				}
				return '云端托管 · ' + this.currentModel
			},
			wsStatusClass() {
				if (this.config.engine === 'echo') return 'offline'
				if (this.config.providerMode === 'custom') return 'fallback'
				if (this.wsStatus === 'open') return 'open'
				if (this.wsStatus === 'connecting' || this.wsStatus === 'reconnecting') return 'connecting'
				return 'fallback'
			},
			wsStatusText() {
				if (this.config.engine === 'echo') return '离线复读引擎'
				if (this.config.providerMode === 'custom') return 'HTTP 兼容通道'
				if (this.wsStatus === 'open') return 'TCP 长连接在线 · 实时流式'
				if (this.wsStatus === 'connecting' || this.wsStatus === 'reconnecting') return '长连接同步中…'
				return 'HTTP 兼容通道'
			},
			typingText() {
				return this.config.engine === 'llm' ? '正在思考' : '正在复读'
			},
			isGenerating() {
				return this.requesting || !!this.typingId || this.typing || !!this._currentWsReqId
			},
			canSend() {
				return !!String(this.inputText || '').trim()
			},
			showSuggest() {
				return this.messageList.filter((item) => item.type === 'user').length === 0
			},
			/** 顶栏下方场景感知摘要文本 */
			chatSceneLabel() {
				const loc = this.locationStore.displayLocation || '泉州洛阳桥红树林'
				const w = this.locationStore.shortWeatherText
				return w ? `${loc} · ${w}` : `${loc}（点击查海况与潮汐）`
			},
			/** 从 16 条池子按 offset 取 4 条轮换展示，开启海况联动时首位插入场景提问 */
			suggestions() {
				const pool = this.quickPool || []
				if (!pool.length) return []
				const list = []
				if (this.locationStore && this.locationStore.aiLinkEnabled) {
					list.push(`我在「${this.locationStore.displayLocation}」附近，结合现在天气和潮汐能看到什么生物？`)
				}
				const size = 4
				const start = this.suggestionOffset % pool.length
				for (let i = 0; i < pool.length && list.length < size; i++) {
					list.push(pool[(start + i) % pool.length])
				}
				return list
			},
			echoPreview() {
				return this.echo(String(this.inputText).trim() || '我是一条消息')
			}
		},
		mounted() {
			// #ifdef H5
			if (typeof window !== 'undefined' && window.visualViewport) {
				this.onVisualViewportChange = () => {
					const vv = window.visualViewport
					if (!vv) return
					const h = Math.round(vv.height)
					const winH = window.innerHeight
					if (winH - h > 100) {
						this.viewportHeight = h
						window.scrollTo(0, 0)
						this.scrollToBottom('msg-typing')
					} else {
						this.viewportHeight = 0
					}
				}
				window.visualViewport.addEventListener('resize', this.onVisualViewportChange)
				window.visualViewport.addEventListener('scroll', this.onVisualViewportChange)
			}
			// #endif
		},
		onLoad(options) {
			this.loadConfig()
			this.loadModels()
			this.resetSession()
			this.wasLoggedIn = this.isLoggedIn
			this.initSocket()
			this.locationStore.ensureContext()

			// #ifdef APP-PLUS
			try {
				this.initialWinHeight = uni.getSystemInfoSync().windowHeight
				this.onKbHeightChange = (res) => {
					const kh = (res && res.height) || 0
					const winHeight = uni.getSystemInfoSync().windowHeight
					const initial = this.initialWinHeight || winHeight
					if (kh > 0) {
						if (initial - winHeight > 80) {
							this.kbBottomPad = 0
						} else {
							this.kbBottomPad = kh
						}
						setTimeout(() => {
							this.scrollToBottom('msg-typing')
						}, 80)
					} else {
						this.kbBottomPad = 0
					}
				}
				uni.onKeyboardHeightChange(this.onKbHeightChange)
			} catch (e) {}
			// #endif

			const ask = options && options.ask ? this.safeDecode(options.ask) : ''
			if (ask) {
				const q = '请介绍一下「' + ask + '」的形态特征、生活习性和保护现状。'
				if (this.config.engine === 'llm' && !this.isLoggedIn) {
					// 未登录不向 /api/ai/ws 发起无 Token 提问，等登录回来再自动触发
					this.pendingAsk = q
				} else {
					this.$nextTick(() => {
						this.sendQuestion(q)
					})
				}
			}
		},
		onShow() {
			if (this.settingsStore) this.settingsStore.applyToDom()
			const loggedIn = this.isLoggedIn
			// 登录态由未登录变为已登录：立刻带最新 Token 重连 SocketTask，点亮顶栏绿灯
			if (loggedIn && !this.wasLoggedIn) {
				this.wasLoggedIn = true
				this.initSocket()
				if (this.pendingAsk) {
					const q = this.pendingAsk
					this.pendingAsk = ''
					this.$nextTick(() => {
						this.sendQuestion(q)
					})
				}
				return
			}
			this.wasLoggedIn = loggedIn
			if (!this.socketClient) {
				this.initSocket()
			}
		},
		onHide() {
			// 离开对话页立即停播，杜绝"退出页面还在念"
			stopTts()
		},
		onUnload() {
			stopTts()
			this.stopGeneration()
			if (this.typingTimer) clearInterval(this.typingTimer)
			if (this.echoTimer) clearTimeout(this.echoTimer)
			if (this._throttleTimer) clearInterval(this._throttleTimer)
			if (this._wsFallbackTimer) clearTimeout(this._wsFallbackTimer)
			this.typingTimer = null
			this.echoTimer = null
			this._throttleTimer = null
			this._wsFallbackTimer = null
			if (this.socketClient) {
				try {
					this.socketClient.destroy()
				} catch (e) {}
				this.socketClient = null
			}
			this.saveConfig()

			// #ifdef H5
			if (typeof window !== 'undefined' && window.visualViewport && this.onVisualViewportChange) {
				window.visualViewport.removeEventListener('resize', this.onVisualViewportChange)
				window.visualViewport.removeEventListener('scroll', this.onVisualViewportChange)
				this.onVisualViewportChange = null
			}
			// #endif

			// #ifdef APP-PLUS
			if (this.onKbHeightChange) {
				try {
					uni.offKeyboardHeightChange(this.onKbHeightChange)
				} catch (e) {}
				this.onKbHeightChange = null
			}
			// #endif
		},
		methods: {
			/* ================= 配置 ================= */
			loadConfig() {
				const saved = read(KEYS.CHAT_CONFIG, null)
				this.config = normalizeConfig(saved)
				if (saved && saved.customProvider && saved.customProvider.keySecret) {
					this.rawApiKey = decodeSecret(saved.customProvider.keySecret)
				} else if (saved && saved.keySecret) {
					this.rawApiKey = decodeSecret(saved.keySecret)
				} else {
					this.rawApiKey = ''
				}
				const p = PRESET_PROVIDERS.find(item => item.id === this.config.providerPreset)
				if (p && p.models) {
					this.providerModels = [...p.models]
				}
			},
			saveConfig() {
				const toSave = JSON.parse(JSON.stringify(this.config))
				if (!toSave.customProvider) toSave.customProvider = {}
				if (this.rawApiKey) {
					toSave.customProvider.keySecret = encodeSecret(this.rawApiKey)
				} else {
					toSave.customProvider.keySecret = ''
				}
				// 严守 N6 红线：绝不在 Storage 写入任何明文 Key
				delete toSave.customProvider.apiKey
				delete toSave.apiKey
				delete toSave.rawApiKey
				write(KEYS.CHAT_CONFIG, toSave)
			},
			openConfig() {
				this.configVisible = true
			},
			closeConfig() {
				this.configVisible = false
				this.saveConfig()
			},
			switchMode(mode) {
				if (mode === 'echo') {
					this.config.engine = 'echo'
				} else if (mode === 'hosted') {
					this.config.engine = 'llm'
					this.config.providerMode = 'hosted'
					if (this.models && this.models.length && !this.models.includes(this.config.hostedModel)) {
						this.config.hostedModel = this.models[0]
					}
				} else if (mode === 'custom') {
					this.config.engine = 'llm'
					this.config.providerMode = 'custom'
					if (this.providerModels && this.providerModels.length && !this.providerModels.includes(this.config.customModel)) {
						this.config.customModel = this.providerModels[0]
						this.config.customModelInput = ''
					}
				}
				this.testResult = null
				this.saveConfig()
			},
			applyPreset(p) {
				this.config.providerPreset = p.id
				if (p.baseUrl) {
					this.config.customProvider.baseUrl = p.baseUrl
				}
				if (p.protocol) {
					this.config.customProvider.protocol = p.protocol
				}
				this.providerModels = [...p.models]
				if (p.models && p.models.length > 0) {
					this.config.customModel = p.models[0]
					this.config.customModelInput = ''
				}
				this.testResult = null
				this.saveConfig()
			},
			async handleFetchProviderModels() {
				if (this.fetchingProviderModels) return
				const baseUrl = this.config.customProvider.baseUrl
				if (!baseUrl) {
					uni.showToast({ title: '请先填写 Base URL', icon: 'none' })
					return
				}
				this.fetchingProviderModels = true
				try {
					const res = await fetchProviderModels({
						baseUrl: baseUrl,
						apiKey: this.rawApiKey,
						protocol: this.config.customProvider.protocol
					})
					const list = (res && res.models) || []
					if (list.length > 0) {
						this.providerModels = list
						if (!this.config.customModel) {
							this.config.customModel = list[0]
						}
						uni.showToast({ title: '已拉取 ' + list.length + ' 个可用模型', icon: 'success' })
						this.saveConfig()
					} else {
						uni.showToast({ title: '未获取到模型列表', icon: 'none' })
					}
				} catch (e) {
					uni.showToast({ title: (e && e.message) || '拉取模型失败', icon: 'none' })
				} finally {
					this.fetchingProviderModels = false
				}
			},
			async handleTestConnection() {
				if (this.testingConnection) return
				this.testingConnection = true
				this.testResult = null
				try {
					const isCustom = this.config.providerMode === 'custom'
					const res = await testProviderConnection({
						baseUrl: isCustom ? this.config.customProvider.baseUrl : '',
						apiKey: isCustom ? this.rawApiKey : '',
						protocol: isCustom ? this.config.customProvider.protocol : 'openai',
						model: this.currentModel
					})
					if (res && res.ok) {
						this.testResult = {
							ok: true,
							text: '连接正常 · 延迟 ' + (res.latencyMs || 0) + ' ms (' + (res.model || 'ok') + ')'
						}
					} else {
						this.testResult = {
							ok: false,
							text: '连接异常: ' + ((res && res.message) || '请求失败')
						}
					}
				} catch (e) {
					this.testResult = {
						ok: false,
						text: '连接失败: ' + ((e && e.message) || '网络异常')
					}
				} finally {
					this.testingConnection = false
				}
			},
			selectModel(model) {
				if (this.config.providerMode === 'custom') {
					this.config.customModel = model
					this.config.customModelInput = ''
				} else {
					this.config.hostedModel = model
				}
				this.saveConfig()
			},
			onCustomModelInput(e) {
				const val = (e && e.detail && e.detail.value) !== undefined ? e.detail.value : this.config.customModelInput
				this.config.customModelInput = val
				this.config.customModel = val
				this.saveConfig()
			},
			onTempChanging(e) {
				this.config.temperature = e.detail.value / 10
			},
			onTempChange(e) {
				this.config.temperature = e.detail.value / 10
				this.saveConfig()
			},
			resetPrompt() {
				this.config.systemPrompt = DEFAULT_SYSTEM_PROMPT
				this.saveConfig()
				uni.showToast({ title: '已恢复默认人设', icon: 'none' })
			},
			selectStyle(id) {
				this.config.echo.style = id
				this.saveConfig()
			},
			onDelayChanging(e) {
				this.config.echo.delay = e.detail.value
			},
			onDelayChange(e) {
				this.config.echo.delay = e.detail.value
				this.saveConfig()
			},
			restoreDefaults() {
				this.config = normalizeConfig(null)
				this.rawApiKey = ''
				this.testResult = null
				this.providerModels = []
				const p = PRESET_PROVIDERS.find(item => item.id === this.config.providerPreset)
				if (p && p.models) {
					this.providerModels = [...p.models]
				}
				this.saveConfig()
				uni.showToast({ title: '已恢复默认配置', icon: 'success' })
			},
			async loadModels() {
				if (this.loadingModels) return
				this.loadingModels = true
				this.modelError = ''
				try {
					const data = await fetchModels()
					this.models = (data && data.models) || []
					if (!this.config.hostedModel) {
						this.config.hostedModel = (data && data.default) || (this.models[0] || 'glm-5.3')
						this.saveConfig()
					}
					if (this.messageList.length === 1 && this.messageList[0].welcome) this.resetSession()
				} catch (e) {
					this.models = []
					this.modelError = (e && e.message) || '读取模型列表失败'
				} finally {
					this.loadingModels = false
				}
			},

			/* ================= 会话与消息 ================= */
			resetSession() {
				this.messageList = []
				this.nextId = 1
				this.scrollTarget = ''
				this.typing = false
				this.typingId = 0
				this.requesting = false
				this.currentTask = null
				const engine = this.engineLabel
				this.pushMessage('ai', '你好！我是观海识物 AI 生态智能体 🐬 既能查 300 种海洋图鉴，也能实时调取天气潮汐、联网查权威资料，并为你生成一键跳转与高德导航卡片（当前：「' + engine + '」）。想问点什么？', { welcome: true })
			},
			pushMessage(type, content, extra = {}) {
				const id = this.nextId++
				const message = Object.assign(
					{
						id: id,
						type: type,
						content: content,
						createTime: this.formatTime(new Date()),
						error: false,
						stopped: false
					},
					extra
				)
				this.messageList.push(message)
				this.scrollToBottom('msg-' + id)
				return id
			},
			removeMessage(id) {
				const index = this.messageList.findIndex((item) => item.id === id)
				if (index >= 0) this.messageList.splice(index, 1)
			},
			scrollToBottom(target) {
				this.$nextTick(() => {
					this.scrollTarget = target
				})
			},
			formatTime(date) {
				const pad = (n) => (n < 10 ? '0' + n : '' + n)
				return pad(date.getHours()) + ':' + pad(date.getMinutes())
			},
			buildHistory() {
				const list = []
				for (let i = this.messageList.length - 1; i >= 0 && list.length < HISTORY_LIMIT; i--) {
					const item = this.messageList[i]
					if (item.error || item.interrupted || !item.content) continue
					list.unshift({
						role: item.type === 'user' ? 'user' : 'assistant',
						content: item.content
					})
				}
				let total = list.reduce((sum, item) => sum + item.content.length, 0)
				while (list.length > 1 && total > HISTORY_CHARS) {
					total -= list[0].content.length
					list.shift()
				}
				return list
			},
			sleep(ms) {
				return new Promise((resolve) => setTimeout(resolve, ms))
			},
			effectiveDelay() {
				const value = Number(this.config.echo.delay)
				return isNaN(value) ? 0 : Math.max(0, value)
			},
			echo(text) {
				const style = this.config.echo.style
				if (style === 'emoji') return text + ' 🐬'
				if (style === 'double') return text + '\n' + text
				if (style === 'question') return '你是说「' + text + '」吗？'
				return text
			},
			parseMarkdown(text) {
				return parseMarkdown(text)
			},
			parseInline(line) {
				return parseInline(line)
			},
			/** 思考卡片展开/收起 */
			toggleThinking(item) {
				if (!item) return
				item.thinkingOpen = !item.thinkingOpen
			},
			/** 工具调用轨迹卡展开/收起 */
			toggleToolsPanel(item) {
				if (!item) return
				item.toolsOpen = !item.toolsOpen
			},
			toolSummaryBadge(item) {
				const list = (item && item.toolCalls) || []
				if (!list.length) return ''
				const running = list.filter((t) => t.status === 'running').length
				if (running > 0) return `正在执行 ${running}/${list.length}`
				const totalMs = list.reduce((acc, t) => acc + (Number(t.durationMs) || 0), 0)
				return `${list.length} 项已完成 · ${totalMs}ms`
			},
			actionSubLabel(act) {
				if (!act) return ''
				if (act.type === 'open_url') return act.desc || act.domain || '外部网页'
				if (act.type === 'open_nav') return act.desc || '唤起高德地图导航'
				if (act.type === 'sync_scene_location') return act.desc || '同步场景页海况与潮汐'
				return act.desc || 'App 内直达'
			},
			toggleTools() {
				this.config.enableTools = !this.config.enableTools
				this.saveConfig()
				uni.showToast({
					title: this.config.enableTools ? '已开启智能工具与联网检索' : '已关闭智能工具（仅本地问答）',
					icon: 'none'
				})
			},
			onToolsSwitchChange(e) {
				this.config.enableTools = !!(e && e.detail && e.detail.value)
				this.saveConfig()
			},
			/** 安全打开外部 https:// 网页（H5 新标签页 / App 系统浏览器） */
			openExternalUrl(rawUrl, title = '') {
				const url = String(rawUrl || '').trim()
				if (!/^https:\/\//i.test(url)) {
					uni.showToast({ title: '仅允许打开安全 HTTPS 链接', icon: 'none' })
					return
				}
				// #ifdef H5
				try {
					window.open(url, '_blank', 'noopener,noreferrer')
					return
				} catch (e) {}
				// #endif
				// #ifdef APP-PLUS
				try {
					plus.runtime.openURL(url, () => {
						uni.setClipboardData({
							data: url,
							success: () => uni.showToast({ title: '已复制网页链接', icon: 'none' })
						})
					})
					return
				} catch (e) {}
				// #endif
				uni.setClipboardData({
					data: url,
					success: () => uni.showToast({ title: title ? `已复制「${title}」链接` : '已复制链接', icon: 'none' })
				})
			},
			/** 统一安全执行后端下发的客户端动作卡片指令 */
			async handleClientAction(action) {
				if (!action || typeof action !== 'object') return
				if (action.type === 'app_navigate') {
					const spec = SAFE_ACTION_ROUTES[action.routeKey]
					if (!spec) {
						uni.showToast({ title: '不支持的站内跳转', icon: 'none' })
						return
					}
					let targetUrl = spec.path
					if (spec.requireId) {
						const idMatch = String(action.url || '').match(/[?&]id=(\d+)/)
						const safeId = idMatch ? idMatch[1] : ''
						if (!safeId) return
						targetUrl += '?id=' + encodeURIComponent(safeId)
					} else if (spec.requireKey) {
						const keyMatch = String(action.url || '').match(/[?&]key=([a-z0-9_-]+)/i)
						const safeKey = keyMatch ? keyMatch[1] : ''
						if (!safeKey) return
						targetUrl += '?key=' + encodeURIComponent(safeKey)
					}
					go(targetUrl)
					return
				}
				if (action.type === 'open_url') {
					this.openExternalUrl(action.url, action.label)
					return
				}
				if (action.type === 'open_nav') {
					const webUrl = String(action.webUrl || '').trim()
					const androidUri = String(action.androidUri || '').trim()
					// #ifdef APP-PLUS
					if (androidUri && /^androidamap:\/\//i.test(androidUri)) {
						try {
							plus.runtime.openURL(androidUri, () => {
								if (/^https:\/\//i.test(webUrl)) plus.runtime.openURL(webUrl)
							})
							return
						} catch (e) {}
					}
					// #endif
					if (/^https:\/\//i.test(webUrl)) {
						this.openExternalUrl(webUrl, action.name || '高德导航')
					}
					return
				}
				if (action.type === 'sync_scene_location') {
					const lat = Number(action.lat)
					const lng = Number(action.lng)
					if (!Number.isFinite(lat) || !Number.isFinite(lng)) return
					uni.showLoading({ title: '正在同步海况…', mask: false })
					try {
						await this.locationStore.selectLocation({
							lat,
							lng,
							datum: action.datum || 'WGS84',
							label: action.name || '海岸观测点',
							source: 'manual'
						})
						uni.hideLoading()
						uni.showToast({ title: '已切换到「' + (action.name || '该观测点') + '」', icon: 'none' })
					} catch (e) {
						uni.hideLoading()
						uni.showToast({ title: '海况同步失败，请稍后再试', icon: 'none' })
					}
				}
			},
			useSuggestion(question) {
				this.inputText = question
			},
			/** ↻ 换一批：轮换 4 条，带动画的是快捷胶囊本身，这里只挪下标 */
			rotateSuggestions() {
				const total = (this.quickPool || []).length
				if (!total) return
				this.suggestionOffset = (this.suggestionOffset + 4) % total
			},

			/* ================= 发送 / 停止 ================= */
			readInputValue(event) {
				if (event && event.detail && typeof event.detail.value === 'string') return event.detail.value
				// #ifdef H5
				const input = this.$refs.chatInput
				const el = input && (input.$el || input)
				const field = el && el.querySelector ? el.querySelector('input') : null
				if (field && typeof field.value === 'string') return field.value
				// #endif
				return this.inputText
			},
			safeDecode(value) {
				return safeDecode(value)
			},
			sendQuestion(text) {
				const value = String(text || '').trim()
				if (!value) return
				if (this.isGenerating) {
					uni.showToast({ title: '正在生成回复，请先停止当前回答', icon: 'none' })
					return false
				}
				this.inputText = ''
				this.pushMessage('user', value)
				this.startReply(value)
				return true
			},
			goSpecies(refItem) {
				if (!refItem || !refItem.id) return
				go(ROUTES.DETAIL + '?id=' + refItem.id)
			},
			onRefImgError(refItem) {
				if (refItem) refItem.thumb = '/static/species/placeholder-1.png'
			},
			goLogin() {
				go(ROUTES.LOGIN + '?redirect=' + encodeURIComponent(ROUTES.CHAT))
			},
			goRegister() {
				go(ROUTES.REGISTER + '?redirect=' + encodeURIComponent(ROUTES.CHAT))
			},
			goScene() {
				go(ROUTES.SCENE)
			},
			toggleGeoLink() {
				const next = !this.locationStore.aiLinkEnabled
				this.locationStore.setAiLinkEnabled(next)
				uni.showToast({ title: next ? 'AI 将自动结合当前位置与海况回答' : '已关闭位置海况联动', icon: 'none' })
			},
			handleSendOrStop(event) {
				if (this.isGenerating) {
					this.stopGeneration()
					return
				}
				const text = String(this.readInputValue(event) || '').trim()
				if (!text) {
					uni.showToast({ title: '先输入点内容吧', icon: 'none' })
					return
				}

				// 内测算力守卫：云端在线引擎必须先登录再发问
				if (this.config.engine === 'llm' && !this.isLoggedIn) {
					uni.showToast({ title: '内测期请先登录后使用 AI 问答', icon: 'none' })
					this.goLogin()
					return
				}

				// 校验：自定义模式下必须填写 API Key，避免无 Key 发往云端报错
				if (this.config.engine === 'llm' && this.config.providerMode === 'custom' && !String(this.rawApiKey || '').trim()) {
					uni.showToast({
						title: '请先填写自定义 API Key，或切回「云端托管」免密模式',
						icon: 'none',
						duration: 2500
					})
					this.openConfig()
					return
				}

				this.inputText = ''
				// #ifdef H5
				const nativeInput = this.$refs.chatInput
				const nativeEl = nativeInput && (nativeInput.$el || nativeInput)
				const nativeField = nativeEl && nativeEl.querySelector ? nativeEl.querySelector('input') : null
				if (nativeField) nativeField.value = ''
				// #endif
				this.pushMessage('user', text)
				this.startReply(text)
			},
			async startReply(text) {
				if (this.isGenerating) {
					uni.showToast({ title: '正在生成回复，请先停止当前回答', icon: 'none' })
					return false
				}
				const generation = ++this._replyGeneration
				this.typing = true
				this.scrollToBottom('msg-typing')
				if (this.config.engine === 'echo') {
					this.startEcho(text, generation)
					return true
				}
				await this.replyOnline(text, generation)
				return true
			},
			startEcho(text, generation) {
				this.echoTimer = setTimeout(() => {
					this.echoTimer = null
					if (generation !== this._replyGeneration) return
					this.typing = false
					this.typeReply(this.echo(text), [])
				}, this.effectiveDelay())
			},
			/* ================= SocketTask 持久长连接与流式问答 ================= */
			initSocket() {
				if (this.socketClient) {
					try {
						this.socketClient.destroy()
					} catch (e) {}
					this.socketClient = null
				}
				this.socketClient = createChatSocketClient({
					onStateChange: (state) => {
						this.wsStatus = state
						// 服务端在连接关闭时会中止该连接上的生成；首帧后断线也必须由客户端统一收尾
						if ((state === 'reconnecting' || state === 'closed') && this._currentWsReqId) {
							this.interruptWsReply('连接已断开，回复未完成，请重试')
						}
					},
					onMessage: (frame) => {
						this.handleWsMessage(frame)
					},
					onError: () => {
						// 内部已自动流转为 fallback / closed，并调度指数退避重连
					}
				})
			},
			handleWsMessage(frame) {
				if (!frame || typeof frame !== 'object') return
				const type = frame.type

				if (type === 'welcome') {
					if (Array.isArray(frame.models) && frame.models.length && (!this.models || !this.models.length)) {
						this.models = frame.models
					}
					return
				}

				if (frame.reqId && frame.reqId !== this._currentWsReqId) {
					return
				}

				if (this._wsFallbackTimer) {
					clearTimeout(this._wsFallbackTimer)
					this._wsFallbackTimer = null
				}

				if (type === 'tool_start') {
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						if (!Array.isArray(item.toolCalls)) item.toolCalls = []
						const exists = item.toolCalls.find((t) => t.callId && t.callId === frame.callId)
						if (!exists) {
							item.toolCalls.push({
								callId: frame.callId || ('tc_' + item.toolCalls.length),
								tool: frame.tool || '',
								label: frame.label || frame.tool || '调用工具',
								argsSummary: frame.argsSummary || '',
								status: 'running',
								ok: true,
								cached: false,
								durationMs: 0,
								summary: '正在请求数据…'
							})
						}
						item.toolsOpen = true
						item.statusText = '正在调用：' + (frame.label || frame.tool) + (frame.argsSummary ? '（' + frame.argsSummary + '）' : '')
						this.scrollToBottom('msg-' + item.id)
					}
					return
				}

				if (type === 'tool_done') {
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						if (!Array.isArray(item.toolCalls)) item.toolCalls = []
						const found = item.toolCalls.find((t) => t.callId && t.callId === frame.callId)
						const nextState = {
							callId: frame.callId || ('tc_' + item.toolCalls.length),
							tool: frame.tool || '',
							label: frame.label || frame.tool || '工具',
							argsSummary: frame.argsSummary || '',
							status: frame.ok ? 'done' : 'warn',
							ok: Boolean(frame.ok),
							cached: Boolean(frame.cached),
							durationMs: Number(frame.durationMs) || 0,
							summary: frame.summary || (frame.ok ? '调用完成' : '已安全降级')
						}
						if (found) {
							Object.assign(found, nextState)
						} else {
							item.toolCalls.push(nextState)
						}
						this.scrollToBottom('msg-' + item.id)
					}
					return
				}

				if (type === 'status') {
					// 后端阶段提示：正在检索知识库 / 正在思考
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						item.statusText = String(frame.text || frame.message || frame.stage || '').trim()
						this.scrollToBottom('msg-' + item.id)
					}
					return
				}

				if (type === 'reasoning') {
					// 思考过程：累积到气泡上方的折叠卡片里
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						const piece = String(frame.delta || frame.content || frame.text || '')
						if (piece) item.reasoning = (item.reasoning || '') + piece
						item.thinkingOpen = true
						this.scrollToBottom('msg-' + item.id)
					}
					return
				}

				if (type === 'refs') {
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						item.refs = this.normalizeRefs(frame.refs)
						this.scrollToBottom('msg-' + item.id)
					}
					return
				}

				if (type === 'delta') {
					const delta = frame.content || ''
					if (!delta) return
					const target = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (target && !target.content) target.statusText = 'DeepSeek 正在组织回答…'
					this._pendingDelta = (this._pendingDelta || '') + delta
					if (!this._throttleTimer) {
						this._throttleTimer = setInterval(() => {
							this.flushDelta()
						}, 48)
					}
					return
				}

				if (type === 'done') {
					if (this._throttleTimer) {
						clearInterval(this._throttleTimer)
						this._throttleTimer = null
					}
					this.flushDelta()
					let hadTools = false
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						if (frame.reply && !item.content) {
							item.content = frame.reply
						}
						item.mdBlocks = this.parseMarkdown(item.content)
						item.statusText = ''
						if (frame.refs && (!item.refs || !item.refs.length)) {
							item.refs = this.normalizeRefs(frame.refs)
						}
						if (Array.isArray(frame.sources) && frame.sources.length) {
							item.sources = frame.sources
						}
						if (Array.isArray(frame.actions) && frame.actions.length) {
							item.actions = frame.actions
						}
						if (Array.isArray(frame.toolTrace) && frame.toolTrace.length && (!item.toolCalls || !item.toolCalls.length)) {
							item.toolCalls = frame.toolTrace.map((t) => Object.assign({ status: t.ok ? 'done' : 'warn' }, t))
						}
						hadTools = Array.isArray(item.toolCalls) && item.toolCalls.length > 0
						item.typing = false
						this.scrollToBottom('msg-' + item.id)
					}
					this._currentWsReqId = null
					this._currentWsTargetMsgId = null
					this.typingId = 0
					this.requesting = false
					this.typing = false
					if (hadTools) playFeedback('sonar', { haptic: true })
					return
				}

				if (type === 'aborted') {
					if (this._throttleTimer) {
						clearInterval(this._throttleTimer)
						this._throttleTimer = null
					}
					this.flushDelta()
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						item.typing = false
						item.stopped = true
						this.scrollToBottom('msg-' + item.id)
					}
					this._currentWsReqId = null
					this._currentWsTargetMsgId = null
					this.typingId = 0
					this.requesting = false
					this.typing = false
					return
				}

				if (type === 'error') {
					if (this._throttleTimer) {
						clearInterval(this._throttleTimer)
						this._throttleTimer = null
					}
					const targetId = this._currentWsTargetMsgId
					const item = this.messageList.find((m) => m.id === targetId)
					this._currentWsReqId = null
					this._currentWsTargetMsgId = null
					this.typingId = 0
					this.requesting = false
					this.typing = false

					if (item && item.content) {
						item.typing = false
						uni.showToast({ title: frame.message || '回复中断', icon: 'none' })
					} else {
						if (targetId) this.removeMessage(targetId)
						const errCode = Number(frame.code) || 0
						if (errCode === 1004) {
							this.userStore.clearSession()
							this.wasLoggedIn = false
							this.pushError({ code: errCode, message: frame.message || '请先登录后再使用 AI 智能问答功能' }, this._currentSendText || '')
							return
						}
						// 参数校验与限流错误直接展示提示气泡，避免回退 HTTP 造成二次限流累加
						if (errCode > 0 && errCode < 1010) {
							this.pushError({ code: errCode, message: frame.message || '请求未通过校验' }, this._currentSendText || '')
						} else {
							this.replyOnlineHttp(this._currentSendText || '', this._replyGeneration)
						}
					}
				}
			},
			/**
			 * WebSocket 连接中断或主动销毁时收尾当前流式回复：
			 * flush 已收到的 delta、清 throttle/fallback 定时器、复位生成状态，并保留可重试入口。
			 */
			interruptWsReply(message = '连接已断开，回复未完成，请重试') {
				if (!this._currentWsReqId) return
				if (this._wsFallbackTimer) {
					clearTimeout(this._wsFallbackTimer)
					this._wsFallbackTimer = null
				}
				if (this._throttleTimer) {
					clearInterval(this._throttleTimer)
					this._throttleTimer = null
				}
				this.flushDelta()
				const targetId = this._currentWsTargetMsgId
				this._currentWsReqId = null
				this._currentWsTargetMsgId = null
				this.typingId = 0
				this.requesting = false
				this.typing = false
				const item = this.messageList.find((m) => m.id === targetId)
				if (item) {
					item.typing = false
					item.statusText = ''
					if (item.content) {
						item.interrupted = true
						this.scrollToBottom('msg-' + item.id)
					} else {
						this.removeMessage(item.id)
					}
				}
				this.pushError({ message }, this._currentSendText || '')
			},
			flushDelta() {
				if (!this._pendingDelta) return
				const chunk = this._pendingDelta
				this._pendingDelta = ''
				const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
				if (item) {
					item.content = (item.content || '') + chunk
					item.typing = true
					// 正文一开始输出，思考卡与工具轨迹自动折叠，正文优先
					item.thinkingOpen = false
					item.toolsOpen = false
					item.mdBlocks = this.parseMarkdown(item.content)
					this.scrollToBottom('msg-' + item.id)
				}
			},
			sendViaWebSocket(text, generation = this._replyGeneration) {
				try {
					if (generation !== this._replyGeneration) return false
					const reqId = 'req_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)
					this._currentWsReqId = reqId
					this._pendingDelta = ''
					this.requesting = true

					// 立即挂载 AI 专属气泡，展示思考与流式吐字状态。
					// 后端若没有下发 status 消息，就用本地阶段文案兜底，
					// 保证"先看到正在检索 → 再看到正文"的节奏始终存在。
					const targetId = this.pushMessage('ai', '', {
						typing: true,
						refs: [],
						toolCalls: [],
						toolsOpen: true,
						sources: [],
						actions: [],
						statusText: this.config.enableTools ? '正在规划工具与检索知识库…' : '正在检索海洋图鉴知识库…',
						thinkingOpen: true
					})
					this._currentWsTargetMsgId = targetId
					this.typingId = targetId
					this.typing = false

					const payload = {
						type: 'chat',
						reqId: reqId,
						token: (this.userStore && this.userStore.token) || '',
						model: this.currentModel,
						enableRag: !!this.config.enableRag,
						enableTools: !!this.config.enableTools,
						geoContext: this.locationStore.aiGeoPayload,
						messages: this.buildHistory(),
						options: {
							temperature: this.config.temperature,
							maxTokens: this.config.maxTokens,
							systemPrompt: this.config.systemPrompt
						}
					}

					const ok = this.socketClient.send(payload)
					if (!ok) {
						this.removeMessage(targetId)
						this._currentWsReqId = null
						this._currentWsTargetMsgId = null
						this.typingId = 0
						this.requesting = false
						return false
					}

					// 6.5s 假死保护：若连服务端首帧 status/tool_start/refs 都未收到，主动 abort 并无缝回退 HTTP
					if (this._wsFallbackTimer) clearTimeout(this._wsFallbackTimer)
					this._wsFallbackTimer = setTimeout(() => {
						this._wsFallbackTimer = null
						if (generation === this._replyGeneration && this._currentWsReqId === reqId && !this._pendingDelta) {
							try {
								if (this.socketClient) this.socketClient.send({ type: 'abort', reqId: reqId })
							} catch (e) {}
							this.removeMessage(targetId)
							this._currentWsReqId = null
							this._currentWsTargetMsgId = null
							this.typingId = 0
							this.requesting = false
							this.replyOnlineHttp(text, generation)
						}
					}, 6500)

					return true
				} catch (e) {
					return false
				}
			},
			async waitForSocketReady(maxWaitMs = 1500) {
				if (!this.socketClient) return false
				if (this.socketClient.getState() === 'open') return true
				if (this.socketClient.getState() !== 'connecting') return false
				const deadline = Date.now() + maxWaitMs
				while (Date.now() < deadline) {
					await this.sleep(60)
					if (!this.socketClient) return false
					const st = this.socketClient.getState()
					if (st === 'open') return true
					if (st !== 'connecting') return false
				}
				return this.socketClient && this.socketClient.getState() === 'open'
			},
			async replyOnline(text, generation) {
				if (!this.isLoggedIn) {
					this.typing = false
					this.requesting = false
					uni.showToast({ title: '请先登录后使用 AI 问答', icon: 'none' })
					this.goLogin()
					return
				}
				if (generation !== this._replyGeneration) return
				this._currentSendText = text
				const isCustom = this.config.engine === 'llm' && this.config.providerMode === 'custom'

				// 1. 若为自定义供应商模式 (BYOK)，直接经 requestExternal HTTP 走对应 OpenAI / Anthropic 协议
				if (isCustom) {
					await this.replyOnlineHttp(text, generation)
					return
				}

				// 2. 云端托管模式：若刚从详情页「问问 AI」跳入仍在握手中，短暂等待握手完成以优先走持久流式通道
				const wsReady = await this.waitForSocketReady(1500)
				if (generation !== this._replyGeneration) return
				if (wsReady) {
					const sent = this.sendViaWebSocket(text, generation)
					if (sent) return
				}

				// 3. 长连接未就绪或发送失败：自动无缝回退 HTTP POST /api/ai/chat
				if (generation !== this._replyGeneration) return
				await this.replyOnlineHttp(text, generation)
			},
			async replyOnlineHttp(text, generation = this._replyGeneration) {
				if (generation !== this._replyGeneration) return
				this.requesting = true
				this.typing = true
				this.scrollToBottom('msg-typing')
				try {
					const isCustom = this.config.engine === 'llm' && this.config.providerMode === 'custom'
					const customProvider = isCustom ? {
						protocol: this.config.customProvider.protocol || 'openai',
						baseUrl: this.config.customProvider.baseUrl || '',
						apiKey: this.rawApiKey || ''
					} : null

					const data = await requestChat(this.buildHistory(), {
						model: this.currentModel,
						enableRag: this.config.enableRag,
						enableTools: !!this.config.enableTools,
						geoContext: this.locationStore.aiGeoPayload,
						options: {
							temperature: this.config.temperature,
							maxTokens: this.config.maxTokens,
							systemPrompt: this.config.systemPrompt
						},
						customProvider: customProvider,
						onTask: (task) => {
							if (generation !== this._replyGeneration) return
							this.currentTask = task
						}
					})
					if (generation !== this._replyGeneration) return
					this.requesting = false
					this.typing = false
					this.currentTask = null
					this.typeReply(String((data && data.reply) || ''), this.normalizeRefs(data && data.refs), {
						sources: (data && Array.isArray(data.sources)) ? data.sources : [],
						actions: (data && Array.isArray(data.actions)) ? data.actions : [],
						toolTrace: (data && Array.isArray(data.toolTrace)) ? data.toolTrace : []
					})
					if (data && Array.isArray(data.toolTrace) && data.toolTrace.length) {
						playFeedback('sonar', { haptic: true })
					}
				} catch (error) {
					if (generation !== this._replyGeneration) return
					this.requesting = false
					this.typing = false
					this.currentTask = null
					if (error && error.aborted) {
						this.pushMessage('ai', '', { stopped: true })
						return
					}
					if (error && (error.code === 1004 || error.statusCode === 401)) {
						this.userStore.clearSession()
						this.wasLoggedIn = false
						this.pushError({ code: 1004, message: (error && error.message) || '登录已过期，请重新登录后继续提问' }, text)
						return
					}
					this.pushError(error, text)
				} finally {
					// 只有当前代次才允许复位共享状态；迟到的旧响应/异常不得覆盖新回复
					if (generation === this._replyGeneration) {
						this.requesting = false
						this.typing = false
						this.currentTask = null
					}
				}
			},
			pushError(error, text) {
				const code = Number(error && error.code)
				const reason = (error && error.message) || '请求失败'
				playFeedback('error', { haptic: true })
				this.pushMessage('ai', '⚠️ ' + reason, {
					error: true,
					retryText: text,
					fallback: code === 1010 || code === 1011 || code === 1012
				})
			},
			normalizeRefs(refs) {
				if (!Array.isArray(refs)) return []
				return refs
					.filter((item) => item && item.id !== undefined && item.id !== null)
					.map((item) => ({
						id: item.id,
						name: item.name || '未命名词条',
						latinName: item.latinName || '',
						thumb: resolveMediaUrl(item.thumb || item.image, item.id),
						iucn: item.iucn || (item.iucnCode ? { code: item.iucnCode, label: item.iucnLabel || '' } : null)
					}))
					.slice(0, 4)
			},
			typeReply(fullText, refs, meta = {}) {
				const text = String(fullText || '')
				const trace = Array.isArray(meta.toolTrace)
					? meta.toolTrace.map((t) => Object.assign({ status: t.ok ? 'done' : 'warn' }, t))
					: []
				// 防御性收尾任何遗留的打字机句柄，避免旧 interval 继续写消息或覆盖新回复
				if (this.typingTimer) {
					clearInterval(this.typingTimer)
					this.typingTimer = null
					const previous = this.messageList.find((m) => m.id === this.typingId)
					if (previous) {
						previous.typing = false
						previous.stopped = true
					}
				}
				const id = this.pushMessage('ai', '', {
					typing: true,
					refs: Array.isArray(refs) ? refs : [],
					toolCalls: trace,
					toolsOpen: false,
					sources: Array.isArray(meta.sources) ? meta.sources : [],
					actions: Array.isArray(meta.actions) ? meta.actions : []
				})
				this.typingId = id
				this.scrollToBottom('msg-' + id)
				if (!text) {
					this.typingId = 0
					return
				}
				let shown = 0
				this.typingTimer = setInterval(() => {
					const item = this.messageList.find((m) => m.id === id)
					if (!item) {
						this.finishTyping(id)
						return
					}
					shown = Math.min(text.length, shown + TYPE_CHUNK)
					item.content = text.slice(0, shown)
					item.mdBlocks = this.parseMarkdown(item.content)
					item.typing = shown < text.length
					this.scrollToBottom('msg-' + id)
					if (shown >= text.length) this.finishTyping(id)
				}, TYPE_INTERVAL)
			},
			finishTyping(id) {
				if (id !== undefined && this.typingId !== id) return
				if (this.typingTimer) {
					clearInterval(this.typingTimer)
					this.typingTimer = null
				}
				const item = this.messageList.find((m) => m.id === this.typingId)
				if (item) item.typing = false
				this.typingId = 0
			},
			stopGeneration() {
				// 使仍在等待 Socket 握手或 echo 延迟的旧异步流程失效
				this._replyGeneration = (this._replyGeneration || 0) + 1
				if (this._wsFallbackTimer) {
					clearTimeout(this._wsFallbackTimer)
					this._wsFallbackTimer = null
				}
				if (this._currentWsReqId && this.socketClient) {
					try {
						this.socketClient.send({
							type: 'abort',
							reqId: this._currentWsReqId
						})
					} catch (e) {}
				}
				if (this._throttleTimer) {
					clearInterval(this._throttleTimer)
					this._throttleTimer = null
				}
				this.flushDelta()
				if (this._currentWsTargetMsgId) {
					const item = this.messageList.find((m) => m.id === this._currentWsTargetMsgId)
					if (item) {
						item.typing = false
						item.stopped = true
					}
					this._currentWsReqId = null
					this._currentWsTargetMsgId = null
				}
				if (this.typingId) {
					if (this.typingTimer) {
						clearInterval(this.typingTimer)
						this.typingTimer = null
					}
					const item = this.messageList.find((m) => m.id === this.typingId)
					if (item) {
						item.typing = false
						item.stopped = true
					}
					this.typingId = 0
				}
				if (this.echoTimer) {
					clearTimeout(this.echoTimer)
					this.echoTimer = null
					this.typing = false
					this.pushMessage('ai', '', { stopped: true })
					return
				}
				if (this.requesting && this.currentTask) {
					try {
						this.currentTask.abort()
					} catch (e) {}
					this.currentTask = null
				}
				this.requesting = false
				this.typing = false
			},
			retry(item) {
				if (this.isGenerating) {
					uni.showToast({ title: '正在生成回复，请先停止当前回答', icon: 'none' })
					return
				}
				const text = item.retryText || ''
				if (!text) return
				this.removeMessage(item.id)
				this.startReply(text)
			},
			useFallback(item) {
				if (this.isGenerating) {
					uni.showToast({ title: '正在生成回复，请先停止当前回答', icon: 'none' })
					return
				}
				this.config.engine = 'echo'
				this.saveConfig()
				this.removeMessage(item.id)
				this.startReply(item.retryText || '')
				uni.showToast({ title: '已改用本地复读', icon: 'none' })
			},
			newSession() {
				this.stopGeneration()
				this.resetSession()
				uni.showToast({ title: '已新建会话', icon: 'success' })
			},
			clearMessages() {
				this.stopGeneration()
				this.resetSession()
				uni.showToast({ title: '会话已清空', icon: 'success' })
			},
			onInputFocus() {
				this.inputFocus = true
				this.scrollToBottom('msg-typing')
			},
			onInputBlur() {
				this.inputFocus = false
			},
			goBack() {
				back()
			}
		}
	}
</script>

<style scoped>
	/* ==================== 骨架：手机整屏 / 电脑居中卡片 ==================== */
	.chat-page {
		display: flex;
		justify-content: center;
		min-height: 100vh;
		background: transparent;
		background-color: transparent;
	}

	.chat-shell {
		position: relative;
		display: flex;
		flex-direction: column;
		width: 100%;
		height: 100vh;
		height: 100dvh;
		background: transparent;
		background-color: transparent;
		overflow: hidden;
	}

	@media (min-width: 768px) {
		.chat-page {
			padding: 28px 16px;
			box-sizing: border-box;
		}

		.chat-shell {
			width: 880px;
			max-width: 100%;
			height: calc(100vh - 56px);
			height: calc(100dvh - 56px);
			max-height: 900px;
			border-radius: 20px;
			border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.14));
			box-shadow: var(--cxk-surface-shadow, 0 20px 60px rgba(16, 58, 74, 0.18));
		}
	}

	/* ==================== 顶部栏 ==================== */
	.chat-header {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		padding: calc(var(--status-bar-height, 0px) + 12px) 14px 12px;
		background: var(--cxk-hero-bg, linear-gradient(135deg, #0b4f6c 0%, #0e7490 55%, #1496b7 100%));
		border-bottom: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		position: sticky;
		top: 0;
		z-index: 10;
	}

	.header-side {
		width: 42px;
		height: 42px;
		display: flex;
		align-items: center;
		justify-content: center;
		border-radius: 50%;
		background-color: rgba(255, 255, 255, 0.16);
	}

	.header-actions {
		display: flex;
	}

	.header-actions .header-side {
		margin-left: 8px;
	}

	.back-icon {
		font-size: 28px;
		line-height: 1;
		color: #ffffff;
		margin-top: -4px;
	}

	.header-icon {
		font-size: 18px;
		line-height: 1;
		color: #ffffff;
	}

	.header-center {
		flex: 1;
		min-width: 0;
		text-align: center;
	}

	.header-title {
		font-size: 18px;
		font-weight: 700;
		color: #ffffff;
		letter-spacing: 1px;
	}

	.header-sub-row {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		margin-top: 3px;
		overflow: hidden;
	}

	.header-sub-sep {
		color: rgba(255, 255, 255, 0.4);
		font-size: 11px;
	}

	.header-sub-text {
		font-size: 11.5px;
		color: #A3DFEA;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		max-width: 140px;
	}

	.ws-status-badge {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 7px;
		border-radius: 10px;
		font-size: 10.5px;
		line-height: 1;
		background: rgba(255, 255, 255, 0.12);
		white-space: nowrap;
		flex-shrink: 0;
	}

	.ws-status-dot {
		width: 6px;
		height: 6px;
		border-radius: 50%;
		flex-shrink: 0;
	}

	/* open 状态：翠绿呼吸圆点 TCP 长连接在线 */
	.ws-status-badge.is-open {
		background: rgba(16, 185, 129, 0.2);
		color: #6ee7b7;
		border: 1px solid rgba(16, 185, 129, 0.4);
	}
	.ws-status-badge.is-open .ws-status-dot {
		background-color: #10b981;
		box-shadow: 0 0 6px #10b981;
		animation: dot-pulse 2s infinite ease-in-out;
	}

	/* connecting / reconnecting 状态：琥珀圆点 长连接同步中… */
	.ws-status-badge.is-connecting {
		background: rgba(245, 158, 11, 0.2);
		color: #fcd34d;
		border: 1px solid rgba(245, 158, 11, 0.4);
	}
	.ws-status-badge.is-connecting .ws-status-dot {
		background-color: #f59e0b;
		box-shadow: 0 0 5px #f59e0b;
	}

	/* 回退 / 兼容状态：冰蓝圆点 HTTP 兼容通道 */
	.ws-status-badge.is-fallback {
		background: rgba(56, 189, 248, 0.16);
		color: #bae6fd;
		border: 1px solid rgba(56, 189, 248, 0.32);
	}
	.ws-status-badge.is-fallback .ws-status-dot {
		background-color: #38bdf8;
	}

	/* 离线复读状态：灰蓝圆点 离线复读引擎 */
	.ws-status-badge.is-offline {
		background: rgba(148, 163, 184, 0.2);
		color: #cbd5e1;
		border: 1px solid rgba(148, 163, 184, 0.32);
	}
	.ws-status-badge.is-offline .ws-status-dot {
		background-color: #94a3b8;
	}

	@keyframes dot-pulse {
		0%, 100% {
			transform: scale(1);
			opacity: 1;
		}
		50% {
			transform: scale(1.35);
			opacity: 0.65;
		}
	}

	.header-sub {
		margin-top: 3px;
		font-size: 11.5px;
		color: #A3DFEA;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	/* ==================== 消息列表 ==================== */
	.message-list {
		flex: 1;
		height: 0;
		min-height: 0;
	}

	.list-pad {
		height: 12px;
	}

	.message-item {
		display: flex;
		align-items: flex-start;
		padding: 6px 14px;
	}

	.message-item.user {
		flex-direction: row-reverse;
	}

	.avatar {
		flex-shrink: 0;
		width: 34px;
		height: 34px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 18px;
		border-radius: 50%;
		background-color: var(--cxk-surface-elevated, #ffffff);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		box-shadow: var(--cxk-surface-shadow, 0 2px 6px rgba(26, 75, 92, 0.06));
	}

	.message-content {
		display: flex;
		flex-direction: column;
		max-width: 76%;
		margin: 0 10px;
	}

	.message-item.user .message-content {
		align-items: flex-end;
	}

	.message-text {
		display: inline-block;
		padding: 10px 14px;
		font-size: 15px;
		line-height: 1.6;
		word-break: break-word;
		border-radius: 14px;
		user-select: text;
		white-space: pre-wrap;
	}

	.message-item.ai .message-text {
		color: var(--cxk-text-main, #0f2942);
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-top-left-radius: 4px;
		box-shadow: var(--cxk-surface-shadow, 0 2px 8px rgba(26, 75, 92, 0.05));
	}

	.message-item.user .message-text {
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0E8C9E 0%, #12A4B8 100%));
		border-top-right-radius: 4px;
		box-shadow: 0 4px 12px rgba(14, 140, 158, 0.24);
	}

	.message-item.ai .message-text.is-error {
		color: #b42318;
		background-color: #fef3f2;
		border-color: #fecdca;
	}

	[data-texture="abyss"] .message-item.ai .message-text.is-error {
		color: #fca5a5;
		background-color: rgba(127, 29, 29, 0.38);
		border-color: rgba(248, 113, 113, 0.45);
	}

	.stopped-text {
		color: var(--cxk-text-muted, #647d96);
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px dashed var(--cxk-surface-border, rgba(14, 116, 144, 0.2));
	}

	.message-meta {
		gap: 12rpx;
		display: flex;
		align-items: center;
		margin-top: 4px;
	}

	.stopped-tag {
		margin-right: 8px;
		padding: 1px 8px;
		font-size: 11px;
		color: var(--cxk-text-muted, #647d96);
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 999px;
	}

	.message-time {
		font-size: 11px;
		color: var(--cxk-text-muted, #647d96);
	}

	.error-actions {
		display: flex;
		margin-top: 6px;
	}

	.error-link {
		margin-right: 14px;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
	}

	.typing-text {
		color: var(--cxk-text-muted, #647d96);
	}

	.dot {
		opacity: 0.25;
		animation: dotFade 1.2s infinite;
	}

	.dot:nth-child(2) {
		animation-delay: 0.2s;
	}

	.dot:nth-child(3) {
		animation-delay: 0.4s;
	}

	@keyframes dotFade {
		0%, 100% { opacity: 0.2; }
		50% { opacity: 1; }
	}

	/* ==================== 建议问题 ==================== */
	.suggest-bar {
		flex-shrink: 0;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		padding: 6px 14px 8px;
	}

	.suggest-label {
		margin-right: 8px;
		font-size: 12px;
		color: var(--cxk-text-muted, #647d96);
	}

	.suggest-chip {
		margin: 3px 8px 3px 0;
		padding: 7px 13px;
		font-size: 12.5px;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1px solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999px;
	}

	/* ==================== 输入栏 ==================== */
	.input-bar {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		padding: 10px 14px calc(env(safe-area-inset-bottom) + 10px);
		background-color: var(--cxk-surface-elevated, #ffffff);
		border-top: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.chat-input {
		flex: 1;
		min-width: 0;
		height: 42px;
		padding: 0 16px;
		font-size: 15px;
		color: var(--cxk-text-main, #0f2942);
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 21px;
		box-sizing: border-box;
	}

	.cxk-placeholder {
		color: var(--cxk-text-muted, #647d96);
	}

	.send-btn {
		flex-shrink: 0;
		margin-left: 10px;
		height: 42px;
		padding: 0 20px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 15px;
		font-weight: 600;
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0E8C9E 0%, #1A4B5C 100%));
		border-radius: 21px;
		box-shadow: 0 4px 12px rgba(14, 140, 158, 0.28);
	}

	.send-btn.is-stop {
		background: linear-gradient(135deg, #F2695A 0%, #C0392B 100%);
		box-shadow: 0 4px 12px rgba(242, 105, 90, 0.32);
	}

	.send-btn.is-disabled {
		color: var(--cxk-text-muted, #647d96);
		background: var(--cxk-skeleton-bg, #e2eef4);
		box-shadow: none;
	}

	/* ==================== 设置抽屉 ==================== */
	.config-mask {
		position: absolute;
		left: 0;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 20;
		background-color: rgba(4, 16, 28, 0.56);
	}

	.config-panel {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 21;
		display: flex;
		flex-direction: column;
		height: 82%;
		max-height: 82%;
		overflow: hidden;
		background-color: var(--cxk-surface-elevated, #ffffff);
		border-top: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 18px 18px 0 0;
		box-shadow: var(--cxk-surface-shadow, 0 -12px 40px rgba(11, 38, 48, 0.22));
		transform: translateY(103%);
		transition: transform 0.28s ease;
	}

	.config-panel.is-open {
		transform: translateY(0);
	}

	.panel-head {
		flex-shrink: 0;
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		padding: 16px 18px 12px;
		border-bottom: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.panel-title {
		font-size: 17px;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.panel-tip {
		margin-top: 3px;
		font-size: 11.5px;
		color: var(--cxk-text-muted, #647d96);
	}

	.panel-close {
		font-size: 16px;
		color: var(--cxk-text-muted, #647d96);
		padding: 2px 6px;
	}

	.panel-body {
		flex: 1;
		height: 0;
		min-height: 0;
		overflow: hidden;
	}

	.panel-inner {
		padding: 2px 18px 6px;
	}

	.field {
		padding: 13px 0;
		border-bottom: 1px dashed var(--cxk-surface-border, rgba(14, 116, 144, 0.16));
	}

	.field-label {
		font-size: 14px;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
		margin-bottom: 10px;
	}

	.field-value {
		font-size: 12.5px;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
	}

	.field-tip {
		margin-top: 8px;
		font-size: 11.5px;
		line-height: 1.6;
		color: var(--cxk-text-muted, #647d96);
	}

	.field-preview {
		margin-top: 10px;
		padding: 9px 12px;
		font-size: 13px;
		color: var(--cxk-text-sub, #3b5978);
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px dashed var(--cxk-surface-border, rgba(14, 116, 144, 0.22));
		border-radius: 10px;
	}

	.engine-row {
		display: flex;
	}

	.engine-card {
		flex: 1;
		display: flex;
		flex-direction: column;
		padding: 11px 12px;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 12px;
		margin-right: 8px;
	}

	.engine-card:last-child {
		margin-right: 0;
	}

	.engine-card.is-active {
		border-color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		box-shadow: 0 4px 12px rgba(14, 140, 158, 0.14);
	}

	.engine-name {
		font-size: 13.5px;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.engine-desc {
		margin-top: 4px;
		font-size: 11px;
		line-height: 1.5;
		color: var(--cxk-text-muted, #647d96);
	}

	.style-row {
		display: flex;
		flex-wrap: wrap;
	}

	.style-chip {
		margin: 0 8px 8px 0;
		padding: 7px 14px;
		font-size: 12.5px;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1px solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999px;
	}

	.style-chip.is-active {
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
	}

	.delay-slider {
		margin: 0 4px;
	}

	.panel-foot {
		flex-shrink: 0;
		display: flex;
		padding: 12px 18px calc(env(safe-area-inset-bottom) + 14px);
		background-color: var(--cxk-surface-elevated, #ffffff);
		border-top: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.foot-btn {
		flex: 1;
		height: 42px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 14px;
		font-weight: 600;
		border-radius: 12px;
		margin-right: 10px;
	}

	.foot-btn:last-child {
		margin-right: 0;
	}

	.foot-btn.ghost {
		color: var(--cxk-text-main, #0f2942);
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.foot-btn.primary {
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
	}
	/* ================= 知识库引用卡片与 AI 免责提示 ================= */
	.refs-block {
		margin-top: 14rpx;
		padding: 16rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 14rpx;
	}

	.refs-title {
		font-size: 22rpx;
		font-weight: 600;
		color: var(--cxk-text-sub, #3b5978);
		margin-bottom: 12rpx;
	}

	.refs-list {
		display: flex;
		flex-direction: column;
		gap: 10rpx;
	}

	.ref-card {
		display: flex;
		align-items: center;
		padding: 10rpx;
		background-color: var(--cxk-surface-elevated, #ffffff);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 12rpx;
	}

	.ref-card:active {
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
	}

	.ref-img {
		width: 64rpx;
		height: 64rpx;
		border-radius: 10rpx;
		background-color: var(--cxk-skeleton-bg, #e2eef4);
		flex-shrink: 0;
	}

	.ref-info {
		flex: 1;
		min-width: 0;
		margin-left: 12rpx;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10rpx;
	}

	.ref-name {
		font-size: 24rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.ai-disclaimer {
		display: block;
		margin-top: 10rpx;
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.chat-login-guard {
		flex-shrink: 0;
		display: flex;
		flex-direction: column;
		gap: 10rpx;
		padding: 16rpx 24rpx;
		background-color: var(--cxk-surface, rgba(255, 255, 255, 0.94));
		border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.guard-row {
		display: flex;
		align-items: center;
		justify-content: center;
	}

	.guard-msg {
		font-size: 23rpx;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
	}

	.guard-btn-row {
		display: flex;
		gap: 16rpx;
	}

	.guard-btn {
		flex: 1;
		height: 64rpx;
		border-radius: 32rpx;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 24rpx;
		font-weight: 600;
	}

	.guard-btn.primary {
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
	}

	.guard-btn.secondary {
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-surface-elevated, #ffffff);
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.25));
	}

	.compliance-bar {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		box-sizing: border-box;
		padding: 8rpx 24rpx 4rpx;
		background-color: var(--cxk-surface-elevated, #ffffff);
		border-top: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.compliance-text {
		font-size: 20rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.mode-row {
		display: flex;
		gap: 8px;
	}

	.mode-row .engine-card {
		flex: 1;
		margin-right: 0;
		padding: 10px 8px;
		text-align: center;
		align-items: center;
	}

	.mode-row .engine-name {
		font-size: 13px;
	}

	.mode-row .engine-desc {
		font-size: 10.5px;
	}

	.preset-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.preset-chip {
		padding: 6px 12px;
		font-size: 12px;
		color: var(--cxk-chip-text, #0f2942);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1px solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 999px;
	}

	.preset-chip.is-active {
		color: var(--cxk-chip-active-text, #ffffff);
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		border-color: transparent;
		box-shadow: 0 2px 8px rgba(14, 140, 158, 0.2);
	}

	.protocol-row {
		display: flex;
		gap: 8px;
	}

	.protocol-btn {
		flex: 1;
		padding: 8px 10px;
		font-size: 11.5px;
		text-align: center;
		color: var(--cxk-text-sub, #3b5978);
		background-color: var(--cxk-chip-bg, rgba(255, 255, 255, 0.9));
		border: 1px solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		border-radius: 8px;
	}

	.protocol-btn.is-active {
		color: var(--cxk-accent, #0e7490);
		font-weight: 600;
		border-color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
	}

	.input-wrap {
		position: relative;
		display: flex;
		align-items: center;
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 10px;
		padding: 0 10px;
		margin-top: 4px;
	}

	.cfg-input {
		flex: 1;
		height: 38px;
		font-size: 12.5px;
		color: var(--cxk-text-main, #0f2942);
	}

	.key-wrap {
		padding-right: 4px;
	}

	.eye-btn {
		padding: 6px 8px;
		font-size: 14px;
		color: var(--cxk-text-muted, #647d96);
	}

	.action-btn-row {
		display: flex;
		gap: 10px;
		margin-top: 10px;
	}

	.action-btn {
		flex: 1;
		height: 36px;
		display: flex;
		align-items: center;
		justify-content: center;
		font-size: 12px;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1px solid var(--cxk-chip-border, rgba(14, 116, 144, 0.25));
		border-radius: 10px;
	}

	.action-btn.is-loading {
		opacity: 0.6;
	}

	.action-btn.primary-action {
		background: var(--cxk-chip-active-bg, linear-gradient(135deg, #0e7490 0%, #0284c7 100%));
		color: var(--cxk-chip-active-text, #ffffff);
		border: none;
	}

	.test-status-bar {
		display: flex;
		align-items: center;
		padding: 8px 12px;
		border-radius: 8px;
		margin-top: 8px;
		font-size: 12px;
	}

	.test-status-bar.is-success {
		background-color: #e8f5e9;
		color: #2e7d32;
		border: 1px solid #c8e6c9;
	}

	.test-status-bar.is-fail {
		background-color: #ffebee;
		color: #c62828;
		border: 1px solid #ffcdd2;
	}

	[data-texture="abyss"] .test-status-bar.is-success {
		background-color: rgba(18, 183, 106, 0.16);
		color: #6ee7b7;
		border-color: rgba(18, 183, 106, 0.36);
	}

	[data-texture="abyss"] .test-status-bar.is-fail {
		background-color: rgba(127, 29, 29, 0.36);
		color: #fca5a5;
		border-color: rgba(248, 113, 113, 0.44);
	}

	.test-icon {
		margin-right: 6px;
		font-size: 13px;
	}

	.test-text {
		flex: 1;
		line-height: 1.4;
	}

	.custom-model-input-wrap {
		margin-top: 8px;
	}

	.custom-model-input {
		color: var(--cxk-text-main, #0f2942);
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 1px dashed var(--cxk-chip-border, rgba(14, 116, 144, 0.25));
		border-radius: 8px;
		padding: 0 10px;
		height: 34px;
		font-size: 12px;
	}

	.switch-field {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.switch-left {
		flex: 1;
		padding-right: 10px;
	}

	.no-margin {
		margin-bottom: 0 !important;
	}

	.slider-labels {
		display: flex;
		justify-content: space-between;
		font-size: 10.5px;
		color: var(--cxk-text-muted, #647d96);
		margin-top: 4px;
		padding: 0 4px;
	}

	.token-row {
		gap: 6px;
	}

	.token-row .style-chip {
		margin: 0;
		padding: 6px 14px;
	}

	.prompt-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		margin-bottom: 8px;
	}

	.reset-prompt-btn {
		font-size: 11.5px;
		color: var(--cxk-accent, #0e7490);
		padding: 2px 6px;
	}

	.textarea-wrap {
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 1px solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 10px;
		padding: 8px 10px;
	}

	.prompt-textarea {
		width: 100%;
		min-height: 54px;
		font-size: 12px;
		line-height: 1.5;
		color: var(--cxk-text-main, #0f2942);
	}

	.suggest-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 4rpx 8rpx;
	}

	.suggest-refresh {
		font-size: 21rpx;
		font-weight: 600;
		color: var(--cxk-accent, #0e7490);
		background-color: var(--cxk-accent-soft, rgba(14, 116, 144, 0.10));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.16));
		padding: 4rpx 16rpx;
		border-radius: 999rpx;
	}

	.suggest-list {
		display: flex;
		flex-wrap: wrap;
		gap: 12rpx;
	}
	/* ================= 气泡顶部独立操作栏（避免与思考过程开关重叠） ================= */
	.message-content {
		position: relative;
	}

	.bubble-head {
		display: flex;
		align-items: center;
		justify-content: flex-end;
		margin-bottom: 8rpx;
	}

	.bubble-tts {
		display: inline-flex;
		align-items: center;
		transform: scale(0.92);
		transform-origin: right center;
	}

	/* ================= 思考过程折叠卡 ================= */
	.thinking-card {
		margin: 4rpx 0 10rpx;
		padding: 14rpx 16rpx;
		border-radius: 14rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.thinking-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.thinking-title {
		font-size: 21rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
	}

	.thinking-toggle {
		font-size: 19rpx;
		color: var(--cxk-text-muted, #647d96);
	}

	.thinking-status {
		display: block;
		margin-top: 8rpx;
		font-size: 20rpx;
		color: var(--cxk-text-sub, #3b5978);
	}

	.thinking-body {
		display: block;
		margin-top: 8rpx;
		font-size: 20rpx;
		line-height: 1.6;
		color: var(--cxk-text-sub, #3b5978);
		white-space: pre-wrap;
	}

	/* ================= 轻量 Markdown 排版 ================= */
	.md-body {
		white-space: normal;
	}

	.md-h {
		display: block;
		margin: 10rpx 0 6rpx;
		font-size: 28rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.md-p {
		display: block;
		margin: 6rpx 0;
		line-height: 1.7;
	}

	.md-li {
		display: flex;
		align-items: flex-start;
		margin: 6rpx 0;
	}

	.md-dot {
		width: 22rpx;
		flex-shrink: 0;
		color: var(--cxk-accent, #0e7490);
		font-weight: 700;
	}

	.md-li-text {
		flex: 1;
		line-height: 1.7;
	}

	.md-bold {
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.chat-scene-bar {
		flex-shrink: 0;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12rpx;
		padding: 10rpx 22rpx;
		background-color: var(--cxk-surface-sub, rgba(14, 140, 158, 0.08));
		border-bottom: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}
	.chat-scene-left {
		flex: 1;
		min-width: 0;
		display: flex;
		align-items: center;
		gap: 6rpx;
	}
	.chat-scene-pin { font-size: 22rpx; flex-shrink: 0; }
	.chat-scene-text {
		font-size: 21rpx;
		color: var(--cxk-text-sub, #3b5978);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.chat-scene-right { display: flex; align-items: center; gap: 10rpx; flex-shrink: 0; }
	.chat-scene-toggle {
		font-size: 19rpx;
		padding: 4rpx 12rpx;
		border-radius: 999rpx;
		background: rgba(100, 116, 139, 0.14);
		color: var(--cxk-text-muted, #647d96);
		font-weight: 700;
	}
	.chat-scene-toggle.active {
		background: rgba(14, 140, 158, 0.18);
		color: var(--cxk-accent, #0e7490);
	}
	.chat-scene-go {
		font-size: 20rpx;
		font-weight: 700;
		color: var(--cxk-accent, #0e7490);
	}

	/* ================= v4.0 Agent 工具轨迹、联网引用与安全动作卡片 ================= */
	.tools-card {
		margin: 6rpx 0 14rpx;
		padding: 16rpx 18rpx;
		border-radius: 16rpx;
		background-color: var(--cxk-accent-soft, rgba(14, 140, 158, 0.08));
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.22));
	}

	.tools-head {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12rpx;
	}

	.tools-title-wrap {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		flex: 1;
		gap: 8rpx;
		min-width: 0;
	}

	.tools-title {
		font-size: 21rpx;
		font-weight: 700;
		line-height: 1.45;
		color: var(--cxk-accent, #0e7490);
	}

	.tools-badge {
		max-width: 100%;
		overflow: hidden;
		padding: 3rpx 10rpx;
		border-radius: 999rpx;
		background: var(--cxk-surface-elevated, rgba(255, 255, 255, 0.85));
		color: var(--cxk-text-sub, #3b5978);
		font-size: 18rpx;
		line-height: 1.35;
		font-family: var(--cxk-font-num, inherit);
		font-variant-numeric: tabular-nums;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tools-toggle {
		padding-top: 2rpx;
		font-size: 19rpx;
		line-height: 1.45;
		color: var(--cxk-text-muted, #647d96);
		flex-shrink: 0;
	}

	.tools-list {
		margin-top: 12rpx;
		display: flex;
		flex-direction: column;
		gap: 10rpx;
	}

	.tool-row {
		display: flex;
		align-items: flex-start;
		gap: 12rpx;
		padding: 10rpx 12rpx;
		border-radius: 12rpx;
		background: var(--cxk-surface-elevated, rgba(255, 255, 255, 0.84));
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
	}

	.tool-state {
		width: 28rpx;
		height: 28rpx;
		border-radius: 50%;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 18rpx;
		font-weight: 700;
		flex-shrink: 0;
		margin-top: 2rpx;
	}

	.tool-state.is-running {
		background: rgba(14, 140, 158, 0.16);
		color: #0e8c9e;
		animation: dot-pulse 1.2s infinite ease-in-out;
	}

	.tool-state.is-done {
		background: rgba(16, 185, 129, 0.16);
		color: #059669;
	}

	.tool-state.is-warn {
		background: rgba(245, 158, 11, 0.18);
		color: #b45309;
	}

	[data-texture="abyss"] .tool-state.is-running {
		background: rgba(56, 189, 248, 0.20);
		color: #7dd3fc;
	}

	[data-texture="abyss"] .tool-state.is-done {
		background: rgba(52, 211, 153, 0.18);
		color: #6ee7b7;
	}

	[data-texture="abyss"] .tool-state.is-warn {
		background: rgba(251, 191, 36, 0.18);
		color: #fcd34d;
	}

	.tool-main {
		flex: 1;
		min-width: 0;
	}

	.tool-top {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8rpx;
	}

	.tool-label {
		font-size: 20rpx;
		font-weight: 700;
		color: var(--cxk-text-main, #0f2942);
	}

	.tool-args {
		font-size: 18rpx;
		color: var(--cxk-accent, #0e7490);
		background: var(--cxk-accent-soft, rgba(14, 140, 158, 0.10));
		padding: 1rpx 8rpx;
		border-radius: 6rpx;
		max-width: 260rpx;
		min-width: 0;
		flex-shrink: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tool-ms {
		margin-left: auto;
		flex-shrink: 0;
		font-size: 18rpx;
		color: var(--cxk-text-muted, #647d96);
		font-family: var(--cxk-font-num, inherit);
		font-variant-numeric: tabular-nums;
	}

	.tool-summary {
		margin-top: 6rpx;
		max-width: 100%;
		font-size: 19rpx;
		line-height: 1.55;
		color: var(--cxk-text-sub, #3b5978);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.sources-block {
		margin-top: 16rpx;
		padding: 16rpx 18rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.14));
		border-radius: 16rpx;
	}

	.sources-title,
	.actions-title {
		font-size: 21rpx;
		font-weight: 700;
		line-height: 1.4;
		color: var(--cxk-text-sub, #3b5978);
		margin-bottom: 12rpx;
	}

	.sources-list {
		display: flex;
		flex-direction: column;
		gap: 10rpx;
	}

	.source-pill {
		display: flex;
		align-items: center;
		gap: 12rpx;
		min-width: 0;
		padding: 12rpx 14rpx;
		border-radius: 12rpx;
		background: var(--cxk-surface-elevated, #ffffff);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.14));
	}

	.source-pill:active {
		background: var(--cxk-accent-soft, rgba(14, 140, 158, 0.10));
	}

	.source-idx {
		width: 30rpx;
		height: 30rpx;
		border-radius: 8rpx;
		background: var(--cxk-accent-soft, rgba(14, 140, 158, 0.14));
		color: var(--cxk-accent, #0e7490);
		font-size: 18rpx;
		font-weight: 700;
		font-family: var(--cxk-font-num, inherit);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex-shrink: 0;
	}

	.source-info {
		flex: 1;
		min-width: 0;
	}

	.source-name {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		font-size: 22rpx;
		line-height: 1.45;
		font-weight: 600;
		color: var(--cxk-text-main, #0f2942);
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.source-meta {
		margin-top: 4rpx;
		min-width: 0;
		font-size: 18rpx;
		line-height: 1.4;
		color: var(--cxk-text-muted, #647d96);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.source-arrow {
		font-size: 22rpx;
		font-weight: 700;
		line-height: 1.4;
		color: var(--cxk-accent, #0e7490);
		flex-shrink: 0;
	}

	.actions-block {
		margin-top: 16rpx;
		padding: 16rpx 18rpx;
		background-color: var(--cxk-surface-sub, #f0f8fb);
		border: 1rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.14));
		border-radius: 16rpx;
	}

	.actions-grid {
		display: flex;
		flex-direction: column;
		gap: 10rpx;
	}

	.action-chip-card {
		display: flex;
		align-items: center;
		gap: 12rpx;
		min-width: 0;
		padding: 12rpx 14rpx;
		border-radius: 12rpx;
		background: var(--cxk-surface-elevated, #ffffff);
		border: 1rpx solid var(--cxk-chip-border, rgba(14, 116, 144, 0.22));
	}

	.action-chip-card.is-open_nav {
		border-color: rgba(16, 185, 129, 0.34);
	}

	.action-chip-card.is-open_url {
		border-color: rgba(2, 132, 199, 0.30);
	}

	.action-chip-card:active {
		background: var(--cxk-accent-soft, rgba(14, 140, 158, 0.12));
	}

	.action-chip-icon {
		font-size: 26rpx;
		line-height: 1.35;
		flex-shrink: 0;
	}

	.action-chip-body {
		flex: 1;
		min-width: 0;
	}

	.action-chip-label {
		font-size: 22rpx;
		font-weight: 700;
		line-height: 1.4;
		color: var(--cxk-text-main, #0f2942);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.action-chip-desc {
		margin-top: 4rpx;
		max-width: 100%;
		font-size: 18rpx;
		line-height: 1.5;
		color: var(--cxk-text-muted, #647d96);
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		overflow: hidden;
		text-overflow: ellipsis;
		word-break: break-all;
	}

	.action-chip-arrow {
		font-size: 24rpx;
		font-weight: 700;
		line-height: 1.35;
		color: var(--cxk-accent, #0e7490);
		flex-shrink: 0;
	}
</style>
