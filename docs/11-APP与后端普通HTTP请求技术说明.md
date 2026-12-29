# 观海识物 APP 普通业务请求技术说明

## HTTP、TCP、HTTPS 与 WebSocket 的边界

| 项目 | 内容 |
| --- | --- |
| 编写日期 | 2026-12-29 |
| 适用项目 | 观海识物 OceanLens（`apps/client`、`apps/admin`、`apps/server`、`packages/contracts`） |
| 代码依据 | 当前工作区 `beta @ f44ff32` 及未提交改动中的对应源文件 |
| 证据方式 | 静态阅读仓库源码和配置。未启动服务、未抓包、未访问线上服务器，也未检查已打包 APK 的最终 AndroidManifest |
| 文档结论 | 普通业务请求是 **HTTP/1.1 HTTP API 请求**，底层通过 **TCP** 传输。当前 App 源码直连的是明文 `http://…:3000/api`。AI 问答使用的 WebSocket 是另一条长连接通道 |

---

## 一、直接结论

**是的，我们 APP 的普通接口走的是 HTTP。**

更准确的技术表述是：

> 观海识物 App 通过 `uni.request` 向自建 Node.js 后端发起 **HTTP API 请求**。常规请求方法包括 `GET`、`POST`、`PUT`、`PATCH`、`DELETE`，请求和响应的主要内容格式为 JSON，采用资源化路径和 HTTP 动词的 **REST 风格 HTTP JSON 接口**。应用层协议是 **HTTP/1.1**，其下由 **TCP** 传输。如果将来改用 HTTPS，应用层语义仍然是 HTTP，只是在 HTTP 与 TCP 之间增加 TLS 加密层。

这里不建议把它笼统叫作“TCP 长连接”。原因有三个：

1. **TCP 是传输层协议，不是业务接口的名字。** 普通接口在应用层的名字是 HTTP 接口或 HTTP API。
2. **普通请求是一次次独立的请求与响应。** 用户查询物种、登录、收藏、打卡，每次由客户端主动发一个 HTTP 请求，后端返回一个 HTTP 响应。HTTP 协议层不要求为某个页面维持一条专用长连接。
3. **WebSocket 才是项目中明确维护的长连接。** 只有 AI 问答的 `/api/ai/ws` 使用 WebSocket 持续接收流式文字。普通业务接口没有使用它。

### 当前配置下的实际 URL

查看 `apps/client/config/env.js`：

```js
export const SERVER_ORIGIN = 'http://220.160.32.132:3000'

// #ifdef H5
export const API_BASE = '/api'
// #endif

// #ifndef H5
export const API_BASE = SERVER_ORIGIN + '/api'
// #endif
```

因此：

| 运行形态 | 普通业务请求的地址组成 | 当前源码体现的协议 |
| --- | --- | --- |
| Android App 等非 H5 端 | `http://220.160.32.132:3000` + `/api` + 业务路径 | 明文 HTTP |
| 本地 H5 开发 | 页面同源 `/api`，由 Vite 代理转发到 `http://127.0.0.1:3000` | 开发服务器转发明文 HTTP |
| 部署后的 H5 | 页面同源 `/api`，由托管页面的服务器或代理处理 | 取决于部署，仓库没有提供 TLS 反向代理配置 |
| 独立 PC 管理后台 | Axios 的 `baseURL` 为 `VITE_API_BASE` 或 `/api`；开发代理到 `http://127.0.0.1:3000` | 普通 HTTP 请求 |
| AI 流式问答 | `/api/ai/ws`，升级为 WebSocket；App 推导为 `ws://…`，H5 根据页面协议推导 `ws:` 或 `wss:` | WebSocket，独立于普通业务 HTTP 请求 |

> 注意：`manifest.json` 的注释写明 App 访问 `http://` 明文地址，HBuilderX 云打包默认带有 `usesCleartextTraffic="true"`。这是源码注释，不能代替对最终 APK 的检查。可以确认的是，仓库内 App 的服务端地址配置是 `http://`。

---

## 二、先把几个容易混在一起的词说清楚

网络分层可以用下面的对应关系理解：

