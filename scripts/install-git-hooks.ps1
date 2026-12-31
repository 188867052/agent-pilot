# AP-355：Windows / PowerShell 下启用仓库内置 git hooks（.githooks/）。
# 用法：pwsh scripts/install-git-hooks.ps1  或  powershell -File scripts/install-git-hooks.ps1
$ErrorActionPreference = "Stop"
$root = git rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0) { throw "不在 git 仓库内" }
Set-Location $root
git config core.hooksPath .githooks
Write-Host "core.hooksPath = $(git config --get core.hooksPath)"
Write-Host "已启用：.githooks/pre-commit（once 迁移脚本禁止新增字段/索引 SQL）"
