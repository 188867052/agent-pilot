#!/usr/bin/env python3
"""Unit tests for scripts/check_migrations_once.py (AP-355)."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(os.path.dirname(HERE), "check_migrations_once.py")


def load_module():
    spec = importlib.util.spec_from_file_location("check_migrations_once", TOOL)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


mod = load_module()


class CheckSqlTests(unittest.TestCase):
    def test_alter_table_add_is_rejected(self):
        sql = "IF COL_LENGTH(N'[issues].[Comments]', N'IsPinned') IS NULL\n    ALTER TABLE [issues].[Comments] ADD [IsPinned] BIT NOT NULL DEFAULT (0);"
        v = mod.check_sql(sql, "x.sql")
        self.assertEqual(len(v), 1)
        self.assertIn("ALTER TABLE", v[0].rule)

    def test_create_index_is_rejected(self):
        for sql in (
            "CREATE INDEX [IX_A] ON [issues].[Comments] ([IssueId]);",
            "Create Unique Index [IX_B] ON [t] ([a]);",
            "CREATE NONCLUSTERED INDEX [IX_C] ON [t] ([a]);",
        ):
            with self.subTest(sql=sql):
                self.assertTrue(mod.check_sql(sql, "x.sql"))

    def test_alter_index_is_rejected(self):
        self.assertTrue(mod.check_sql("ALTER INDEX [IX_A] ON [t] REBUILD;", "x.sql"))

    def test_safe_once_sql_passes(self):
        for sql in (
            "UPDATE [issues].[IssueLinks] SET [LinkType] = N'Dependency' WHERE [IssueId] = 1;",
            "DELETE FROM [dbo].[X] WHERE [Id] = 1;",
            "IF COL_LENGTH(N'[a].[t]', N'c') IS NULL\n    -- 注释里提到 ALTER TABLE ADD 与 CREATE INDEX 不算\n    PRINT 'ALTER TABLE t ADD c';",
            "CREATE OR ALTER VIEW [dbo].[vwX] AS SELECT 1 AS [A];",
            "DROP TABLE [dbo].[Old];",
        ):
            with self.subTest(sql=sql):
                self.assertEqual(mod.check_sql(sql, "x.sql"), [])

    def test_comments_and_strings_not_flagged(self):
        sql = "-- ALTER TABLE [t] ADD [c] INT;\n/* CREATE INDEX IX ON t(a); */\nSELECT 'ALTER TABLE t ADD c';"
        self.assertEqual(mod.check_sql(sql, "x.sql"), [])

    def test_alter_table_drop_column_not_flagged(self):
        sql = "ALTER TABLE [issues].[Issues] DROP COLUMN [Legacy];"
        self.assertEqual(mod.check_sql(sql, "x.sql"), [])


class CheckFileTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, name, text):
        path = os.path.join(self.dir, name)
        with open(path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
        return path

    def test_allowlist_matches_exact_sha(self):
        text = "-- legacy\nALTER TABLE [t] ADD [c] INT;\n"
        path = self.write("Legacy_once.sql", text)
        import hashlib
        sha = hashlib.sha256(text.encode("utf-8")).hexdigest()
        allow = {"Legacy_once.sql": sha}
        self.assertEqual(mod.check_file(path, "once/Legacy_once.sql", allow), [])
        # allowlist 的 key 是文件名：换一个 key 就不再豁免
        self.assertTrue(mod.check_file(path, "once/Legacy_once.sql", {"Other.sql": sha}))

    def test_allowlist_sha_change_is_flagged(self):
        path = self.write("Legacy_once.sql", "ALTER TABLE [t] ADD [c] INT;\n-- edited\n")
        allow = {"Legacy_once.sql": "0" * 64}
        v = mod.check_file(path, "once/Legacy_once.sql", allow)
        self.assertEqual(len(v), 1)
        self.assertIn("豁免基线", v[0].rule)

    def test_clean_file_passes(self):
        path = self.write("FixData_once.sql", "UPDATE [a].[b] SET [x] = 1;\n")
        self.assertEqual(mod.check_file(path, "once/FixData_once.sql", {}), [])


class CliTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = self.tmp.name
        self.allow = os.path.join(self.dir, "allow.json")
        with open(self.allow, "w", encoding="utf-8") as fh:
            json.dump({"allow": {}}, fh)

    def tearDown(self):
        self.tmp.cleanup()

    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, TOOL, "--root", self.dir, "--allowlist", self.allow, *args],
            capture_output=True, text=True,
        )

    def test_directory_mode_fails_on_violation(self):
        with open(os.path.join(self.dir, "Bad_once.sql"), "w", encoding="utf-8") as fh:
            fh.write("CREATE INDEX [IX_Bad] ON [t] ([a]);")
        res = self.run_cli()
        self.assertEqual(res.returncode, 1)
        self.assertIn("once-guard", res.stdout + res.stderr)

    def test_directory_mode_passes_when_clean(self):
        with open(os.path.join(self.dir, "Ok_once.sql"), "w", encoding="utf-8") as fh:
            fh.write("UPDATE [t] SET [a] = 1 WHERE [id] = 1;")
        res = self.run_cli()
        self.assertEqual(res.returncode, 0, res.stderr)

    def test_file_mode_only_checks_given_files(self):
        with open(os.path.join(self.dir, "Bad_once.sql"), "w", encoding="utf-8") as fh:
            fh.write("CREATE INDEX [IX_Bad] ON [t] ([a]);")
        ok = os.path.join(self.dir, "Ok_once.sql")
        with open(ok, "w", encoding="utf-8") as fh:
            fh.write("UPDATE [t] SET [a] = 1;")
        res = self.run_cli(ok)
        self.assertEqual(res.returncode, 0, res.stderr)


if __name__ == "__main__":
    unittest.main()