```mermaid
flowchart TB
    subgraph APP["客户端应用"]
        A["uni.request 普通业务请求"]
        W["uni.connectSocket AI 问答"]
    end

    subgraph L7["应用层与安全层"]
        H["HTTP/1.1 请求/响应"]
        T["TLS 可选加密层（HTTPS 时使用）"]
        WS["WebSocket 全双工消息协议"]
    end

    T4["TCP 传输连接：可靠、有序的字节流"]
    NET["IP、Wi-Fi、4G/5G 等网络承载"]

    A --> H
    H --> T
    H -.-> T4
    T --> T4
    W --> WS
    WS --> T4
    T4 --> NET
```

| 名称 | 所在层次 | 作用 | 在观海识物中的例子 |
| --- | --- | --- | --- |
| HTTP API 请求 | 应用层接口 | 客户端发送方法、URL、请求头、请求体，服务器返回状态码、响应头和响应体 | `GET /api/species/2`、`PUT /api/user/favorites/2` |
| HTTP/1.1 | 应用层协议 | 规定 HTTP 报文长什么样、请求和响应怎样对应 | Node 的 `http.createServer` 直接处理的就是 HTTP/1.1 报文 |
| TCP | 传输层协议 | 在两端之间建立可靠、按顺序送达的字节流连接 | 普通 HTTP 请求和 WebSocket 最终都依赖 TCP |
| HTTPS | HTTP over TLS | 在 HTTP 和 TCP 之间加 TLS，提供传输加密与服务器身份认证 | 当前 App 直连配置没有使用 HTTPS |
| WebSocket | 应用层协议，通常由 HTTP `Upgrade` 握手升级 | 连接建立后双方可以持续双向发送消息 | AI 问答的 `/api/ai/ws` |
| REST 风格接口 | 接口设计方式，不是传输协议 | 用资源化 URL 和 HTTP 方法表达操作 | `/api/user/favorites/:speciesId` 使用 `PUT` 或 `DELETE` |

有几个常见说法需要区分：

- **“HTTP 连接”是口语表达。** 更准确的说法是“HTTP 请求”或“通过 TCP 承载的 HTTP/1.1 请求响应”。
- **HTTP 本身不负责建立可靠连接。** 它把请求报文交给下面的 TCP，TCP 保证字节可靠送达。HTTPS 则先由 TLS 处理加密和认证，TLS 再使用 TCP。
- **HTTP 协议是无状态的，不等于服务器不保存数据。** 每次收藏请求由浏览器或 App 带上 Token，后端根据 Token 识别账号，再读写 SQLite。协议层不记住上一个请求，应用层通过账号和数据库维持业务状态。
- **HTTP/1.1 可以使用持久 TCP 连接。** 这不表示业务接口变成了 WebSocket。客户端或系统网络栈可以复用已经建立的 TCP 连接来发多个独立 HTTP 请求，但每个请求仍是独立的请求与响应。

---

## 三、本项目从客户端到服务端的实际实现

### 3.1 App 普通请求：`uni.request`

`apps/client/utils/request.js` 是所有普通用户端接口的封装出口。核心调用是：

```js
const task = uni.request({
  url: finalUrl,
  method: finalMethod,
  data: finalData,
  timeout: timeout,
  header: mergedHeaders,
  success(res) { /* 处理 HTTP 状态码与 body.code */ },
  fail(err) { /* 处理超时、网络异常、取消 */ }
})
```

其中：

- 默认方法为 `GET`，默认业务超时为 15 秒，调用方可以覆盖。
- 统一补上 `Content-Type: application/json`。
- 登录后从本地凭证中取出 Token，放并到 `Authorization: Bearer <token>`，不会把 Token 拼进 URL。
- 自动补 `X-Device-Id`，用于游客设备和跨端识别。
- 自动生成或透传 `X-Request-Id`，方便把客户端错误和服务端日志对上。
- GET 参数交给 `uni.request` 编码，空字符串、`null`、`undefined` 会被过滤，`0` 和 `false` 会保留。
- HTTP 响应的 body 若是 `{ code: 0, message: 'ok', data: ... }`，客户端把 `data` 解包后返回业务层。

