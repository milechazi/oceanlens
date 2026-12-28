# 海洋生物识别 · 本地后端（`server/`）

零 npm 依赖的 Node HTTP 服务：`node:http` + `node:sqlite` + `scrypt` + HMAC token。
v3.0 起再叠一层版本化 SQL 迁移引擎、多管理员认证与独立管理端 `admin-web/`。

> **版本状态**：`WP18a` ~ `WP18h` 与红队复审已全部合流到 `master`（`v3.0.0`），文中的 `/api/spots`、`/api/checkins`、`/api/admin/*` 与新版管理端 `admin-web/` 均已就绪。

---

## 一、运行要求

| 项 | 要求 |
| --- | --- |
| Node.js | **≥ 22.12**（需要内置 `node:sqlite` 与 `process.loadEnvFile`；推荐 24.x LTS，本机实测 v24.22.2） |
| 后端依赖 | **不需要 `npm install`**，全部用 Node 标准库 |
| 管理端依赖 | `admin-web/` 需要 `npm install`（Vue 3 + Element Plus + Vite） |
| 移动端工具 | HBuilderX（本机在 `A:\work\APP1\HBuilderX`） |
| 默认监听 | `127.0.0.1:3000` |

---

## 二、三端架构与端口

```
┌────────────────────┐   ┌────────────────────┐   ┌────────────────────────┐
│  移动端 uni-app     │   │  管理端 admin-web   │   │  后端 server/          │
│  H5 / App / 小程序  │   │  Vue3 + ElementPlus│   │  Node 24 + SQLite      │
│  H5 dev: 5180/8080 │   │  Vite dev: 5173    │   │  http://127.0.0.1:3000 │
└─────────┬──────────┘   └─────────┬──────────┘   └───────────┬────────────┘
          │  /api 走代理             │  /api 走代理             │
          └────────────────────────┴──────────────────────────┘
```

| 端 | 目录 | 开发端口 | 与后端的关系 |
| --- | --- | :---: | --- |
| 后端 | `server/` | `3000` | 本体，同时在 `/admin/` 托管 `admin-web/dist/` 构建产物 |
| 管理端 | `admin-web/` | `5173` | Vite 代理 `/api`、`/uploads`、`/media` 到 `127.0.0.1:3000` |
| 移动端 H5 | 仓库根 | `5180` / `8080` | `manifest.json` 的 `devServer.proxy` 已统一转发到 `127.0.0.1:3000` |
| 移动端 App | 仓库根 | — | 无同源概念，直连 `config/env.js` 的 `SERVER_ORIGIN` |

> **提示**：仓库根目录已提供双击即用的 `scripts/start.bat`（底层调用 `scripts/setup-and-start.ps1`）。普通启动会检测 Node 版本、生成 `.env`、执行迁移与 CSV 导入并启动服务。需要只读检查时使用 `-CheckOnly`，它只检查文件和目录，不创建配置、不写数据库、不安装依赖、不构建产物。

---

## 三、第一步：配置 `server/.env`

仓库只提交模板，`.env` 由你本地生成：

```powershell
Copy-Item server/.env.example server/.env
# 按需修改 server/.env
```

`server/.env` 已被 `.gitignore` 忽略，密钥不会进仓库。启动时用 Node 内置的
`process.loadEnvFile()` 读取，**同名时进程环境变量优先**，所以临时改端口不用动文件：

```powershell
$env:PORT=3100; node server/index.js
```

### 配置项全表

**基础与数据（v2.6 起就有）**

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 真机联调 / 部署改成 `0.0.0.0` |
| `PORT` | `3000` | 端口，改了要同步改前端代理与 `CORS_ORIGINS` |
| `TRUST_PROXY` | `0` | 默认取直连地址。设 `1` 仅信任本机代理（`127.0.0.1`、`::1`），从右向左读取 `X-Forwarded-For`，遇首个非受信地址即停止，缺失或遇非法跳点时回退直连地址 |
| `DATA_DIR` | `server/data` | 数据库与 `secret.key` 所在目录 |
| `DB_PATH` | `<DATA_DIR>/app.db` | SQLite 文件路径 |
| `AUTH_SECRET` | 自动生成 | 留空则首次启动随机生成并写入 `data/secret.key` |
| `AUTH_TTL` | `604800000` | token 有效期（毫秒），默认 7 天 |
| `CORS_ORIGINS` | 本机 5173 / 5180 / 8080 | 逗号分隔的允许来源，**少一个端口就是 CORS 报错** |
| `PUBLIC_DIR` | 空 | 设了就托管该目录下的 H5 构建产物 |
| `SEED_DIR` | `server/seed` | 知识库种子目录（`species.json` / `groups.json` / `media/`） |

