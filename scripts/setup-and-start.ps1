param(
    [switch]$CheckOnly,
    [switch]$SkipAdminBuild
)

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.Encoding]::UTF8
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$OutputEncoding = [Text.Encoding]::UTF8

$RootDir = Split-Path -Parent $PSScriptRoot
$ServerDir = Join-Path $RootDir 'apps\server'
$AdminDir = Join-Path $RootDir 'apps\admin'
$EnvFile = Join-Path $ServerDir '.env'
$EnvExample = Join-Path $ServerDir '.env.example'

function Write-Banner {
    Write-Host ''
    Write-Host '======================================================================' -ForegroundColor Cyan
    Write-Host '   观海识物 OceanLens v4.3.0 · 环境检测、初始化与三端启动助手' -ForegroundColor Cyan
    Write-Host '   技术栈：Node 24（零第三方依赖）+ 内置 SQLite + Vue 3 管理端 + uni-app' -ForegroundColor DarkCyan
    Write-Host '======================================================================' -ForegroundColor Cyan
    Write-Host ("项目目录：{0}" -f $RootDir) -ForegroundColor Gray
    Write-Host ''
}

function Write-Step($Index, $Title) {
    Write-Host ("[{0}] {1}" -f $Index, $Title) -ForegroundColor Yellow
}

function Write-Ok($Message) {
    Write-Host ("  [OK] {0}" -f $Message) -ForegroundColor Green
}

function Write-Warn($Message) {
    Write-Host ("  [注意] {0}" -f $Message) -ForegroundColor DarkYellow
}

function Write-Fail($Message) {
    Write-Host ("  [失败] {0}" -f $Message) -ForegroundColor Red
}

function Get-NodeVersionInfo {
    $nodeCmd = Get-Command node -ErrorAction SilentlyContinue
    if (-not $nodeCmd) {
        return $null
    }
    $raw = (& node -v 2>&1 | Out-String).Trim()
    if ($raw -match '^v(\d+)\.(\d+)\.(\d+)') {
        return [PSCustomObject]@{
            Raw   = $raw
            Major = [int]$Matches[1]
            Minor = [int]$Matches[2]
            Patch = [int]$Matches[3]
            Path  = $nodeCmd.Source
        }
    }
    return $null
}

function Ensure-NodeRuntime {
    Write-Step '1/5' '检查 Node.js 运行环境（要求 >= v22.12，推荐 v24 LTS）'
    $info = Get-NodeVersionInfo
    $isOk = $false
    if ($info) {
        if ($info.Major -gt 22 -or ($info.Major -eq 22 -and $info.Minor -ge 12)) {
            $isOk = $true
        }
    }

    if ($isOk) {
        Write-Ok ("已检测到 Node.js {0}（路径：{1}），满足内置 node:sqlite 要求" -f $info.Raw, $info.Path)
        return
    }

    if ($info) {
        Write-Fail ("当前 Node.js 版本为 {0}，低于项目要求的 v22.12（缺少内置 node:sqlite）。" -f $info.Raw)
    } else {
        Write-Fail '本机尚未安装 Node.js，无法启动后端和管理端。'
    }

    Write-Host ''
    Write-Host '  【如何安装 / 升级 Node.js（二选一）】' -ForegroundColor Cyan
    Write-Host '  方式 A（推荐，浏览器直接下载安装）：'
    Write-Host '    国内镜像下载 24.x LTS：https://npmmirror.com/mirrors/node/latest-v24.x/'
    Write-Host '    官网下载：https://nodejs.org/'
    Write-Host '    下载 node-v24.x.x-x64.msi，一路“下一步”安装完成后，重新双击本脚本即可。'
    Write-Host ''
    Write-Host '  方式 B（Windows winget 命令一键安装）：'
    Write-Host '    winget install OpenJS.NodeJS.LTS'
    Write-Host ''

    if (-not $CheckOnly) {
        $winget = Get-Command winget -ErrorAction SilentlyContinue
        if ($winget) {
            $ans = Read-Host '检测到本机支持 winget，是否现在自动安装 Node.js LTS？(输入 Y 确认，其他键退出)'
            if ($ans -eq 'Y' -or $ans -eq 'y') {
                Write-Host '  正在调用 winget 安装 OpenJS.NodeJS.LTS，请耐心等待...' -ForegroundColor Cyan
                & winget install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
                Write-Warn '安装结束后，请关闭本窗口并重新双击「一键安装与启动.bat」使新 PATH 生效。'
            }
        }
    }
    exit 1
}

