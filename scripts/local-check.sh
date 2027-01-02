#!/usr/bin/env bash
# AP-373：本地一键校验入口（替代已移除的 GitHub Actions 工作流）。
# AP-370 / AP-371：代码规范门禁并入本入口（原挂在 CI 上，CI 移除后由这里兜底）。
# 覆盖：once 迁移守卫 → 后端格式/严格构建/单元测试 → 前端 Biome 规范 / typecheck / 单元测试 / 构建。
# 用法：bash scripts/local-check.sh
# 应急跳过 once 守卫：SKIP_ONCE_GUARD=1 bash scripts/local-check.sh（后端 UT OnceScripts_ContainNoAddColumnOrAddIndexOutsideAllowlist 仍会检查）
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || PY=python

# AP-370：后端格式漂移门禁（dotnet format --verify-no-changes），与 .editorconfig 规范一起拦住提交前遗漏。
CSPROJ="backend/api/api.csproj"
# NuGetAudit 的依赖漏洞通告（NU1902/NU1903）与代码规范无关，严格构建里关闭，由依赖治理单独跟进。
BUILD_ARGS=(-c Release -p:AnalysisLevel=latest -warnaserror -p:NuGetAudit=false)

echo "[local-check] 1/5 once 迁移守卫"
if [ "${SKIP_ONCE_GUARD:-0}" = "1" ]; then
  echo "[local-check] 1/5 once 迁移守卫（SKIP_ONCE_GUARD=1，跳过）"
else
  "$PY" scripts/check_migrations_once.py
fi

echo "[local-check] 2/5 后端代码规范门禁（dotnet format + Roslyn 分析器，违规即 error）"
dotnet format "$CSPROJ" --verify-no-changes --no-restore
dotnet build "$CSPROJ" "${BUILD_ARGS[@]}" -t:Rebuild

echo "[local-check] 3/5 后端单元测试（dotnet test，含 SQL Server 临时库）"
dotnet test backend/tests/api.tests/api.tests.csproj -c Release

echo "[local-check] 4/5 前端代码规范门禁（Biome lint，违规即 error）"
npm --prefix frontend run lint

echo "[local-check] 5/5 前端 typecheck / 单元测试 / 构建"
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix frontend run build

echo "[local-check] 全部通过"
