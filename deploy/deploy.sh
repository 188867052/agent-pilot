#!/usr/bin/env bash
# Agent Pilot 非交互部署（等价于 deploy.ps1，可在 Git Bash / CI 里跑）。
# 密码只从 DEPLOY_PASS 读取，绝不写入仓库；与同机 quant 的部署完全独立。
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER="${DEPLOY_SERVER:-agentpilot.ink}"
REMOTE_USER="${DEPLOY_USER:-root}"
SSH_PORT="${DEPLOY_SSH_PORT:-22}"
HTTP_PORT="${DEPLOY_HTTP_PORT:-80}"
RELEASE_ID="$(date -u +%Y%m%dT%H%M%SZ)"
# 本地保留的最近发布数量（远端 install-server.sh 默认保留 5 个，可用 KEEP_RELEASES 覆盖）。
KEEP_RELEASES="${DEPLOY_KEEP_RELEASES:-3}"

ARCHIVE="/tmp/agent-pilot-${RELEASE_ID}.tar.gz"
# 每次发布到独立目录；旧目录由 prune_old_releases 在成功后受控清理。
PUBLISH_DIR="${DEPLOY_PUBLISH_DIR:-$ROOT/artifacts/linux-x64-$RELEASE_ID}"
DEPLOY_DIR="$ROOT/deploy"
TARGET="${REMOTE_USER}@${SERVER}"
SSH_OPTS=(-o StrictHostKeyChecking=yes -o ConnectTimeout=20)
ASKPASS=""

cleanup() {
  if [ -n "$ASKPASS" ] && [ -f "$ASKPASS" ]; then rm -f "$ASKPASS" || true; fi
  if [ -f "$ARCHIVE" ]; then rm -f "$ARCHIVE" || true; fi
}
trap cleanup EXIT

for tool in npm dotnet ssh scp tar curl python3; do
  command -v "$tool" >/dev/null 2>&1 || { echo "Missing command: $tool" >&2; exit 1; }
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

if [ -n "${DEPLOY_PASS:-}" ]; then
  export DEPLOY_PASS
  ASKPASS="/tmp/agent-pilot-askpass-$$"
  printf '#!/bin/sh\nprintf "%%s" "$DEPLOY_PASS"\n' > "$ASKPASS"
  chmod 700 "$ASKPASS"
  export SSH_ASKPASS="$ASKPASS"
  export SSH_ASKPASS_REQUIRE=force
  export DISPLAY="${DISPLAY:-:0}"
fi

echo "==> Build frontend"
(cd "$ROOT/frontend" && npm install --no-audit --no-fund && npm run build)

echo "==> Publish self-contained linux-x64 API"
dotnet publish "$ROOT/backend/api/api.csproj" -c Release -r linux-x64 --self-contained true -o "$PUBLISH_DIR"

if [ ! -f "$PUBLISH_DIR/agent-pilot" ] || [ ! -f "$PUBLISH_DIR/wwwroot/index.html" ]; then
  echo "Publish output is missing the API executable or frontend files." >&2
  exit 1
fi

echo "==> Archive $RELEASE_ID"
tar -czf "$ARCHIVE" -C "$PUBLISH_DIR" .

echo "==> Upload to $TARGET"
scp -P "$SSH_PORT" "${SSH_OPTS[@]}" "$ARCHIVE" "$DEPLOY_DIR/install-server.sh" "$DEPLOY_DIR/agent-pilot.service" "$TARGET:/tmp/"

echo "==> Install and restart agent-pilot.service"
ssh -p "$SSH_PORT" "${SSH_OPTS[@]}" "$TARGET" "bash /tmp/install-server.sh /tmp/$(basename "$ARCHIVE") $RELEASE_ID $HTTP_PORT"

echo "==> Remote health check"
curl --fail --silent "http://$SERVER:$HTTP_PORT/api/health" && echo

echo "==> Prune old local releases (keep latest $KEEP_RELEASES)"
prune_old_releases

echo "Deployment complete: http://$SERVER:$HTTP_PORT"
