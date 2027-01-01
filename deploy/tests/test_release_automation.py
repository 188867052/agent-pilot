# -*- coding: utf-8 -*-
"""AP-307：部署流水线自动化本地测试（Release 日志自动登记 + 发布前后指标对比）。"""
import http.server
import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path

DEPLOY = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(DEPLOY))

import register_release_log as rrl  # noqa: E402
import verify_release as vr  # noqa: E402


class RegisterPayloadTests(unittest.TestCase):
    def test_build_payload_normalizes_and_maps_fields(self):
        payload = rrl.build_payload("Agent Pilot", " 20261229T090000Z ", 512000,
                                    "2026-12-29T09:00:00Z", "2026-12-29T09:01:05+00:00",
                                    environment=" 生产环境 ", unavailable_ms=2300, ticket_key="ap-307")
        self.assertEqual(payload["projectName"], "Agent Pilot")
        self.assertEqual(payload["releaseId"], "20261229T090000Z")
        self.assertEqual(payload["packageSizeBytes"], 512000)
        self.assertEqual(payload["startedAtUtc"], "2026-12-29T09:00:00Z")
        self.assertEqual(payload["finishedAtUtc"], "2026-12-29T09:01:05Z")
        self.assertEqual(payload["environment"], "生产环境")
        self.assertEqual(payload["unavailableMs"], 2300)
        self.assertEqual(payload["releaseTicketKey"], "AP-307")

    def test_build_payload_optional_fields_omitted(self):
        payload = rrl.build_payload("Agent Pilot", None, 0, "2026-12-29T09:00:00Z", "2026-12-29T09:00:01Z")
        self.assertNotIn("environment", payload)
        self.assertNotIn("unavailableMs", payload)
        self.assertNotIn("releaseTicketKey", payload)
        self.assertIsNone(payload["releaseId"])

    def test_build_payload_rejects_invalid(self):
        with self.assertRaises(ValueError):
            rrl.build_payload("  ", "R", 1, "2026-12-29T09:00:00Z", "2026-12-29T09:00:01Z")
        with self.assertRaises(ValueError):
            rrl.build_payload("Agent Pilot", "R", -1, "2026-12-29T09:00:00Z", "2026-12-29T09:00:01Z")
        with self.assertRaises(ValueError):
            rrl.build_payload("Agent Pilot", "R", 1, "2026-12-29T09:01:00Z", "2026-12-29T09:00:00Z")
        with self.assertRaises(ValueError):
            rrl.build_payload("Agent Pilot", "R", 1, "2026-12-29T09:00:00Z", "2026-12-29T09:00:01Z", environment="环" * 65)