**v3.0 新增**

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `APP_ENV` | `development` | `development` / `production`，生产环境收紧错误细节 |
| `UPLOAD_DIR` | `server/uploads` | 后台 CMS 上传图片的落盘目录 |
| `UPLOAD_MAX_MB` | `5` | 单张图片体积上限，超了返 **413** 且不落盘 |
| `CHECKIN_RADIUS_M` | `500` | GPS 打卡围栏半径（米），后端 Haversine 重算后据此判定 |

**管理员（v3.0 起写入 `admins` 表）**

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `ADMIN_USER` | `admin` | 留空即用默认用户名；首次建号必须显式配置 `ADMIN_PASS` |
| `ADMIN_PASS` | 必填 | 首次建号必须配置。缺少时拒绝初始化，不使用代码内置口令。生产环境应使用 8–64 位含字母和数字的强密码 |

**AI 与识别（密钥只填在 `server/.env`）**

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `BAIDU_API_KEY` / `BAIDU_SECRET_KEY` | 空 | 百度动物识别，缺任一则识别接口返 `1010` |
| `LLM_BASE_URL` | `https://opencode.ai/inference/go/v1` | OpenAI 兼容网关 |
| `LLM_API_KEY` | 空 | 缺则聊天接口返 `1010` |
| `LLM_MODEL` | `deepseek-v4.1-flash` | 默认模型，必须在白名单里 |
| `LLM_MODELS` | 4 个模型 | 允许前端选择的模型白名单，逗号分隔 |
| `LLM_SYSTEM_PROMPT` | 「观海识物」人格 | 服务端固定拼在对话最前面 |
| `LLM_TIMEOUT` | `60000` | 上游超时（毫秒），超时返 `1012` |
| `LLM_MAX_TOKENS` | `1600` | 单次回复 token 上限（思考过程也占 token） |
| `LLM_FALLBACK_BASE_URL` / `_API_KEY` / `_MODEL` | 空 / 空 / `qwen3.6-plus` | 备用网关，主网关超时 / 429 / 5xx 时自动切换 |
| `VISION_BASE_URL` / `_API_KEY` / `_MODEL` | 复用备用网关 | 多模态识图（百炼 VL / OpenAI Vision 兼容） |
| `AI_GUEST_DAILY_LIMIT` | `300` | 游客 AI 调用的全站每日总上限，超了返 `429` |

> 模板里所有密钥位都是**空值或占位符**，仓库中不存在任何真实 Key。

### 升级前核对主备模型网关

普通问答和流式问答的主网关、备用网关均执行公网地址检查。原先连接本机代理、局域网或私有网络的部署，升级后对应请求会被拦截。即使主网关可用，备用网关配置错误也会导致故障切换失败。

1. 分别核对 `LLM_BASE_URL` 和 `LLM_FALLBACK_BASE_URL` 的生效值，进程环境变量优先于 `apps/server/.env`。未启用备用网关可留空。只使用可信的公网 HTTP(S) 网关，生产使用 HTTPS。密钥放入对应的 API Key 变量，不要写入 URL。
2. 排除 `localhost`、`.local`、`.internal`、`.home.arpa` 及回环、私网、链路本地和保留 IP。在部署环境核对每个域名的全部 IPv4 和 IPv6 解析结果，只要有一个受限地址，请求就会被拒绝。直接配置最终接口基址，跨源重定向会被拦截。若依赖内网网关，升级前先与运维确认合规的公网服务入口，勿直接暴露内网服务或放宽用户自定义地址校验。
3. 启动时查看 `[config] LLM_BASE_URL` 或 `[config] LLM_FALLBACK_BASE_URL` 警告。配置加载仅离线检查地址格式、内嵌凭据、受限域名和 IP，不阻止服务启动。没有警告也不能证明网关可用，DNS 解析与重定向在请求时检查。

