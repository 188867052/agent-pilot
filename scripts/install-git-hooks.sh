#!/usr/bin/env bash
# AP-355：为当前仓库启用仓库内置 git hooks（.githooks/）。
set -Eeuo pipefail
ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
chmod +x .githooks/* 2>/dev/null || true
git config core.hooksPath .githooks
echo "core.hooksPath = $(git config --get core.hooksPath)"
echo "已启用：.githooks/pre-commit（once 迁移脚本禁止新增字段/索引 SQL）"
