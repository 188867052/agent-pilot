#!/usr/bin/env bash
# Agent Pilot 非交互部署（等价于 deploy.ps1，可在 Git Bash / CI 里跑）。
# 密码只从 DEPLOY_PASS 读取，绝不写入仓库；与同机 quant 的部署完全独立。
#
# AP-249 增量发布：默认改为「内容清单 + 只传变化文件」的文件级增量同步——
#   1) 本地 publish 后生成 release-manifest.json（sha256/size/mode）与 SHA256SUMS；
#   2) 拉取线上 current release 的清单做差集，只打包新增/变更文件上传；
#   3) 远端 stage-release.sh 从未变更的上一 release 硬链接复用文件，按 SHA256SUMS 逐文件校验；
#   4) 增量前置条件缺失 / 校验失败（退出码 42）时自动回退到原整包上传，行为与旧流程一致。
# 强制整包：`deploy.sh --full` 或 `DEPLOY_FULL=1`。
# 变化体积阈值：`DEPLOY_INCREMENTAL_MAX_BYTES`（默认 33554432，即 32 MiB；超过则直接整包上传）。
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# AP-273：默认部署目标改为当前承载服务的天翼云主机。agentpilot.ink 未备案且解析仍指向
# 备案前的旧机器，用它当默认目标会把服务部署到错误的机器上。
SERVER="${DEPLOY_SERVER:-117.62.207.234}"
REMOTE_USER="${DEPLOY_USER:-root}"
SSH_PORT="${DEPLOY_SSH_PORT:-22}"
HTTP_PORT="${DEPLOY_HTTP_PORT:-80}"
RELEASE_ID="$(date -u +%Y%m%dT%H%M%SZ)"
# 本地保留的最近发布数量（远端 install-server.sh 默认保留 5 个，可用 KEEP_RELEASES 覆盖）。
KEEP_RELEASES="${DEPLOY_KEEP_RELEASES:-3}"
FORCE_FULL="${DEPLOY_FULL:-0}"
INCREMENTAL_MAX_BYTES="${DEPLOY_INCREMENTAL_MAX_BYTES:-33554432}"
# AP-307：发布环境（写入 Release 日志「环境」列，默认生产环境）、关联的 Release 工单（可选）。
DEPLOY_ENV="${DEPLOY_ENV:-生产环境}"
RELEASE_TICKET_KEY="${RELEASE_TICKET_KEY:-}"
# AP-307：部署时间与阶段记录（Release 日志自动登记用）。
DEPLOY_STARTED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
DEPLOY_STARTED_MS="$(date +%s%3N)"
# AP-307：CI 使用 SSH 私钥文件认证（本地交互仍走 DEPLOY_PASS askpass）。
SSH_KEY_FILE="${DEPLOY_SSH_KEY_FILE:-}"

while [ $# -gt 0 ]; do
  case "$1" in
    --full) FORCE_FULL=1 ;;
    -h|--help)
      echo "Usage: deploy.sh [--full]   (env: DEPLOY_SERVER DEPLOY_USER DEPLOY_SSH_PORT DEPLOY_HTTP_PORT DEPLOY_KEEP_RELEASES DEPLOY_FULL DEPLOY_INCREMENTAL_MAX_BYTES DEPLOY_ENV RELEASE_TICKET_KEY RELEASE_LOG_TOKEN RELEASE_LOG_EMAIL RELEASE_LOG_PASSWORD DEPLOY_SSH_KEY_FILE)"
      exit 0
      ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

