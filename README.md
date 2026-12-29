# 观海识物（OceanLens）· 潮间带至深海 AI 生态图鉴

> **课程资料边界（2026-12-28）**：本 README 含历史阶段内容，不能单独作为当前课程验收结论。当前治理登记的唯一稳定输入是 `beta@eea0fb97a4b777900f477417ddd65f9e1db4cee6`，目前只能称为 C1 阶段性课程基线。C1 迁移范围止于 `0003`，签名 APK、真机、同 SHA 构建、回退和恢复证据仍未完整验证。`0004`、WP-04、`0005` 和混合工作区内容不属于 C1 课程包。

> **跨端移动应用开发与综合实训 · 企业级 Monorepo 全栈工程（历史阶段说明）**
> 三端架构：📱 手机端 `apps/client`（uni-app H5 + Android） ｜ 💻 电脑管理端 `apps/admin`（Vue 3 + Element Plus） ｜ ⚙ 零依赖后端 `apps/server`（Node 24 + 原生 SQLite 16 表）  
> 核心导航：[CONTRIBUTING.md](CONTRIBUTING.md) ｜ [01 任务看板与分支分工](docs/01-任务看板与分支分工.md) ｜ [02 环境搭建手册](docs/02-环境搭建与三端启动手册.md) ｜ [03 AI 协作规范](docs/03-AI助手协作与开发规范.md) ｜ [04 实训交付手册](docs/04-实训交付手册-05组-观海识物.md)

## 零、3 分钟跑通三端 & Monorepo 目录速览

```powershell
# 1. 复制后端环境配置（密钥只放本地，绝不入库）
Copy-Item apps/server/.env.example apps/server/.env

# 2. 数据库迁移 + CSV 幂等导入 + 16 表验库
npm run db:migrate
npm run db:import
npm run db:verify

# 3. 启动后端（端口 3000，含 HTTP + WebSocket + 托管 /admin/）
npm run dev:server

# 4. 另开终端启动独立 PC 管理后台开发服务（端口 5173）或生产构建
npm run dev:admin        # 或 npm run build:admin

# 5. 历史阶段曾执行自动化测试与静态规范门禁。当前候选的测试数字必须以同 SHA 证据记录为准，不能把历史数量当作本轮验收结果。
npm test
npm run lint
```

> 手机端（`apps/client/`）：用 **HBuilderX** 直接打开 `apps/client` 目录即可运行到浏览器 / Android 真机 / 云打包，或在根目录运行 `npm run build:h5` / `npm run build:app`；Windows 一键向导见 `scripts/start.bat`。

```text
oceanlens/
├─ apps/
│  ├─ client/         # 手机端 uni-app（pages / pkg-* / api / components / mock / static / stores / utils）
│  ├─ admin/          # 独立 Vue 3 + Element Plus PC 管理后台（托管至 /admin/）
│  └─ server/         # 零第三方依赖 Node 24 后端（core / clients / services / repositories / routes / scripts / tests）
├─ packages/
│  └─ contracts/      # 客户端与管理端单源共享 API 路径契约（src/index.js）
├─ db/                # SHA-256 防篡改迁移（migrations/）与 16 表校验脚本（verify.sql）
├─ data/              # 统一数据种子（coastal_spots.csv、spot_guides.csv、species.json、articles.js、media/）
├─ docs/              # 编号规范文档（01–07 + 附件/）
├─ scripts/           # 统一运维、启服、静态门禁与知识库管线脚本
└─ package.json       # npm workspaces 统一编排入口（前后端全栈 Node.js 同构）
```

---

## 一、项目简介与主题定位

### 1.1 时代与生态背景
在联合国“海洋科学促进可持续发展十年（2021–2030）”倡议与我国建设“海洋强国”、推进海洋生物多样性保护的战略背景下，公众对于近岸生态、潮间带生物辨识以及海洋科普知识的需求日益增长。然而，传统海洋图鉴大多受限于“远洋大鱼与大型鲸豚”的单一视角，大众在滨海旅游、滩涂赶海、近岸观鸟时常见的大量物种却往往难以找到系统权威的科普参考。