function Invoke-ReadOnlyCheck {
    Write-Step '2/5' '只读检查运行条件（不会创建配置、写数据库、安装依赖或构建）'
    $failed = $false

    if (Test-Path -LiteralPath $EnvFile) {
        Write-Ok '已找到 server/.env'
    } elseif (Test-Path -LiteralPath $EnvExample) {
        Write-Warn '未找到 server/.env。普通启动会复制模板，CheckOnly 不会写入。'
    } else {
        Write-Fail '未找到 server/.env 或 server/.env.example'
        $failed = $true
    }

    if (Test-Path -LiteralPath (Join-Path $AdminDir 'package.json')) {
        Write-Ok '已找到 apps/admin/package.json'
    } else {
        Write-Fail '未找到 apps/admin/package.json'
        $failed = $true
    }

    if (Test-Path -LiteralPath (Join-Path $AdminDir 'node_modules')) {
        Write-Ok 'apps/admin/node_modules 已存在'
    } else {
        Write-Warn 'apps/admin/node_modules 尚未安装。CheckOnly 不会安装依赖。'
    }

    if (Test-Path -LiteralPath (Join-Path $AdminDir 'dist\index.html')) {
        Write-Ok 'apps/admin/dist 已存在'
    } else {
        Write-Warn 'apps/admin/dist 尚未构建。CheckOnly 不会构建产物。'
    }

    if ($failed) { exit 1 }
    Write-Ok '只读检查完成，未执行初始化写入'
}

function Ensure-EnvFile {
    Write-Step '2/5' '检查后端配置文件 server/.env'
    if (Test-Path -LiteralPath $EnvFile) {
        Write-Ok '已存在 server/.env（保留你当前的自定义配置与密钥）'
        return
    }
    if (-not (Test-Path -LiteralPath $EnvExample)) {
        Write-Fail '未找到模板文件 server/.env.example，请确认代码拉取完整。'
        exit 1
    }
    Copy-Item -LiteralPath $EnvExample -Destination $EnvFile
    Write-Ok '已从 server/.env.example 自动复制生成 server/.env'
    Write-Warn '基础功能（物种图鉴、海岸观察点、GPS 打卡、管理后台）已可直接运行；'
    Write-Warn '如需在线体验 AI 问答/识图，请向组长获取 API Key 填入 server/.env 的 LLM_API_KEY。'
}

function Initialize-Database {
    Write-Step '3/5' '初始化 SQLite 数据库（SHA-256 版本化迁移 + CSV 幂等导入 + 默认种子）'
    Push-Location -LiteralPath $RootDir
    try {
        Write-Host '  -> 执行版本化迁移（node server/scripts/migrate.js up）...' -ForegroundColor Gray
        & node (Join-Path $ServerDir 'scripts\migrate.js') up
        if ($LASTEXITCODE -ne 0) {
            Write-Fail '数据库迁移失败！请检查是否误改过已执行的 SQL 迁移文件。'
            exit 1
        }

        Write-Host '  -> 执行海岸观察点与讲解词幂等导入（node server/scripts/import-csv.js）...' -ForegroundColor Gray
        & node (Join-Path $ServerDir 'scripts\import-csv.js')
        if ($LASTEXITCODE -ne 0) {
            Write-Fail 'CSV 种子导入失败！'
            exit 1
        }

        Write-Host '  -> 同步默认管理员、演示用户、300 物种与 12 篇科普专栏...' -ForegroundColor Gray
        & node -e "const db = require('./apps/server/core/db'); db.init(); db.close();"
        if ($LASTEXITCODE -ne 0) {
            Write-Fail '数据库种子初始化失败！'
            exit 1
        }

        Write-Host '  -> 按当前迁移链执行数据库健康验库（node server/scripts/verify-db.js）...' -ForegroundColor Gray
        & node (Join-Path $ServerDir 'scripts\verify-db.js')
        if ($LASTEXITCODE -ne 0) {
            Write-Fail '验库未通过！'
            exit 1
        }
        Write-Ok 'SQLite 数据库已按当前迁移链和种子数据完成初始化（免装 MySQL，单文件存于 server/data/app.db）'
    } finally {
        Pop-Location
    }
}

