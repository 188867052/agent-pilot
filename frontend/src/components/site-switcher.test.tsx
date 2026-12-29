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

describe("SiteSwitcher AP-295", () => {
  beforeEach(() => {
    resetSsoSitesCache();
    stubSites(SSO_SITES_PAYLOAD);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("AP-295: 站点下拉只显示「文档」（Folio）一个链接，其它站点与当前站点都不显示", async () => {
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
    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /Folio 文档/ })).toHaveAttribute("href", "http://folio.example:8085");
    });
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain("个人文档与知识管理");
    // 当前站点自己与其它站点（QuantFold / Ledger / SSO）均不在下拉中。
    expect(screen.queryByRole("menuitem", { name: /Agent Pilot/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /QuantFold/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /Ledger/ })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: /统一身份认证/ })).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith("/api/auth/sso/sites", expect.anything());
  });

  it("AP-295: 文档站点地址完全跟随接口返回，接口不含 folio 时下拉为空", async () => {
    stubSites({
      ssoEnabled: true,
      sites: [{ clientId: "folio", label: "Folio 文档", description: "个人文档", url: "http://10.0.0.9:9005", mark: "FO" }]
    });
    resetSsoSitesCache();
    const { unmount } = render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    await waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /Folio 文档/ })).toHaveAttribute("href", "http://10.0.0.9:9005");
    });
    unmount();

    stubSites({
      ssoEnabled: true,
      sites: [
        { clientId: "quant", label: "QuantFold", description: "", url: "http://10.0.0.9:9001", mark: "QF" },
        { clientId: "workspace", label: "Workspace", description: "", url: "http://10.0.0.9:9002", mark: "WS" }
      ]
    });
    resetSsoSitesCache();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryAllByRole("menuitem")).toHaveLength(0));
  });

  it("接口失败时不渲染任何站点链接，也不缓存坏结果，下次展开会重试", async () => {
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
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.queryAllByRole("menuitem")).toHaveLength(0);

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

  it("hover 时自动展开站点下拉，移出后延迟收起（JIRA-56 / AP-100）", async () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    const root = document.querySelector(".site-switcher") as HTMLElement;
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    fireEvent.mouseEnter(root);
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Folio 文档/ })).toHaveAttribute("href", "http://folio.example:8085");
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
    await waitFor(() => expect(screen.getByRole("menuitem", { name: /Folio 文档/ })).toBeInTheDocument());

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