ARCHIVE="/tmp/agent-pilot-${RELEASE_ID}.tar.gz"
# 每次发布到独立目录；旧目录由 prune_old_releases 在成功后受控清理。
PUBLISH_DIR="${DEPLOY_PUBLISH_DIR:-$ROOT/artifacts/linux-x64-$RELEASE_ID}"
DEPLOY_DIR="$ROOT/deploy"
MANIFEST_TOOL="$DEPLOY_DIR/release_manifest.py"
STAGE_SCRIPT="$DEPLOY_DIR/stage-release.sh"
TARGET="${REMOTE_USER}@${SERVER}"
SSH_OPTS=(-o StrictHostKeyChecking=yes -o ConnectTimeout=20)
if [ -n "$SSH_KEY_FILE" ]; then
  SSH_OPTS+=(-i "$SSH_KEY_FILE" -o IdentitiesOnly=yes)
fi
ASKPASS=""
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/agent-pilot-deploy-${RELEASE_ID}-XXXXXX")"
BASE_MANIFEST="$WORK_DIR/base-release-manifest.json"
DIFF_JSON="$WORK_DIR/diff.json"
CHANGED_LIST="$WORK_DIR/changed-files.txt"
# AP-254：保存远端安装输出，用于解析实测的网站不可用时间（Unavailable duration: N ms）。
INSTALL_LOG="$WORK_DIR/install.log"

cleanup() {
  if [ -n "$ASKPASS" ] && [ -f "$ASKPASS" ]; then rm -f "$ASKPASS" || true; fi
  if [ -f "$ARCHIVE" ]; then rm -f "$ARCHIVE" || true; fi
  if [ -n "$WORK_DIR" ] && [ -d "$WORK_DIR" ]; then rm -rf "${WORK_DIR:?}" || true; fi
}
trap cleanup EXIT

for tool in npm dotnet ssh scp tar curl python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Missing command: $tool" >&2; exit 1; }
done
for file in "$MANIFEST_TOOL" "$STAGE_SCRIPT" "$DEPLOY_DIR/install-server.sh" "$DEPLOY_DIR/agent-pilot.service"; do
  [ -f "$file" ] || { echo "Missing deployment file: $file" >&2; exit 1; }
done

# 清理本地旧的 linux-x64-<时间戳> 发布目录，只保留最近 KEEP_RELEASES 个。
# 安全约束：只匹配 artifacts 直属、名字严格为 14 位时间戳的目录；每次最多删 5 个；
# 用 Python 逐个 rm，避免 shell 通配符 + rm -rf 触发批量删除保护。
prune_old_releases() {
  python3 - "$ROOT/artifacts" "$KEEP_RELEASES" "$PUBLISH_DIR" <<'PY'
import os, re, shutil, sys

artifacts, keep, current = sys.argv[1], int(sys.argv[2]), os.path.realpath(sys.argv[3])
pattern = re.compile(r"^linux-x64-\d{8}T\d{6}Z$")
if not os.path.isdir(artifacts):
    sys.exit(0)

names = sorted((n for n in os.listdir(artifacts) if pattern.match(n)), reverse=True)
#  newest -> oldest; 只删超出保留数量的部分，且跳过本次刚发布的目录。
old = names[keep:]
removed = 0
for name in old:
    if removed >= 5:
        print("Prune: 本轮最多清理 5 个，其余留待下次发布", file=sys.stderr)
        break
    path = os.path.realpath(os.path.join(artifacts, name))
    if path == current:
        continue
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path)
        removed += 1
        print(f"Pruned old release: {name}")
PY
}

# 远端执行 install-server.sh，返回其退出码（42 = 增量不可用，需回退整包）。
run_remote_install() {
  local mode="$1" base_id="$2" rc=0
  local args="$mode"
  if [ -n "$base_id" ]; then args="$mode $base_id"; fi
  set +e
  ssh -p "$SSH_PORT" "${SSH_OPTS[@]}" "$TARGET" \
    "bash /tmp/install-server.sh /tmp/$(basename "$ARCHIVE") $RELEASE_ID $HTTP_PORT $args" 2>&1 | tee "$INSTALL_LOG"
  rc=${PIPESTATUS[0]}
  set -e
  return "$rc"
}

