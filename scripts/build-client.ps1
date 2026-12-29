param(
	[ValidateSet('h5', 'app')] [string]$Platform = 'h5',
	[string]$Root = '',
	[string]$HBuilderX = ''
)
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ErrorActionPreference = 'Stop'

$RepoRoot = Split-Path -Parent $PSScriptRoot
if (-not $Root) {
	$Root = Join-Path $RepoRoot 'apps\client'
}

# Resolve HBuilderX root: explicit param -> env HBUILDERX_PATH -> common local paths
$candidates = @()
if ($HBuilderX) { $candidates += $HBuilderX }
if ($env:HBUILDERX_PATH) { $candidates += $env:HBUILDERX_PATH }
$candidates += @(
	'A:\work\APP1\HBuilderX',
	'C:\HBuilderX',
	'D:\HBuilderX',
	(Join-Path $env:LOCALAPPDATA 'Programs\HBuilderX')
)

$HX = $null
foreach ($dir in $candidates) {
	if ($dir -and (Test-Path -LiteralPath (Join-Path $dir 'plugins\uniapp-cli-vite\node_modules\vite\bin\vite.js'))) {
		$HX = $dir
		break
	}
}

if (-not $HX) {
	Write-Error "未找到 HBuilderX 内置 uniapp-cli-vite 编译器。请设置环境变量 HBUILDERX_PATH（例如 `$env:HBUILDERX_PATH='D:\HBuilderX'`）或传参 -HBuilderX <目录>，也可直接用 HBuilderX 打开 apps/client/ 编译。"
	exit 1
}

# Android 覆盖安装只认 versionCode：打包前先算版本号。
# app 平台走 prepare（自动递增并写回 manifest.json 与 version-state.json，永远不会低于已发出的最高码），
# h5 只做 check --warn-only（只读、不产生版本号消耗，也不因别的 worktree 已 prepare 抬高共享记录而误拦 h5 构建）。
# 放在 HBuilderX 校验之后，避免编译器缺失时白耗一个版本码。
$versionScript = Join-Path $RepoRoot 'scripts\app-version.mjs'
$versionArgs = if ($Platform -eq 'app') { @('prepare', '--root', $Root) } else { @('check', '--warn-only', '--root', $Root) }
& node $versionScript @versionArgs
if ($LASTEXITCODE -ne 0) {
	$versionExit = $LASTEXITCODE
	Write-Host "版本号 $versionAction 失败（EXIT=$versionExit），已中止打包。请检查 $Root\manifest.json 与 $Root\version-state.json。"
	exit $versionExit
}

$out = Join-Path $Root ("unpackage\dist\build\" + $(if ($Platform -eq 'app') { 'app-plus' } else { 'h5' }))
$env:HX_APP_ROOT = $HX
$env:UNI_HBUILDERX_PLUGINS = Join-Path $HX 'plugins'
$env:UNI_PLATFORM = $Platform
$env:UNI_INPUT_DIR = $Root
$env:UNI_OUTPUT_DIR = $out
$env:NODE_ENV = 'production'
$env:NODE_PATH = Join-Path $HX 'plugins\uniapp-cli-vite\node_modules'

$vite = Join-Path $HX 'plugins\uniapp-cli-vite\node_modules\vite\bin\vite.js'
$userCfg = Join-Path $Root 'vite.config.js'
$cfg = if (Test-Path -LiteralPath $userCfg) { $userCfg } else { Join-Path $HX 'plugins\uniapp-cli-vite\vite.config.js' }

& node $vite build --config $cfg --outDir $out 2>&1 | Select-Object -Last 20
$code = $LASTEXITCODE
Write-Host "EXIT=$code OUT=$out"
exit $code
