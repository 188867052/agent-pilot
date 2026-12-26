#!/usr/bin/env python3
"""Unit tests for deploy/release_manifest.py (AP-249)."""
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(os.path.dirname(HERE), "release_manifest.py")


def load_module():
    spec = importlib.util.spec_from_file_location("release_manifest", TOOL)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


rm = load_module()


def write(root, rel, data=b"x"):
    full = os.path.join(root, *rel.split("/"))
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "wb") as fh:
        fh.write(data)
    return full


def run_tool(*args):
    return subprocess.run([sys.executable, TOOL, *args], capture_output=True, text=True)


class ManifestTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = self.tmp.name
        self.pub = os.path.join(self.root, "pub")
        os.makedirs(self.pub)

    def tearDown(self):
        self.tmp.cleanup()

    def test_manifest_lists_files_and_skips_generated(self):
        write(self.pub, "agent-pilot", b"binary")
        write(self.pub, "wwwroot/index.html", b"<html>")
        write(self.pub, "Migrations/001.sql", b"select 1")
        write(self.pub, "release-manifest.json", b"stale")
        write(self.pub, "SHA256SUMS", b"stale")
        res = run_tool("manifest", "--dir", self.pub)
        self.assertEqual(res.returncode, 0, res.stderr)
        info = json.loads(res.stdout)
        self.assertEqual(info["fileCount"], 3)
        with open(os.path.join(self.pub, "release-manifest.json"), "rb") as fh:
            manifest = json.loads(fh.read().decode("utf-8"))
        paths = [f["path"] for f in manifest["files"]]
        self.assertEqual(paths, ["Migrations/001.sql", "agent-pilot", "wwwroot/index.html"])
        self.assertNotIn("release-manifest.json", paths)
        self.assertNotIn("SHA256SUMS", paths)
        entry = {f["path"]: f for f in manifest["files"]}["agent-pilot"]
        self.assertEqual(entry["sha256"], hashlib.sha256(b"binary").hexdigest())
        self.assertEqual(entry["size"], 6)
        self.assertIn(entry["mode"], ("0644", "0755"))
        with open(os.path.join(self.pub, "SHA256SUMS"), "rb") as fh:
            sums = fh.read().decode("utf-8").splitlines()
        self.assertEqual(len(sums), 3)
        self.assertIn(hashlib.sha256(b"<html>").hexdigest() + "  wwwroot/index.html", sums)

    def test_manifest_missing_dir_exits_2(self):
        res = run_tool("manifest", "--dir", os.path.join(self.root, "nope"))
        self.assertEqual(res.returncode, 2)
        self.assertIn("not found", res.stderr)

    def test_verify_ok_and_detects_problems(self):
        write(self.pub, "a.txt", b"a")
        write(self.pub, "wwwroot/index.html", b"i")
        run_tool("manifest", "--dir", self.pub)
        manifest = os.path.join(self.pub, "release-manifest.json")
        ok = run_tool("verify", self.pub, "--manifest", manifest)
        self.assertEqual(ok.returncode, 0, ok.stderr)
        self.assertTrue(json.loads(ok.stdout)["ok"])

        os.remove(os.path.join(self.pub, "a.txt"))
        write(self.pub, "wwwroot/index.html", b"X")
        write(self.pub, "extra.bin", b"x")
        bad = run_tool("verify", self.pub, "--manifest", manifest)
        self.assertEqual(bad.returncode, 1)
        self.assertIn("missing: a.txt", bad.stderr)
        self.assertIn("sha256 mismatch: wwwroot/index.html", bad.stderr)
        self.assertIn("unexpected: extra.bin", bad.stderr)