`apps/client/api/user.js` 里的收藏调用是一个清晰例子：

```js
export function addFavorite(speciesId) {
  return request({
    url: '/user/favorites/' + encodeURIComponent(speciesId),
    method: 'PUT'
  })
}

export function removeFavorite(speciesId) {
  return request({
    url: '/user/favorites/' + encodeURIComponent(speciesId),
    method: 'DELETE'
  })
}
```

经过 `request()` 补上 `API_BASE` 后，非 H5 端实际发往：

```text
http://220.160.32.132:3000/api/user/favorites/<speciesId>
```

这是标准 HTTP 请求，不是直接操作 WebSocket，也不是自己手写 TCP socket。

### 3.2 H5 为什么只写 `/api`

H5 运行在浏览器中，可以用“当前页面同源地址 + `/api`”访问接口，避免把服务器 IP 写死到页面里。开发阶段，`apps/client/manifest.json` 中的 Vite `devServer.proxy` 把 `/api/auth/`、`/api/user/`、`/api/species`、`/api/spots`、`/api/checkins`、`/api/geo`、`/api/admin/`、`/api/feedback`、`/media/`、`/uploads/` 等路径转发到 `http://127.0.0.1:3000`。

`manifest.json` 中 `/api/ai/` 代理额外带有 `"ws": true`，因为只有这条路径会从普通 HTTP 升级到 WebSocket。

生产环境若 H5 与后端由同一服务器托管，`/api` 请求仍由该来源接收。若另有独立网页域名，需要单独配置跨域规则或反向代理。仓库现有的 CORS 白名单包含本地开发来源，见 `apps/server/config.js` 的 `CORS_ORIGINS`。

### 3.3 管理后台：Axios 发的是普通 HTTP 请求

独立管理端 `apps/admin/src/utils/request.js` 使用 Axios：

```js
const request = axios.create({
  baseURL: import.meta.env.VITE_API_BASE || '/api',
  timeout: 30000
})
```

管理端和 App 的区别主要是请求库不同、接口前缀不同、Token 存放方式不同：

- App 使用 `uni.request`，管理端使用 Axios。
- App 用户接口路径以 `/api` 后的业务路径组织，管理端接口在 `/api/admin/...` 下。
- 管理端凭证放在 `sessionStorage`，关闭标签页后清除。
- 管理端下载 CSV 时设置 `responseType: 'blob'`，仍然是 HTTP 响应，只是响应体作为二进制数据读取。
- 管理端上传图片通过 `FormData` 发 `POST /api/admin/upload`，HTTP 报文使用 `multipart/form-data`，与 JSON 接口同属 HTTP POST。

所以“App 普通请求”和“后台普通请求”在协议层都是 HTTP API 请求，只是客户端库和接口契约不同。

### 3.4 后端：Node 原生 HTTP 服务

`apps/server/index.js` 的第一行和服务器创建方式是关键证据：

```js
const http = require('node:http')
// ...
const server = http.createServer((req, res) => {
  attachRequestContext(req, res)
  // ...
})
```

服务器使用 Node 内置 `node:http` 而不是 `node:https`：

- `apps/server/config.js` 默认 `HOST = 127.0.0.1`，`PORT = 3000`。
- 启动时监听 `http://${HOST}:${PORT}`。
- 请求进入后先附加 `X-Request-Id` 和三项安全响应头，再依次交给上传静态资源处理、H5 静态资源处理或路由分发。
- 路由按“HTTP 方法 + 路径”匹配，例如 `PUT /api/user/favorites/:speciesId` 对应 `routes/favorites.js` 的 `add`。
- 正常业务成功调用 `sendOk` 返回 HTTP 200 与 `{ code: 0, message: 'ok', data: ... }`。
- 已知错误通过 `HttpError` 映射为 `400`、`401`、`403`、`404`、`409`、`413`、`415`、`429`、`500` 等 HTTP 状态码，未知异常统一返回 500。
- 未匹配路径返回 404，路径存在但方法不匹配返回 405。
- JSON 响应默认带 `Content-Type: application/json; charset=utf-8` 和 `Cache-Control: no-store`；大于 1 KB 且客户端支持时启用 gzip。