### 1.2 产品定位与受众
**「观海识物」（OceanLens）** 是一款专为**海洋科普爱好者、高校海洋与生命科学师生、滨海旅游与赶海观鸟人群、中小学生研学群体**打造的跨端移动生态图鉴与 AI 智能识别助手。
- **全域立体生境覆盖**：立足全维度海洋生态，从**近岸潮间带**（藤壶、牡蛎、寄居蟹、招潮蟹、红树林湿地）、**滨海飞羽**（白鹭、黑脸琵鹭、海鸥等候鸟水鸟）、**浅海珊瑚礁**（小丑鱼、蝴蝶鱼、珊瑚、海葵），一直延伸至**远洋深海**（海龟、鲨鳐、头足类、抹香鲸、大王乌贼），建立起涵盖 **300 种海洋与滨海生物（100% 有图，916 对共 1,832 张双尺寸无重复合规实拍图）** 的立体全景图谱；
- **闽海特色专题**：特别收录并深度整理了包含**中华白海豚、中国鲎、厦门文昌鱼、大黄鱼、小黄鱼、带鱼、黄鳍鲷、大弹涂鱼、龙头鱼、四指马鲅、斑鰶、中华凤头燕鸥、勺嘴鹬、翡翠贻贝、大竹蛏、菲律宾蛤仔、九孔鲍、西施舌、弧边招潮蟹、短指和尚蟹、龟足、白骨壤、桐花树、木榄**等在内的 **57 种“福建沿海特色物种”**；
- **自然纪录长片与深度内容矩阵**：打造 **5 部 45–70 秒五大生物群系真实自然纪录长片** 与 **78 部 1 对 1 真实野生生物实拍视频**（支持 HTTP `206 Partial Content` 分段流式秒开、零遮挡剧场控制条、真实时长、原声开关切换与开源摄影署名），配合 **12 篇富图文海洋科普深度专栏**与全场景跨端 TTS 自然语音伴读；
- **AI 智能赋能与算力防护**：融合**百度动植物快认 + 阿里百炼多模态视觉大模型（Qwen-VL）双引擎多通道识图**、**基于持久 TCP 连接的 WebSocket 实时流式知识库 RAG 问答**，配套 SQLite 事务级内测邀请码核销（`GHSW-XXXX-XXXX`）与 AI 接口强制 `401` 登录门禁。

---

## 二、核心功能模块与期末评分项对齐（F1–F9 & v2.6.0 工程升级）

本项目按照期末考评规范设计，所有核心链路在 **Android 原生 App 端（主端）** 与 **移动/宽屏 H5 网页端（第二端）** 均实现 100% 贯通，同时配套独立 **Web 管理员后台（`/admin`）**，并提供完整的错误重试、网络降级与安全防护。

### 2.1 模块全景与考评对齐表