function Ensure-AdminWeb {
    Write-Step '4/5' '检查独立管理端 admin-web（Vue 3 + Element Plus）依赖与产物'
    if (-not (Test-Path -LiteralPath (Join-Path $AdminDir 'package.json'))) {
        Write-Fail '未找到 admin-web/package.json，请检查仓库完整性。'
        exit 1
    }

    $nodeModules = Join-Path $AdminDir 'node_modules'
    $distIndex = Join-Path $AdminDir 'dist\index.html'

    Push-Location -LiteralPath $AdminDir
    try {
        if (-not (Test-Path -LiteralPath $nodeModules)) {
            if ($CheckOnly) {
                Write-Warn 'admin-web/node_modules 尚未安装（正式运行时会自动通过国内镜像安装）'
            } else {
                Write-Host '  -> 首次运行：正在安装 admin-web 依赖（使用 npmmirror 国内镜像加速）...' -ForegroundColor Gray
                & npm.cmd install --registry=https://registry.npmmirror.com
                if ($LASTEXITCODE -ne 0) {
                    Write-Fail 'admin-web 依赖安装失败，请检查网络或代理设置。'
                    exit 1
                }
                Write-Ok 'admin-web 依赖安装完成'
            }
        } else {
            Write-Ok 'admin-web/node_modules 已就绪'
        }

        if (-not $SkipAdminBuild) {
            if (-not (Test-Path -LiteralPath $distIndex)) {
                if ($CheckOnly) {
                    Write-Warn 'admin-web/dist 尚未构建（运行菜单 [4] 或首次启动将自动构建）'
                } else {
                    Write-Host '  -> 正在构建新版管理端生产包（npm run build）...' -ForegroundColor Gray
                    & npm.cmd run build
                    if ($LASTEXITCODE -ne 0) {
                        Write-Fail 'admin-web 构建失败！'
                        exit 1
                    }
                    Write-Ok 'admin-web/dist 构建成功，后端启动后可直接访问 http://127.0.0.1:3000/admin/'
                }
            } else {
                Write-Ok 'admin-web/dist 已存在，访问 http://127.0.0.1:3000/admin/ 即可打开新版管理台'
            }
        }
    } finally {
        Pop-Location
    }
}

function Get-PowerShellExe {
    $pwsh = Get-Command pwsh -ErrorAction SilentlyContinue
    if ($pwsh) { return $pwsh.Source }
    return 'powershell.exe'
}

function Show-AccessSummary {
    Write-Host ''
    Write-Host '---------------------- 常用访问地址 ----------------------' -ForegroundColor Green
    Write-Host '  后端健康检查   ：http://127.0.0.1:3000/api/health'
    Write-Host '  新版管理后台   ：http://127.0.0.1:3000/admin/ （开发热更新为 http://127.0.0.1:5173）'
    Write-Host '  管理员账号     ：由 server/.env 中 ADMIN_USER / ADMIN_PASS 配置'
    Write-Host '  移动端 H5/App  ：用 HBuilderX 打开本仓库根目录 -> 运行 -> 运行到浏览器 / 手机'
    Write-Host '------------------------------------------------------------------------' -ForegroundColor Green
    Write-Host ''
}

