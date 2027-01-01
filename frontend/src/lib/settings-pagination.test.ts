import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SETTINGS_PAGINATION,
  getSettingsPagination,
  normalizeSettingsPagination,
  SETTINGS_PAGINATION_STORAGE_KEY,
  saveSettingsPageSize,
} from "./settings-pagination";
import { __resetUiSettingsForTests, loadUiSettings } from "./ui-settings";

describe("AP-354 设置页分页设置", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("jl_token", "test-token");
    __resetUiSettingsForTests();
  });

  it("不合法的值回退到默认值", () => {
    expect(normalizeSettingsPagination({ sqlPerformance: 999, agentManagement: "20", systemAlerts: null })).toEqual({
      sqlPerformance: 10,
      agentManagement: 20,
      systemAlerts: 20,
    });
    expect(normalizeSettingsPagination(undefined)).toEqual(DEFAULT_SETTINGS_PAGINATION);
  });

  it("保存时写本地缓存并 PUT 到数据库配置项 settings-pagination", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method ?? "GET", body: init?.body ? String(init.body) : undefined });
        if (init?.method === "PUT") {
          const key = url.split("/api/ui-settings/").pop();
          return { ok: true, status: 200, json: async () => ({ key, value: JSON.parse(String(init.body)).value }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      }),
    );
    await loadUiSettings();

    saveSettingsPageSize("sqlPerformance", 50);
    saveSettingsPageSize("systemAlerts", 10);

    expect(getSettingsPagination()).toEqual({ sqlPerformance: 50, agentManagement: 20, systemAlerts: 10 });
    expect(JSON.parse(window.localStorage.getItem(SETTINGS_PAGINATION_STORAGE_KEY)!)).toEqual({
      sqlPerformance: 50,
      agentManagement: 20,
      systemAlerts: 10,
    });
    const putCall = calls
      .filter((call) => call.url.endsWith("/api/ui-settings/settings-pagination") && call.method === "PUT")
      .pop();
    expect(putCall).toBeDefined();
    expect(JSON.parse(JSON.parse(putCall!.body!).value)).toEqual({
      sqlPerformance: 50,
      agentManagement: 20,
      systemAlerts: 10,
    });
  });

  it("登录后以数据库中的分页设置为准并通知页面刷新", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          "settings-pagination": JSON.stringify({ sqlPerformance: 20, agentManagement: 50, systemAlerts: 10 }),
        }),
      })),
    );
    const listener = vi.fn();
    window.addEventListener("jl:settings-pagination-change", listener);
    await loadUiSettings();
    window.removeEventListener("jl:settings-pagination-change", listener);

    expect(listener).toHaveBeenCalled();
    expect(getSettingsPagination()).toEqual({ sqlPerformance: 20, agentManagement: 50, systemAlerts: 10 });
    vi.unstubAllGlobals();
  });
});