| 序号 | 功能模块 | 对应试卷考点 | 核心实现与亮点（v2.6.0） |
| :--- | :--- | :--- | :--- |
| **F1** | **生态探索首页与全站海洋换肤** | F1 首页与网络请求<br>N5 视觉一致性 | 深海博物风格视觉设计 + **三大海洋主题皮肤一键切换**（深海流光 `caustics` / 珍珠浅海 `pearl` / **静谧深渊 `abyss` 全站深色夜览模式**），依托 23 个 `--cxk-*` 全局 CSS 变量联动 App + H5 全部 29 个页面与组件；集成动态轮播、**五大生物群系专题馆**、今日推荐物种（集成 TTS 语音朗读）、**12 篇富图文海洋科普深度专栏**、福建沿海特色专题、五频道双列混合瀑布流与首页视频速览剧场。所有数据走 API 封装动态获取，支持同构离线 Mock 优雅降级。 |
| **F2** | **权威物种百科与语义检索引擎** | F2 列表与分页<br>F7 搜索体系 | **300 种高精度结构化图鉴**（12 大生态类群，100% 有图，916 对共 1,832 张双尺寸无重复实拍图，含 57 种福建本土物种）。提供五大生境群系、12 大分类阶元、IUCN 濒危等级多维复合筛选。升级 **百科门类语义识别 + 金字塔相关性评分检索引擎**（`scoreSpeciesByKeyword`，精准匹配“鲨/鳐/海星/水母/鲸豚/虾蟹/海龟”等门类与同义词，过滤全文 `LIKE` 误召回噪音）；集成 **300ms 智能防抖**与 HTML/正则安全转义 `<rich-text>` 关键词高亮，支持下拉刷新、触底分页（10 条/页）、骨架屏与懒加载。 |
| **F3** | **零遮挡视频剧场与富图文详情页** | F3 详情与多图预览<br>本地存储与收藏 | 科学分类阶元梯队（界门纲目科属种 + GBIF usageKey 溯源）、IUCN 7 级游标尺、海洋水深剖面尺、**橙/青双色稀缺优先级重点分词着色**与**野外接触安全警示**。**2×3 生理体征网格**（资料暂缺率 `0.0%`）。**5 部 45–70 秒五大群系真实自然纪录长片 + 78 部 1 对 1 真实野生生物实拍视频**（HTTP `206` 分段秒开、零遮挡剧场下方独立原声/署名控制条、真实时长角标）；正文支持**智能短句分段 + 多图无重复内联穿插**与全屏画廊预览、分享直达卡片与双向实时收藏同步。 |
| **F4** | **双引擎 AI 识图与探索展映中枢** | F4 相机与第三方接口 | 底栏核心「识物探索中枢」（`pages/discover`）融合 AI 拍照识别舱、**「🎬 五大群系实拍纪录长片展映」横滑专区**与 **6/12 篇深度科普专栏切换导航**。支持系统相机拍摄与相册选图、240px 缩略图压缩转码；服务端**百度动植物快认 + 阿里百炼多模态视觉大模型（Qwen-VL）双引擎融合**二次精认，自动关联本库 300 种物种卡片并沉淀识别历史。 |
| **F5** | **持久 TCP 长连接思考流 AI 问答** | F5 对话与流式交互 | **基于持久 TCP 连接的 WebSocket 实时流式问答架构**（前端 `uni.connectSocket` 独立 `SocketTask` + 服务端零依赖 Node 原生 RFC 6455 协议栈），默认切换 **`deepseek-v4.1-flash` 思考流模型**，实时推送「RAG 知识检索 / 深度思考过程（可折叠青灰卡片）+ 纯前端安全 Markdown 排版正文」；支持 20s 心跳、指数退避重连、48ms 打字机渲染、**随时“停止生成”**、16 条快捷提问「↻ 换一批」与气泡顶部/悬浮朗读控制条；双网关 60s 熔断容灾与 **AI 接口强制 `401` 门禁**。 |
| **F6** | **邀请码内测注册与安全鉴权** | F6 登录与用户状态<br>N6 安全合规 | 支持账号 3–20 位字符校验与密码强度校验；集成 **SQLite 事务级内测邀请码原子核销（`GHSW-XXXX-XXXX` 20 份内测体系，防并发双花）**。登录页「填入演示账号」新增 **`10086` 身份验证码校验弹窗**；遵循 N6：“记住密码”采用设备指纹密钥异或混淆存储；基于 Pinia 全局状态与 HMAC-SHA256 持久化 Token，`scrypt` 加盐密码存储与 `token_version` 吊销控制；401 未登录平滑引导 `?redirect=` 登录后回跳原页。 |
| **F7** | **个人中心、悬浮朗读与独立管理后台** | F7 历史、收藏与用户态<br>N6 数据与接口安全 | **识别历史与我的收藏双 Tab 聚合页**；新增 **全局悬浮朗读控制条（`TtsFloatBar`）** 支持跨页长文「重听上一段 / 暂停继续 / 一键停止」并在退页时主动停止播报；集成 **Vite 编译期 CSS 字号注入插件 + App 多 WebView 全局 Mixin**（三档字号 `0.96/1.10/1.26` 零畸变缩放）。新增独立 **Web 管理员后台（`/admin`）** 与 `/api/admin/*` 鉴权接口，支持教师/管理员查看 4 项运营指标、处理意见反馈、查看热门识别 Top 10 与邀请码核销明细。 |
| **F8** | **分包架构、History 路由与全链路优化** | F8 汇总贯通与构建<br>N1 分包与性能优化 | **5-Tab 主包 + 4 大业务分包**（`pkg-species` / `pkg-identify` / `pkg-chat` / `pkg-user`），配置 `subPackages: true` 与全 Tab `preloadRule` 预加载，主包 `static/` 瘦身至 `1.89MB`（严守 2MB 红线）。启用 **H5 无 `#` 号干净 HTML5 History 路由** 与 Node 服务端 SPA 智能回退；全链路集成 SWR 缓存去重、图片懒加载、`zlib` Gzip 压缩与 `ETag / 304` 协商缓存。 |
| **F9** | **双端真机体验与自适应** | F9 第二端真机验收 | **Android 原生 App 端（主端）** 与 **H5 网页端（第二端）** 双端生产构建 `EXIT=0`。H5 端支持移动设备原生 `100dvh` 视口与 PC 宽屏 `430px` 居中壳自适应，冷启动秒开无白屏，全链路交互一致流畅。 |

### 2.2 v3.0.0 全栈核心工程亮点总览
1. **三端解耦 + 独立 PC 管理后台（`admin-web/`）**：采用 Vue 3 `<script setup>` + Element Plus + Pinia + Vue Router 独立工程，提供运营与 AI 遥测大盘、海岸观察点与讲解词 CMS（删除强制 `409` 关联保护弹窗）、物种与专栏上下架排序、用户启停风控、GPS 打卡明细与防公式注入 CSV 导出（UTF-8 BOM + `=+-@` 转义）、AI 问答质检台与意见反馈闭环；
2. **高德地图 + 和风实况海洋潮汐场景定位联动**：零第三方依赖服务端代理与 Single-Flight 分层缓存，实现 `WGS84 ↔ GCJ02` 单次纠偏、实时天气风力与 24 小时海洋潮汐柱图、赶海安全适宜度评估、双端统一零 SDK 互动高德瓦片地图，并联动首页推荐生物、拍照识图与 AI 问答；
3. **16 张真实 SQLite 运行表与 Web 安全 8 项红线**：后端拆分为 `migrations/`（SHA-256 防篡改版本化迁移）、`repositories/`（100% 参数化 `?` SQL）、`lib/`、`routes/`；全量落地四道关魔数上传、物理外键分层（`CASCADE` vs `RESTRICT`）、GPS Haversine 零信任打卡围栏、停用用户 HTTP/WS 统一「写 403 读 200」，经 `node --test` 32/32 自动化单测与 10/10 AI 评测（第 9、10 组零幻觉满分拒答）双重验证；
4. **「雅而不乱」四阶开源多字体排印 + 三套海洋主题**：集成 4 款 SIL OFL 开源子集化字体（霞鹜文楷标题 / 思源宋体书卷 / Cormorant 拉丁斜体学名 / Outfit 几何数字），支持「博物雅韵 / 典籍书卷 / 现代清透」与「深海流光 / 珍珠浅海 / 静谧深渊暗夜」双维度即时切换；
5. **全栈 Node.js 同构 + 一键环境脚本与交付闭环**：前后端统一基于 Node.js 生态与 `npm workspaces` 编排，移动端与管理端通过 `packages/contracts/` 实现代码级单源接口契约共享；提供 `scripts/start.bat` 一键向导、12 观察点 + 28 讲解词事务幂等 CSV 导入、39 条 Node 原生 `node --test` 全量安全与业务单测以及高清 16 表 ER 图（`docs/附件/er.jpg`）。

