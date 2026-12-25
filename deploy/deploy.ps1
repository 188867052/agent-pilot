param(
    [string]$Server = "agentpilot.ink",
    [string]$User = "root",
    [int]$SshPort = 22,
    [int]$HttpPort = 80,
    [int]$KeepReleases = 3
)

# Agent Pilot 部署脚本（与同机的 quant 完全隔离：独立端口 / 独立服务 / 独立数据目录）。
# 服务器上 quant 使用 qdcdata.service、8080、/var/lib/qdcdata，本脚本不会碰它。

$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$frontendDir = Join-Path $repoRoot "frontend"
$apiProject = Join-Path $repoRoot "backend\api\api.csproj"
$releaseId = [DateTime]::UtcNow.ToString("yyyyMMdd'T'HHmmss'Z'")
$publishDir = Join-Path $repoRoot "artifacts\linux-x64-$releaseId"

$archive = Join-Path $env:TEMP "agent-pilot-$releaseId.tar.gz"
$remoteTarget = "${User}@${Server}"
$remoteArchive = "/tmp/agent-pilot-$releaseId.tar.gz"
$sshScript = Join-Path $PSScriptRoot "install-server.sh"
$serviceFile = Join-Path $PSScriptRoot "agent-pilot.service"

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

function Prune-OldReleases {
    param([string]$ArtifactsDir, [string]$CurrentDir, [int]$Keep)

    if (-not (Test-Path $ArtifactsDir)) { return }
    $current = [System.IO.Path]::GetFullPath($CurrentDir)
    $dirs = Get-ChildItem -LiteralPath $ArtifactsDir -Directory |
        Where-Object { $_.Name -match '^linux-x64-\d{8}T\d{6}Z$' -and -not $_.LinkType } |
        Sort-Object Name -Descending
    $old = $dirs | Select-Object -Skip $Keep
    $removed = 0
    foreach ($dir in $old) {
        if ($removed -ge 5) { Write-Host "Prune: 本轮最多清理 5 个，其余留待下次发布"; break }
        $full = [System.IO.Path]::GetFullPath($dir.FullName)
        if ($full -eq $current) { continue }
        Remove-Item -LiteralPath $full -Recurse -Force
        $removed++
        Write-Host "Pruned old release: $($dir.Name)"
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

    # 每次发布到独立目录；部署成功后由 Prune-OldReleases 受控清理旧产物。
    Write-Host "Publishing self-contained Linux x64 API..."
    Invoke-CheckedCommand "dotnet" @(
        "publish", $apiProject, "-c", "Release", "-r", "linux-x64",
        "--self-contained", "true", "-o", $publishDir
    )

    if (-not (Test-Path (Join-Path $publishDir "agent-pilot")) -or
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

    Write-Host "Installing systemd service agent-pilot.service (port $HttpPort)..."
    $remoteCommand = "bash /tmp/install-server.sh $remoteArchive $releaseId $HttpPort"
    Invoke-CheckedCommand "ssh" @(
        "-p", "$SshPort", "-o", "StrictHostKeyChecking=yes",
        $remoteTarget, $remoteCommand
    )

    Write-Host ""
    Write-Host "Pruning old local releases (keep latest $KeepReleases)..."
    Prune-OldReleases -ArtifactsDir (Join-Path $repoRoot "artifacts") -CurrentDir $publishDir -Keep $KeepReleases

    Write-Host "Deployment complete: http://${Server}:$HttpPort"
    Write-Host "Demo accounts (password Passw0rd!): admin@agentpilot.local / maya@agentpilot.local / leo@agentpilot.local"
    Write-Host "Tencent Cloud security group must allow inbound TCP $HttpPort."
}
finally {
    if (Test-Path $archive) {
        Remove-Item -LiteralPath $archive -Force
    }
}
