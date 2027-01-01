import { beforeEach, describe, expect, it, vi } from "vitest";
import { getSystemVariable, loadSystemVariables, setSystemVariable } from "./system-variables";

describe("AP-176 系统变量表前端读写", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/system-variables/") && init?.method === "PUT") {
          const value = JSON.parse(String(init.body)).value;
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: url.split("/").pop(), value, updatedAtUtc: "2026-12-24T09:00:00Z" }),
          };
        }
        if (url.includes("/api/system-variables")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { key: "stats.refreshSeconds", value: "7", updatedAtUtc: "2026-12-24T09:00:00Z" },
              { key: "recent.maxItems", value: "5", updatedAtUtc: "2026-12-24T09:00:00Z" },
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("登录后从 /api/system-variables 拉取变量并写入本地缓存", async () => {
    await loadSystemVariables();
    expect(getSystemVariable("stats.refreshSeconds", "")).toBe("7");
    expect(getSystemVariable("recent.maxItems", "")).toBe("5");
    const cached = JSON.parse(window.localStorage.getItem("jl:system-variables") ?? "{}");
    expect(cached["stats.refreshSeconds"]).toBe("7");
  });

  it("AP-176 追评：加载时一次性清理旧实现遗留的本地变量存储", async () => {
    window.localStorage.setItem("jl:stats-refresh-ms", "8000");
    window.localStorage.setItem("jl:recent-issues-limit", "9");
    vi.resetModules();
    await import("./system-variables");
    expect(window.localStorage.getItem("jl:stats-refresh-ms")).toBeNull();
    expect(window.localStorage.getItem("jl:recent-issues-limit")).toBeNull();
  });

  it("修改变量时乐观更新本地快照并 PUT 到系统变量表对应 key", async () => {
    await loadSystemVariables();
    setSystemVariable("recent.maxItems", "9");
    expect(getSystemVariable("recent.maxItems", "")).toBe("9");
    const putCall = vi
      .mocked(fetch)
      .mock.calls.find(
        (call) =>
          String(call[0]).includes("/api/system-variables/recent.maxItems") &&
          (call[1] as RequestInit | undefined)?.method === "PUT",
      );
    expect(putCall).toBeDefined();
    expect(JSON.parse(String((putCall![1] as RequestInit).body))).toEqual({ value: "9" });
  });
});
