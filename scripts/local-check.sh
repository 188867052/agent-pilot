#!/usr/bin/env bash
# AP-373：本地一键校验入口（替代已移除的 GitHub Actions 工作流）。
# 覆盖：once 迁移守卫 → 后端 dotnet test（含 SQL Server 临时库）→ 前端 typecheck / vitest / build。
# 用法：bash scripts/local-check.sh
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || PY=python

if [ "${SKIP_ONCE_GUARD:-0}" = "1" ]; then
  echo "[local-check] 1/3 once 迁移守卫（SKIP_ONCE_GUARD=1，跳过）"
else
  echo "[local-check] 1/3 once 迁移守卫"
  "$PY" scripts/check_migrations_once.py
fi

echo "[local-check] 2/3 后端构建与单元测试（dotnet test）"
dotnet test backend/tests/api.tests/api.tests.csproj -c Release

echo "[local-check] 3/3 前端 typecheck / 单元测试 / 构建"
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix frontend run build

echo "[local-check] 全部通过"
