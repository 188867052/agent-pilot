import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import ProjectsPage from "./ProjectsPage";

function renderProjects() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <MemoryRouter initialEntries={["/"]}>
          <ProjectsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("ProjectsPage 项目卡片", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: 5,
                key: "JIRA",
                name: "Jira",
                description: "问题跟踪看板",
                issueCount: 10,
                openIssueCount: 2,
                todoCount: 1,
                inProgressCount: 1,
                pendingReleaseCount: 0,
                doneCount: 3,
                closeCount: 5,
                memberCount: 2,
                myRole: "Admin",
                lead: null,
              },
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("显示恢复的 project key，不再重复显示项目名", async () => {
    renderProjects();
    expect(await screen.findByText("JIRA")).toBeInTheDocument();
    expect(screen.queryByText("Jira")).not.toBeInTheDocument();
    expect(screen.getByText("问题跟踪看板")).toBeInTheDocument();
    expect(screen.getByText("待办")).toBeInTheDocument();
    expect(screen.getByText("进行中")).toBeInTheDocument();
    expect(screen.getByText("待验收")).toBeInTheDocument();
  });

  it("JIRA-51 返工 / JIRA-58 / AP-73：统计行去掉 X 问题与成员，成员数移到顶部与 Key/管理员同排", async () => {
    const { container } = renderProjects();
    await screen.findByText("JIRA");
    const stats = container.querySelector(".project-stats")?.textContent ?? "";
    const top = container.querySelector(".project-card-top")?.textContent ?? "";
    expect(stats).not.toContain("问题");
    expect(stats).not.toContain("成员");
    expect(screen.queryByText("10")).not.toBeInTheDocument();
    expect(stats).toContain("1 待办");
    expect(stats).toContain("1 进行中");
    expect(stats).toContain("0 待回复");
    expect(stats).toContain("0 待发布");
    expect(stats).toContain("0 待测试");
    expect(stats).toContain("3 待验收");
    expect(stats).toContain("5 已关闭");
    expect(top).toContain("2 成员");
    expect(top).toContain("管理员");
    expect(container.querySelectorAll(".project-stats .stat-icon")).toHaveLength(7);
    expect(container.querySelectorAll(".project-stats svg[aria-hidden='true']")).toHaveLength(7);
    expect(container.querySelectorAll(".project-member-count .stat-icon")).toHaveLength(1);
  });

  it("AP-94: 首页「设置」右侧汇总所有项目的待办 / 进行中 / 已完成数量与 icon", async () => {
    const { container } = renderProjects();
    await screen.findByText("JIRA");
    const stats = container.querySelector(".global-stats")!;
    expect(stats).not.toBeNull();
    // AP-291：视图导航与状态统计同处顶栏中部居中分组，视图导航紧邻状态统计左侧（看板 → 列表 → Backlog → 仪表盘）。
    const center = container.querySelector(".app-header-center")!;
    expect(stats.parentElement).toBe(center);
    expect(stats.previousElementSibling?.classList.contains("global-view-tabs")).toBe(true);
    expect(stats.previousElementSibling?.textContent?.trim()).toBe("看板列表Backlog仪表盘设置");
    expect(stats.textContent).toContain("1 待办");
    expect(stats.textContent).toContain("1 进行中");
    expect(stats.textContent).toContain("0 待回复");
    expect(stats.textContent).toContain("0 待发布");
    expect(stats.textContent).toContain("0 待测试");
    expect(stats.textContent).toContain("3 待验收");
    expect(stats.querySelectorAll(".stat-icon")).toHaveLength(6);
    expect(stats.querySelectorAll("svg[aria-hidden='true']")).toHaveLength(6);
  });

  it("AP-64: 首页项目卡片拖动后提交 /api/projects/reorder 持久化顺序", async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const makeProject = (id: number, key: string) => ({
      id,
      key,
      name: key,
      description: "描述",
      issueCount: 1,
      openIssueCount: 1,
      todoCount: 1,
      inProgressCount: 0,
      doneCount: 0,
      closeCount: 0,
      memberCount: 1,
      myRole: "Admin",
      lead: null,
      sortOrder: id * 10,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        calls.push({ url: String(url), body: options?.body ? String(options.body) : undefined });
        if (options?.method === "POST" && String(url).endsWith("/api/projects/reorder")) {
          return { ok: true, status: 200, json: async () => [makeProject(2, "B"), makeProject(1, "A")] };
        }
        if (String(url).includes("/api/projects")) {
          return { ok: true, status: 200, json: async () => [makeProject(1, "A"), makeProject(2, "B")] };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
    const { fireEvent } = await import("@testing-library/react");
    const { container } = renderProjects();
    await screen.findByText("A");
    const cards = container.querySelectorAll(".project-card");
    expect(cards).toHaveLength(2);
    const dt = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(cards[1], { dataTransfer: dt });
    fireEvent.dragOver(cards[0], { dataTransfer: dt });
    fireEvent.drop(cards[0], { dataTransfer: dt });
    await vi.waitFor(() => expect(calls.some((c) => c.url.endsWith("/api/projects/reorder"))).toBe(true));
    const reorderCall = calls.find((c) => c.url.endsWith("/api/projects/reorder"))!;
    expect(JSON.parse(reorderCall.body!).orderedIds).toEqual([2, 1]);
  });

  it("AP-86: 项目描述里的 git 链接渲染为可点击链接且不触发卡片跳转", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: 5,
                key: "JIRA",
                name: "Jira",
                description: "<p>repo: https://github.com/188867052/jira</p>",
                issueCount: 10,
                openIssueCount: 2,
                todoCount: 1,
                inProgressCount: 1,
                pendingReleaseCount: 0,
                doneCount: 3,
                closeCount: 5,
                memberCount: 2,
                myRole: "Admin",
                lead: null,
              },
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
    const { fireEvent } = await import("@testing-library/react");
    const { container } = renderProjects();
    await screen.findByText("JIRA");
    const anchor = container.querySelector('.project-description a[href="https://github.com/188867052/jira"]');
    expect(anchor).not.toBeNull();
    expect(anchor).toHaveAttribute("target", "_blank");
    fireEvent.click(anchor!);
    expect(window.location.pathname).toBe("/");
  });

  it("JIRA-55: 新建项目表单不再包含项目附件上传", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        calls.push(`${options?.method ?? "GET"} ${url}`);
        if (options?.method === "POST" && String(url).endsWith("/api/projects")) {
          return {
            ok: true,
            status: 201,
            json: async () => ({
              id: 99,
              key: "NEW",
              name: "新项目",
              description: null,
              myRole: "Admin",
              columns: [],
              members: [],
            }),
          };
        }
        if (String(url).includes("/api/projects")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    const { fireEvent } = await import("@testing-library/react");
    renderProjects();
    fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
    expect(screen.queryByLabelText("选择项目附件")).not.toBeInTheDocument();
    expect(screen.queryByText(/项目附件/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText("例如 MOBILE"), { target: { value: "NEW" } });
    fireEvent.change(screen.getByPlaceholderText("例如 移动端 App"), { target: { value: "新项目" } });
    fireEvent.click(screen.getByRole("button", { name: "创建并打开" }));

    await vi.waitFor(() => expect(calls).toContain("POST /api/projects"));
    expect(calls.some((call) => call.includes("attachments"))).toBe(false);
  });

  it("AP-248: 项目卡片描述按富文本渲染段落、加粗、列表与链接", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: 6,
                key: "WS",
                name: "我的工作台",
                description:
                  '<p>定时任务管理：<strong>任务编排</strong>与自动化运维。</p><p><a href="https://example.com/ws">示例站点</a></p><ul><li>列表项一</li><li>列表项二</li></ul>',
                issueCount: 1,
                openIssueCount: 1,
                todoCount: 1,
                inProgressCount: 0,
                doneCount: 0,
                closeCount: 0,
                memberCount: 2,
                myRole: "Admin",
                lead: null,
              },
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
    const { container } = renderProjects();
    await screen.findByText("WS");
    const description = container.querySelector(".project-description")!;
    const paragraphs = description.querySelectorAll(":scope > p");
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0].textContent).toBe("定时任务管理：任务编排与自动化运维。");
    expect(description.querySelector("strong")?.textContent).toBe("任务编排");
    expect(description.querySelectorAll("ul li")).toHaveLength(2);
    const link = description.querySelector("a");
    expect(link).toHaveAttribute("href", "https://example.com/ws");
    expect(link).toHaveAttribute("target", "_blank");
  });
});