class DiffTests(unittest.TestCase):
    def _manifest(self, root, files):
        for rel, data in files.items():
            write(root, rel, data)
        res = run_tool("manifest", "--dir", root)
        self.assertEqual(res.returncode, 0, res.stderr)
        return load_manifest_dict(root)

    def test_diff_reports_added_changed_removed_and_bytes(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base_dir = os.path.join(tmp.name, "base")
        new_dir = os.path.join(tmp.name, "new")
        base = self._manifest(base_dir, {
            "agent-pilot": b"A" * 10,
            "wwwroot/index.html": b"old-index",
            "wwwroot/assets/old.js": b"old-asset",
            "Migrations/001.sql": b"select 1",
        })
        new = self._manifest(new_dir, {
            "agent-pilot": b"A" * 10,
            "wwwroot/index.html": b"new-index-123",
            "wwwroot/assets/new.js": b"new-asset!",
            "Migrations/001.sql": b"select 1",
        })
        result = rm.diff_manifests(rm.validate_manifest(base, "base"), rm.validate_manifest(new, "new"))
        self.assertEqual(result["added"], ["wwwroot/assets/new.js"])
        self.assertEqual(result["changed"], ["wwwroot/index.html"])
        self.assertEqual(result["removed"], ["wwwroot/assets/old.js"])
        self.assertEqual(result["unchangedCount"], 2)
        self.assertEqual(result["uploadList"], ["wwwroot/assets/new.js", "wwwroot/index.html"])
        self.assertEqual(result["changedBytes"], len(b"new-asset!") + len(b"new-index-123"))
        self.assertEqual(result["newTotalBytes"], 10 + 13 + 10 + 8)

    def test_diff_cli_writes_list_and_json(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base_dir = os.path.join(tmp.name, "base")
        new_dir = os.path.join(tmp.name, "new")
        self._manifest(base_dir, {"agent-pilot": b"same", "a.txt": b"1"})
        self._manifest(new_dir, {"agent-pilot": b"same", "a.txt": b"2", "b.txt": b"3"})
        changed = os.path.join(tmp.name, "changed.txt")
        diff_json = os.path.join(tmp.name, "diff.json")
        res = run_tool("diff",
                       "--base", os.path.join(base_dir, "release-manifest.json"),
                       "--new", os.path.join(new_dir, "release-manifest.json"),
                       "--out-list", changed, "--out-json", diff_json)
        self.assertEqual(res.returncode, 0, res.stderr)
        summary = json.loads(res.stdout)
        self.assertEqual((summary["added"], summary["changed"], summary["removed"]), (1, 1, 0))
        self.assertEqual(summary["changedFileCount"], 2)
        with open(changed, "rb") as fh:
            self.assertEqual(fh.read().decode("utf-8"), "a.txt\nb.txt\n")
        with open(diff_json, "rb") as fh:
            full = json.loads(fh.read().decode("utf-8"))
        self.assertEqual(full["uploadList"], ["a.txt", "b.txt"])

    def test_diff_rejects_invalid_base(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        new_dir = os.path.join(tmp.name, "new")
        self._manifest(new_dir, {"a.txt": b"1"})
        bad = os.path.join(tmp.name, "bad.json")
        with open(bad, "wb") as fh:
            fh.write(b'{"schema": 99, "files": []}')
        res = run_tool("diff", "--base", bad, "--new", os.path.join(new_dir, "release-manifest.json"))
        self.assertEqual(res.returncode, 2)

    def test_validate_rejects_path_traversal_and_duplicates(self):
        sha = "0" * 64
        bad_path = {"schema": 1, "fileCount": 1, "totalBytes": 1,
                    "files": [{"path": "../evil", "size": 1, "sha256": sha, "mode": "0644"}]}
        with self.assertRaises(rm.ManifestError):
            rm.validate_manifest(bad_path)
        dup = {"schema": 1, "fileCount": 2, "totalBytes": 2,
               "files": [{"path": "a", "size": 1, "sha256": sha, "mode": "0644"},
                         {"path": "a", "size": 1, "sha256": sha, "mode": "0644"}]}
        with self.assertRaises(rm.ManifestError):
            rm.validate_manifest(dup)


def load_manifest_dict(root):
    with open(os.path.join(root, "release-manifest.json"), "rb") as fh:
        return json.loads(fh.read().decode("utf-8"))


if __name__ == "__main__":
    unittest.main()