服务端只有 `/api/ai/ws` 进入 `upgrade` 分支：

```js
server.on('upgrade', (req, socket, head) => {
  const pathname = String(req.url || '').split('?')[0]
  if (pathname !== '/api/ai/ws') {
    // 其他路径的升级请求直接 404
    // ...
    return
  }
  wsServer.handleUpgrade(req, socket, head, aiWsRoutes.onConnection)
})
```

这段代码把边界说得很清楚：普通接口由 `http.createServer` 的请求回调处理，只有 `/api/ai/ws` 被允许升级为 WebSocket。普通收藏、登录、物种查询不会进入 `wsServer.handleUpgrade`。

### 3.5 AI 问答 WebSocket 与普通 HTTP 的边界

`apps/client/utils/request.js` 里另有 `createAiSocketClient()`，它调用 `uni.connectSocket`，目标为 `/api/ai/ws`，维护心跳、`pong` 看门狗、断线重连和手动销毁。它是 AI 问答的流式通道。

不过，同一个文件里 AI 功能也会使用普通 HTTP `uni.request`，例如：

- `GET /api/ai/models` 获取模型列表；
- `POST /api/ai/chat` 是普通 HTTP 聊天接口的备用形态；
- `GET`/`POST /api/ai/tts` 是语音合成接口；
- 联网搜索、识图和业务数据接口也都由后端 HTTP 路由处理。

因此不能把“AI 功能”与“AI WebSocket”画等号。准确说法是：**AI 问答的流式长连接使用 WebSocket，其余普通 API 以及部分 AI 辅助接口使用 HTTP。**

---

## 四、一次收藏请求的完整链路

下面以用户收藏蓝鲸为例。`data/species.json` 中蓝鲸的 `id` 为 `2`，收藏接口用 `PUT /api/user/favorites/2`，删除收藏用 `DELETE /api/user/favorites/2`。

```mermaid
sequenceDiagram
    participant U as 用户在 App 点击收藏
    participant C as api/user.js 与 request.js
    participant N as 平台网络栈与 TCP
    participant S as apps/server HTTP 服务
    participant R as router 与 routes/favorites.js
    participant D as SQLite

    U->>C: addFavorite(2)
    C->>C: method=PUT，补 /api、Bearer Token、设备编号、请求编号
    C->>N: uni.request 发出 HTTP/1.1 请求
    N->>S: 建立或复用 TCP 连接，发送 HTTP 报文
    S->>S: attachRequestContext 附加 X-Request-Id 与安全响应头
    S->>R: 匹配 PUT /api/user/favorites/:speciesId
    R->>R: requireActiveUser、校验 speciesId、确认当前账号
    R->>D: addFavorite(row.id, speciesId)
    D-->>R: 写入或保持已有收藏
    R-->>S: sendOk({ favorited: true, ids: [...] })
    S-->>N: HTTP 200 + JSON
    N-->>C: success 回调收到 statusCode 与 body
    C-->>U: 解包 data，更新收藏状态
```

### 4.1 请求报文示例

下面是教学用报文，`Authorization`、设备编号和请求编号都是占位值，不代表真实凭证。HTTP/1.1 报文由平台网络栈生成，实际头字段顺序可能不同。

```http
PUT /api/user/favorites/2 HTTP/1.1
Host: 220.160.32.132:3000
Content-Type: application/json
Authorization: Bearer <redacted-user-token>
X-Device-Id: <uuid-device-id>
X-Request-Id: 3f1c2a40-0000-4000-8000-000000000001
```

各部分组成：

| 部分 | 示例 | 含义 |
| --- | --- | --- |
| 请求方法 | `PUT` | 表示把该物种加入收藏。接口内部使用 `INSERT OR IGNORE`，重复收藏不产生重复行 |
| 请求目标 | `/api/user/favorites/2` | 资源路径，2 是 `speciesId` |
| 协议版本 | `HTTP/1.1` | 当前 Node `http` 服务与普通客户端直接通信使用的 HTTP 版本 |
| Host | `220.160.32.132:3000` | 目标主机和端口。App 非 H5 端使用 `SERVER_ORIGIN` |
| Content-Type | `application/json` | 请求封装默认头。即使本次没有请求体也会设置 |
| Authorization | `Bearer <token>` | 证明用户身份。真实 Token 不应写进文档、截图或日志 |
| X-Device-Id | 设备 UUID | 游客设备身份与客户端追踪 |
| X-Request-Id | UUID | 串联客户端、服务端日志和错误回执 |