---

## 四、第二步：启动后端

```powershell
cd A:\work\sss\！！！\CXK+
node server/index.js
```

或双击 `server/start.bat`。

首次启动会自动完成这些事：

1. 创建 `server/data/`；
2. 生成 `server/data/secret.key`（token 签名密钥）；
3. 建库并执行 `server/migrations/` 下全部 SQL（v3.0 走带 SHA-256 校验的迁移引擎，记录在 `schema_migrations` 表）；
4. 写入演示普通用户 `demo / cxk123456`（昵称「观海探索者」）；若管理员表为空，必须使用 `.env` 中显式配置的 `ADMIN_USER` / `ADMIN_PASS` 创建管理员，缺少 `ADMIN_PASS` 时拒绝初始化；
5. 若 `server/seed/` 下有 `species.json` / `groups.json`，自动导入物种与群系（日志 `[db] loaded 150 species from seed`）；
6. `articles` 表为空时，从 `articles-data.js` 幂等种子化科普专栏。

看到这些日志即成功：

```
[db] seeded demo user: demo
[db] loaded 150 species from seed
[server] listening on http://127.0.0.1:3000
```

健康检查（**每次改完后端配置都先跑这一条**）：

```powershell
curl.exe -sS http://127.0.0.1:3000/api/health
```

v3.0 的响应还会带上 `X-Request-Id`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy` 四个头，用 `-i` 看：

```powershell
curl.exe -sS -i http://127.0.0.1:3000/api/health | Select-String -Pattern 'HTTP/|X-Request-Id|X-Frame-Options|X-Content-Type-Options|Referrer-Policy'
```

### 数据库迁移命令（v3.0）

```powershell
node server/scripts/migrate.js status     # 看哪些迁移已执行、checksum 是否匹配
node server/scripts/migrate.js up         # 执行未跑的迁移（启动时也会自动跑）
node server/scripts/migrate.js create "说明"   # 新建一个迁移文件
```

迁移文件一旦执行，**内容再改就会被 SHA-256 拦住并阻断启动**——这是防篡改，不是 Bug。

---

## 五、第三步：启动独立管理端 `admin-web/`

```powershell
cd admin-web
npm install          # 只需第一次
npm run dev          # Vite dev server，默认 http://127.0.0.1:5173
```

- `vite.config.js` 已把 `/api`、`/uploads`、`/media` 代理到 `http://127.0.0.1:3000`，所以**后端必须先起来**；
- 若后端换了端口，改 `admin-web/vite.config.js` 里的 `server.proxy`；
- 生产构建 `npm run build`，产物在 `admin-web/dist/`，`base` 默认 `/admin/`；
- 登录用 `.env` 里的 `ADMIN_USER` / `ADMIN_PASS`。首次建号缺少 `ADMIN_PASS` 时启动失败，不存在代码内置演示默认值；
- 管理端的 Token 存在 `sessionStorage`，关掉标签页即失效，这是故意的：后台不留长期凭证。

> 管理端页面调的是 `/api/admin/*`，与移动端用户的 `/api/user/*` 是两套完全独立的鉴权，普通用户 Token 访问管理端接口会拿到 **403**。

---

## 六、第四步：启动移动端 H5

1. **先确认 `config/app.js`**：

```js
export const AUTH_MODE = 'http'   // 当前默认值，走真实后端
```

   改成 `'local'` 则使用本地 mock 数据，纯看页面效果时用它（老师不启动后端也能演示）。

