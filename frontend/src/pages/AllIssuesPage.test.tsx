import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import AllIssuesPage from "./AllIssuesPage";

const issue = (key: string, title: string, overrides: Record<string, unknown> = {}) => ({
  id: Number(key.split("-")[1]),
  key,
  title,
  type: "Task",
  priority: "Medium",
  columnId: 1,
  columnName: "To Do",
  columnCategory: "Todo",
  sprintId: null,
  assignee: null,
  storyPoints: null,
  commentCount: 0,
  attachmentCount: 0,
  updatedAtUtc: "2026-12-23T00:00:00Z",
  createdAtUtc: "2026-12-23T00:00:00Z",
  dueDate: null,
  rank: 0,
  autoExecute: true,
  ...overrides,
});

function renderPage(initialEntries: string[] = ["/issues"]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider
          value={{
            isAuthenticated: true,
            accountEmail: "agent@sso.com",
            user: null,
            signIn: vi.fn(),
            signOut: vi.fn(),
          }}
        >
          <MemoryRouter initialEntries={initialEntries}>
            <AllIssuesPage />
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    ),
  };
}

describe("AllIssuesPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { key: "AP", name: "Agent Pilot" },
              { key: "QUANT", name: "Quant Hub" },
            ],
          };
        }
        if (url.includes("/projects/AP/issues")) {
          return { ok: true, status: 200, json: async () => [issue("AP-1", "Agent Pilot 问题")] };
        }
        if (url.includes("/projects/QUANT/issues")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              issue("QUANT-2", "量化问题", {
                columnName: "Pending Verification",
                columnCategory: "PendingReview",
                priority: "High",
                type: "Bug",
              }),
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("汇总展示多个项目的 issue 并支持按项目多选筛选", async () => {
    const { container } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    expect(screen.getByText("量化问题")).toBeInTheDocument();
    expect(screen.getByText("共 2 条")).toBeInTheDocument();

    const projectFilter = container.querySelectorAll(".multi-select")[0];
    fireEvent.click(projectFilter.querySelector("summary")!);
    fireEvent.click(screen.getByLabelText("QUANT"));
    await waitFor(() => expect(screen.getByText("共 1 条")).toBeInTheDocument());
    expect(screen.queryByText("Agent Pilot 问题")).toBeNull();
    expect(screen.getByText("量化问题")).toBeInTheDocument();
  });

  it("AP-329: 全局列表展示自动 Merge 与 Hotfix 列", async () => {
    const { container } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "自动 Merge" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Hotfix" })).toBeInTheDocument();
    const apRow = [...container.querySelectorAll("tbody tr")].find((row) =>
      row.textContent?.includes("Agent Pilot 问题"),
    )!;
    expect(apRow.querySelector(".boolean-chip.yes")).toHaveTextContent("是");
    expect(apRow.querySelector(".boolean-chip.hotfix")).toBeNull();
  });

  it("AP-77: 点击表头按项目/标题排序并可切换升降序", async () => {
    const { container } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();

    const rows = () =>
      [...container.querySelectorAll(".all-issues-table tbody tr")].map(
        (row) => row.querySelector(".issue-key")?.textContent,
      );
    expect(rows()).toEqual(["AP-1", "QUANT-2"]);

    fireEvent.click(screen.getByRole("button", { name: "按项目排序" }));
    expect(rows()).toEqual(["AP-1", "QUANT-2"]);

    fireEvent.click(screen.getByRole("button", { name: "按项目排序" }));
    expect(rows()).toEqual(["QUANT-2", "AP-1"]);

    // zh-CN 排序下中文排在拉丁字母前；再点一次切为降序。
    fireEvent.click(screen.getByRole("button", { name: "按标题排序" }));
    expect(rows()).toEqual(["QUANT-2", "AP-1"]);
    fireEvent.click(screen.getByRole("button", { name: "按标题排序" }));
    expect(rows()).toEqual(["AP-1", "QUANT-2"]);
  });

  it("AP-163: 状态筛选选项与状态徽章展示为中文", async () => {
    const { container } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();

    const statusFilter = [...container.querySelectorAll(".multi-select")].find((node) =>
      node.querySelector("summary")?.textContent?.includes("全部状态"),
    )!;
    expect(statusFilter.querySelector("summary")?.textContent).toContain("全部状态");
    fireEvent.click(statusFilter.querySelector("summary")!);
    const menuText = statusFilter.querySelector(".multi-select-menu")?.textContent ?? "";
    expect(menuText).toContain("待办");
    expect(menuText).toContain("待验收");
    expect(menuText).not.toContain("To Do");
    expect(menuText).not.toContain("Done");

    const chips = [...container.querySelectorAll(".status-chip")].map((node) => node.textContent);
    expect(chips).toContain("待办");
    expect(chips).toContain("待验收");
  });

  it("AP-141: 状态筛选与徽章使用设置里配置的显示文字", async () => {
    window.localStorage.setItem(
      "jl:status-config",
      JSON.stringify({
        labels: { Draft: "Draft", Todo: "待处理", InProgress: "进行中", PendingReview: "已归档", Closed: "已关闭" },
        enabled: { Draft: true, Todo: true, InProgress: true, PendingReview: true, Closed: true },
      }),
    );
    const { container } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();

    const statusFilter = [...container.querySelectorAll(".multi-select")].find((node) =>
      node.querySelector("summary")?.textContent?.includes("全部状态"),
    )!;
    fireEvent.click(statusFilter.querySelector("summary")!);
    const menuText = statusFilter.querySelector(".multi-select-menu")?.textContent ?? "";
    expect(menuText).toContain("待处理");
    expect(menuText).not.toContain("待办");

    const chips = [...container.querySelectorAll(".status-chip")].map((node) => node.textContent);
    expect(chips).toContain("待处理");
    expect(chips).toContain("已归档");
  });

  it("AP-89: 顶部展示全局 Tab，并支持按类型/状态/优先级多选筛选与每页条数", async () => {
    const { container } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();

    // AP-291：未选择项目时不显示「项目」按钮；视图导航（看板/列表/Backlog/仪表盘）在顶栏中部紧邻状态统计左侧
    const tabs = [...container.querySelectorAll(".global-view-tabs a.tab")].map((node) => node.textContent);
    expect(tabs).toEqual(["看板", "列表", "Backlog", "仪表盘", "设置"]);
    expect(container.querySelector(".global-tabs")).toBeNull();
    expect(container.querySelector(".global-view-tabs .tab.active")?.textContent).toBe("列表");

    // AP-302：类型 / 优先级收进「更多筛选」折叠面板，先展开再选择。
    fireEvent.click(screen.getByRole("button", { name: /更多筛选/ }));
    const typeFilter = [...container.querySelectorAll(".multi-select")].find((node) =>
      node.querySelector("summary")?.textContent?.includes("全部类型"),
    )!;
    fireEvent.click(typeFilter.querySelector("summary")!);
    fireEvent.click(screen.getByLabelText("缺陷"));
    await waitFor(() => expect(screen.getByText("共 1 条")).toBeInTheDocument());
    expect(screen.getByText("量化问题")).toBeInTheDocument();
    expect(screen.queryByText("Agent Pilot 问题")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "清空筛选" }));
    await waitFor(() => expect(screen.getByText("共 2 条")).toBeInTheDocument());

    expect(screen.getByLabelText("每页条数")).toBeInTheDocument();
    expect(container.querySelectorAll(".pagination-size option").length).toBe(4);
  });

  it("AP-103: URL 带 status 筛选时不被本地筛选偏好覆盖", async () => {
    window.localStorage.setItem("jl:global-list-filters", JSON.stringify({ statuses: "Pending Review" }));
    renderPage(["/issues?status=To%20Do"]);
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    expect(screen.getByText("共 1 条")).toBeInTheDocument();
    expect(screen.queryByText("量化问题")).toBeNull();
  });

  it("AP-207: URL 带 From / To 日期范围时筛选创建时间内的问题并回显日期输入", async () => {
    renderPage(["/issues?from=2026-12-23&to=2026-12-23"]);
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    expect(screen.getByText("量化问题")).toBeInTheDocument();
    expect(screen.getByText("共 2 条")).toBeInTheDocument();
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-23");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-23");

    // 修改 From 超出范围后无匹配，展示空态。
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-24" } });
    expect(await screen.findByText("没有符合条件的 issue")).toBeInTheDocument();
    expect(screen.queryByText("Agent Pilot 问题")).toBeNull();
  });

  it("AP-207: 兼容旧 createdDate 单日链接，并可通过 From / To 调整范围恢复", async () => {
    renderPage(["/issues?createdDate=2026-12-22"]);
    expect(await screen.findByText("没有符合条件的 issue")).toBeInTheDocument();
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-22");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-22");

    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-23" } });
    await waitFor(() => expect(screen.getByText("共 2 条")).toBeInTheDocument());
    expect(screen.getByText("Agent Pilot 问题")).toBeInTheDocument();
  });

  it("AP-238: 时间类型筛选（创建时间 / 更新时间）与 From / To 配合使用，时间列悬停显示具体时间", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { key: "AP", name: "Agent Pilot" },
              { key: "QUANT", name: "Quant Hub" },
            ],
          };
        }
        if (url.includes("/projects/AP/issues")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              issue("AP-1", "创建早更新晚", {
                createdAtUtc: "2026-12-20T02:00:00Z",
                updatedAtUtc: "2026-12-23T02:30:00Z",
              }),
            ],
          };
        }
        if (url.includes("/projects/QUANT/issues")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              issue("QUANT-2", "创建晚更新更晚", {
                createdAtUtc: "2026-12-23T02:00:00Z",
                updatedAtUtc: "2026-12-25T02:00:00Z",
              }),
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    // 时间类型=更新时间时，范围 12-23 只命中更新于 12-23 的 AP-1（QUANT-2 更新于 12-25）。
    const { unmount } = renderPage(["/issues?from=2026-12-23&to=2026-12-23&dateType=updated"]);
    expect(await screen.findByText("创建早更新晚")).toBeInTheDocument();
    expect(screen.queryByText("创建晚更新更晚")).toBeNull();
    expect(screen.getByLabelText("时间类型")).toHaveValue("updated");
    expect(screen.getByRole("group", { name: "更新时间范围" })).toBeInTheDocument();

    // 时间列显示相对时间，hover 弹出具体时间 tooltip。
    const timeCell = document.querySelector(".all-issues-table .relative-time") as HTMLElement;
    expect(timeCell).toBeTruthy();
    expect(timeCell.textContent).not.toBe("—");
    fireEvent.mouseEnter(timeCell);
    expect(document.querySelector(".time-tooltip")?.textContent).toMatch(/^2026-12-2\d \d{2}:\d{2}$/);
    fireEvent.mouseLeave(timeCell);
    expect(document.querySelector(".time-tooltip")).toBeNull();

    // 默认（创建时间）同样范围只命中创建于 12-23 的 QUANT-2。
    unmount();
    renderPage(["/issues?from=2026-12-23&to=2026-12-23"]);
    expect(await screen.findByText("创建晚更新更晚")).toBeInTheDocument();
    expect(screen.queryByText("创建早更新晚")).toBeNull();
    expect(screen.getByLabelText("时间类型")).toHaveValue("created");

    // 切换为更新时间后立即按更新时间过滤。
    fireEvent.change(screen.getByLabelText("时间类型"), { target: { value: "updated" } });
    await waitFor(() => expect(screen.getByText("创建早更新晚")).toBeInTheDocument());
    expect(screen.queryByText("创建晚更新更晚")).toBeNull();
  });

  it("AP-108: 自定义显示字段与顺序并持久化", async () => {
    const headers = (container: HTMLElement) =>
      [...container.querySelectorAll(".all-issues-table thead th .th-sort")].map(
        (btn) => btn.childNodes[0]?.textContent?.trim() ?? "",
      );

    const { container, unmount } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    // AP-207：新增「创建时间」列并默认可见。
    expect(headers(container)).toEqual(["项目", "编号", "标题", "类型", "优先级", "状态", "负责人", "创建时间"]);

    fireEvent.click(screen.getByRole("button", { name: "自定义列" }));
    const panel = screen.getByRole("dialog", { name: "自定义列" });
    // 显示「故事点」列
    fireEvent.click(panel.querySelector('[data-column="points"] input[type="checkbox"]')!);
    expect(headers(container)).toEqual([
      "项目",
      "编号",
      "标题",
      "类型",
      "优先级",
      "状态",
      "负责人",
      "故事点",
      "创建时间",
    ]);
    // 将「故事点」上移到「负责人」之前
    fireEvent.click(screen.getByRole("button", { name: "上移故事点" }));
    expect(headers(container)).toEqual([
      "项目",
      "编号",
      "标题",
      "类型",
      "优先级",
      "状态",
      "故事点",
      "负责人",
      "创建时间",
    ]);
    // 隐藏「类型」列
    fireEvent.click(panel.querySelector('[data-column="type"] input[type="checkbox"]')!);
    expect(headers(container)).toEqual(["项目", "编号", "标题", "优先级", "状态", "故事点", "负责人", "创建时间"]);

    const saved = JSON.parse(window.localStorage.getItem("jl:global-list-columns")!);
    expect(saved.visible).not.toContain("type");
    expect(saved.visible).toContain("points");
    expect(saved.order.indexOf("points")).toBeLessThan(saved.order.indexOf("assignee"));

    unmount();
    const reopened = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    expect(headers(reopened.container)).toEqual([
      "项目",
      "编号",
      "标题",
      "优先级",
      "状态",
      "故事点",
      "负责人",
      "创建时间",
    ]);
  });

  it("AP-207: 旧版本地列配置自动补上「创建时间」列", async () => {
    window.localStorage.setItem(
      "jl:global-list-columns",
      JSON.stringify({
        order: ["project", "key", "title", "type", "priority", "column", "assignee", "points", "updated"],
        visible: ["project", "key", "title", "type", "priority", "column", "assignee"],
      }),
    );
    const { container } = renderPage();
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    const headers = [...container.querySelectorAll(".all-issues-table thead th .th-sort")].map(
      (btn) => btn.childNodes[0]?.textContent?.trim() ?? "",
    );
    expect(headers).toEqual(["项目", "编号", "标题", "类型", "优先级", "状态", "负责人", "创建时间"]);
  });

  it("AP-286: 所有项目 issue 与状态栏共用项目查询键与刷新周期，不使用独立缓存", async () => {
    const { queryClient } = renderPage(["/issues?status=Pending%20Verification"]);
    expect(await screen.findByText("量化问题")).toBeInTheDocument();
    const queries = queryClient
      .getQueryCache()
      .getAll()
      .map((item) => ({
        key: item.queryKey,
        refetchInterval: (item.options as { refetchInterval?: number | false }).refetchInterval,
      }));
    expect(queries.some((item) => item.key[0] === "all-issues")).toBe(false);
    const apIssues = queries.find(
      (item) => JSON.stringify(item.key) === JSON.stringify(["project", "AP", "issues", "sort=updated"]),
    );
    const quantIssues = queries.find(
      (item) => JSON.stringify(item.key) === JSON.stringify(["project", "QUANT", "issues", "sort=updated"]),
    );
    expect(apIssues).toBeTruthy();
    expect(quantIssues).toBeTruthy();
    expect(apIssues!.refetchInterval).toBeGreaterThan(0);
    expect(quantIssues!.refetchInterval).toBe(apIssues!.refetchInterval);
  });

  it("AP-366：不显示「状态：xxx」筛选 chip，搜索仅在按 Enter 或点搜索时请求后端", async () => {
    const fetchMock = vi.mocked(global.fetch);
    renderPage(["/issues?status=To%20Do"]);
    expect(await screen.findByText("Agent Pilot 问题")).toBeInTheDocument();
    expect(screen.queryByText(/^状态：/)).toBeNull();

    const before = fetchMock.mock.calls.filter(([url]) => String(url).includes("search=")).length;
    fireEvent.change(screen.getByLabelText("搜索所有项目 issue"), { target: { value: "AP-1" } });
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("search=")).length).toBe(before);

    fireEvent.click(screen.getByRole("button", { name: "提交搜索" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("search=")).length).toBeGreaterThan(before),
    );
  });

  it("AP-366：已关闭 issue 标题带删除线样式", async () => {
    vi.mocked(global.fetch).mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/projects")) {
        return { ok: true, status: 200, json: async () => [{ key: "AP", name: "Agent Pilot" }] } as Response;
      }
      if (url.includes("/projects/AP/issues")) {
        return {
          ok: true,
          status: 200,
          json: async () => [issue("AP-9", "已关闭工单", { columnName: "Closed", columnCategory: "Closed" })],
        } as Response;
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) } as Response;
    });
    const { container } = renderPage();
    expect(await screen.findByText("已关闭工单")).toBeInTheDocument();
    expect(container.querySelector(".closed-issue-title")).toHaveTextContent("已关闭工单");
  });
});
