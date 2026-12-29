# 观海识物 OceanLens（v4.0+）团队协作与分支规范

> 本项目为 **2025 级软件技术专业实训第 05 组**（陈宏毅、杨万权、林圳荣、赖星州）全栈工程。  
> 若使用 AI 编程助手（Cursor / Antigravity / Claude Code / Codex / Copilot 等）参与开发，请直接让其阅读 [docs/03-AI助手协作与开发规范.md](docs/03-AI助手协作与开发规范.md)。

---

## 一、环境准备与一键启动

- **Git 版本建议**：推荐使用 **Git 2.55.0.5+**（修复 Windows 漏洞 CVE-2026-62960）；未安装 Git 可直接解压便携版 `PortableGit-2.55.0.5-64-bit.7z`。
- **一键起服**：克隆后双击 `scripts/start.bat` 或在根目录执行 `npm run dev:server`，详细说明见 [docs/02-环境搭建与三端启动手册.md](docs/02-环境搭建与三端启动手册.md)。本地 `apps/server/.env` 仅保存在本机，**绝不提交入库**。

---

## 二、克隆与身份配置（首次执行一次）

```bash
git clone https://github.com/milechazi/oceanlens.git
cd oceanlens

# 绑定自己的姓名与 GitHub 账号邮箱（贡献记录才能正确关联头像）
git config user.name "你的名字"
git config user.email "你注册GitHub的邮箱"
```

---

## 三、三层分支架构与手把手自建分支教程（`你的模块分支 → beta → master`）

仓库远端**只保留两条长期受保护分支**（`master` 生产主线 + `beta` 预发布联调线），**个人模块分支不预先代建，请每位组员亲手从 `beta` 创建并推送**，锻炼真实团队 Git 协作能力：

```text
  [组员自己基于 beta 创建模块分支]
  feat/mobile-ui    （杨万权 · 移动端前端与视觉） ──┐
  feat/admin-web    （林圳荣 · PC 管理后台）     ──┼──► 提 PR 合入 ──► beta（预发布联调 · 已保护） ──► 验收发布 ──► master（生产稳定 · 已保护）
  feat/agent-qa-docs（赖星州 · Agent扩展/测试/文档）──┘
```

### 手把手 6 步走（跟着逐条敲，零基础也能一次成功）

> **前提**：如果组长已经把你的 GitHub 账号加为仓库 **Collaborator（协作者）**，直接克隆主仓库即可；如果还没加协作者，先点 GitHub 右上角 **Fork** 到自己名下，再 `git clone` 你自己 Fork 出来的地址。

```bash
# 第 1 步：把仓库拉到自己电脑（已经拉过的跳过 clone，直接 cd 进去）
git clone https://github.com/milechazi/oceanlens.git
cd oceanlens

# 第 2 步：同步远端所有最新分支（尤其是最新的 beta 预发布基线）
git fetch origin

# 第 3 步：亲手基于 origin/beta 创建并切换到你的模块分支（注意 -b 是“新建分支”的意思！）
#   杨万权敲：git checkout -b feat/mobile-ui origin/beta
#   林圳荣敲：git checkout -b feat/admin-web origin/beta
#   赖星州敲：git checkout -b feat/agent-qa-docs origin/beta
git checkout -b feat/mobile-ui origin/beta

# 第 4 步：改完你的代码并自测通过后，先看一眼改了哪些文件（严禁 git add .）
git status
git add <你改动的文件路径>

# 第 5 步：写清楚中文提交说明（格式：类型(范围): 做了什么）
git commit -m "fix(ui): 优化百科列表与详情页排版留白及多行省略号"

# 第 6 步：把自己新建的分支推送到远端 GitHub（第一次推必须带 -u 建立关联）
git push -u origin feat/mobile-ui
```

### 第 7 步：在 GitHub 网页发起 Pull Request（PR）

1. 推送成功后，打开仓库首页 `https://github.com/milechazi/oceanlens`，顶部会自动弹出黄色提示条 **「Compare & pull request」**，直接点它（或点上方 **Pull requests → New pull request**）；
2. **核对合并方向（非常关键！）**：
   - 左边 **`base:` 必须选 `beta`**（千万不要直接选 `master`！）
   - 右边 **`compare:` 选你刚才创建的分支**（例如 `feat/mobile-ui`）
3. 标题写清改动内容，正文里写上 **`Closes #你的Issue编号`**（例如 `Closes #1`），贴上自测截图或 `node --test` 绿灯结果，点 **Create pull request** 等组长审查合入 `beta` 即可！

> **后续继续在同分支干活时**：不用再加 `-b`，直接 `git checkout 你的分支名` → `git fetch origin && git merge origin/beta` 同步最新进展 → 改代码 → `git add` → `git commit` → `git push`。

提交类型统一使用：`feat` / `fix` / `docs` / `style` / `refactor` / `test` / `chore`。

---

## 四、成员分工、自建分支名约定与目录边界

| 成员 | 角色 | 请自行创建的模块分支名 | 负责目录 | PR 合并目标 |
| --- | --- | --- | --- | :---: |
| **陈宏毅** | 组长 · 全栈架构 / 后端与安全 / 发布 | `master` / `beta`（已建并保护） | `apps/server/`、`db/`、云部署、审核与合流 | `beta → master` |
| **杨万权** | 手机端用户端 + 视觉与真机打包 | `feat/mobile-ui`（自建） | `apps/client/` | `feat/mobile-ui → beta` |
| **林圳荣** | PC 电脑端独立管理后台 | `feat/admin-web`（自建） | `apps/admin/` | `feat/admin-web → beta` |
| **赖星州** | 生态工具扩展 + 自动化测试与手册 | `feat/agent-qa-docs`（自建） | `apps/server/services/agent/`、`apps/server/tests/`、`data/`、`docs/` | `feat/agent-qa-docs → beta` |

---

## 五、提交前自检清单

- 改动 `apps/admin/`：`npm run build:admin` 返回 `EXIT=0`
- 改动 `apps/server/`：`node --check <改动文件>` 且 `npm test`（43+ 项）全绿
- 改动 `apps/client/`：无 `console.log` / `debugger`，网络请求走 `apps/client/utils/request.js`，路由跳转走 `apps/client/config/routes.js`，`apps/client/static/` `< 2.0 MB`
- 确认 `git status` 不包含 `.env`、数据库 `.db`、密钥或未授权目录改动
