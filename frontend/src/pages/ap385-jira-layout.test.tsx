import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import IssuePage from "./IssuePage";

const detail = {
  id: 26,
  key: "AP-385",
  title: "详情页和创建/编辑页面UI调整",
  description: "<p>布局改成 Jira 风格</p>",
  documentationUrl: null,
  requirementDocument: null,
  type: "Task",
  priority: "Medium",
  projectId: 5,
  projectKey: "AP",
  projectName: "Agent Pilot",
  column: { id: 15, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
  sprintId: null,
  sprintName: null,
  assignee: null,
  reporter: { id: 1, email: "admin@jira.local", displayName: "陈晓", avatarColor: "#2563eb" },
  storyPoints: null,
  dueDate: null,
  createdAtUtc: "2026-12-01T00:00:00Z",
  updatedAtUtc: "2027-01-01T00:00:00Z",
  completedAtUtc: null,
  rank: 0,
  autoExecute: true,
  comments: [],
  attachments: [],
};

function renderIssue() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          isAuthenticated: true,
          accountEmail: "admin@jira.local",
          user: detail.reporter,
          signIn: vi.fn(),
          signOut: vi.fn(),
        }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/issues/AP-385"]}>
            <Routes>
              <Route path="/issues/:issueKey" element={<IssuePage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("AP-385 详情页与创建/编辑页面 Jira 风格布局", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/issues/key/AP-385")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/AP/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/AP")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              key: "AP",
              name: "Agent Pilot",
              myRole: "Admin",
              members: [],
              columns: [{ id: 15, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null }],
            }),
          };
        }
        if (url.includes("/issues/26/related")) {
          return { ok: true, status: 200, json: async () => ({ items: [], total: 0, page: 1, pageSize: 10 }) };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("标题下方有 Jira 风格工具条：编辑 / 添加评论 / 更多（复制问题收进更多菜单）", async () => {
    const { container } = renderIssue();
    await screen.findByRole("heading", { name: "附件 · 0" });
    const toolbar = container.querySelector(".issue-jira-toolbar");
    expect(toolbar).not.toBeNull();
    // AP-385 返工：直接平铺按钮为「编辑」「添加评论」两个，其余收进「更多」下拉。
    expect(toolbar?.querySelectorAll(":scope > button")).toHaveLength(2);
    expect(screen.getByRole("button", { name: "编辑工单" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "添加评论" })).toBeInTheDocument();
    const more = screen.getByRole("button", { name: "更多" });
    expect(more).toBeInTheDocument();
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    expect(more.getAttribute("aria-expanded")).toBe("false");
    // 复制问题不再平铺在工具条上，只在展开「更多」后出现。
    expect(screen.queryByRole("button", { name: /复制问题/ })).toBeNull();
    // 编辑/更多都在同一工具条内，不再散落在返回按钮旁。
    expect(toolbar?.querySelector('[aria-label="编辑工单"]')).not.toBeNull();
    expect(toolbar?.querySelector(".issue-more-menu")).not.toBeNull();
  });

  it("AP-385 返工：点击「更多」展开菜单，菜单项「复制问题」打开复制弹窗", async () => {
    const { container } = renderIssue();
    await screen.findByRole("heading", { name: "附件 · 0" });
    const more = screen.getByRole("button", { name: "更多" });
    expect(container.querySelector(".issue-more-popover")).toBeNull();

    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    // 展开后菜单内唯一菜单项为「复制问题」，位于工具条（更多）下方。
    const menu = container.querySelector(".issue-more-popover");
    expect(menu).not.toBeNull();
    expect(menu?.querySelectorAll('[role="menuitem"]')).toHaveLength(1);
    expect(screen.getByRole("menuitem", { name: /复制问题/ })).toBeInTheDocument();

    // 点击「更多」展开：菜单内唯一菜单项为「复制问题」，且位于工具条内。
    const popover = container.querySelector(".issue-more-popover");
    expect(popover).not.toBeNull();
    const item = screen.getByRole("menuitem", { name: /复制问题/ });
    expect(item).toBeInTheDocument();
    expect(popover?.querySelectorAll('[role="menuitem"]')).toHaveLength(1);

    // 再次点击「更多」可收起菜单。
    fireEvent.click(more);
    expect(container.querySelector(".issue-more-popover")).toBeNull();

    // 展开后点击菜单项：菜单关闭并打开复制问题弹窗。
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: /复制问题/ }));
    expect(container.querySelector(".issue-more-popover")).toBeNull();
    expect(more.getAttribute("aria-expanded")).toBe("false");
    // AP-393：Modal 通过 portal 挂到 document.body，遮罩层不再在容器内。
    expect(document.querySelector(".modal-backdrop")).not.toBeNull();
  });

  it("右侧栏分为 人员 / 规划 / 详情 三个分组", async () => {
    const { container } = renderIssue();
    await screen.findByLabelText("负责人");
    const side = container.querySelector(".issue-side");
    const titles = Array.from(side?.querySelectorAll(".jira-side-title") ?? []).map((el) => el.textContent);
    expect(titles).toEqual(["人员", "规划", "详情"]);
    // 人员组含负责人与报告人；规划组含迭代/故事点/截止日期/自动执行；详情组含类型与日期信息。
    expect(side?.textContent).toContain("报告人");
    expect(side?.textContent).toContain("创建于");
  });

  it("评论区显示「专家提示：按 m 添加评论」，且 m 快捷键不报错", async () => {
    const { container } = renderIssue();
    await screen.findByRole("button", { name: "发布评论" });
    const hint = container.querySelector(".comment-hotkey-hint");
    expect(hint?.textContent).toContain("专家提示：按");
    expect(hint?.querySelector("kbd")?.textContent).toBe("m");
    // 非输入区按 m：定位评论框（jsdom 下仅要求不抛异常）。
    expect(() => fireEvent.keyDown(window, { key: "m" })).not.toThrow();
    // 输入框内按 m 不应被拦截：事件目标为 input 时直接放行。
    const input = document.createElement("input");
    document.body.append(input);
    expect(() => fireEvent.keyDown(input, { key: "m" })).not.toThrow();
    input.remove();
  });

  it("创建/编辑弹窗使用 Jira 行式表单并含「创建另一个」", () => {
    const createDialog = readFileSync(resolve(process.cwd(), "src/components/issue-create-dialog.tsx"), "utf-8");
    const editDialog = readFileSync(resolve(process.cwd(), "src/components/issue-edit-dialog.tsx"), "utf-8");
    expect(createDialog).toContain('className="jira-form"');
    expect(editDialog).toContain('className="jira-form"');
    expect(createDialog).toContain("创建另一个");
    expect(createDialog).toContain("jira-label required");
    expect(createDialog).toContain("<RichTextEditor");
    expect(createDialog).not.toContain("<textarea");
  });

  it("AP-385 返工：按管理员 #3411 / 截图 #1407 的按钮与下拉列表样式（灰底按钮 / 深蓝更多 / 191px 下拉）", async () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");
    const block = (selector: string) => {
      const i = css.indexOf(`${selector} {`);
      expect(i).toBeGreaterThan(-1);
      return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
    };

    // 工具条普通按钮：灰底 #ecedf0、8px 圆角、38px 高、透明边框（#1407 参考图 btn-gray）
    const ghost = block(".issue-jira-toolbar .button.ghost");
    expect(ghost).toContain("#ecedf0");
    expect(ghost).toMatch(/height:\s*38px/);
    expect(ghost).toMatch(/border-radius:\s*8px/);
    expect(ghost).toMatch(/border:\s*1px solid transparent/);

    // 「更多」主按钮：深蓝 #344563、白字、8px 圆角、最小宽 84px（#1407 参考图 btn-dark）
    const trigger = block(".issue-jira-toolbar .button.ghost.issue-more-trigger");
    expect(trigger).toContain("#344563");
    expect(trigger).toContain("#ffffff");
    expect(trigger).toMatch(/min-width:\s*84px/);
    expect(trigger).toMatch(/border-radius:\s*8px/);

    // 下拉面板：最小宽 191px、8px 圆角、白底带阴影；菜单项 40px 高、6px 圆角、hover 浅灰 #ecedf0
    const popover = block(".issue-more-popover");
    expect(popover).toMatch(/min-width:\s*191px/);
    expect(popover).toMatch(/border-radius:\s*8px/);
    expect(popover).toMatch(/box-shadow:/);
    const item = block(".issue-more-popover button");
    expect(item).toMatch(/height:\s*40px/);
    expect(item).toMatch(/border-radius:\s*6px/);
    const hover = css.slice(css.indexOf(".issue-more-popover button:hover"));
    expect(hover.slice(0, hover.indexOf("}"))).toContain("#ecedf0");

    // 渲染侧的按钮仍按「编辑 / 添加评论 / 更多」两平铺 + 一更多下拉的样式类输出
    const { container } = renderIssue();
    await screen.findByRole("button", { name: "更多" });
    const toolbar = container.querySelector(".issue-jira-toolbar");
    expect(toolbar?.querySelector(".issue-more-trigger")).not.toBeNull();
    const flatButtons = Array.from(toolbar?.querySelectorAll(":scope > button") ?? []);
    expect(flatButtons.map((b) => (b.textContent ?? "").trim())).toEqual(["编辑", "添加评论"]);
    for (const btn of flatButtons) {
      expect(btn.className).toContain("button");
      expect(btn.className).toContain("ghost");
    }
  });

  it("AP-385 返工：按钮同排，类型仅显示带 tooltip 的 icon 且置于工单编号前，类型编辑在编辑弹窗内", async () => {
    const { container } = renderIssue();
    await screen.findByDisplayValue("详情页和创建/编辑页面UI调整");

    // 工具条与状态控件在同一排容器内
    expect(container.querySelector(".issue-action-row .issue-jira-toolbar")).not.toBeNull();
    expect(container.querySelector(".issue-action-row .issue-badges")).not.toBeNull();
    expect(container.querySelector(".issue-action-row .issue-badges .type-badge")).toBeNull();

    // 标题行：类型 icon 在 AP-385 编号之前，仅显示图标且带 tooltip
    const titleRow = container.querySelector(".issue-title-row");
    const icon = titleRow?.querySelector(".issue-title-type-icon .type-badge");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("title")).toBe("任务");
    expect(icon?.textContent).toBe("◆");
    const prefix = titleRow?.querySelector(".issue-title-prefix");
    expect(prefix?.textContent).toBe("AP-385");
    expect(icon && prefix ? icon.compareDocumentPosition(prefix) & Node.DOCUMENT_POSITION_FOLLOWING : 0).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});