### 4.2 响应报文示例

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
Cache-Control: no-store
X-Request-Id: 3f1c2a40-0000-4000-8000-000000000001
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin

{"code":0,"message":"ok","data":{"favorited":true,"ids":[2]}}
```

响应体里的 `ids` 取决于当前账号的收藏，上面只是说明格式。`request.js` 看到 `body.code === 0` 后，直接把 `body.data` 交给页面，因此页面拿到的不是整包 HTTP 响应对象，而是业务数据。

如果用户未登录或 Token 失效，服务端会返回 401 和对应错误包。客户端收到 401 后清理本地登录态、通知登录过期，并跳转登录页。若用户被停用后尝试写入，403 不会清掉登录态，页面保留只读浏览能力。详细的业务错误码见 `apps/server/core/errors.js` 和 `apps/server/core/http.js`。

---

## 五、连接到底怎样建立，什么时候会复用

### 5.1 普通 HTTP 请求的典型步骤

1. 客户端解析目标地址。当前 App 配置用的是 IP 地址 `220.160.32.132`，不需要再做域名 DNS 解析；若以后换成域名，需要先解析域名。
2. 如果底层没有可复用的连接，客户端与服务器进行 TCP 三次握手，建立可靠字节流。
3. 如果是 HTTPS，再进行 TLS 握手，协商加密算法、验证服务器证书并派生会话密钥。
4. 客户端发送 HTTP/1.1 请求行、请求头和请求体。GET 通常没有请求体，POST/PUT/PATCH 可能有 JSON 或表单请求体。
5. 服务端解析请求，匹配路由，执行鉴权和业务逻辑，返回 HTTP 状态行、响应头和响应体。
6. 若响应能让客户端继续使用当前连接，后续请求可以复用这条 TCP 连接。连接多久空闲、何时关闭由客户端网络栈、Node 服务端和中间代理决定。
7. 客户端封装根据状态码和 JSON 包内容决定 resolve 或 reject。

### 5.2 HTTP/1.1 “持久连接”和 WebSocket “长连接”的区别

| 对比项 | 普通 HTTP/1.1 API | WebSocket AI 通道 |
| --- | --- | --- |
| 典型入口 | `GET /api/species`、`PUT /api/user/favorites/2` | `/api/ai/ws` |
| 通信模式 | 客户端主动请求，服务器返回一次响应 | 一次握手后双方可持续双向发送消息 |
| 是否需要客户端持续发心跳 | 业务封装不维护心跳，超时后由一次请求失败并提示 | 有：客户端每 20 秒发 `ping`，40 秒看门狗，断线按 1/2/4/8 秒退避重连 |
| 状态码和业务包 | HTTP 状态码 + JSON `{ code, message, data }` | 首帧通过 HTTP 101 升级，后续是 WebSocket 消息帧和 JSON 消息 |
| 服务器主动推送 | 普通接口没有持续推送 | 服务端可在回答生成过程中持续推送文本片段 |
| 底层是否可能使用 TCP | 是 | 是 |
| 是否同一条业务长连接 | 否，每次调用是独立请求，底层 TCP 可能复用 | 是，多轮消息共享同一个 `SocketTask` 连接 |

> 所以，“普通业务请求没有长期占用一条专用通道”和“底层 TCP 连接可以被 HTTP/1.1 复用”两句话并不冲突。前者描述接口的请求-响应模型，后者描述传输层的连接管理。

### 5.3 超时和失败

`request.js` 中默认超时为 15 秒，管理端 Axios 默认 30 秒，部分公开目录接口把业务超时设为 8 秒。超时、断网或取消请求进入 `fail`：

- 超时：`网络超时，请稍后重试`；
- 取消：`已停止生成` 或客户端主动 abort 的标记；
- 其他网络异常：`网络异常，请检查网络后重试`。

这些都表明普通接口按单次请求处理失败，不会像 WebSocket 那样在后台自动恢复持久连接并继续推送旧流。

---

## 六、本项目中的 HTTP 方法和响应规则

### 6.1 常见方法

| 方法 | 项目中的例子 | 说明 |
| --- | --- | --- |
| GET | `GET /api/species`、`GET /api/species/2`、`GET /api/user/favorites` | 读取数据。查询参数放在 URL，客户端封装会清理空值 |
| POST | `POST /api/auth/login`、`POST /api/checkins`、`POST /api/feedback` | 创建记录或执行动作，数据通常放在 JSON 请求体 |
| PUT | `PUT /api/user/favorites/2` | 在收藏场景中表示添加收藏，重复调用结果一致 |
| PATCH | `PATCH /api/user/profile`、`PATCH /api/admin/users/:id/status` | 局部更新字段 |
| DELETE | `DELETE /api/user/favorites/2`、`DELETE /api/user/account` | 删除或清空资源。存在关联时返回 409 和关联计数 |
| HEAD | API 路由内部将 `HEAD` 转为 `GET` 处理 | Node 自动不发响应体，用于检查头信息 |
| OPTIONS | 路由层返回 204 | 浏览器跨域预检使用 |

这不是“URL 随便起名"的 RPC。项目将路径集中在 `packages/contracts/src/index.js`，客户端、管理端和服务端按同一份契约对齐。例如：

- `API_CONTRACTS.USER.FAVORITES.ITEM(speciesId)` 生成 `/user/favorites/:speciesId`；
- 管理端 `API.adminCheckinsExport` 对应 `/admin/checkins/export`；
- `API_CONTRACTS.AI.WS` 单独标记 `/api/ai/ws`，与普通 `/api/ai/*` 接口区分。

### 6.2 状态码、业务码与返回结构

项目同时使用两层错误表示：

- **HTTP 状态码**表示协议和请求处理结果，例如 200、400、401、403、404、405、409、413、415、429、500。
- **响应体 `code`**表示业务错误编号，例如 `0` 成功，`1001` 参数问题，`1004` 登录失效，`1009` 限流，`1010` 服务未配置。

普通成功响应：

```json
{
  "code": 0,
  "message": "ok",
  "data": { "favorited": true, "ids": [2] }
}
```

普通错误响应示例：

```json
{
  "code": 1004,
  "message": "登录已失效",
  "data": null
}
```

`apps/server/core/http.js` 还会附加统一响应头：

| 响应头或行为 | 作用 |
| --- | --- |
| `X-Request-Id` | 串联客户端日志与服务端访问日志，便于查一次失败请求 |
| `X-Content-Type-Options: nosniff` | 阻止浏览器猜测类型 |
| `X-Frame-Options: DENY` | 防止页面被第三方 iframe 嵌套 |
| `Referrer-Policy: strict-origin-when-cross-origin` | 限制 Referer 泄露 |
| `Cache-Control: no-store` | 普通私有 JSON 响应不缓存 |
| JSON 超过 1 KB 且带 `Accept-Encoding: gzip` | 启用 gzip 压缩 |
| 公开目录接口的 ETag | 客户端携带 `If-None-Match` 且内容未变时返回 304 |
| 视频、媒体静态资源 | 可走 HTTP Range，返回 206 部分内容 |

---

## 七、普通请求、上传、下载和长连接的对照

| 场景 | 使用的协议和 HTTP 形态 | 项目中证据 |
| --- | --- | --- |
| 首页、图鉴、收藏统计 | HTTP GET/POST/PUT 等 JSON 请求 | `apps/client/utils/request.js`、`apps/client/api/*.js` |
| 登录、改密、注销 | HTTP POST/PATCH/DELETE JSON 请求 | `apps/client/api/auth.js`、`apps/client/api/user.js` |
| 管理端列表、状态开关、CSV 导出 | HTTP GET/PATCH/DELETE，下载时使用 Blob 读取响应体 | `apps/admin/src/utils/request.js` |
| 管理端图片上传 | HTTP POST，`FormData`，`multipart/form-data` | `apps/admin/src/api/index.js` 调用 `adminUpload` |
| 静态资源、图片、视频 | HTTP GET，H5 可走 Vite 代理，媒体可 Range 206 | `apps/server/core/static.js`、`apps/client/manifest.json` |
| AI 流式问答 | HTTP/1.1 Upgrade 后建立 WebSocket，消息帧持续往返 | `apps/server/index.js` 的 `upgrade` 分支 |
| 外部模型直连或后端访问第三方 | 服务端 `fetch` 或客户端 `uni.request` 的 HTTP 请求，不属于自建 APP 普通接口 | `apps/client/utils/request.js` 的 `requestExternal`、`apps/server/clients/` |

> 表格里的“外部模型直连”是代码中存在的另一个调用方向，不应与 App 访问自建后端混为一谈。本文重点讨论客户端到 `apps/server` 的普通业务请求。

---

## 八、当前明文 HTTP 的安全边界与升级建议

### 8.1 当前状态

当前 App 源文件 `SERVER_ORIGIN` 使用 `http://220.160.32.132:3000`，后端 Node 服务直接使用 `http.createServer`，仓库内未发现把 443 端口 TLS 终止或 `https.createServer` 接入当前启动流程的配置。仓库的部署脚本对服务进行本机健康检查时也访问 `http://127.0.0.1:3000`。

在没有外部 TLS 反向代理的默认部署中，以下内容会以明文经过网络：

- 登录请求体里的用户名和密码；
- 登录后放在 `Authorization` 头里的 Bearer Token；
- 昵称、反馈、打卡位置、收藏和其他业务数据；
- 管理员登录信息与管理端操作数据。

服务端用 `scrypt` 保存密码摘要、用 HMAC 校验 Token、返回安全响应头，这些都属于服务端安全措施，**不能替代传输层加密**。明文 HTTP 下，路径中的攻击者理论上可以窃听、篡改或重放请求。`localStorage` / `sessionStorage` 是客户端存储位置，也不能保护传输链路。

**本次未连接线上地址，也不对线上是否另有防火墙、VPN 或外部 HTTPS 代理作未经证实的推断。**

### 8.2 推荐的 HTTPS 改造方向（本文不执行）

| 改造点 | 建议 |
| --- | --- |
| TLS 终止 | 在 Node 前增加 Nginx、Caddy 或云负载均衡，使用正式证书，只暴露 443，后端 Node 继续监听本机 `127.0.0.1:3000` |
| App 地址 | 将 `SERVER_ORIGIN` 从 `http://…:3000` 改为 `https://域名`，使普通接口变 `https://域名/api`，AI WebSocket 自动推导为 `wss://域名/api/ai/ws` |
| H5 | 页面和 `/api` 同源走 HTTPS，避免混合内容；浏览器定位等能力也要求安全上下文，localhost 除外 |
| 管理端 | 通过同源 `/api` 或 HTTPS 反向代理访问，不把服务端口和明文管理接口直接暴露公网 |
| Android 打包 | 改为 HTTPS 后，重新检查最终 APK 的明文流量策略和网络安全配置，不能只依赖源码注释中的默认行为 |
| 兼容性 | 接口路径、JSON 结构和数据库不需要因为 HTTPS 变化；变化集中在地址、证书、代理头和 WebSocket 协议推导 |

---

## 九、答辩时可以直接使用的准确表述

### 问：你们 APP 和后端是 HTTP 连接吗？

**答：** 是的。App 的普通业务接口通过 `uni.request` 发起 HTTP API 请求，应用层是 HTTP/1.1，请求和响应主要为 JSON，底层由 TCP 承载。当前 App 配置的地址是 `http://220.160.32.132:3000/api/...`，属于明文 HTTP。上线时建议在 Node 前面加 HTTPS 反向代理，届时应用层仍是 HTTP，只是外层增加 TLS。

### 问：那和 TCP 长连接有什么区别？

**答：** 普通业务请求是一次次请求-响应，客户端主动查物种、收藏、打卡，服务端返回对应结果。HTTP/1.1 可以复用底层 TCP 连接，但不会为每个页面维护一条 WebSocket 长连接。只有 AI 问答的 `/api/ai/ws` 才通过 HTTP Upgrade 建立 WebSocket，持续接收流式文字，并由客户端维护心跳和重连。

### 问：为什么说 HTTP 是无状态的，账号登录后还能看到收藏？

**答：** HTTP 协议不记住上一次请求，所以每次请求都要带 Token。服务端根据 Token 认出账号，再去 SQLite 查这个账号的收藏。无状态指协议不保存会话上下文，不是说服务器没有数据库或业务状态。

### 问：每次点击都会重新建立 TCP 连接吗？

**答：** 不一定。业务代码只负责发 HTTP 请求，不会每次手动创建 TCP socket。底层平台网络栈和服务端可能复用空闲的 HTTP/1.1 持久连接。即使复用了 TCP，客户端仍然按一次独立的 HTTP 请求理解这次操作。

### 问：你们的接口是 RESTful 吗？

**答：** 我们是 REST 风格的 HTTP JSON API：使用 `/api/species/2`、`/api/user/favorites/2` 这样的资源路径和 GET/POST/PUT/PATCH/DELETE 方法，但项目还包含登录、健康检查、CSV 导出、AI 流式等偏业务动作接口，因此更严谨的说法是“REST 风格 HTTP JSON 接口”，而不是宣称严格满足所有 REST 约束。

---

## 十、证据索引与限制

| 文件 | 证明什么 |
| --- | --- |
| [apps/client/config/env.js](../apps/client/config/env.js) | 非 H5 端使用 `SERVER_ORIGIN + '/api'`；当前 `SERVER_ORIGIN` 为明文 HTTP 地址；H5 使用同源 `/api` |
| [apps/client/utils/request.js](../apps/client/utils/request.js) | 普通请求用 `uni.request`；默认超时、请求头、Bearer Token、错误处理；WebSocket 是单独的 `uni.connectSocket` 客户端 |
| [apps/client/api/user.js](../apps/client/api/user.js) | 收藏使用 PUT/DELETE，注销和反馈使用 DELETE/POST，能看到实际方法和路径 |
| [apps/client/manifest.json](../apps/client/manifest.json) | H5 开发代理目标、`/api/ai/` 的 `ws: true`、App 明文地址配置注释 |
| [apps/admin/src/utils/request.js](../apps/admin/src/utils/request.js) | 管理端 Axios `baseURL`、30 秒超时、sessionStorage 中的 Bearer Token、Blob CSV 下载 |
| [apps/admin/vite.config.js](../apps/admin/vite.config.js) | 管理端开发代理到 `http://127.0.0.1:3000` |
| [apps/server/index.js](../apps/server/index.js) | `node:http` 创建服务器；`upgrade` 只允许 `/api/ai/ws`；默认监听 HTTP 服务 |
| [apps/server/config.js](../apps/server/config.js) | 默认 `HOST`、`PORT`、CORS 来源和 `PUBLIC_DIR` 托管配置 |
| [apps/server/router.js](../apps/server/router.js) | 按 HTTP 方法和路径匹配；OPTIONS 预检返回 204；404/405 处理 |
| [apps/server/core/http.js](../apps/server/core/http.js) | JSON 响应格式、HTTP 状态码、安全头、请求编号、压缩和响应缓存策略 |
| [apps/server/routes/favorites.js](../apps/server/routes/favorites.js) | 收藏接口后端方法、鉴权和 `sendOk` JSON 返回 |
| [packages/contracts/src/index.js](../packages/contracts/src/index.js) | App 与后台共享接口路径，单独列出 WebSocket 路径 |

**限制：**

1. 本文是静态源码说明，不替代抓包、集成测试或线上巡检。没有实际发出请求、运行测试或读取生产环境。
2. 实际 Android 打包产物是否与当前工作区源码一致，需要检查最终 APK 配置和安装包版本。
3. 仓库内没有证明线上存在外部 HTTPS 反向代理，因此不能把“当前 App 配置为 `http://`”直接等同于“所有环境中都没有 HTTPS”。如果线上部署有代理，应以线上访问记录和代理配置为准。
4. 本文只新增说明文档，没有改动任何业务代码、接口契约或服务器配置。