---

## 三、系统架构与技术栈

### 3.1 总体架构设计

本项目采用前后端解耦架构，同时支持 **在线后端模式（HTTP + WebSocket）** 与 **离线单机模式（Local Mock）**，确保在答辩现场离线、无公网或服务器断网时，所有基础浏览、科普、本地识别历史等功能依旧稳定运行。

```text
                    ┌────────────────────────────────────────┐
                    │         观海识物 (OceanLens 前端)       │
                    │   uni-app (Vue 3 + Pinia + Vite 5)     │
                    │   主包静态 < 2MB + 四大业务分包 (pkg-*)  │
                    │   Vite 编译期字号注入 + History 路由    │
                    └───────────────────┬────────────────────┘
                                        │
                         [AUTH_MODE 切换: http / local]
                                        │
            ┌───────────────────────────┴───────────────────────────┐
            ▼ (HTTP + WebSocket 模式)                               ▼ (Local 模式)
┌───────────────────────────────────────┐             ┌───────────────────────────────────┐
│        Node.js 24 原生服务端          │             │         前端内置 Mock 引擎        │
│  - 零外部 npm 依赖，内置原生模块      │             │  - 25 种核心物种离线资料集        │
│  - node:http + node:sqlite            │             │  - 本地 Storage 用户态与收藏缓存  │
│  - 原生 RFC 6455 WebSocket 长连接     │             │  - 离线问答与演示数据兜底         │
│  - 事务级邀请码核销 + AI 401 门禁     │             └───────────────────────────────────┘
│  - 语义+金字塔检索引擎 + SPA 回退     │
│  - HTTP 206 视频流 + Gzip / ETag 304  │
└───────┬───────────────────────┬───────┘
        │                       │
        ▼                       ▼
┌──────────────────┐   ┌────────────────────────────────────────┐
│   SQLite 数据库  │   │          第三方 AI 开放平台            │
│ - 300 种物种全量 │   │ - 百度 AI 多通道动物/植物快速识别      │
│ - 12 类群索引    │   │ - 阿里百炼多模态视觉大模型 (Qwen-VL)   │
│ - 57 种本土专题  │   │ - 大模型流式问答网关 (deepseek/glm)    │
│ - 邀请码/用户/表 │   │ - 密钥服务端全隔离，前端零泄露         │
└──────────────────┘   └────────────────────────────────────────┘
```

### 3.2 技术栈清单

| 分层 | 技术选型 | 说明与版本 |
| :--- | :--- | :--- |
| **前端框架** | `uni-app` + `Vue 3` | 跨端编译器，语法沿用规范 Options API 与 Setup 组合，组件职责清晰。 |
| **工程构建** | `Vite 5` + `HBuilderX` | 集成自定义 `cxk-font-scale` 编译期字号缩放插件，支持秒级热重载与双端生产打包。 |
| **分包架构** | 5-Tab 主包 + 4 业务分包 | 严格控制主包静态体积 `1.89MB < 2MB`（守住 2MB 红线），配合 `pages.json` `preloadRule` 预加载。 |
| **状态管理** | `Pinia 2.1.7` | 全局管理 `stores/user.js`（鉴权、Token 与邀请码注册态）、`stores/search.js` 与 `stores/settings.js`（字号缩放 `0.96/1.10/1.26`、三套海洋主题皮肤含深渊深色夜览与系统栏联动）。 |
| **网络请求** | `utils/request.js` | 基于 `uni.request` 统一封装，集成请求/响应拦截器、Token 装配、SWR 缓存去重与 `401` 拦截跳转回跳。 |
| **长连接通信** | `uni.connectSocket` | 采用独立 `SocketTask` 实例管理长连接生命周期，支持 20s 心跳、指数退避重连、48ms 打字机渲染与随时中断。 |
| **安全与高亮** | `secure-store.js` / `highlight.js` | 遵守 N6：记住密码采用设备特征键异或混淆存储；`<rich-text>` 搜索高亮执行 HTML/正则双转义防 XSS。 |
| **后端运行时** | `Node.js ≥ 22.5` | 原生运行环境（实测 Node.js v24），服务端全零第三方 npm 安装依赖，开箱即用。 |
| **后端数据库** | `node:sqlite` | Node.js 原生内置 SQLite 驱动，单文件持久化存储（`server/data/app.db`），支持事务级邀请码防并发超卖核销。 |
| **WebSocket** | 原生 RFC 6455 协议栈 | 基于 Node `http` 的 `upgrade` 与 `node:crypto` 实现帧编解码（`server/lib/ws.js`）。 |
| **流媒体与 SPA** | HTTP 206 + History SPA 回退 | 原生 Range 分段响应支撑 **5 部 45–70s 群系纪录长片 + 78 部野生实拍视频**秒开；服务端静态托管支持 History SPA 回退、Gzip 压缩与 ETag 304 缓存。 |
| **多模态与语音** | 百度 AI + Qwen-VL + DeepSeek + TTS | 服务端多通道代调、RAG 知识检索注入、双网关 60s 熔断容灾与双通道语音缓存。 |