2. **确认 `manifest.json` 的 devServer 代理**：已配置 `/api/auth/`、`/api/user/`、`/api/health`、`/api/ai/`、`/api/species/`、`/api/feedback`、`/media/` 七条，目标端口是 `3100`；
3. **改 `manifest.json` 必须重启 H5**，热更新不生效；
4. 用 HBuilderX 运行到浏览器，或在命令行用 HBuilderX 内置 vite 构建/起服；
5. 打开 H5，用 `demo / cxk123456` 登录，个人中心的收藏数 / 识别数 / 使用天数应来自服务端。

> H5 侧 `API_BASE` 是相对路径 `/api`（同源 + 代理），App 侧是 `SERVER_ORIGIN + '/api'` 绝对地址，见 `config/env.js`。

---

## 七、第五步：真机 / App 联调

```powershell
$env:HOST='0.0.0.0'
$env:PORT='3100'
node server/index.js
```

`HOST=0.0.0.0` 时启动日志会列出本机所有局域网 IPv4 地址。手机与电脑要在同一 Wi-Fi，Windows 防火墙要放行该端口，先用手机浏览器打开 `http://<电脑IP>:3100/api/health` 验证连通。

- **H5 / 小程序模拟器**：把新端口加进 `CORS_ORIGINS`；
- **App 真机**：改 `config/env.js` 的 `SERVER_ORIGIN` 指向你的电脑 IP（不带 `/api`），重新打包；
- **Android 明文 HTTP**：HBuilderX 云打包默认带 `usesCleartextTraffic`，本地 http 可以直接访问。

---

## 八、三端联调自检清单

按顺序过一遍，哪一栏对不上就查对应章节：

| # | 打开 / 执行 | 期望结果 | 不对时查 |
| :---: | --- | --- | --- |
| 1 | `curl.exe http://127.0.0.1:3000/api/health` | `{"code":0,"data":{"version":"3.0.0"}}` | 后端没启动 / 端口不对 |
| 2 | 浏览器打开 `http://127.0.0.1:5173` | 管理端登录页出现 | `admin-web` 没 `npm install` / 5173 被占 |
| 3 | 管理端用 `.env` 里的 `ADMIN_USER` / `ADMIN_PASS` 登录 | 进入大盘，`sessionStorage` 有 token、`localStorage` 无 | `.env` 改过 `ADMIN_PASS` / 库里管理员已改密 |
| 4 | 管理端任意列表接口 | Network 里 `X-Request-Id` 有值 | 后端未合流 WP18a |
| 5 | 管理端上传一张 png | 返回 `/uploads/YYYYMM/<uuid>.png` | `UPLOAD_DIR` 无写权限 |
| 6 | H5 首页物种列表 | 出数据、切主题不白屏 | 代理端口 3100 vs 3000 不匹配 |
| 7 | H5 用 `demo / cxk123456` 登录 | 登录成功，个人中心有数据 | `AUTH_MODE` 是 `local` |
| 8 | H5 打开观察点详情 | 有讲解词与"距离 xx 米" | 未合流 WP18b / 未授权定位 |
| 9 | H5 点打卡 | 半径内 200、超半径 400 带 `distance_m` | `CHECKIN_RADIUS_M` / 定位权限 |
| 10 | 管理端导出打卡 CSV | 文件能用 Excel 打开且中文不乱码 | 是否漏了 UTF-8 BOM |

---

## 九、v3.0 新增能力速览

| 能力 | 一句话 | 关键文件 |
| --- | --- | --- |
| 版本化迁移 | 每个 SQL 带 SHA-256 校验，改历史迁移会阻断启动 | `server/scripts/migrate.js`、`server/migrations/` |
| 三层架构 | `routes → repositories → db-core`，`db.js` 退化为兼容门面 | `server/lib/db-core.js`、`server/repositories/*` |
| 全链路追踪 | 每个请求生成/透传 `X-Request-Id` 并回写响应头 | `server/lib/http.js` |
| 多管理员 | `admins` 表 + `scrypt` 哈希 + `token_version` 即时失效 | `server/lib/auth.js` |
| 上传四道关 | 空 400 / 扩展名 415 / 超限 413 不落盘 / 魔数 415 + UUID 重命名 | `server/lib/upload.js` |
| 关联保护 | 有关联子表时删除返 **409** + 各表计数 | `server/repositories/spots.js` |
| GPS 围栏 | 后端 Haversine 重算，忽略前端距离，半径快照落库 | `server/lib/geo.js`、`server/routes/checkins.js` |
| CSV 安全导出 | UTF-8 BOM + `=+-@` 前置单引号防公式注入 | `server/lib/csv.js` |
| 上下文裁剪 | 先成对裁历史 → 再截资料尾部 → 绝不截本轮提问 | `server/lib/prompt-budget.js` |
| AI 质检 | `ai_chat_logs` 全量问答 + 后台差评标定 `is_bad` | `server/repositories/chat-logs.js` |

