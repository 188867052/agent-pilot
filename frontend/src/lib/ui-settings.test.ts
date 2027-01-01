import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_NAV_VISIBILITY, saveNavVisibility } from "./nav-visibility";
import { getStatusConfig, saveStatusConfig } from "./status-config";
import { loadColumnConfig, saveColumnConfig } from "./table-columns";
import {
  __resetUiSettingsForTests,
  loadUiSettings,
  persistUiSetting,
  readListFilterPrefs,
  saveListFilterPrefs,
} from "./ui-settings";

function stubServer(rows: Record<string, string>) {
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
      return { ok: true, status: 200, json: async () => rows };
    }),
  );
  return calls;
}

describe("AP-253 界面展示配置落库", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem("jl_token", "test-token");
    __resetUiSettingsForTests();
  });

  it("加载时用数据库配置覆盖本地首屏缓存并兼容旧版用户键", async () => {
    window.localStorage.setItem("jl:status-config", JSON.stringify({ labels: { Todo: "旧本机名" }, enabled: {} }));
    stubServer({
      "status-config": JSON.stringify({ labels: { Todo: "待处理" }, enabled: { Closed: false } }),
      "nav-visibility": JSON.stringify({ ...DEFAULT_NAV_VISIBILITY, "global:issues": false }),
      "list-filters": JSON.stringify({ AP: { search: "缓存" }, __global__: { types: "Bug" } }),
    });

    await loadUiSettings();

    expect(getStatusConfig().labels.Todo).toBe("待处理");
    expect(getStatusConfig().enabled.Closed).toBe(false);
    expect(readListFilterPrefs("AP")).toEqual({ search: "缓存" });
    expect(readListFilterPrefs("__global__")).toEqual({ types: "Bug" });
  });

  it("首次加载前页面挂载时的保存不会覆盖服务端配置，加载后修改才会 PUT", async () => {
    vi.useFakeTimers();
    let resolveFetch: (value: unknown) => void = () => undefined;
    const pending = new Promise((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        await pending;
        return {
          ok: true,
          status: 200,
          json: async () => ({ "status-config": JSON.stringify({ labels: { Todo: "服务端待办" }, enabled: {} }) }),
        };
      }),
    );

    const loading = loadUiSettings();
    // 加载尚未完成：挂载时的保存只写本地，不提交服务端（不会被默认值覆盖）。
    saveStatusConfig(getStatusConfig());
    expect(
      vi.mocked(fetch).mock.calls.filter((call) => (call[1] as RequestInit | undefined)?.method === "PUT"),
    ).toHaveLength(0);
    resolveFetch(undefined);
    await loading;
    expect(getStatusConfig().labels.Todo).toBe("服务端待办");
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);

    saveStatusConfig({ ...getStatusConfig(), labels: { ...getStatusConfig().labels, Todo: "待处理" } });
    const putCall = vi.mocked(fetch).mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "PUT");
    expect(putCall).toBeDefined();
    expect(String(putCall![0])).toContain("/api/ui-settings/status-config");
    expect(JSON.parse(String((putCall![1] as RequestInit).body)).value).toContain("待处理");
    vi.useRealTimers();
  });

  it("导航显隐与列配置保存时同步 PUT 到各自配置项", async () => {
    const calls = stubServer({});
    await loadUiSettings();

    saveNavVisibility({ ...DEFAULT_NAV_VISIBILITY, "global:dashboard": false });
    saveColumnConfig({ order: ["key", "title"], visible: ["title"] });

    const navPut = calls.find((call) => call.url.endsWith("/api/ui-settings/nav-visibility") && call.method === "PUT");
    expect(navPut).toBeDefined();
    expect(JSON.parse(navPut!.body!).value).toContain("global:dashboard");
    const colPut = calls.find((call) => call.url.endsWith("/api/ui-settings/table-columns") && call.method === "PUT");
    expect(colPut).toBeDefined();
    expect(loadColumnConfig()).toBeTruthy();
  });

  it("列表筛选偏好按桶合并后整份 PUT 到 list-filters", async () => {
    const calls = stubServer({});
    await loadUiSettings();

    saveListFilterPrefs("AP", { search: "登录" });
    saveListFilterPrefs("__global__", { types: "Bug" });

    const putCall = calls
      .filter((call) => call.url.endsWith("/api/ui-settings/list-filters") && call.method === "PUT")
      .pop();
    expect(putCall).toBeDefined();
    const sent = JSON.parse(JSON.parse(putCall!.body!).value);
    expect(sent.AP).toEqual({ search: "登录" });
    expect(sent.__global__).toEqual({ types: "Bug" });
  });

  it("配置值未变化时不重复提交", async () => {
    const serverValue = JSON.stringify({ labels: { Todo: "待处理" }, enabled: {} });
    const calls = stubServer({ "status-config": serverValue });
    await loadUiSettings();
    persistUiSetting("status-config", JSON.parse(window.localStorage.getItem("jl:status-config")!));
    expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
  });
});