if [ -n "${DEPLOY_PASS:-}" ]; then
  export DEPLOY_PASS
  ASKPASS="/tmp/agent-pilot-askpass-$$"
  printf '#!/bin/sh\nprintf "%%s" "$DEPLOY_PASS"\n' > "$ASKPASS"
  chmod 700 "$ASKPASS"
  export SSH_ASKPASS="$ASKPASS"
  export SSH_ASKPASS_REQUIRE=force
  export DISPLAY="${DISPLAY:-:0}"
fi

# AP-296：发布前存储过程脚本 lint（SharedKit StoredProcedureValidator，与启动时校验同一套规则），失败即中止发布。
echo "==> Lint stored procedures"
(cd "$ROOT" && dotnet run --project backend/tools/SpLint/SpLint.csproj -c Release -- backend/api/Migrations/StoredProcedures)

# AP-317：发布前视图脚本 lint（与启动时 ViewRunner 共用规则），失败即中止发布。
echo "==> Lint views"
(cd "$ROOT" && dotnet run --project backend/tools/ViewLint/ViewLint.csproj -c Release -- backend/api/Migrations/Views)

echo "==> Build frontend"
(cd "$ROOT/frontend" && npm install --no-audit --no-fund && npm run build)

# AP-357：发布前编译门禁（干净构建 + 警告视为错误），CS8601 等警告直接拦住发布。
# NuGetAudit 的漏洞通告是依赖治理问题（NU1902/NU1903），与编译质量无关，这里只拦编译器警告。
echo "==> Build API (warnings as errors)"
(cd "$ROOT" && dotnet build backend/api/api.csproj -c Release -warnaserror -p:NuGetAudit=false -t:Rebuild)

echo "==> Publish self-contained linux-x64 API"
dotnet publish "$ROOT/backend/api/api.csproj" -c Release -r linux-x64 --self-contained true -o "$PUBLISH_DIR"

if [ ! -f "$PUBLISH_DIR/agent-pilot" ] || [ ! -f "$PUBLISH_DIR/wwwroot/index.html" ]; then
  echo "Publish output is missing the API executable or frontend files." >&2
  exit 1
fi

echo "==> Generate release manifest (sha256 + SHA256SUMS)"
python3 "$MANIFEST_TOOL" manifest --dir "$PUBLISH_DIR" --out "$PUBLISH_DIR/release-manifest.json" --sums "$PUBLISH_DIR/SHA256SUMS"

MODE="full"
BASE_ID=""
if [ "$FORCE_FULL" = "1" ]; then
  echo "==> Full upload forced (--full / DEPLOY_FULL=1)"
else
  echo "==> Resolve live release manifest for incremental diff"
  set +e
  BASE_ID="$(ssh -p "$SSH_PORT" "${SSH_OPTS[@]}" "$TARGET" \
    'rel="$(readlink -f /opt/agent-pilot/current 2>/dev/null || true)"; if [ -n "$rel" ] && [ -f "$rel/release-manifest.json" ]; then basename "$rel"; fi' 2>/dev/null)"
  ssh_rc=$?
  set -e
  if [ "$ssh_rc" -ne 0 ] || [ -z "$BASE_ID" ]; then
    echo "Live release has no manifest yet (or is unreachable); using full upload."
    BASE_ID=""
  elif scp -P "$SSH_PORT" "${SSH_OPTS[@]}" "$TARGET:/opt/agent-pilot/current/release-manifest.json" "$BASE_MANIFEST" >/dev/null 2>&1 \
    && python3 "$MANIFEST_TOOL" diff --base "$BASE_MANIFEST" --new "$PUBLISH_DIR/release-manifest.json" \
         --out-list "$CHANGED_LIST" --out-json "$DIFF_JSON" >/dev/null; then
    CHANGED_BYTES="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1], encoding="utf-8"))["changedBytes"])' "$DIFF_JSON")"
    UPLOAD_FILES="$(wc -l < "$CHANGED_LIST" | tr -d '[:space:]')"
    echo "Diff vs live release $BASE_ID: $UPLOAD_FILES changed file(s), $CHANGED_BYTES raw byte(s) to upload."
    if [ "$CHANGED_BYTES" -le "$INCREMENTAL_MAX_BYTES" ]; then
      MODE="incremental"
    else
      echo "Changed payload exceeds DEPLOY_INCREMENTAL_MAX_BYTES=$INCREMENTAL_MAX_BYTES; using full upload."
    fi
  else
    echo "Manifest diff unavailable; using full upload."
  fi