---

## 十、接口一览

### 用户端（v2.6 起）

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | 否 | 健康检查 |
| POST | `/api/auth/register` | 否 | 注册 |
| POST | `/api/auth/login` | 否 | 登录，返回 token |
| GET | `/api/auth/me` | Bearer | 当前用户 |
| POST | `/api/auth/logout` | Bearer | 退出，旧 token 失效 |
| GET | `/api/auth/check-username?username=` | 否 | 账号是否可用 |
| PATCH | `/api/user/profile` | Bearer | 改昵称 / 头像 / 签名（只收白名单字段） |
| POST | `/api/user/password` | Bearer | 修改密码（旧 token 全部失效） |
| GET | `/api/user/stats` | Bearer | 收藏数 / 识别数 / 使用天数 |
| GET | `/api/user/favorites` | Bearer | 收藏 id + 明细 |
| PUT / DELETE | `/api/user/favorites/:speciesId` | Bearer | 收藏 / 取消（幂等） |
| DELETE | `/api/user/favorites` | Bearer | 清空收藏 |
| POST / GET | `/api/user/recognitions` | Bearer | 识别历史（新增 / 列表） |
| DELETE | `/api/user/recognitions/:id` | Bearer | 删除一条历史 |
| DELETE | `/api/user/recognitions` | Bearer | 清空历史 |
| GET | `/api/ai/models` | 否 | 可用模型与默认模型 |
| POST | `/api/ai/chat` | 可选 | 大模型问答（注入知识库，返回 `refs`） |
| POST | `/api/ai/identify` | 可选 | 多通道识别（百度 + 视觉模型） |
| GET / POST | `/api/ai/tts` | 可选 | 中文语音播报，返回 MP3 |
| POST | `/api/ai/provider-models` | 可选 | 用自定义 Key 拉取远端模型列表 |
| POST | `/api/ai/provider-test` | 可选 | 测试网关连通性与延迟 |
| WS | `/api/ai/ws` | 可选 | WebSocket 流式问答 |
| GET | `/api/species/groups` | 否 | 类群 / 福建沿海 / IUCN / 生境统计 |
| GET | `/api/species/home` | 否 | 首页聚合 |
| GET | `/api/species/biomes`、`/:key` | 否 | 五大群系专题 |
| GET | `/api/species/feed` | 否 | 混合信息流 |
| GET | `/api/species/articles`、`/:id` | 否 | 科普专栏列表 / 详情 |
| GET | `/api/species`、`/:id` | 否 | 物种列表 / 详情 |
| GET / HEAD | `/media/:filename` | 否 | 知识库图片 / 视频托管（`/media/videos/*.mp4` 支持 206） |
| POST | `/api/feedback` | 可选 | 意见反馈（游客可提，按用户 / IP 限流） |
| DELETE | `/api/user/account` | Bearer | 验密注销账号 |

### 管理端（v2.6 起）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/admin/login` | 管理员登录 |
| GET | `/api/admin/overview` | 运营大盘 |
| GET / PATCH | `/api/admin/feedbacks`、`/:id` | 反馈列表 / 标记处理 |
| GET | `/api/admin/users` | 用户列表 |
| GET | `/api/admin/invites` | 邀请码 |
| GET | `/api/admin/telemetry` | 运行态遥测 |
| GET | `/api/admin/ai-logs` | AI 调用遥测 |