---

## 四、Monorepo 工程分层目录说明

```text
oceanlens/
├── apps/
│   ├── client/                         # 手机端 uni-app（主包 static < 2MB + 5 大业务分包）
│   │   ├── api/                        # 纯接口调用封装（ai / auth / checkins / geo / species / spots / user）
│   │   ├── components/                 # 全局公共组件（Navbar / SpeciesCard / IucnBadge / TtsFloatBar 等）
│   │   ├── config/                     # 应用配置、路由常量（routes.js）与契约再导出（api-contracts.js）
│   │   ├── mock/                       # 离线兜底数据包（data / species-fallback / articles-fallback / biomes-fallback）
│   │   ├── pages/                      # 5-Tab 主包页面（index / list / biome / discover / profile）
│   │   ├── pkg-chat/                   # AI Agent 流式问答分包（chat.vue + chat-helpers.js）
│   │   ├── pkg-checkin/                # 福建海岸观察点、高德/和风海况场景定位与 GPS 打卡分包
│   │   ├── pkg-identify/               # 百度 + 阿里百炼双引擎 AI 拍照识图分包
│   │   ├── pkg-species/                # 物种详情（视频剧场/图文混排）、群系专题馆与科普专栏分包
│   │   ├── pkg-user/                   # 登录、邀请码注册、收藏历史、安全中心与合规法务分包
│   │   ├── static/                     # 主包静态资源（1.958 MB < 2.0 MB 红线）
│   │   ├── stores/                     # Pinia 状态管理（user / location / search / settings）
│   │   ├── utils/                      # 统一请求（request.js）、路由、安全存储、防抖高亮与语音播报
│   │   └── package.json / vite.config.js / manifest.json / pages.json / App.vue / main.js
│   ├── admin/                          # 独立 Vue 3 + Element Plus PC 管理后台（托管至 /admin/）
│   │   └── src/                        # api / components / composables / contracts / layouts / router / stores / views
│   └── server/                         # 零外部 npm 依赖 Node 24 后端服务
│       ├── core/                       # 基础设施层（db-core / db / http / errors / auth / token / password / ws / static / ttl-cache / csv）
│       ├── clients/                    # 外部网关代理层（llm / baidu / amap / qweather / tts）
│       ├── services/                   # 领域服务层（species-kb / eco-scene / geo / upload / invites / prompt-budget / telemetry / agent/）
│       ├── repositories/               # 单表 SQL 仓储层（_shared / spots / guides / species-admin / articles-admin / users / admins / checkins / chat-logs / ai-logs / feedbacks / species / articles）
│       ├── routes/                     # HTTP 与 WebSocket 路由控制器（admin / admin-cms / admin-export / ai / ai-ws / auth / checkins / favorites / feedback / geo / recognitions / species / spots / user / cms-registry）
│       ├── scripts/                    # 工程 CLI（migrate.js / import-csv.js / verify-db.js / gen-invites.js）
│       ├── tests/                      # Node 原生自动化单测与安全攻防套件（01–06，共 39 项全绿）
│       └── index.js / router.js / config.js / .env.example
├── packages/
│   └── contracts/                      # 用户端与管理端单源共享接口契约包（src/index.js）
├── db/
│   ├── migrations/                     # SHA-256 防篡改 SQL 迁移（0001_v3_baseline.sql、0002_v3_training_features.sql）
│   └── verify.sql                      # 16 张核心表核对 SQL
├── data/                               # 统一数据种子与媒体库（coastal_spots.csv / spot_guides.csv / species.json / articles.js / media/）
├── docs/                               # 编号规范文档（01–07 + 附件/）
├── scripts/                            # 一键启动（start.bat / setup-and-start.ps1）、静态门禁（lint-check.mjs）与采集管线（kb-pipeline/）
├── CONTRIBUTING.md                     # 三层分支协作规范（feat/* -> beta -> master）与手把手建分支教程
└── package.json                        # npm workspaces 与全仓统一 scripts 入口
```

