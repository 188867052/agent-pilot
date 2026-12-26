#!/usr/bin/env bash
# AP-249: 把发布归档组装成一个完整的 release 目录（full 整包 / incremental 增量）。
# 只负责「组装 + 校验 staging 目录」，不切换软链、不重启服务，便于本地直接测试。
#
# 用法：
#   stage-release.sh full        <archive> <staging_dir>
#   stage-release.sh incremental <archive> <staging_dir> <base_release_dir>
#
# 增量模式约定（由 deploy/release_manifest.py 生成）：
#   - archive 只包含本次新增/变更的文件 + 新的 release-manifest.json + 新的 SHA256SUMS；
#   - 未变化的文件从 <base_release_dir> 硬链接复用（不复制、不改写基线 release）；
#   - 最后按 SHA256SUMS 逐文件校验，并清理不在清单中的旧文件。
#
# 退出码：0 成功；42 增量前置条件/校验失败（调用方应自动回退全量整包上传）；1 全量也失败。
set -Eeuo pipefail

RETRY_FULL=42
MODE="${1:?mode required: full|incremental}"
ARCHIVE="${2:?release archive required}"
STAGING="${3:?staging directory required}"
BASE="${4:-}"

fatal() { echo "stage-release: $*" >&2; exit 1; }
retry_full() { echo "stage-release: $* (falling back to full upload)" >&2; exit "$RETRY_FULL"; }

for tool in tar find ln sha256sum wc; do
  command -v "$tool" >/dev/null 2>&1 || fatal "missing required command: $tool"
done
[ -f "$ARCHIVE" ] || fatal "archive not found: $ARCHIVE"

# 基线 release 必须由本方案发布（带 release-manifest.json 与 SHA256SUMS），否则无法安全复用。
check_base() {
  [ -n "$BASE" ] || retry_full "incremental mode requires a base release directory"
  [ -d "$BASE" ] || retry_full "base release directory not found: $BASE"
  [ -f "$BASE/release-manifest.json" ] || retry_full "base release has no release-manifest.json: $BASE"
  [ -f "$BASE/SHA256SUMS" ] || retry_full "base release has no SHA256SUMS: $BASE"
  grep -Eq '"schema"[[:space:]]*:[[:space:]]*1([^0-9]|$)' "$BASE/release-manifest.json" \
    || retry_full "base release manifest schema is not supported: $BASE"
}

assemble() {
  rm -rf -- "$STAGING"
  mkdir -p -- "$STAGING"
  tar -xzf "$ARCHIVE" -C "$STAGING"

  if [ "$MODE" = "incremental" ]; then
    [ -f "$STAGING/release-manifest.json" ] || retry_full "delta archive is missing release-manifest.json"
    [ -f "$STAGING/SHA256SUMS" ] || retry_full "delta archive is missing SHA256SUMS"

    # 1) 未变化的文件：从基线 release 硬链接复用（已被增量包覆盖的文件跳过）。
    while IFS= read -r -d '' entry; do
      rel="${entry#./}"
      case "$rel" in
        release-manifest.json|SHA256SUMS) continue ;;
      esac
      if [ -e "$STAGING/$rel" ] || [ -L "$STAGING/$rel" ]; then
        continue
      fi
      mkdir -p -- "$STAGING/$(dirname -- "$rel")"
      ln -- "$BASE/$rel" "$STAGING/$rel" || retry_full "hardlink failed for $rel"
    done < <(cd "$BASE" && find . -mindepth 1 \( -type f -o -type l \) -print0)
  fi
}

prune_staging() {
  # 2) 只保留 SHA256SUMS 清单内的文件（+ 清单/校验和自身），旧 release 里已删除的文件不进入新 release。
  local -A keep=()
  local line path entry rel
  while IFS= read -r line || [ -n "$line" ]; do
    [ -n "$line" ] || continue
    case "$line" in
      *'  '*) ;;
      *) [ "$MODE" = "incremental" ] && retry_full "malformed SHA256SUMS line"; fatal "malformed SHA256SUMS line" ;;
    esac
    path="${line#*  }"
    keep["$path"]=1
  done < "$STAGING/SHA256SUMS"
  keep['release-manifest.json']=1
  keep['SHA256SUMS']=1

  while IFS= read -r -d '' entry; do
    rel="${entry#./}"
    if [ -z "${keep["$rel"]+x}" ]; then
      rm -f -- "$STAGING/$rel"
    fi
  done < <(cd "$STAGING" && find . -mindepth 1 \( -type f -o -type l \) -print0)
  find "$STAGING" -mindepth 1 -type d -empty -delete 2>/dev/null || true
}

verify_staging() {
  local listed actual
  listed="$(wc -l < "$STAGING/SHA256SUMS" | tr -d '[:space:]')"
  [ -f "$STAGING/release-manifest.json" ] || { [ "$MODE" = "incremental" ] && retry_full "new release-manifest.json missing"; fatal "new release-manifest.json missing"; }
  [ -f "$STAGING/SHA256SUMS" ] || { [ "$MODE" = "incremental" ] && retry_full "new SHA256SUMS missing"; fatal "new SHA256SUMS missing"; }

  # 3) 逐文件 SHA-256 校验：缺失、内容不符都会失败。
  if ! (cd "$STAGING" && sha256sum --quiet -c SHA256SUMS); then
    [ "$MODE" = "incremental" ] && retry_full "SHA256SUMS verification failed"
    fatal "SHA256SUMS verification failed"
  fi

  # 4) 数量核对：不允许清单外的多余文件（除 manifest 与 SHA256SUMS 本身）。
  actual="$(find "$STAGING" -mindepth 1 \( -type f -o -type l \) | wc -l | tr -d '[:space:]')"
  if [ "$actual" -ne $((listed + 2)) ]; then
    [ "$MODE" = "incremental" ] && retry_full "staged file count $actual != expected $((listed + 2))"
    fatal "staged file count $actual != expected $((listed + 2))"
  fi

  if [ ! -f "$STAGING/agent-pilot" ] || [ ! -f "$STAGING/wwwroot/index.html" ]; then
    [ "$MODE" = "incremental" ] && retry_full "staged release is missing the API executable or frontend files"
    fatal "staged release is missing the API executable or frontend files"
  fi
}

case "$MODE" in
  full) ;;
  incremental) check_base ;;
  *) fatal "unknown mode: $MODE (expected full|incremental)" ;;
esac

assemble
prune_staging
verify_staging

echo "stage-release: $MODE release staged at $STAGING ($(wc -l < "$STAGING/SHA256SUMS" | tr -d '[:space:]') files verified)"