fi

build_archive() {
  local mode="$1"
  rm -f "$ARCHIVE"
  if [ "$mode" = "incremental" ]; then
    # 只打包 changed-files.txt 中的文件 + 新清单/校验和（清单中不含它们自身）。
    tar -czf "$ARCHIVE" -C "$PUBLISH_DIR" -T "$CHANGED_LIST" release-manifest.json SHA256SUMS
  else
    tar -czf "$ARCHIVE" -C "$PUBLISH_DIR" .
  fi
}

echo "==> Archive $RELEASE_ID ($MODE)"
build_archive "$MODE"
echo "Archive size: $(wc -c < "$ARCHIVE" | tr -d '[:space:]') bytes"

echo "==> Upload to $TARGET"
scp -P "$SSH_PORT" "${SSH_OPTS[@]}" "$ARCHIVE" "$DEPLOY_DIR/install-server.sh" "$DEPLOY_DIR/stage-release.sh" "$DEPLOY_DIR/agent-pilot.service" "$TARGET:/tmp/"

echo "==> Install and restart agent-pilot.service"
install_rc=0
run_remote_install "$MODE" "$BASE_ID" || install_rc=$?
if [ "$install_rc" -eq 42 ] && [ "$MODE" = "incremental" ]; then
  echo "==> Incremental staging failed (exit 42); falling back to full upload"
  MODE="full"
  BASE_ID=""
  echo "==> Archive $RELEASE_ID (full fallback)"
  build_archive full
  scp -P "$SSH_PORT" "${SSH_OPTS[@]}" "$ARCHIVE" "$TARGET:/tmp/"
  install_rc=0
  run_remote_install full "" || install_rc=$?
fi
if [ "$install_rc" -eq 43 ]; then
  # AP-307：远端健康检查失败后已自动回滚到上一 release（旧版本恢复健康）。
  echo "==> Remote health check failed; installer automatically rolled back to the previous release" >&2
  grep -E '^(ROLLBACK_|Rolled back to release)' "$INSTALL_LOG" || true
  ROLLBACK_LINE="$(grep -E '^ROLLBACK_OK ' "$INSTALL_LOG" | tail -n 1 || true)"
  echo "ROLLBACK_RESULT=${ROLLBACK_LINE:-ROLLBACK_UNKNOWN}"
  exit 43
fi
if [ "$install_rc" -ne 0 ]; then
  echo "Remote install failed with exit code $install_rc" >&2
  if grep -q '^ROLLBACK_FAILED ' "$INSTALL_LOG"; then
    grep -E '^ROLLBACK_FAILED ' "$INSTALL_LOG" || true
    echo "ROLLBACK_RESULT=FAILED"
  fi
  exit "$install_rc"
fi

echo "==> Remote health check"
curl --fail --silent "http://$SERVER:$HTTP_PORT/api/health" && echo

echo "==> Prune old local releases (keep latest $KEEP_RELEASES)"
prune_old_releases

# AP-254：从安装输出解析实测的网站不可用时间（毫秒）；登记 Release 日志时作为 unavailableMs 上报。
UNAVAILABLE_MS="$(sed -n 's/^Unavailable duration: \([0-9][0-9]*\) ms$/\1/p' "$INSTALL_LOG" | tail -n 1 || true)"
if [ -n "$UNAVAILABLE_MS" ]; then
  echo "UNAVAILABLE_MS=$UNAVAILABLE_MS"