### v3.0 新增

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/admin/me` | 当前管理员（绝不含 hash/salt） |
| POST | `/api/admin/logout` | 退出 |
| PUT | `/api/admin/me/password` | 改密（8–64 位含字母+数字），改完旧 token 立即失效 |
| GET | `/api/admin/users?keyword=&status=&page=&pageSize=` | 用户列表（含脱敏 `deviceIdMasked`） |
| PATCH | `/api/admin/users/:id/status` | 启停用户（停用后写 403 / 读 200） |
| POST | `/api/admin/upload` | 上传图片，过四道关，返回 `/uploads/YYYYMM/<uuid>.<ext>` |
| — | `/api/admin/spots`、`/guides`、`/species`、`/articles`（GET/POST/PUT/PATCH/DELETE） | CMS 全套 CRUD + 上下架 + 排序 |
| GET | `/api/admin/checkins`、`/api/admin/checkins/export` | 打卡查询 / CSV 导出（带 BOM + 防注入） |
| GET | `/api/admin/chat-logs`、`/:id`、PATCH `/:id/bad` | AI 问答查询 / 详情 / 差评标定 |
| GET | `/api/admin/ai-logs/export` | AI 遥测 CSV 导出 |
| GET | `/api/spots`、`/:id`、`/:id/guides` | 观察点列表 / 详情 / 讲解词（公开） |
| POST / DELETE | `/api/spots/:id/favorite` | 幂等收藏 / 取消 |
| POST | `/api/checkins` | GPS 打卡（后端重算距离，超半径 400） |
| GET | `/api/checkins/mine` | 我的打卡足迹 |

完整请求 / 响应见 `../docs/后端接口文档.md`。

---

## 十一、局域网 / 真机访问

```powershell
$env:HOST='0.0.0.0'
$env:PORT='3000'
node server/index.js
```

`HOST=0.0.0.0` 时启动日志会列出本机所有局域网 IPv4 地址，手机上填这些地址即可。手机与电脑需在同一 Wi-Fi，Windows 防火墙要放行该端口；先用浏览器打开 `http://<电脑IP>:3000/api/health` 验证连通。

App / 真机把接口地址填成 `http://<电脑IP>:3000/api`；H5 与后端不同源时，还要把前端地址加进 `CORS_ORIGINS`。

---

## 十二、托管 H5 构建产物

`PUBLIC_DIR` 指向 H5 生产构建的根目录（里面必须同时有 `index.html`、`assets/`、`static/`）：

```powershell
$env:PUBLIC_DIR = '<工程根>\unpackage\dist\build\h5'
node server/index.js
```

构建时 `UNI_OUTPUT_DIR` 和 vite 的 `--outDir` 要设成同一个目录，否则 index 与 static 会分到两处：

```powershell
$env:HX_APP_ROOT='A:\work\APP1\HBuilderX'
$env:UNI_HBUILDERX_PLUGINS='A:\work\APP1\HBuilderX\plugins'
$env:UNI_PLATFORM='h5'; $env:UNI_INPUT_DIR='<工程根>'; $env:NODE_ENV='production'
$out = '<工程根>\unpackage\dist\build\h5'
$env:UNI_OUTPUT_DIR = $out
node "$env:UNI_HBUILDERX_PLUGINS\uniapp-cli-vite\node_modules\vite\bin\vite.js" build `
  --config "$env:UNI_HBUILDERX_PLUGINS\uniapp-cli-vite\vite.config.js" --outDir $out --emptyOutDir
