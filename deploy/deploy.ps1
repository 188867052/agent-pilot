param(
    [string]$Server = "122.51.32.81",
    [string]$User = "root",
    [int]$SshPort = 22,
    [int]$HttpPort = 8082
)

# Jira Lite 部署脚本（与同机的 quant 完全隔离：独立端口 / 独立服务 / 独立数据目录）。
# 服务器上 quant 使用 qdcdata.service、8080、/var/lib/qdcdata，本脚本不会碰它。

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$frontendDir = Join-Path $repoRoot "frontend"
$apiProject = Join-Path $repoRoot "backend\api\api.csproj"
$publishDir = Join-Path $repoRoot "artifacts\linux-x64"
$releaseId = [DateTime]::UtcNow.ToString("yyyyMMdd'T'HHmmss'Z'")

$archive = Join-Path $env:TEMP "jira-$releaseId.tar.gz"
$remoteTarget = "${User}@${Server}"
$remoteArchive = "/tmp/jira-$releaseId.tar.gz"
$sshScript = Join-Path $PSScriptRoot "install-server.sh"
$serviceFile = Join-Path $PSScriptRoot "jira.service"

function Invoke-CheckedCommand {
    param([string]$Name, [string[]]$Arguments)

    & $Name @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Name failed with exit code $LASTEXITCODE"
    }
}

foreach ($required in @("npm", "dotnet", "ssh", "scp", "tar")) {
    if (-not (Get-Command $required -ErrorAction SilentlyContinue)) {
        throw "Required command not found: $required"
    }
}

if (-not (Test-Path $sshScript) -or -not (Test-Path $serviceFile)) {
    throw "Deployment files are missing from $PSScriptRoot"
}

try {
    Write-Host "Building React frontend..."
    Push-Location $frontendDir
    try {
        Invoke-CheckedCommand "npm" @("ci", "--no-audit", "--no-fund")
        Invoke-CheckedCommand "npm" @("run", "build")
    }
    finally {
        Pop-Location
    }

    # 先清空发布目录，避免上一次留下的哈希资源或旧文件混进新包。
    if (Test-Path $publishDir) {
        Remove-Item -LiteralPath $publishDir -Recurse -Force
    }

    Write-Host "Publishing self-contained Linux x64 API..."
    Invoke-CheckedCommand "dotnet" @(
        "publish", $apiProject, "-c", "Release", "-r", "linux-x64",
        "--self-contained", "true", "-o", $publishDir
    )

    if (-not (Test-Path (Join-Path $publishDir "jira")) -or
        -not (Test-Path (Join-Path $publishDir "wwwroot\index.html"))) {
        throw "Publish output does not contain the Linux executable and frontend."
    }

    Write-Host "Creating deployment archive..."
    if (Test-Path $archive) {
        Remove-Item -LiteralPath $archive -Force
    }
    Invoke-CheckedCommand "tar" @("-czf", $archive, "-C", $publishDir, ".")

    Write-Host "Uploading release to $remoteTarget..."
    Invoke-CheckedCommand "scp" @(
        "-P", "$SshPort", "-o", "StrictHostKeyChecking=yes",
        $archive, $sshScript, $serviceFile,
        "${remoteTarget}:/tmp/"
    )

    Write-Host "Installing systemd service jira.service (port $HttpPort)..."
    $remoteCommand = "bash /tmp/install-server.sh $remoteArchive $releaseId $HttpPort"
    Invoke-CheckedCommand "ssh" @(
        "-p", "$SshPort", "-o", "StrictHostKeyChecking=yes",
        $remoteTarget, $remoteCommand
    )

    Write-Host ""
    Write-Host "Deployment complete: http://${Server}:$HttpPort"
    Write-Host "Demo accounts (password Passw0rd!): admin@jira.local / maya@jira.local / leo@jira.local"
    Write-Host "Tencent Cloud security group must allow inbound TCP $HttpPort."
}
finally {
    if (Test-Path $archive) {
        Remove-Item -LiteralPath $archive -Force
    }
}