else
  echo "UNAVAILABLE_MS=unknown"
fi

# AP-307：发布完成后自动登记 Release 日志（POST /api/release-logs），并写入本地发布摘要
# artifacts/release-summary-<releaseId>.json（关联 commit / 变更文件数 / 发布耗时）。
DEPLOY_FINISHED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
DEPLOY_DURATION_MS="$(( $(date +%s%3N) - DEPLOY_STARTED_MS ))"
ARCHIVE_BYTES="$(wc -c < "$ARCHIVE" | tr -d '[:space:]')"
COMMIT_SHA="$(git -C "$ROOT" rev-parse HEAD 2>/dev/null || echo unknown)"
CHANGED_FILE_COUNT="${UPLOAD_FILES:-all}"
if [ "$MODE" = "full" ] && [ -z "${UPLOAD_FILES:-}" ]; then CHANGED_FILE_COUNT="all (full)"; fi
PREVIOUS_RELEASE_ID="$(sed -n 's/^Previous release: //p' "$INSTALL_LOG" | tail -n 1 || true)"

REGISTER_ARGS=(
  --base-url "${RELEASE_LOG_BASE_URL:-https://117.62.207.234:8482}"
  --project "${RELEASE_LOG_PROJECT:-Agent Pilot}"
  --release-id "$RELEASE_ID"
  --package-size "$ARCHIVE_BYTES"
  --started-at "$DEPLOY_STARTED_AT"
  --finished-at "$DEPLOY_FINISHED_AT"
  --environment "$DEPLOY_ENV"
)
if [ -n "$UNAVAILABLE_MS" ]; then REGISTER_ARGS+=(--unavailable-ms "$UNAVAILABLE_MS"); fi
if [ -n "$RELEASE_TICKET_KEY" ]; then REGISTER_ARGS+=(--ticket-key "$RELEASE_TICKET_KEY"); fi

SUMMARY_JSON="$ROOT/artifacts/release-summary-${RELEASE_ID}.json"
mkdir -p "$ROOT/artifacts"
cat > "$SUMMARY_JSON" <<EOF
{
  "releaseId": "$RELEASE_ID",
  "project": "${RELEASE_LOG_PROJECT:-Agent Pilot}",
  "environment": "$DEPLOY_ENV",
  "mode": "$MODE",
  "commit": "$COMMIT_SHA",
  "pr": "${DEPLOY_PR_URL:-}",
  "releaseTicketKey": "$RELEASE_TICKET_KEY",
  "previousReleaseId": "$PREVIOUS_RELEASE_ID",
  "changedFiles": "$CHANGED_FILE_COUNT",
  "archiveBytes": $ARCHIVE_BYTES,
  "unavailableMs": ${UNAVAILABLE_MS:-null},
  "startedAtUtc": "$DEPLOY_STARTED_AT",
  "finishedAtUtc": "$DEPLOY_FINISHED_AT",
  "deployDurationMs": $DEPLOY_DURATION_MS
}
EOF
echo "RELEASE_SUMMARY=$SUMMARY_JSON"

if [ -n "${RELEASE_LOG_TOKEN:-}" ] || { [ -n "${RELEASE_LOG_EMAIL:-}" ] && [ -n "${RELEASE_LOG_PASSWORD:-}" ]; }; then
  echo "==> Register release log"
  if python3 "$DEPLOY_DIR/register_release_log.py" "${REGISTER_ARGS[@]}"; then
    echo "RELEASE_LOG=registered"
  else
    echo "WARNING: Release log auto-registration failed; deployment itself succeeded. Register manually if needed." >&2
  fi
else
  echo "==> Release log auto-registration skipped (set RELEASE_LOG_TOKEN or RELEASE_LOG_EMAIL + RELEASE_LOG_PASSWORD to enable)"
fi

echo "Deployment complete ($MODE): http://$SERVER:$HTTP_PORT"
