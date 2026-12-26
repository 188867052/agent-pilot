#!/usr/bin/env bash
# AP-249 增量发布组装脚本的场景测试（纯本地，不需要服务器/root）。
# 覆盖：全量组装 → 增量组装（硬链接复用/变更覆盖/删除旧文件/逐文件校验）→ 各类失败回退（退出码 42）。
set -Eeuo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_DIR="$(cd "$HERE/.." && pwd)"
STAGE="$DEPLOY_DIR/stage-release.sh"
MANIFEST="$DEPLOY_DIR/release_manifest.py"
PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || PY=python

TMP="$(mktemp -d "${TMPDIR:-/tmp}/ap249-stage-test-XXXXXX")"
trap 'rm -rf "${TMP:?}"' EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok - $*"; }

BASE_PUB="$TMP/publish-old"
NEW_PUB="$TMP/publish-new"
REL="$TMP/releases"
mkdir -p "$REL"

# ---- 基线发布目录 ----
mkdir -p "$BASE_PUB/wwwroot/assets" "$BASE_PUB/Migrations" "$BASE_PUB/data"
printf 'AGENT-BINARY-v1-unchanged' > "$BASE_PUB/agent-pilot"
chmod 755 "$BASE_PUB/agent-pilot"
printf '<html>v1</html>' > "$BASE_PUB/wwwroot/index.html"
printf 'console.log("old")' > "$BASE_PUB/wwwroot/assets/old-1.js"
printf 'select 1;' > "$BASE_PUB/Migrations/001.sql"
printf '{"Logging":{"LogLevel":{"Default":"Information"}}}' > "$BASE_PUB/data/appsettings.json"

"$PY" "$MANIFEST" manifest --dir "$BASE_PUB" >/dev/null
tar -czf "$TMP/full-old.tar.gz" -C "$BASE_PUB" .
mkdir -p "$REL/20261226T000001Z"
bash "$STAGE" full "$TMP/full-old.tar.gz" "$REL/20261226T000001Z" >/dev/null
pass "full release staged"

"$PY" "$MANIFEST" verify "$REL/20261226T000001Z" --manifest "$REL/20261226T000001Z/release-manifest.json" >/dev/null
pass "full release verifies against manifest"

# ---- 新发布目录：后端二进制不变，前端改 index + 新增/删除哈希资源 ----
cp -a "$BASE_PUB/." "$NEW_PUB/"
rm -f "$NEW_PUB/release-manifest.json" "$NEW_PUB/SHA256SUMS"
printf '<html>v2</html>' > "$NEW_PUB/wwwroot/index.html"
rm -f "$NEW_PUB/wwwroot/assets/old-1.js"
printf 'console.log("new")' > "$NEW_PUB/wwwroot/assets/new-2.js"

"$PY" "$MANIFEST" manifest --dir "$NEW_PUB" >/dev/null
"$PY" "$MANIFEST" diff --base "$REL/20261226T000001Z/release-manifest.json" \
  --new "$NEW_PUB/release-manifest.json" --out-list "$TMP/changed.txt" --out-json "$TMP/diff.json" >/dev/null
grep -qx 'wwwroot/index.html' "$TMP/changed.txt" || fail "index.html missing from changed list"
grep -qx 'wwwroot/assets/new-2.js' "$TMP/changed.txt" || fail "new asset missing from changed list"
if grep -q 'agent-pilot' "$TMP/changed.txt"; then fail "unchanged agent-pilot must not be uploaded"; fi
if grep -q 'old-1.js' "$TMP/changed.txt"; then fail "removed asset must not be uploaded"; fi
pass "diff only selects changed files"

tar -czf "$TMP/delta.tar.gz" -C "$NEW_PUB" -T "$TMP/changed.txt" release-manifest.json SHA256SUMS
FULL_SIZE="$(wc -c < "$TMP/full-old.tar.gz")"
DELTA_SIZE="$(wc -c < "$TMP/delta.tar.gz")"

mkdir -p "$REL/20261226T000002Z"
bash "$STAGE" incremental "$TMP/delta.tar.gz" "$REL/20261226T000002Z" "$REL/20261226T000001Z" >/dev/null
pass "incremental release staged"

"$PY" "$MANIFEST" verify "$REL/20261226T000002Z" --manifest "$REL/20261226T000002Z/release-manifest.json" >/dev/null
pass "incremental release matches new manifest (content + no extras)"