class _StubHandler(http.server.BaseHTTPRequestHandler):
    received = []

    def log_message(self, *args):  # noqa: D401 - 静默测试服务日志
        return

    def _send(self, code, body):
        raw = json.dumps(body).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):  # noqa: N802
        if self.path == "/api/health":
            self._send(200, {"status": "ok"})
        elif self.path.startswith("/api/performance"):
            if self.headers.get("Authorization") != "Bearer tkn":
                self._send(401, {"error": "unauthorized"})
                return
            self._send(200, {"summary": {"totalCalls": 1000, "failedCalls": 5, "p95Ms": 120}})
        else:
            self._send(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        _StubHandler.received.append((self.path, self.headers.get("Authorization"), body))
        self._send(200, {"id": 999, **body})


class HttpIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _StubHandler)
        cls.base = "http://127.0.0.1:%d" % cls.server.server_address[1]
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def test_post_release_log_posts_json_with_bearer(self):
        _StubHandler.received.clear()
        payload = rrl.build_payload("Agent Pilot", "20261229T090000Z", 1234,
                                    "2026-12-29T09:00:00Z", "2026-12-29T09:01:00Z",
                                    environment="生产环境", unavailable_ms=2000)
        created = rrl.post_release_log(self.base, "tkn", payload)
        self.assertEqual(created["id"], 999)
        path, auth, body = _StubHandler.received[-1]
        self.assertEqual(path, "/api/release-logs")
        self.assertEqual(auth, "Bearer tkn")
        self.assertEqual(body["environment"], "生产环境")
        self.assertEqual(body["packageSizeBytes"], 1234)

    def test_snapshot_and_compare_roundtrip(self):
        snap = vr.take_snapshot(self.base, "1h", token="tkn")
        self.assertEqual(snap["health"]["status"], "ok")
        self.assertEqual(snap["performance"]["p95Ms"], 120)
        self.assertTrue(vr.evaluate(snap, snap)["ok"])

    def test_cli_compare_exit_codes(self):
        before = {"health": {"status": "ok"}, "performance": {"totalCalls": 1000, "failedCalls": 5, "p95Ms": 100}}
        bad_health = {"health": {"status": "degraded"}, "performance": {"totalCalls": 1000, "failedCalls": 5, "p95Ms": 100}}
        bad_p95 = {"health": {"status": "ok"}, "performance": {"totalCalls": 1000, "failedCalls": 5, "p95Ms": 900}}
        with tempfile.TemporaryDirectory() as tmp:
            b = Path(tmp) / "before.json"
            a = Path(tmp) / "after.json"
            b.write_text(json.dumps(before), encoding="utf-8")
            a.write_text(json.dumps(bad_health), encoding="utf-8")
            script = str(DEPLOY / "verify_release.py")
            rc = subprocess.run([sys.executable, script, "compare", "--before", str(b), "--after", str(a)], capture_output=True).returncode
            self.assertEqual(rc, vr.REGRESSION_EXIT)
            a.write_text(json.dumps(bad_p95), encoding="utf-8")
            rc = subprocess.run([sys.executable, script, "compare", "--before", str(b), "--after", str(a)], capture_output=True).returncode
            self.assertEqual(rc, vr.REGRESSION_EXIT)
            a.write_text(json.dumps(before), encoding="utf-8")
            rc = subprocess.run([sys.executable, script, "compare", "--before", str(b), "--after", str(a)], capture_output=True).returncode
            self.assertEqual(rc, 0)


class WorkflowAndScriptTests(unittest.TestCase):
    def test_github_actions_workflows_removed(self):
        # AP-373：管理员决定简化流程、不再使用 GitHub Actions，工作流文件应已移除。
        workflows = DEPLOY.parent / ".github" / "workflows"
        self.assertFalse((workflows / "ci.yml").exists())
        self.assertFalse((workflows / "deploy.yml").exists())

    def test_local_check_script_covers_ci_steps(self):
        # AP-373：原 CI 校验能力收敛到本地一键脚本（once 守卫 + 后端测试 + 前端 typecheck/test/build）。
        script = (DEPLOY.parent / "scripts" / "local-check.sh").read_text(encoding="utf-8")
        for needle in ("check_migrations_once.py", "dotnet test backend/tests/api.tests/api.tests.csproj",
                       "npm --prefix frontend run typecheck", "npm --prefix frontend test",
                       "npm --prefix frontend run build"):
            self.assertIn(needle, script)

    def test_install_server_maintains_previous_and_rolls_back(self):
        sh = (DEPLOY / "install-server.sh").read_text(encoding="utf-8")
        self.assertIn("/opt/agent-pilot/previous", sh)
        self.assertIn("ROLLBACK_OK previous=", sh)
        self.assertIn("ROLLBACK_FAILED", sh)
        self.assertIn("exit 43", sh)

    def test_deploy_script_auto_registers_and_handles_rollback(self):
        sh = (DEPLOY / "deploy.sh").read_text(encoding="utf-8")
        for needle in ("register_release_log.py", "DEPLOY_ENV", "RELEASE_LOG_TOKEN", "release-summary-", "install_rc\" -eq 43"):
            self.assertIn(needle, sh)


if __name__ == "__main__":
    unittest.main(verbosity=2)
