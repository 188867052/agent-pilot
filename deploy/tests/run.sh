#!/usr/bin/env bash
# AP-249 发布工具本地测试入口：python 单测 + 增量组装场景测试（不需要服务器/root）。
set -Eeuo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PY="${PYTHON:-python3}"
command -v "$PY" >/dev/null 2>&1 || PY=python
"$PY" "$HERE/test_release_manifest.py" -v
"$PY" "$HERE/test_release_automation.py" -v
bash "$HERE/test_incremental_stage.sh"
