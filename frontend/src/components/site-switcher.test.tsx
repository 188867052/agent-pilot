import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SITE_SWITCHER_CLOSE_DELAY_MS, SiteSwitcher } from "./site-switcher";
import { resetSsoSitesCache } from "../lib/sites";
import { DEFAULT_NAV_VISIBILITY, saveNavVisibility } from "../lib/nav-visibility";

/** SSO 站点清单接口的假返回：字段形态与 /api/auth/sso/sites 一致。 */
function stubSites(body: unknown) {
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => body
  }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const SSO_SITES_PAYLOAD = {
  ssoEnabled: true,
  sites: [
    { clientId: "agentpilot", label: "Agent Pilot", description: "来自 SSO 的项目管理说明", url: "http://ap.example:8482", mark: "AP" },
    { clientId: "quant", label: "QuantFold", description: "量化数据工作台", url: "http://quant.example:8080", mark: "QF" },
    { clientId: "ledger", label: "Ledger 收支账簿", description: "收支对账与账目管理", url: "http://ledger.example:8081", mark: "LG" },
    { clientId: "folio", label: "Folio 文档", description: "个人文档与知识管理", url: "http://folio.example:8085", mark: "FO" },
    { clientId: "sso", label: "统一身份认证", description: "SSO 登录与管理", url: "http://sso.example:8083", mark: "SSO" }
  ]
};

describe("SiteSwitcher", () => {
  beforeEach(() => {
    resetSsoSitesCache();
    stubSites(SSO_SITES_PAYLOAD);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("AP-217: 站点入口来自 SSO 接口，不再使用代码写死的地址", async () => {
    const fetchMock = stubSites(SSO_SITES_PAYLOAD);
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByText("Agent Pilot")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));

    expect(screen.getByRole("menu")).toBeInTheDocument();
    const current = screen.getByRole("menuitem", { name: /Agent Pilot/ });
    expect(current).toHaveAttribute("href", "/");
    expect(current.textContent).toContain("当前");

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /QuantFold/ })).toHaveAttribute("href", "http://quant.example:8080");
    });
    // AP-226：当前项的名称/说明与其它站点一样来自 SSO，而不是前端写死。
    expect(screen.getByRole("menuitem", { name: /Agent Pilot/ }).textContent).toContain("来自 SSO 的项目管理说明");
    // SSO 返回的当前站条目不能在列表里再重复渲染一次。
    expect(screen.getAllByRole("menuitem", { name: /Agent Pilot/ })).toHaveLength(1);
    expect(screen.getByRole("menuitem", { name: /Ledger 收支账簿/ })).toHaveAttribute("href", "http://ledger.example:8081");
    expect(screen.getByRole("menuitem", { name: /Folio 文档/ }).textContent).toContain("个人文档与知识管理");
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/sso/sites", expect.anything());
  });

  it("AP-217: 地址完全跟随接口返回，代码里没有任何系统地址", async () => {
    stubSites({
      ssoEnabled: true,
      sites: [
        { clientId: "quant", label: "QuantFold", description: "", url: "http://10.0.0.9:9001", mark: "QF" },
        { clientId: "ledger", label: "Ledger 收支账簿", description: "", url: "http://10.0.0.9:9002", mark: "LG" }
      ]
    });
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /QuantFold/ })).toHaveAttribute("href", "http://10.0.0.9:9001");
    });
    expect(screen.getByRole("menuitem", { name: /Ledger 收支账簿/ })).toHaveAttribute("href", "http://10.0.0.9:9002");
    // 未登记在本机兜底清单里的条目不会因为接口缺失而被伪造出来。
    expect(screen.queryByRole("menuitem", { name: /统一身份认证/ })).not.toBeInTheDocument();
  });

  it("AP-217: Workspace 是本机服务，SSO 清单缺失时由本站补齐", async () => {
    stubSites({ ssoEnabled: true, sites: [{ clientId: "folio", label: "Folio", url: "http://folio.example:8085", mark: "FO" }] });
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /Workspace/ })).toHaveAttribute("href", "http://localhost:8000");
    });
  });

  it("AP-217: Workspace 一旦登记进 SSO，就以 SSO 返回的地址为准", async () => {
    stubSites({
      ssoEnabled: true,
      sites: [{ clientId: "workspace", label: "Workspace", description: "定时任务管理", url: "http://192.168.1.7:8000", mark: "WS" }]
    });
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));

    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /Workspace/ })).toHaveAttribute("href", "http://192.168.1.7:8000");
    });
    expect(screen.getAllByRole("menuitem", { name: /Workspace/ })).toHaveLength(1);
  });

  it("AP-217: 接口失败时不渲染外链，也不缓存坏结果，下次展开会重试", async () => {
    const fetchMock = vi.fn(async () => { throw new Error("Connection refused"); });
    vi.stubGlobal("fetch", fetchMock);
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    // 只剩当前站点与本机 Workspace，不会留下任何错误的旧地址。
    expect(screen.getByRole("menuitem", { name: /Agent Pilot/ })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Workspace/ })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /Quant/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("接口成功结果复用缓存，重复展开不重复请求", async () => {
    const fetchMock = stubSites(SSO_SITES_PAYLOAD);
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /Folio 文档/ })).toBeInTheDocument());

    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /Folio 文档/ })).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("hover 时自动展开站点下拉，移出后延迟收起（JIRA-56 / AP-100）", () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    const root = document.querySelector(".site-switcher") as HTMLElement;
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    fireEvent.mouseEnter(root);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Agent Pilot/ })).toHaveAttribute("href", "/");
    fireEvent.mouseLeave(root);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseEnter(root);
    act(() => vi.advanceTimersByTime(SITE_SWITCHER_CLOSE_DELAY_MS + 50));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseLeave(root);
    act(() => vi.advanceTimersByTime(SITE_SWITCHER_CLOSE_DELAY_MS + 50));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes the menu on Escape", async () => {
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("AP-237: 系统设置关闭「其他站点快捷链接」后隐藏切换按钮与下拉，仅保留品牌入口", () => {
    saveNavVisibility({ ...DEFAULT_NAV_VISIBILITY, "global:sites": false });
    try {
      render(
        <MemoryRouter>
          <SiteSwitcher />
        </MemoryRouter>
      );
      expect(screen.getByRole("link", { name: /Agent Pilot/ })).toHaveAttribute("href", "/");
      expect(screen.queryByRole("button", { name: "切换站点" })).not.toBeInTheDocument();
      const root = document.querySelector(".site-switcher") as HTMLElement;
      fireEvent.mouseEnter(root);
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    } finally {
      saveNavVisibility({ ...DEFAULT_NAV_VISIBILITY });
    }
  });
});