grep -q 'v2' "$REL/20261226T000002Z/wwwroot/index.html" || fail "changed index.html not applied"
grep -q 'new' "$REL/20261226T000002Z/wwwroot/assets/new-2.js" || fail "new asset missing"
[ ! -e "$REL/20261226T000002Z/wwwroot/assets/old-1.js" ] || fail "removed asset leaked into new release"
[ -f "$REL/20261226T000002Z/data/appsettings.json" ] || fail "unchanged nested file not linked"
[ -f "$REL/20261226T000002Z/Migrations/001.sql" ] || fail "unchanged migration not linked"
[ -f "$REL/20261226T000002Z/agent-pilot" ] || fail "agent-pilot not linked"
# 注：install-server.sh 在 staging 组装完成后统一 chmod 0755 agent-pilot / 0644 其余文件，
# Windows(Git Bash) 文件系统不支持可执行位，因此这里只断言存在与内容一致，不断言 -x。
cmp -s "$REL/20261226T000002Z/agent-pilot" "$BASE_PUB/agent-pilot" || fail "agent-pilot content changed"
INODE_BASE="$(ls -i "$REL/20261226T000001Z/agent-pilot" | awk '{print $1}')"
INODE_NEW="$(ls -i "$REL/20261226T000002Z/agent-pilot" | awk '{print $1}')"
[ "$INODE_BASE" = "$INODE_NEW" ] || fail "unchanged agent-pilot was copied instead of hardlinked"
INODE_NEW_INDEX="$(ls -i "$REL/20261226T000002Z/wwwroot/index.html" | awk '{print $1}')"
INODE_BASE_INDEX="$(ls -i "$REL/20261226T000001Z/wwwroot/index.html" | awk '{print $1}')"
[ "$INODE_NEW_INDEX" != "$INODE_BASE_INDEX" ] || fail "changed file must be a fresh copy, not a hardlink to base"
pass "unchanged files hardlinked, changed files replaced, removed files pruned"

# 基线 release 未被改写（硬链接只读复用，旧版本仍可回滚）
"$PY" "$MANIFEST" verify "$REL/20261226T000001Z" --manifest "$REL/20261226T000001Z/release-manifest.json" >/dev/null
grep -q 'v1' "$REL/20261226T000001Z/wwwroot/index.html" || fail "base release index.html was modified"
[ ! -e "$REL/20261226T000001Z/wwwroot/assets/new-2.js" ] || fail "base release polluted by new asset"
pass "base release remains intact (rollback-safe)"

echo "sizes: full=$FULL_SIZE delta=$DELTA_SIZE"
cmp -s "$REL/20261226T000002Z/agent-pilot" "$BASE_PUB/agent-pilot" || fail "linked binary content differs"

# ---- 失败场景：全部应返回 42（调用方自动回退整包） ----
run_expect_rc() {
  local expected="$1" label="$2"; shift 2
  local rc=0
  bash "$@" >/dev/null 2>&1 || rc=$?
  [ "$rc" -eq "$expected" ] || fail "$label: expected rc=$expected got rc=$rc"
  pass "$label -> rc=$rc"
}

# 1) 基线没有 manifest（旧流程发布的 release）
mkdir -p "$REL/legacy-old/wwwroot"
printf 'x' > "$REL/legacy-old/wwwroot/index.html"
run_expect_rc 42 "incremental without base manifest" "$STAGE" incremental "$TMP/delta.tar.gz" "$REL/20261226T000003Z" "$REL/legacy-old"

# 2) 基线目录不存在
run_expect_rc 42 "incremental with missing base dir" "$STAGE" incremental "$TMP/delta.tar.gz" "$REL/20261226T000004Z" "$REL/does-not-exist"

# 3) 增量包内容被篡改（校验和不匹配）
tar -xzf "$TMP/delta.tar.gz" -C "$TMP" --one-top-level=tampered 2>/dev/null || { mkdir -p "$TMP/tampered"; tar -xzf "$TMP/delta.tar.gz" -C "$TMP/tampered"; }
printf 'TAMPERED' > "$TMP/tampered/wwwroot/index.html"
tar -czf "$TMP/delta-bad.tar.gz" -C "$TMP/tampered" .
run_expect_rc 42 "tampered delta archive" "$STAGE" incremental "$TMP/delta-bad.tar.gz" "$REL/20261226T000005Z" "$REL/20261226T000001Z"
if grep -q 'v2' "$REL/20261226T000005Z/wwwroot/index.html" 2>/dev/null; then fail "tampered content must not pass verification"; fi

# 4) 增量包缺少清单文件
tar -czf "$TMP/delta-nomanifest.tar.gz" -C "$NEW_PUB" wwwroot/index.html
run_expect_rc 42 "delta archive without manifest" "$STAGE" incremental "$TMP/delta-nomanifest.tar.gz" "$REL/20261226T000006Z" "$REL/20261226T000001Z"

# 5) 全量包内容损坏 -> 退出码 1（非 42，不重试）
mkdir -p "$TMP/broken/wwwroot"
printf 'broken' > "$TMP/broken/wwwroot/index.html"
printf 'x' > "$TMP/broken/agent-pilot"
tar -czf "$TMP/full-bad.tar.gz" -C "$TMP/broken" .
run_expect_rc 1 "corrupt full archive fails hard" "$STAGE" full "$TMP/full-bad.tar.gz" "$REL/20261226T000007Z"

# 6) 未知模式
run_expect_rc 1 "unknown mode rejected" "$STAGE" weird "$TMP/delta.tar.gz" "$REL/20261226T000008Z"

echo "ALL STAGE TESTS PASSED"