---

## 五、全端运行、测试与生产构建指南

### 5.1 环境要求
- **Node.js ≥ 22.12**（推荐 **Node 24 LTS**，服务端依赖内置 `node:sqlite`，后端**零第三方 npm 依赖**）；
- **HBuilderX 4.x / 5.x**（打开 `apps/client` 目录即可进行 Android 真机调试与云打包）。

### 5.2 常用全仓命令（均在项目根目录执行）

| 命令 | 说明 |
| :--- | :--- |
| `Copy-Item apps/server/.env.example apps/server/.env` | 初始化本地服务端配置（密钥绝不入库） |
| `npm run db:migrate && npm run db:import && npm run db:verify` | 执行 SHA-256 迁移、CSV 事务幂等导入与 16 表验库 |
| `npm run dev:server` | 启动零依赖后端（`http://127.0.0.1:3000`，同时托管 `/admin/` 与 `/api/ai/ws`） |
| `npm run dev:admin` / `npm run build:admin` | 启动 PC 管理后台热更新（`5173`）或生产构建至 `apps/admin/dist/` |
| `npm run build:h5` / `npm run build:app` | 构建手机端 H5 / App-Plus 生产资源至 `apps/client/unpackage/dist/build/`（`app` 会自动递增安卓版本号，见 5.4） |
| `npm run pack:android` | **安卓打包统一入口**：递增 `versionCode` → 构建 App-Plus 资源 → `check` → 打印 HBuilderX 云端出包核对步骤（见 5.4） |
| `node scripts/app-version.mjs show\|prepare\|check` | 查看 / 递增 / 校验安卓 `versionCode`（详见 5.4） |
| `npm test` | 运行全量 39 项 Node 原生自动化单测与安全攻防验证 |
| `npm run lint` | 运行静态安全与工程规范红线巡检 |
| `scripts/start.bat` | Windows 双击一键环境检测、建库与菜单启动助手 |

### 5.3 默认演示账号
- **移动端演示账号**：`demo` / `cxk123456`（登录页「填入演示账号」需输入验证码 `10086`）；
- **管理后台账号**：`admin` / 密码见 `apps/server/.env` 中 `ADMIN_PASS`（生产云端已强密码轮换）。

### 5.4 安卓（App-Plus）版本号：`versionCode` 自动递增，别再手改

**为什么需要**：Android 覆盖安装只比较 `versionCode`，`versionName` 只是给人看的展示名。此前 `apps/client/manifest.json` 的 `versionCode` 长期停在 `"300"`，新旧 APK 版本码相同，系统就当成「同一个版本」，覆盖安装不生效（装不上或仍跑旧包）。

**现在的基线**：`versionName = "3.1.0"`、`versionCode = "310"`。版本记录分两层：

- **权威记录（跨工作树共享）**：`<git 公共目录>/oceanlens/app-version.json`（用 `git rev-parse --git-common-dir` 定位，同一个仓库的所有 worktree 共用一份），记录 `highestPreparedCode` 与最近 50 条 `history`（版本码、时间、分支、工作树）。`prepare` 发码前先原子创建锁文件 `<git 公共目录>/oceanlens/app-version.lock`（`O_CREAT|O_EXCL`），并发打包只会排队、不会发出重复版本码；进程崩溃残留的锁超过 30 秒会被自动清理，等不到锁则报错退出且不消耗版本码。
- **仓库内兜底下限**：`apps/client/version-state.json` 的 `committedFloor`（初始 `300`，即仓库历史上真正发出去过的码），随代码提交；只在独立 clone（全新 `.git`，读不到共享记录）时兜底。

`scripts/app-version.mjs` 是版本记录的唯一管理者：

| 命令 | 作用 |
| :--- | :--- |
| `node scripts/app-version.mjs show` | 打印 manifest 的 `versionName` / `versionCode`、共享记录、仓库兜底下限与 HBuilderX 云端出包核对步骤（只读） |
| `node scripts/app-version.mjs prepare` | **打包前调用**：加锁读取记录 → 算码：manifest 已高于已知最高码就沿用（手动提高），否则在已知最高码上 `+1` → 先写共享记录，再写 `version-state.json`（`committedFloor`）与 `manifest.json`，并打印「版本名 / 之前码 / 本次码」 |
| `node scripts/app-version.mjs check` | **只读校验**：`manifest.versionCode < 已知最高码` 时报错退出非 0，专门拦「手改回退」与「重复用已发码」 |

**核心规则：版本码只增不减，且同一版本码不会发出两次。** 有人手改到 `400`，下次 `prepare` 得 `400`（不回落），再下一次得 `401`；若有人把 manifest 改回 `305` 而记录已是 `400`，`check` 直接失败、`prepare` 会抬起为 `401`；即使换新 worktree 或把 `version-state.json` 还原成 `300`，共享记录仍记得已准备的最高码，`prepare` 会接着 `+1`，不会重发旧码。

