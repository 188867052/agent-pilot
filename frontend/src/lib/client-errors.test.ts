import { afterEach, describe, expect, it, vi } from "vitest";
import { flushClientErrors, reportClientError, resetClientErrorReporter } from "./client-errors";
import { subscribeApiErrors, notifyApiError } from "./error-notifications";

describe("AP-306 前端错误上报", () => {
  afterEach(() => {
    resetClientErrorReporter();
    vi.unstubAllGlobals();
  });

  it("相同错误去重后批量 POST 到 /api/client-errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    reportClientError({ source: "window.error", message: "boom", route: "/issues", stack: "s" });
    reportClientError({ source: "window.error", message: "boom", route: "/issues", stack: "s" });
    reportClientError({ source: "api", message: "500 /issues", correlationId: "cid-1", statusCode: 500 });

    const ok = await flushClientErrors();
    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/client-errors");
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.errors).toHaveLength(2);
    expect(body.errors[0]).toMatchObject({ source: "window.error", message: "boom", route: "/issues" });
    expect(body.errors[1]).toMatchObject({ source: "api", correlationId: "cid-1", statusCode: 500 });
  });

  it("服务端不可用时返回 false 且不抛出", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    reportClientError({ source: "unhandledrejection", message: "rejected" });
    await expect(flushClientErrors()).resolves.toBe(false);
  });

  it("接口错误通知总线可订阅与退订", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeApiErrors(listener);
    notifyApiError({ message: "失败", status: 500, correlationId: "c1" });
    expect(listener).toHaveBeenCalledWith({ message: "失败", status: 500, correlationId: "c1" });
    unsubscribe();
    notifyApiError({ message: "失败2", status: 500 });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
