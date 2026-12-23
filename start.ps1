# Agent Pilot · 本地开发一键启动
#
# 用法：  .\start.ps1            （或双击 start.cmd）
# 作用：  首次运行自动安装前端依赖；随后同时启动 API（5082）与 Vite（5174）。
# 停止：  Ctrl + C，脚本会一并关掉 API 进程。

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$apiProject = Join-Path $root "backend\api"
$webProject = Join-Path $root "frontend"
$apiUrl = "http://localhost:5082"
$webUrl = "http://localhost:5174"

# 部分 Windows 环境下 Roslyn 编译器与硬件强制栈保护不兼容（csc 以 code 5 崩溃），
# 显式关闭 Write-XOR-Execute 可稳定编译。
$env:DOTNET_EnableWriteXorExecute = "0"

Write-Host ""
Write-Host "  Agent Pilot" -ForegroundColor Cyan
Write-Host "  ------------------------------------------------" -ForegroundColor DarkGray
Write-Host "  API    $apiUrl" -ForegroundColor Gray
Write-Host "  Web    $webUrl" -ForegroundColor Gray
Write-Host "  账号   admin@jira.local / Passw0rd!  (项目管理员)" -ForegroundColor Gray
Write-Host "         maya@jira.local  / Passw0rd!  (管理员)" -ForegroundColor Gray
Write-Host "         leo@jira.local   / Passw0rd!  (成员)" -ForegroundColor Gray
Write-Host "  ------------------------------------------------" -ForegroundColor DarkGray
Write-Host ""

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    throw "未找到 dotnet，请先安装 .NET 10 SDK。"
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "未找到 npm，请先安装 Node.js 20+。"
}

if (-not (Test-Path (Join-Path $webProject "node_modules"))) {
    Write-Host "[1/2] 首次运行，安装前端依赖（npm install）…" -ForegroundColor Yellow
    Push-Location $webProject
    npm install --no-fund --no-audit
    if ($LASTEXITCODE -ne 0) {
        Pop-Location
        throw "前端依赖安装失败。"
    }
    Pop-Location
}

Write-Host "[2/2] 启动 API（首次启动会建库并写入演示数据）…" -ForegroundColor Yellow
$apiProcess = Start-Process -FilePath "dotnet" `
    -ArgumentList @("run", "--project", $apiProject, "--urls", $apiUrl) `
    -WorkingDirectory $apiProject `
    -PassThru -WindowStyle Hidden

try {
    Push-Location $webProject
    Write-Host "      启动前端开发服务器，稍后自动打开浏览器…" -ForegroundColor Yellow
    Start-Sleep -Seconds 3
    # CI / 自动化环境可以设置 $env:JL_NO_BROWSER=1 跳过自动打开。
    if (-not $env:JL_NO_BROWSER) { Start-Process $webUrl | Out-Null }
    npm run dev
}
finally {
    Pop-Location
    if ($apiProcess -and -not $apiProcess.HasExited) {
        Write-Host ""
        Write-Host "正在关闭 API 进程…" -ForegroundColor DarkGray
        & taskkill /PID $apiProcess.Id /T /F | Out-Null
    }
}