**推荐入口：`npm run pack:android`**（依次执行 `build-client.ps1 -Platform app` → `app-version.mjs check` → `app-version.mjs show`）：在调用 HBuilderX 编译器**之前**自动 `prepare` 并打印本次版本码，构建完成后校验版本并打印云端出包核对步骤；`prepare/check` 失败会直接中止。`npm run build:app` 等同其中的版本递增 + 资源构建两步；`-Platform h5` 完全不调用版本脚本：不读共享发码记录（记录损坏也不影响 h5 构建）、不消耗版本码。

**HBuilderX 图形界面云打包的绕过风险（必看）**：`pack:android` / `build-client.ps1` 只产出 `apps/client/unpackage/dist/build/app-plus` 资源，**真正的 APK 仍要在 HBuilderX 里「发行 → 原生 App-云打包」**。在 HBuilderX 界面直接点云打包不会调用任何脚本，机制上拦不住重复发码，所以：

1. 出包前先在项目根目录执行 `npm run pack:android`（或至少 `node scripts/app-version.mjs prepare`），记下打印的 versionCode；
2. 在 HBuilderX 打开 `apps/client`，`manifest.json` 可视化界面「基础配置」核对 **应用版本名称 = 3.1.0**、**应用版本号 = 刚才打印的 versionCode**（与文件一致即可，不要手改小）；
3. 下载 APK 后用 `aapt dump badging <apk> | findstr package` 核对 versionCode 与之一致。

**独立 clone 的限制**：共享记录在 `.git` 目录里，不随仓库提交；全新 clone（或换了 git 目录）读不到它，只能依赖已提交的 `version-state.json` 里的 `committedFloor` 做下限，脚本会在输出里明确提示。如果有人在这样的 clone 里把 `version-state.json` 回退到旧值再打包，仍可能重发旧码——所以每次 `prepare` 之后请把 `manifest.json` 与 `version-state.json` 一起提交。

**提交与门禁**：`node scripts/app-version.mjs check` 可直接用作 CI / 提交前门禁；`npm test` 中的 `apps/server/tests/10-app-version.test.js` 覆盖递增、不降级、手动提高、状态回退、跨工作树、并发发码、加锁与陈旧锁、旧字段兼容与独立 clone 限制等 17 条离线用例（全部在临时目录运行，不改仓库文件）。

---

## 六、数据来源与版权合规声明

根据期末考试《原创承诺》及开源合规要求，本项目严格尊重科学知识版权与开源协议，所有数据要素来源均明确、真实、可溯源：

1. **物种科学分类体系**：
   - 数据源：**GBIF（全球生物多样性信息网络）**，300 个物种全部对齐国际公认拉丁学名与分类阶元，绑定 GBIF 专属 `usageKey`。
2. **保护等级与生理体征指标**：
   - 数据源：**Wikidata 结构化知识库（CC0）** 与 **IUCN 红色名录**，结合海洋生物学标准补齐体长、体重、寿命、分布海域、栖息水深与食性，实现全库 0.0% 资料暂缺。
3. **科普图鉴与专栏文本**：
   - 参考：**维基百科（CC BY-SA 4.0）** 及公开科研文献，结合科普受众语境进行深度去重改写，共沉淀 300 条结构化物种条目与 **12 篇原创海洋科普深度专栏**。
4. **全库高清图集与真实自然纪录视频版权**：
   - 数据源：**Wikimedia Commons（维基共享资源）**（含 NOAA 海洋探索局、Ifremer 法国海洋开发研究院、USFWS 及摄影师开源实拍库）与 **GBIF / iNaturalist**；
   - 授权规范：全库 **916 对共 1,832 张双尺寸无重复高清图片** 全部严格筛选自 `CC0 / CC BY / CC BY-SA / Public domain` 白名单；
   - 实拍纪录片与专种视频：**5 部 45–70 秒五大群系真实自然纪录长片** 与 **78 部 1 对 1 真实野生生物实拍视频** 均标注实测时长、拍摄作者与开源许可（`videoAuthor` / `videoLicense` / `videoSources`），彻底杜绝类群混播。
5. **合规免责声明**：
   - 本项目所有物种数据、AI 识别结果与智能对话建议仅供**教学演示与海洋生物科普交流**使用，不作为食用、药用或野外救援专业诊断依据。

---

## 七、团队分工与项目管理（第 05 组 · v3.0.0）

### 7.1 小组基础信息表

| 项目 | 登记内容 |
| :--- | :--- |
| **所属课程** | 跨端移动应用开发与综合实训（v3.0.0 企业级升级） |
| **项目名称** | **观海识物 OceanLens（潮间带至深海 · AI 生态图鉴与海岸探索全栈平台 v3.0.0）** |
| **团队组号** | **第 05 组** |
| **班级专业** | **2025 级软件技术专业** |
| **小组成员人数** | **4 人** |

### 7.2 成员分工与职责表（第 05 组 4 人满编版）