function Start-InteractiveMenu {
    Write-Step '5/5' '环境全部通过！请选择要启动的模式'
    Show-AccessSummary

    while ($true) {
        Write-Host '  [1] 一键启动后端 + 新版管理台（端口 3000，推荐日常演示与联调）' -ForegroundColor White
        Write-Host '  [2] 双开开发模式：后端（3000）+ admin-web 热更新（5173，推荐林圳荣开发用）' -ForegroundColor White
        Write-Host '  [3] 一键自检：运行 package.json 中登记的自动化检查（需另行授权）' -ForegroundColor White
        Write-Host '  [4] 重新构建 admin-web 静态产物（改完管理端代码后刷新 3000/admin/）' -ForegroundColor White
        Write-Host '  [0] 退出助手' -ForegroundColor Gray
        Write-Host ''
        $choice = Read-Host '请输入数字并按回车（默认 1）'
        if ([string]::IsNullOrWhiteSpace($choice)) { $choice = '1' }

        switch ($choice.Trim()) {
            '1' {
                Write-Host ''
                Write-Host '正在启动观海识物 v4.3.0 后端服务（按 Ctrl+C 可停止）...' -ForegroundColor Cyan
                Write-Host '启动成功后，浏览器打开：http://127.0.0.1:3000/admin/' -ForegroundColor Green
                Push-Location -LiteralPath $RootDir
                try {
                    & node (Join-Path $ServerDir 'index.js')
                } finally {
                    Pop-Location
                }
                return
            }
            '2' {
                $shellExe = Get-PowerShellExe
                $serverScript = Join-Path $ServerDir 'index.js'
                Write-Host ''
                Write-Host '正在新窗口启动后端服务（http://127.0.0.1:3000）...' -ForegroundColor Cyan
                Start-Process -FilePath $shellExe -ArgumentList @(
                    '-NoExit',
                    '-NoProfile',
                    '-Command',
                    ("[Console]::OutputEncoding=[Text.Encoding]::UTF8; Set-Location -LiteralPath '{0}'; node '{1}'" -f $RootDir, $serverScript)
                )
                Start-Sleep -Seconds 2
                Write-Host '正在当前窗口启动 admin-web 热更新服务（http://127.0.0.1:5173，按 Ctrl+C 停止）...' -ForegroundColor Green
                Push-Location -LiteralPath $AdminDir
                try {
                    & npm.cmd run dev
                } finally {
                    Pop-Location
                }
                return
            }
            '3' {
                Write-Host ''
                Push-Location -LiteralPath $RootDir
                try {
                    Write-Host '=== (A) 运行 Node 原生自动化单测套件（39 条用例）===' -ForegroundColor Cyan
                    $testFiles = Get-ChildItem -LiteralPath (Join-Path $ServerDir 'tests') -Filter '*.test.js' | Sort-Object Name | ForEach-Object { $_.FullName }
                    & node --test $testFiles
                    $testExit = $LASTEXITCODE
                    Write-Host ''
                    Write-Host '=== (B) 运行 CSV 验真与 16 表数据库体检 ===' -ForegroundColor Cyan
                    & node (Join-Path $ServerDir 'scripts\import-csv.js') --validate-only
                    $csvExit = $LASTEXITCODE
                    & node (Join-Path $ServerDir 'scripts\verify-db.js')
                    $verifyExit = $LASTEXITCODE
                    Write-Host ''
                    if ($testExit -eq 0 -and $csvExit -eq 0 -and $verifyExit -eq 0) {
                        Write-Ok '全部 39 条自动化单测 + CSV 验真 + 16 表库体检 100% 通过！'
                    } else {
                        Write-Fail ("自检存在失败项（单测 EXIT={0}，CSV EXIT={1}，验库 EXIT={2}），请查看上方日志。" -f $testExit, $csvExit, $verifyExit)
                    }
                } finally {
                    Pop-Location
                }
                Write-Host ''
            }
            '4' {
                Write-Host ''
                Push-Location -LiteralPath $AdminDir
                try {
                    Write-Host '正在重新构建 admin-web...' -ForegroundColor Cyan
                    & npm.cmd run build
                    if ($LASTEXITCODE -eq 0) {
                        Write-Ok 'admin-web 重新构建成功！重启后端或刷新 http://127.0.0.1:3000/admin/ 即可看到最新页面。'
                    } else {
                        Write-Fail 'admin-web 构建失败，请查看上方报错。'
                    }
                } finally {
                    Pop-Location
                }
                Write-Host ''
            }
            '0' {
                Write-Host '已退出助手，祝实训答辩顺利！' -ForegroundColor Cyan
                return
            }
            default {
                Write-Warn '请输入 0、1、2、3 或 4。'
            }
        }
    }
}

Write-Banner
Ensure-NodeRuntime
if ($CheckOnly) {
    Invoke-ReadOnlyCheck
    exit 0
}
Ensure-EnvFile
Initialize-Database
Ensure-AdminWeb
Start-InteractiveMenu
