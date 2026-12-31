#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AP-307：发布完成后自动登记 Release 日志（POST /api/release-logs）。

认证方式（任选其一，密钥只从环境变量读取，不落仓库）：
  - RELEASE_LOG_TOKEN：已签发的 Agent Pilot 访问令牌（Bearer）；
  - RELEASE_LOG_EMAIL + RELEASE_LOG_PASSWORD：经 SSO 登录换取令牌（默认 clientId=agentpilot）。

用法：
  register_release_log.py --base-url https://117.62.207.234:8482 --project "Agent Pilot" \
    --release-id 20261229T090000Z --package-size 123456 --started-at 2026-12-29T09:00:00Z \
    --finished-at 2026-12-29T09:01:00Z --environment 生产环境 [--unavailable-ms 2300] [--ticket-key AP-307]
"""
import argparse
import datetime as dt
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_SSO_URL = "https://117.62.207.234:8483"
DEFAULT_SSO_CLIENT = "agentpilot"
DEFAULT_SSO_REDIRECT = "https://117.62.207.234:8482/api/auth/sso/callback"


def parse_utc(text):
    """解析 ISO 8601 时间；无时区标识按 UTC 处理，统一格式化为 Z 结尾。"""
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    value = dt.datetime.fromisoformat(text)
    if value.tzinfo is None:
        value = value.replace(tzinfo=dt.timezone.utc)
    value = value.astimezone(dt.timezone.utc)
    return value.strftime("%Y-%m-%dT%H:%M:%SZ")


def build_payload(project, release_id, package_size, started_at, finished_at,
                  environment=None, unavailable_ms=None, ticket_key=None):
    """构造 POST /api/release-logs 的请求体（camelCase 字段，对齐 CreateReleaseLogRequest）。"""
    project = (project or "").strip()
    if not project:
        raise ValueError("project 不能为空")
    if len(project) > 120:
        raise ValueError("project 超过 120 字符")
    if package_size < 0:
        raise ValueError("package size 不能为负数")
    started = parse_utc(started_at)
    finished = parse_utc(finished_at)
    if finished < started:
        raise ValueError("finished-at 不能早于 started-at")
    payload = {
        "projectName": project,
        "releaseId": (release_id or "").strip() or None,
        "packageSizeBytes": int(package_size),
        "startedAtUtc": started,
        "finishedAtUtc": finished,
    }
    if unavailable_ms is not None:
        if unavailable_ms < 0:
            raise ValueError("unavailable-ms 不能为负数")
        payload["unavailableMs"] = int(unavailable_ms)
    env = (environment or "").strip()
    if env:
        if len(env) > 64:
            raise ValueError("environment 超过 64 字符")
        payload["environment"] = env
    key = (ticket_key or "").strip().upper()
    if key:
        if len(key) > 64:
            raise ValueError("ticket-key 超过 64 字符")
        payload["releaseTicketKey"] = key
    return payload


def _opener(ssl_unverified=False):
    ctx = ssl._create_unverified_context() if ssl_unverified else ssl.create_default_context()
    return urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def sso_login_token(sso_url, email, password, client_id, redirect_uri, timeout=20, ssl_unverified=True):
    """用 SSO 账号密码换取 Agent Pilot access token（复用统一身份认证流程）。"""
    ctx = ssl._create_unverified_context() if ssl_unverified else ssl.create_default_context()
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ctx))
    body = {"email": email, "password": password, "clientId": client_id,
            "redirectUri": redirect_uri, "state": "deploy", "next": "/"}
    req = urllib.request.Request(sso_url.rstrip("/") + "/api/auth/login",
                                 data=json.dumps(body).encode("utf-8"),
                                 headers={"Content-Type": "application/json"}, method="POST")
    redirect_url = json.loads(opener.open(req, timeout=timeout).read().decode("utf-8"))["redirectUrl"]
    no_redirect = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(context=ctx))
    try:
        no_redirect.open(urllib.request.Request(redirect_url), timeout=timeout)
        raise RuntimeError("SSO callback 未返回重定向")
    except urllib.error.HTTPError as exc:
        location = exc.headers.get("Location") or ""
    fragment = urllib.parse.parse_qs(urllib.parse.urlparse(location).fragment)
    token = (fragment.get("accessToken") or fragment.get("access_token") or [None])[0]
    if not token:
        raise RuntimeError("SSO 回调未携带 access token")
    return token


def resolve_token(env=None, ssl_unverified=True):
    env = os.environ if env is None else env
    token = (env.get("RELEASE_LOG_TOKEN") or "").strip()
    if token:
        return token
    email = (env.get("RELEASE_LOG_EMAIL") or "").strip()
    password = env.get("RELEASE_LOG_PASSWORD") or ""
    if email and password:
        return sso_login_token(
            env.get("RELEASE_LOG_SSO_URL", DEFAULT_SSO_URL), email, password,
            env.get("RELEASE_LOG_SSO_CLIENT", DEFAULT_SSO_CLIENT),
            env.get("RELEASE_LOG_SSO_REDIRECT_URI", DEFAULT_SSO_REDIRECT),
            ssl_unverified=ssl_unverified)
    raise RuntimeError("缺少认证信息：请设置 RELEASE_LOG_TOKEN，或 RELEASE_LOG_EMAIL + RELEASE_LOG_PASSWORD")


def post_release_log(base_url, token, payload, timeout=30, ssl_unverified=True):
    req = urllib.request.Request(
        base_url.rstrip("/") + "/api/release-logs",
        data=json.dumps(payload, ensure_ascii=True).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
        method="POST")
    with _opener(ssl_unverified).open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def put_release_log_ticket(base_url, token, log_id, ticket_key, timeout=30, ssl_unverified=True):
    """AP-319：回填已登记 Release 日志的 Release 工单编号（PUT /api/release-logs/{id}/ticket）。"""
    payload = {"releaseTicketKey": (ticket_key or "").strip().upper() or None}
    req = urllib.request.Request(
        base_url.rstrip("/") + "/api/release-logs/%d/ticket" % int(log_id),
        data=json.dumps(payload, ensure_ascii=True).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": "Bearer " + token},
        method="PUT")
    with _opener(ssl_unverified).open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main(argv=None):
    parser = argparse.ArgumentParser(description="AP-307 发布后自动登记 Release 日志；AP-319 支持回填 Release 工单")
    parser.add_argument("--base-url", default=os.environ.get("RELEASE_LOG_BASE_URL", "https://117.62.207.234:8482"))
    parser.add_argument("--project", default=os.environ.get("RELEASE_LOG_PROJECT", "Agent Pilot"))
    parser.add_argument("--release-id", default=None)
    parser.add_argument("--package-size", type=int, default=None)
    parser.add_argument("--started-at", default=None)
    parser.add_argument("--finished-at", default=None)
    parser.add_argument("--environment", default=os.environ.get("DEPLOY_ENV", "生产环境"))
    parser.add_argument("--unavailable-ms", type=int, default=None)
    parser.add_argument("--ticket-key", default=os.environ.get("RELEASE_TICKET_KEY", ""))
    parser.add_argument("--update-log-id", type=int, default=None,
                        help="AP-319：回填指定 Release 日志 id 的 Release 工单编号（与 --ticket-key 配合）")
    parser.add_argument("--insecure", action="store_true", help="跳过 TLS 证书校验（内网自签证书时使用）")
    args = parser.parse_args(argv)

    try:
        token = resolve_token(ssl_unverified=True)
        if args.update_log_id is not None:
            updated = put_release_log_ticket(args.base_url, token, args.update_log_id,
                                             args.ticket_key, ssl_unverified=True)
            print("RELEASE_LOG_ID=%s" % updated.get("id"))
            print("RELEASE_TICKET_KEY=%s" % updated.get("releaseTicketKey"))
            return 0
        if not all((args.release_id, args.package_size is not None, args.started_at, args.finished_at)):
            parser.error("登记新日志需要 --release-id、--package-size、--started-at、--finished-at")
        payload = build_payload(args.project, args.release_id, args.package_size,
                                args.started_at, args.finished_at, args.environment,
                                args.unavailable_ms, args.ticket_key)
        created = post_release_log(args.base_url, token, payload, ssl_unverified=True)
    except Exception as exc:  # noqa: BLE001 - CLI 统一输出可读错误并以非零退出
        print("register_release_log failed: %s" % exc, file=sys.stderr)
        return 1
    print("RELEASE_LOG_ID=%s" % created.get("id"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