| 姓名 | 学号 | 项目角色 | 负责的具体工程模块与工作内容（对齐 v3.0.0 全貌） | 组内互评 |
| :---: | :---: | :---: | :--- | :---: |
| **陈宏毅**<br>*(组长)* | `2502580009` | **主策划 · 主程序架构 · 后端与安全/AI 网关 · 运维合流** | 1. **总体架构与零依赖后端分层重构**：设计三端解耦方案与接口契约，主导 `server/` 拆分为 `migrations/`（SHA-256 防篡改迁移）、`repositories/`、`lib/`、`routes/`，搭建 16 张真实 SQLite 数据表与高清 ER 图；<br>2. **Web 安全 8 项防线与 AI/地图潮汐网关**：落地 `scrypt` 密码加盐、四道关魔数上传、GPS Haversine 零信任围栏、停用用户 HTTP/WS 统一「写 403 读 200」、Prompt 预算裁剪与讲解词/物种双路 RAG、高德地图 + 和风实况海洋潮汐代理缓存；<br>3. **代码红队审计、一键脚本与云端部署**：组织多分支合流与 OWASP 红队缺陷清零、编写 `一键安装与启动.bat` 及云服务器生产部署验收。 | 优秀<br>*(全栈总控)* |
| **杨万权** | `2502580119` | **手机端用户端负责人 · 视觉排印与答辩 PPT** | 1. **移动端核心工程与分包优化**：负责 uni-app 主包与 5 大分包（含 `pkg-checkin` 福建海岸观察点、海况定位与 GPS 打卡）、跨端 UUID 设备身份、全列表 `reqSeq` 防竞态与三态兜底；<br>2. **全站视觉主题、四阶多字体排印与交互打磨**：落地三套海洋主题（深海流光 / 珍珠浅海 / 静谧深渊暗夜）、四阶开源多字体排印体系（博物雅韵 / 典籍书卷 / 现代清透）、视频剧场零遮挡重构与群系/富图文专栏阅读体验；<br>3. **答辩汇报 PPT 与演示设计**：负责 v3.0 实训 8 分钟宽屏汇报 PPT 视觉呈现与手机端真机演示链路。 | 优秀<br>*(移动端主力)* |
| **林圳荣** | 班级统一登记 | **PC 电脑端管理后台负责人（`admin-web/`）** | 1. **独立 Vue 3 + Element Plus 企业级管理台**：基于 Vue 3 `<script setup>` + Element Plus + Pinia + Vue Router 构建独立 `admin-web/` 工程并托管至 `/admin/`；<br>2. **权限守卫与全业务 CMS 闭环**：落地路由守卫活性验活、401 统一清态回跳、海岸观察点/讲解词/300 物种/12 篇专栏全量 CRUD 与上下架排序、删除触发 `409` 四类子表关联计数保护弹窗、封面上传与乐观锁回滚；<br>3. **监控大盘、报表导出与 AI 质检台**：开发运营与 AI 模型遥测大盘（调用量/成功率/TTFT/熔断状态）、GPS 打卡报表与 Blob 报错解包防注入 CSV 下载、AI 问答质检差评标定工作台。 | 优秀<br>*(管理端主力)* |
| **赖星州** | `2502580216` | **数据工程 · 自动化测试验收 · 实训交付手册** | 1. **生态与海岸数据工程**：主导 300 种海洋生物（1,832 张合规实拍图 + 78 部专种视频 + 5 部群系纪录长片）与福建 12 处真实海岸观察点 / 28 篇生态讲解词 CSV 采集校订，配合事务幂等导入脚本与 `verify-db.js` 库体检；<br>2. **自动化单测、生态工具与安全攻防验证**：推动 39 条 Node 原生 `node --test` 全量自动化测试（覆盖算法边界、安全 8 项与防 SSRF 攻防）、5 场景 GPS 围栏实测与 10 组 AI 防幻觉边界实测（10/10 达标）；<br>3. **实训交付文档与 Bug 证据闭环**：维护《实训交付手册》《后端接口文档》、三处真实 Bug 证据复盘及双端验收归档。 | 优秀<br>*(数据与测试主力)* |
| **合计** | — | — | **全组 4 人职责清晰、目录隔离，高标准达成 v3.0.0 全栈实训全部交付与安全指标** | **全员合格** |

---

## 八、原创承诺与质量合规

1. **独立研发承诺**：本工程所有前端页面、分包结构、Vite 编译插件、后端服务代码及知识库流水线均由本组成员自主设计编码实现，无抄袭与非法侵权行为。
2. **安全质量准则（试卷 N6 达标）**：
   - 口令均采用设备密钥异或混淆（端侧记忆）与 `crypto.scrypt` 加盐散列（服务端），绝无明文打印与存储；
   - 第三方 AI 凭证仅保存在未入库的 `server/.env` 中，前端与代码提交历史零泄露；
   - 模糊检索词送入 `<rich-text>` 渲染前执行字符净化与 HTML 实体转义，AI 算力接口强制 `401` 鉴权拦截。
