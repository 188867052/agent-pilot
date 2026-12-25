# Agent Pilot · 本地“生产模式”运行（单端口）
#
# 用法：  powershell -ExecutionPolicy Bypass -File deploy\run-local.ps1
# 作用：  构建前端 -> 发布 API（前端产物进 wwwroot）-> 单端口启动 http://localhost:5082
# 说明：  使用本机 SQL Server 的 agent-pilot 数据库，首次启动自动建表并写入演示数据。

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$web = Join-Path $root "frontend"
$api = Join-Path $root "backend\api"
$output = Join-Path $PSScriptRoot "out"
$data = Join-Path $PSScriptRoot "data"
$port = 5082

$env:DOTNET_EnableWriteXorExecute = "0"

New-Item -ItemType Directory -Force -Path $output, $data | Out-Null

Write-Host "[1/3] 构建前端…" -ForegroundColor Yellow
Push-Location $web
if (-not (Test-Path (Join-Path $web "node_modules"))) {
    npm install --no-fund --no-audit
}
npm run build
if ($LASTEXITCODE -ne 0) {
    Pop-Location
    throw "前端构建失败。"
}
Pop-Location

Write-Host "[2/3] 发布 API…" -ForegroundColor Yellow
dotnet publish $api -c Release -o $output
if ($LASTEXITCODE -ne 0) {
    throw "API 发布失败。"
}

Write-Host "[3/3] 启动 http://localhost:$port" -ForegroundColor Yellow
$env:ASPNETCORE_ENVIRONMENT = "Production"
$env:ASPNETCORE_URLS = "http://localhost:$port"
$env:ConnectionStrings__Default = "Server=localhost;Database=agent-pilot;Trusted_Connection=True;TrustServerCertificate=True;MultipleActiveResultSets=True"

# 生产配置不落盘 Jwt:Key：优先用环境变量，否则生成一次性的本地密钥。
if ([string]::IsNullOrWhiteSpace($env:Jwt__Key)) {
    $bytes = New-Object byte[] 48
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $env:Jwt__Key = [Convert]::ToBase64String($bytes)
    Write-Host "      未设置 Jwt__Key，已生成本次运行专用密钥（重启后需要重新登录）。" -ForegroundColor DarkGray
}

Push-Location $output
try {
    dotnet (Join-Path $output "agent-pilot.dll")
}
finally {
    Pop-Location
}