```

行为：只在设置了 `PUBLIC_DIR` 时生效；只接管 `GET` / `HEAD`，`/api` 开头的请求仍走接口；`/` 返回 `index.html`；`assets/` 长缓存、`index.html` 不缓存；路径解析后必须仍在 `PUBLIC_DIR` 内，`../` 穿越返回 404。

---

## 十三、数据管理

- 数据库：`server/data/app.db`
- 密钥：`server/data/secret.key`
- 上传目录：`server/uploads/YYYYMM/`（v3.0，`UPLOAD_DIR` 可改）。⚠️ 它是**运行时生成的数据**，不要提交：当前 `.gitignore` 只忽略了 `server/.env` 与 `server/data/`，**还没忽略 `server/uploads/`**，提交前请确认 `git status` 里没有它
- 演示普通账号：`demo / cxk123456`（昵称「观海探索者」、不存学号）；注销后自动重建
- 默认管理员：用户名由 `ADMIN_USER` 配置，首次建号必须填写 `.env` 的 `ADMIN_PASS`，缺失时拒绝初始化；密码存 `scrypt` 哈希，改密后旧 token 立即失效
- 知识库种子：`server/seed/species.json`、`groups.json`、`media/`
- 重置数据：停服务，删除 `server/data/app.db*`，重启自动重建并重新导入种子
- 只更新知识库：替换 `server/seed` 下的 JSON 后重启，`updated_at` 有变化会自动重导入
- 备份：停服务后复制 `app.db`

---

## 十四、安全设计（对标实训安全 8 项）

| 项 | 做法 |
| --- | --- |
| S1 管理端鉴权 | 除 `/api/admin/login` 外全部 `/api/admin/*` 强校验 Token，并回查 `admins.status = 1` 与 `token_version` |
| S2 密码存储 | 管理员与用户密码均存 `scrypt` 随机盐哈希，接口绝不返回 `password_hash` / `password_salt` |
| S3 密钥管理 | Key 只从 `server/.env` 读，仓库与前端零密钥残留，日志不打印 |
| S4 SQL 注入 | 全部 SQL 用参数化占位符 `?`，无字符串拼接用户输入 |
| S5 上传四道关 | 空文件 400 / 扩展名白名单 415 / 超限 413 不落盘 / 魔数 415 + UUID 重命名 |
| S6 GPS 零信任 | 距离由后端 Haversine 重算，忽略前端传值，半径读 `.env` 并落库快照 |
| S7 CSV 注入 | 导出带 UTF-8 BOM `\ufeff`，`= + - @` 开头前置单引号 |
| S8 停用与响应头 | 停用用户「写 403、读 200」；全局返回 `X-Request-Id` 与安全头三件套 |

其他既有防线（v2.6 起，仍然有效）：

- token 为 `uid.version.exp.signature`，HMAC-SHA256 签名，7 天过期；退出登录 / 改密码 `token_version++`，旧 token 立即失效；
- 登录失败 5 次 / 分钟（IP + 账号）触发 `429 / 1009`；注册 10 次 / 分钟；识别历史每人最多 50 条且只存 240px 缩略图；
- 前端自定义供应商的 `apiKey` 只在请求体经服务端转发，日志绝不打印；`baseUrl` 做 SSRF 校验，禁止回环 / 内网 / 链路本地地址；
- AI 限流：登录用户聊天 20 次 / 分钟、识别 10 次 / 分钟；游客按 IP 聊天 10 次 / 分钟并受全站每日额度限制；
- 配图 / 视频只从 `SEED_DIR/media` 读取，文件名白名单 + 路径解析校验，穿越一律 404；`/uploads` 同样做前缀校验；
- 请求体上限：普通接口 64 KB、识别历史 128 KB、AI 对话 128 KB、AI 识别 6 MB；
- 本地开发 HTTP，生产环境必须 HTTPS。

---

## 十五、自动化测试与安全攻防验证

所有算法边界（Haversine 坐标顺序、魔数上传四道关、CSV BOM 与公式注入、Prompt 预算裁剪）与安全 8 项、防 SSRF 攻防均已统一收口在 `apps/server/tests/` 下，使用 Node 原生 `node:test` 运行：

```powershell
# 仓库根目录运行 package.json 登记的后端单测
npm test
```

---

## 十六、排障

| 现象 | 处理 |
| --- | --- |
| `EADDRINUSE` | 换 `PORT`，并同步改 `manifest.json` 代理 target 与 `CORS_ORIGINS` |
| `Cannot find module 'node:sqlite'` | Node 版本低于 22.5，升级 Node |
| 前端 404 `/api/...` | 先启动后端；确认 H5 已重启；确认代理 target 端口一致（3100 vs 3000） |
| 浏览器报 CORS | 把前端实际地址加进 `CORS_ORIGINS`，注意带协议和端口 |
| 管理端 401 | `.env` 的 `ADMIN_PASS` 与库里不一致；改过密就用新密码 |
| 管理端 403 | 用普通用户 Token 访问了 `/api/admin/*` |
| 登录 1007 | 后端没启动 / 端口不对 |
| 登录 1004 | token 过期或 `secret.key` 被删，重新登录 |
| 收藏为空 | 首次登录会从服务端拉取；确认账号一致 |
| 识别 1010 | `server/.env` 缺 `BAIDU_API_KEY` / `BAIDU_SECRET_KEY` |
| 聊天 1010 | `server/.env` 缺 `LLM_API_KEY` |
| 聊天 1011 / 1012 | 网关地址或 Key 不对，或上游超时（看 `LLM_TIMEOUT`） |
| 上传 413 | 图片超过 `UPLOAD_MAX_MB`，先压缩再传 |
| 上传 415 | 扩展名不在白名单，或改了后缀（文件头魔数对不上） |
| 删除 409 | 该记录被讲解词 / 收藏 / 打卡引用了，先处理子数据 |
| 打卡 400 超半径 | 看响应里的 `distance_m` / `radius_m`，确实不在范围内；调试可临时调大 `CHECKIN_RADIUS_M` |
| 迁移校验失败 | 已执行的迁移 SQL 被改过，恢复原文件；确需变更就写新迁移 |
| 静态页 404 / 样式丢失 | `PUBLIC_DIR` 指的不是 H5 构建产物根目录 |
| 物种接口返回空列表 | `SEED_DIR` 下没有 `species.json` / `groups.json` |
| 配图 404 | `SEED_DIR/media` 缺文件；文件名只允许 `[A-Za-z0-9._-]` |
| 反代后限流失效 | 本机反代应覆盖 `X-Forwarded-For` 或在右侧追加实际对端地址，确认后再开启 `TRUST_PROXY=1`。跨主机反代按直连代理 IP 限流 |

---

## 十七、目录

```
server/
├─ index.js          启动 + 路由注册 + 静态托管入口
├─ config.js         端口 / DB / token / CORS / 上传 / 打卡 / AI 配置
├─ router.js         极简路由（:param 匹配 + 405 区分）
├─ .env.example      配置模板（复制成 .env）
├─ migrations/       版本化 SQL 迁移（v3.0，带 SHA-256 校验）
├─ scripts/          migrate.js（迁移引擎）、import-csv.js、verify-db.js
├─ repositories/     分域数据访问（admins/users/species/articles/spots/checkins/…）
├─ lib/
│  ├─ db-core.js     唯一 DatabaseSync 连接 + transaction()
│  ├─ db.js          薄门面，兼容旧的 db.* 调用
│  ├─ http.js        CORS / JSON / 错误响应 / X-Request-Id / 安全头
│  ├─ errors.js      HttpError（可挂 data 与 errors[]）
│  ├─ auth.js        Bearer 鉴权 / requireActiveUser / resolveActor
│  ├─ upload.js      multipart 解析 + 四道关 + /uploads 只读托管
│  ├─ geo.js         Haversine 距离 + 经纬度校验
│  ├─ csv.js         UTF-8 BOM + 公式注入转义
│  ├─ prompt-budget.js 上下文预算裁剪
│  ├─ password.js    scrypt
│  ├─ token.js       HMAC token
│  ├─ rate-limit.js  限流
│  ├─ baidu.js       百度动物识别
│  ├─ llm.js         大模型网关（超时 / 中断 / 知识注入）
│  ├─ ws.js          WebSocket 握手与帧
│  ├─ species-kb.js  知识库索引与序列化
│  └─ static.js      H5 产物托管 + /media 配图
├─ routes/           auth/user/favorites/recognitions/species/feedback/ai/admin/
│                    spots/checkins/admin-cms/admin-export/v3-registry
├─ seed/             知识库种子（species.json / groups.json / media）
├─ uploads/          后台上传的图片（运行时生成，不应提交）
├─ data/             运行时生成（gitignore）
└─ start.bat
```
