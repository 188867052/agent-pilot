#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AP-307：发布前后健康检查与性能指标对比（GitHub Actions / 本地发布流水线用）。

子命令：
  snapshot --base-url URL [--range 1h] --out before.json   采集 /api/health 与 /api/performance 汇总
  compare  --before before.json --after after.json [--out result.json]
      健康检查非 ok、或发布后失败率 / P95 相对基线回退超过阈值时退出码 44（中止流水线并提示回滚）。

阈值（可用参数覆盖）：
  --max-failure-rate-delta 0.05   失败率允许上升的绝对比例（5 个百分点）
  --max-p95-regression-ratio 1.0  发布后 P95 允许相对基线增长的倍数（1.0 表示最多翻倍）
  --p95-slack-ms 500              P95 额外容忍的绝对毫秒数
"""
import argparse
import datetime
import json
import os
import ssl
import sys
import urllib.request

REGRESSION_EXIT = 44


def fetch_json(url, token=None, timeout=20, ssl_unverified=True):
    headers = {"Accept": "application/json"}
    if token:
        headers["Authorization"] = "Bearer " + token
    req = urllib.request.Request(url, headers=headers)
    ctx = ssl._create_unverified_context() if ssl_unverified else ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return json.loads(resp.read().decode("utf-8"))


def take_snapshot(base_url, perf_range="1h", token=None, ssl_unverified=True):
    """采集健康与最近窗口性能汇总；性能接口不可用时保留 health 结果并标记 error（不抛异常）。"""
    base = base_url.rstrip("/")
    snapshot = {"capturedAtUtc": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    try:
        snapshot["health"] = fetch_json(base + "/api/health", ssl_unverified=ssl_unverified)
    except Exception as exc:  # noqa: BLE001
        snapshot["health"] = {"status": "unreachable", "error": str(exc)}
    try:
        if not token:
            raise RuntimeError("未提供性能接口令牌")
        perf = fetch_json(base + "/api/performance?range=" + perf_range, token=token, ssl_unverified=ssl_unverified)
        snapshot["performance"] = perf.get("summary")
    except Exception as exc:  # noqa: BLE001
        snapshot["performance"] = None
        snapshot["performanceError"] = str(exc)
    return snapshot


def extract_metrics(snapshot):
    health = snapshot.get("health") or {}
    perf = snapshot.get("performance") or {}
    total = int(perf.get("totalCalls") or 0)
    failed = int(perf.get("failedCalls") or 0)
    return {
        "healthOk": str(health.get("status", "")).lower() == "ok",
        "healthStatus": health.get("status"),
        "totalCalls": total,
        "failedCalls": failed,
        "failureRate": (failed / total) if total > 0 else 0.0,
        "p95Ms": int(perf.get("p95Ms") or 0),
        "hasPerformance": bool(perf),
    }


def evaluate(before_snapshot, after_snapshot, max_failure_rate_delta=0.05,
             max_p95_regression_ratio=1.0, p95_slack_ms=500):
    """对比发布前后指标，返回 {"ok": bool, "reasons": [...], "before": ..., "after": ...}。"""
    before = extract_metrics(before_snapshot)
    after = extract_metrics(after_snapshot)
    reasons = []
    if not after["healthOk"]:
        reasons.append("发布后健康检查未通过：status=%s" % after["healthStatus"])
    if after["hasPerformance"] and after["totalCalls"] > 0:
        if before["hasPerformance"] and before["totalCalls"] > 0:
            delta = after["failureRate"] - before["failureRate"]
            if delta > max_failure_rate_delta:
                reasons.append("失败率回退：%.4f → %.4f（+%.4f > %.4f）" % (
                    before["failureRate"], after["failureRate"], delta, max_failure_rate_delta))
            allowed_p95 = max(before["p95Ms"] * (1 + max_p95_regression_ratio), before["p95Ms"] + p95_slack_ms)
            if after["p95Ms"] > allowed_p95:
                reasons.append("P95 回退：%dms → %dms（阈值 %.1fms）" % (before["p95Ms"], after["p95Ms"], allowed_p95))
        else:
            # 没有基线性能数据（首次发布 / 未带令牌）：只校验健康与硬阈值。
            if after["failureRate"] > 0.5:
                reasons.append("发布后失败率过高：%.4f" % after["failureRate"])
    return {"ok": len(reasons) == 0, "reasons": reasons, "before": before, "after": after}


def main(argv=None):
    parser = argparse.ArgumentParser(description="AP-307 发布前后健康与性能对比")
    sub = parser.add_subparsers(dest="command", required=True)

    snap = sub.add_parser("snapshot")
    snap.add_argument("--base-url", required=True)
    snap.add_argument("--range", dest="perf_range", default="1h")
    snap.add_argument("--out", required=True)
    snap.add_argument("--token", default=os.environ.get("RELEASE_LOG_TOKEN", ""))

    cmp_ = sub.add_parser("compare")
    cmp_.add_argument("--before", required=True)
    cmp_.add_argument("--after", required=True)
    cmp_.add_argument("--out", default=None)
    cmp_.add_argument("--max-failure-rate-delta", type=float, default=0.05)
    cmp_.add_argument("--max-p95-regression-ratio", type=float, default=1.0)
    cmp_.add_argument("--p95-slack-ms", type=int, default=500)

    args = parser.parse_args(argv)
    if args.command == "snapshot":
        snapshot = take_snapshot(args.base_url, args.perf_range, token=args.token or None)
        with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(snapshot, fh, ensure_ascii=False, indent=2)
        metrics = extract_metrics(snapshot)
        print("SNAPSHOT health=%s performance=%s total=%d failed=%d p95=%dms" % (
            metrics["healthStatus"], metrics["hasPerformance"], metrics["totalCalls"],
            metrics["failedCalls"], metrics["p95Ms"]))
        return 0

    before = json.load(open(args.before, encoding="utf-8"))
    after = json.load(open(args.after, encoding="utf-8"))
    result = evaluate(before, after, args.max_failure_rate_delta,
                      args.max_p95_regression_ratio, args.p95_slack_ms)
    if args.out:
        with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(result, fh, ensure_ascii=False, indent=2)
    print("COMPARE ok=%s reasons=%s" % (result["ok"], "；".join(result["reasons"]) or "无"))
    if not result["ok"]:
        return REGRESSION_EXIT
    return 0


if __name__ == "__main__":
    sys.exit(main())
