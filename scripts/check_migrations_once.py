#!/usr/bin/env python3
"""AP-355 once 迁移校验：once 迁移脚本不得包含新增字段 / 索引的 SQL。

规则（管理员评论 3033）：
  backend/api/Migrations/once/*.sql 里不允许出现「新增字段 / 索引」的 DDL：
    - ALTER TABLE ... ADD ...           （补列 / 加约束）
    - CREATE [UNIQUE] [CLUSTERED|NONCLUSTERED] INDEX ...
    - ALTER INDEX ... / CREATE INDEX 变体
  这些结构变更只能改 backend/api/Migrations/Tables/<表>.sql，由 MigrationRunner
  （含 SharedKit.Data.SchemaSynchronizer 自动补列 / 补索引）在启动时对齐；
  once 脚本只用于「删列 / 重命名列 / 数据订正 / 视图」等无法声明式对齐的一次性变更。

历史遗留豁免：
  规则生效前已合并、且已在线上执行过的 once 脚本受 __MigrationLogs 校验和锁定，
  不能修改（改了会导致启动校验失败）。它们登记在 scripts/migrations_once_allowlist.json
  中按 sha256 精确豁免：文件内容一旦变化（不再匹配基线 sha256）立即按违规处理。

用法：
  python scripts/check_migrations_once.py                 # 校验整个 once 目录（CI / 手动）
  python scripts/check_migrations_once.py <file> [...]    # 只校验指定文件
  python scripts/check_migrations_once.py --root <dir>    # 指定 once 目录（默认 backend/api/Migrations/once）

退出码：0 通过；1 存在违规；2 用法 / IO 错误。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO_ROOT = os.path.dirname(HERE)
DEFAULT_ROOT = os.path.join(REPO_ROOT, "backend", "api", "Migrations", "once")
DEFAULT_ALLOWLIST = os.path.join(HERE, "migrations_once_allowlist.json")

# 去掉 -- 行注释与 /* */ 块注释，避免注释里的示例文字误报。
_LINE_COMMENT = re.compile(r"--[^\n]*")
_BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.S)
_STRING = re.compile(r"'(?:''|[^'])*'")

# 禁止的 DDL：按单条语句（分号分隔）匹配。
_ALTER_TABLE_ADD = re.compile(r"\bALTER\s+TABLE\b[^;]*?\bADD\b", re.I | re.S)
_CREATE_INDEX = re.compile(
    r"\bCREATE\s+(?:UNIQUE\s+)?(?:(?:CLUSTERED|NONCLUSTERED)\s+)?INDEX\b", re.I
)
_ALTER_INDEX = re.compile(r"\bALTER\s+INDEX\b[^;]*?\b(?:ADD|REBUILD|REORGANIZE)\b", re.I | re.S)


class Violation:
    def __init__(self, path: str, rule: str, snippet: str):
        self.path = path
        self.rule = rule
        self.snippet = snippet

    def format(self) -> str:
        return (
            f"[once-guard] {self.path}: {self.rule} —— {self.snippet}\n"
            "  提示：新增字段 / 索引只能改 backend/api/Migrations/Tables/<表>.sql，"
            "由 MigrationRunner / SchemaSynchronizer 自动对齐；"
            "once 脚本仅用于删列 / 重命名 / 数据订正等一次性变更。"
        )


def strip_sql_noise(sql: str) -> str:
    """移除注释与字符串字面量，保留语句结构供正则匹配。"""
    sql = _BLOCK_COMMENT.sub(" ", sql)
    sql = _LINE_COMMENT.sub(" ", sql)
    sql = _STRING.sub("''", sql)
    return sql


def sha256_bytes(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def load_allowlist(path: str) -> dict:
    if not os.path.exists(path):
        return {}
    with open(path, "r", encoding="utf-8") as fh:
        data = json.load(fh)
    allow = data.get("allow") or {}
    return {name: (entry or {}).get("sha256", "") for name, entry in allow.items()}


def check_sql(text: str, display_path: str) -> list[Violation]:
    """返回该 SQL 文本命中的违规列表。"""
    cleaned = strip_sql_noise(text)
    violations: list[Violation] = []
    for m in _ALTER_TABLE_ADD.finditer(cleaned):
        snippet = " ".join(m.group(0).split())[:120]
        violations.append(Violation(display_path, "once 脚本禁止新增字段（ALTER TABLE ... ADD）", snippet))
    for m in _CREATE_INDEX.finditer(cleaned):
        snippet = " ".join(m.group(0).split())[:120]
        violations.append(Violation(display_path, "once 脚本禁止新增索引（CREATE INDEX）", snippet))
    for m in _ALTER_INDEX.finditer(cleaned):
        snippet = " ".join(m.group(0).split())[:120]
        violations.append(Violation(display_path, "once 脚本禁止改索引（ALTER INDEX ... ADD/REBUILD）", snippet))
    return violations


def check_file(path: str, display_path: str, allowlist: dict) -> list[Violation]:
    with open(path, "rb") as fh:
        raw = fh.read()
    name = os.path.basename(path)
    text = raw.decode("utf-8-sig", errors="replace")
    violations = check_sql(text, display_path)
    if not violations:
        return []
    # 历史遗留豁免：文件名在允许清单且内容 sha256 与基线完全一致才放行。
    if name in allowlist and allowlist[name] and allowlist[name] == sha256_bytes(raw):
        return []
    if name in allowlist and allowlist[name] and allowlist[name] != sha256_bytes(raw):
        return [
            Violation(
                display_path,
                "历史遗留 once 脚本内容已变化（与豁免基线 sha256 不一致），且仍包含新增字段/索引 SQL",
                f"expected sha256={allowlist[name][:12]}…, actual={sha256_bytes(raw)[:12]}…",
            )
        ]
    return violations


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="once 迁移脚本禁止新增字段/索引校验（AP-355）")
    parser.add_argument("files", nargs="*", help="只校验指定文件（相对仓库根或绝对路径）")
    parser.add_argument("--root", default=DEFAULT_ROOT, help="once 目录（默认 backend/api/Migrations/once）")
    parser.add_argument("--allowlist", default=DEFAULT_ALLOWLIST, help="历史遗留豁免清单 JSON")
    args = parser.parse_args(argv)

    allowlist = load_allowlist(args.allowlist)
    targets: list[tuple[str, str]] = []  # (absolute, display)
    if args.files:
        for item in args.files:
            abs_path = item if os.path.isabs(item) else os.path.join(REPO_ROOT, item)
            display = os.path.relpath(abs_path, REPO_ROOT).replace("\\", "/")
            if not os.path.isfile(abs_path):
                # 文件可能已被删除（git diff 的删除项），跳过
                continue
            if not abs_path.lower().endswith(".sql"):
                continue
            targets.append((abs_path, display))
    else:
        if not os.path.isdir(args.root):
            print(f"[once-guard] once 目录不存在: {args.root}", file=sys.stderr)
            return 2
        for name in sorted(os.listdir(args.root)):
            if name.lower().endswith(".sql"):
                abs_path = os.path.join(args.root, name)
                display = os.path.relpath(abs_path, REPO_ROOT).replace("\\", "/")
                targets.append((abs_path, display))

    all_violations: list[Violation] = []
    for abs_path, display in targets:
        all_violations.extend(check_file(abs_path, display, allowlist))

    if all_violations:
        for v in all_violations:
            print(v.format(), file=sys.stderr)
        print(
            f"[once-guard] FAILED: {len(all_violations)} 处违规（涉及 {len({v.path for v in all_violations})} 个文件）。"
            "该检查同时由后端 UT OnceScripts_ContainNoAddColumnOrAddIndexOutsideAllowlist 执行。",
            file=sys.stderr,
        )
        return 1
    print(f"[once-guard] OK: {len(targets)} 个 once 脚本无新增字段/索引 SQL")
    return 0


if __name__ == "__main__":
    sys.exit(main())
