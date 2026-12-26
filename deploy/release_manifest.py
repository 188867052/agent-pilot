#!/usr/bin/env python3
"""AP-249 release manifest helper (Python 3.8+, stdlib only).

Used by deploy/deploy.sh (and deploy.ps1 when python is available) to turn a
publish directory into a content manifest and compute the delta against the
manifest of the release that is currently live:

  manifest <publish-dir> --out <manifest.json> [--sums <SHA256SUMS>]
  diff --base <old-manifest.json> --new <new-manifest.json> --out-list <changed.txt> [--out-json <diff.json>]
  verify <dir> --manifest <manifest.json>

Manifest schema (schema=1):
  {"schema": 1, "generatedAtUtc": "...", "fileCount": N, "totalBytes": M,
   "files": [{"path": "a/b", "size": 123, "sha256": "<hex>", "mode": "0644"}, ...]}

Paths are always relative POSIX paths without leading "./". `release-manifest.json`
and `SHA256SUMS` themselves are never listed (they are generated metadata files
that travel with every archive, full or incremental).
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import stat
import sys

SCHEMA = 1
MANIFEST_NAME = "release-manifest.json"
SUMS_NAME = "SHA256SUMS"
GENERATED_FILES = {MANIFEST_NAME, SUMS_NAME}
CHUNK = 1024 * 1024


class ManifestError(Exception):
    """Invalid input / manifest; callers map this to exit code 2."""


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            chunk = fh.read(CHUNK)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _iter_publish_files(root: str) -> list:
    found = []
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        dirnames.sort()
        for name in sorted(filenames):
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            if rel in GENERATED_FILES:
                continue
            if os.path.islink(full):
                raise ManifestError(f"symlink is not supported in publish dir: {rel}")
            if not os.path.isfile(full):
                raise ManifestError(f"not a regular file: {rel}")
            if "\n" in rel or "\r" in rel:
                raise ManifestError(f"unsupported newline in file name: {rel!r}")
            found.append((rel, full))
    found.sort(key=lambda item: item[0])
    return found


def _mode_for(rel: str, full: str) -> str:
    if os.name == "posix":
        return format(stat.S_IMODE(os.stat(full).st_mode) & 0o777, "04o")
    # Windows checkouts have no POSIX mode bits; mirror what install-server.sh applies.
    return "0755" if rel == "agent-pilot" else "0644"


def build_manifest(root: str) -> dict:
    if not os.path.isdir(root):
        raise ManifestError(f"publish directory not found: {root}")
    files = []
    total = 0
    for rel, full in _iter_publish_files(root):
        size = os.path.getsize(full)
        total += size
        files.append({
            "path": rel,
            "size": size,
            "sha256": sha256_file(full),
            "mode": _mode_for(rel, full),
        })
    if not files:
        raise ManifestError(f"publish directory is empty: {root}")
    now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return {
        "schema": SCHEMA,
        "generatedAtUtc": now,
        "fileCount": len(files),
        "totalBytes": total,
        "files": files,
    }


def load_manifest(path: str) -> dict:
    try:
        with open(path, "rb") as fh:
            data = json.loads(fh.read().decode("utf-8"))
    except FileNotFoundError:
        raise ManifestError(f"manifest not found: {path}")
    except (ValueError, UnicodeDecodeError) as exc:
        raise ManifestError(f"manifest is not valid JSON: {path}: {exc}")
    return validate_manifest(data, path)


def validate_manifest(data, origin: str = "<manifest>") -> dict:
    if not isinstance(data, dict):
        raise ManifestError(f"{origin}: manifest root must be an object")
    if data.get("schema") != SCHEMA:
        raise ManifestError(f"{origin}: unsupported schema {data.get('schema')!r}")
    files = data.get("files")
    if not isinstance(files, list) or not files:
        raise ManifestError(f"{origin}: files must be a non-empty array")
    index = {}
    total = 0
    for entry in files:
        if not isinstance(entry, dict):
            raise ManifestError(f"{origin}: file entry must be an object")
        rel = entry.get("path")
        size = entry.get("size")
        sha = entry.get("sha256")
        if not isinstance(rel, str) or not rel or rel.startswith("/") or ".." in rel.split("/") or "\\" in rel:
            raise ManifestError(f"{origin}: invalid path {rel!r}")
        if rel in GENERATED_FILES:
            raise ManifestError(f"{origin}: generated file must not be listed: {rel}")
        if not isinstance(size, int) or size < 0:
            raise ManifestError(f"{origin}: invalid size for {rel!r}")
        if not isinstance(sha, str) or len(sha) != 64 or any(c not in "0123456789abcdef" for c in sha):
            raise ManifestError(f"{origin}: invalid sha256 for {rel!r}")
        if rel in index:
            raise ManifestError(f"{origin}: duplicate path {rel!r}")
        index[rel] = {"path": rel, "size": size, "sha256": sha, "mode": entry.get("mode") or ""}
        total += size
    if data.get("fileCount") != len(files) or data.get("totalBytes") != total:
        raise ManifestError(f"{origin}: fileCount/totalBytes do not match files")
    return {"schema": SCHEMA, "fileCount": len(files), "totalBytes": total, "files": index}


def write_json_atomic(path: str, payload: dict) -> None:
    data = (json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=False) + "\n").encode("utf-8")
    tmp = path + ".tmp"
    with open(tmp, "wb") as fh:
        fh.write(data)
    os.replace(tmp, path)


def write_sums(root: str, manifest: dict, sums_path: str) -> None:
    lines = []
    for entry in manifest["files"]:
        rel = entry["path"]
        if not os.path.isfile(os.path.join(root, *rel.split("/"))):
            raise ManifestError(f"file listed in manifest is missing on disk: {rel}")
        lines.append(f"{entry['sha256']}  {rel}\n")
    with open(sums_path, "wb") as fh:
        fh.write("".join(lines).encode("utf-8"))


def cmd_manifest(args) -> int:
    manifest = build_manifest(args.dir)
    sums_path = args.sums or os.path.join(args.dir, SUMS_NAME)
    out_path = args.out or os.path.join(args.dir, MANIFEST_NAME)
    write_json_atomic(out_path, manifest)
    write_sums(args.dir, manifest, sums_path)
    print(json.dumps({
        "manifest": out_path,
        "sums": sums_path,
        "fileCount": manifest["fileCount"],
        "totalBytes": manifest["totalBytes"],
    }, ensure_ascii=False))
    return 0


def diff_manifests(base: dict, new: dict) -> dict:
    b = base["files"]
    n = new["files"]
    added = sorted(k for k in n if k not in b)
    removed = sorted(k for k in b if k not in n)
    changed = sorted(k for k in n if k in b and (n[k]["sha256"] != b[k]["sha256"] or n[k]["size"] != b[k]["size"]))
    unchanged = len(n) - len(added) - len(changed)
    changed_bytes = sum(n[k]["size"] for k in added + changed)
    return {
        "added": added,
        "changed": changed,
        "removed": removed,
        "unchangedCount": unchanged,
        "uploadList": sorted(added + changed),
        "changedFileCount": len(added) + len(changed),
        "changedBytes": changed_bytes,
        "removedCount": len(removed),
        "baseFileCount": len(b),
        "newFileCount": len(n),
        "newTotalBytes": new["totalBytes"],
    }


def cmd_diff(args) -> int:
    base = load_manifest(args.base)
    new = load_manifest(args.new)
    result = diff_manifests(base, new)
    list_path = args.out_list
    if list_path:
        with open(list_path, "wb") as fh:
            fh.write("".join(p + "\n" for p in result["uploadList"]).encode("utf-8"))
    summary = {k: v for k, v in result.items() if k not in ("added", "changed", "removed", "uploadList")}
    summary["added"] = len(result["added"])
    summary["changed"] = len(result["changed"])
    summary["removed"] = len(result["removed"])
    summary["changedSample"] = result["uploadList"][:5]
    summary["removedSample"] = result["removed"][:5]
    if args.out_json:
        write_json_atomic(args.out_json, result)
    print(json.dumps(summary, ensure_ascii=False))
    return 0


def verify_dir(root: str, manifest: dict) -> list:
    problems = []
    for rel, entry in sorted(manifest["files"].items()):
        full = os.path.join(root, *rel.split("/"))
        if not os.path.isfile(full):
            problems.append(f"missing: {rel}")
            continue
        size = os.path.getsize(full)
        if size != entry["size"]:
            problems.append(f"size mismatch: {rel} expected {entry['size']} got {size}")
            continue
        actual = sha256_file(full)
        if actual != entry["sha256"]:
            problems.append(f"sha256 mismatch: {rel} expected {entry['sha256']} got {actual}")
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        for name in filenames:
            full = os.path.join(dirpath, name)
            rel = os.path.relpath(full, root).replace(os.sep, "/")
            if rel in GENERATED_FILES:
                continue
            if rel not in manifest["files"]:
                problems.append(f"unexpected: {rel}")
    return problems


def cmd_verify(args) -> int:
    manifest = load_manifest(args.manifest)
    problems = verify_dir(args.dir, manifest)
    if problems:
        for item in problems[:50]:
            print(item, file=sys.stderr)
        print(json.dumps({"ok": False, "problemCount": len(problems)}))
        return 1
    print(json.dumps({"ok": True, "fileCount": manifest["fileCount"], "totalBytes": manifest["totalBytes"]}))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Agent Pilot 发布清单与增量差异工具")
    sub = parser.add_subparsers(dest="command", required=True)

    p_manifest = sub.add_parser("manifest", help="为发布目录生成 manifest.json 与 SHA256SUMS")
    p_manifest.add_argument("--dir", default=".", help="publish directory")
    p_manifest.add_argument("--out", help="manifest output path (default: <dir>/release-manifest.json)")
    p_manifest.add_argument("--sums", help="SHA256SUMS output path (default: <dir>/SHA256SUMS)")
    p_manifest.set_defaults(func=cmd_manifest)

    p_diff = sub.add_parser("diff", help="对比新旧 manifest，输出需要上传的文件清单")
    p_diff.add_argument("--base", required=True, help="manifest of the live release")
    p_diff.add_argument("--new", required=True, help="manifest of the new release")
    p_diff.add_argument("--out-list", help="write newline-separated changed paths here")
    p_diff.add_argument("--out-json", help="write full diff (added/changed/removed) JSON here")
    p_diff.set_defaults(func=cmd_diff)

    p_verify = sub.add_parser("verify", help="按 manifest 逐文件校验目录")
    p_verify.add_argument("dir")
    p_verify.add_argument("--manifest", required=True)
    p_verify.set_defaults(func=cmd_verify)
    return parser


def main(argv=None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    # `manifest --dir` positional convenience: allow `manifest <dir>` as well.
    try:
        return args.func(args)
    except ManifestError as exc:
        print(f"release_manifest: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
