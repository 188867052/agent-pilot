import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RelatedIssues } from "./related-issues";

function renderRelated(canWrite = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RelatedIssues issueId={1} canWrite={canWrite} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const relatedPayload = {
  items: [
    {
      id: 5,
      key: "SHAREDKIT-2",
      title: "sso 迁移运行器改为引用 SharedKit",
      projectName: "SharedKit",
      columnCategory: "Todo",
      columnName: "Todo",
      isReference: true,
    },
    {
      id: 6,
      key: "SHAREDKIT-3",
      title: "cloud 迁移运行器改为引用 SharedKit",
      projectName: "SharedKit",
      columnCategory: "InProgress",
      columnName: "In Progress",
      isReference: false,
    },
  ],
  total: 2,
  page: 1,
  pageSize: 5,
  totalPages: 1,
};

describe("RelatedIssues (AP-243 相关工单 issue id 前显示状态)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("每行在 issue key 之前渲染中文状态徽章", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => relatedPayload })),
    );
    renderRelated(false);

    await waitFor(() => expect(document.querySelectorAll(".related-item").length).toBe(2));
    const rows = Array.from(document.querySelectorAll(".related-item"));
    for (const row of rows) {
      const chip = row.querySelector(".related-link .status-chip");
      const key = row.querySelector(".related-link .related-key");
      expect(chip).toBeTruthy();
      expect(key).toBeTruthy();
      // 状态徽章必须排在 issue key 前面
      expect(chip!.compareDocumentPosition(key!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    const chips = rows.map((row) => row.querySelector(".status-chip")!.textContent);
    expect(chips).toEqual(["待办", "进行中"]);
    expect(rows[0].querySelector(".status-chip")!.className).toContain("status-todo");
    expect(rows[1].querySelector(".status-chip")!.className).toContain("status-inprogress");
    expect(rows[0].querySelector(".related-key")!.textContent).toBe("SHAREDKIT-2");
  });

  it("AP-360：依赖项按方向分别显示「本工单依赖」「依赖本工单」", async () => {
    const dependencyPayload = {
      items: [
        {
          id: 7,
          key: "AP-100",
          title: "本工单依赖的工单",
          projectName: "Agent Pilot",
          columnCategory: "Todo",
          columnName: "Todo",
          linkType: "Dependency",
          linkDirection: "Outgoing",
        },
        {
          id: 8,
          key: "AP-200",
          title: "依赖本工单的工单",
          projectName: "Agent Pilot",
          columnCategory: "InProgress",
          columnName: "In Progress",
          linkType: "Dependency",
          linkDirection: "Incoming",
        },
        {
          id: 9,
          key: "AP-300",
          title: "普通相关工单",
          projectName: "Agent Pilot",
          columnCategory: "Todo",
          columnName: "Todo",
          linkType: "Related",
        },
      ],
      total: 3,
      page: 1,
      pageSize: 5,
      totalPages: 1,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => dependencyPayload })),
    );
    renderRelated(false);

    await waitFor(() => expect(document.querySelectorAll(".related-item").length).toBe(3));
    const rows = Array.from(document.querySelectorAll(".related-item"));
    const badges = rows.map((row) => row.querySelector(".related-ref-badge")?.textContent ?? null);
    // AP-383：依赖徽标改为方向图标，完整含义在 title tooltip
    expect(badges).toEqual(["→", "←", null]);
    expect(rows[0].querySelector(".related-ref-badge")?.getAttribute("title")).toBe("本工单依赖该工单");
    expect(rows[1].querySelector(".related-ref-badge")?.getAttribute("title")).toBe("该工单依赖本工单");
    expect(rows[0].querySelector(".related-ref-badge.dependency.incoming")).toBeNull();
    expect(rows[1].querySelector(".related-ref-badge.dependency.incoming")).toBeTruthy();
  });

  it("AP-366：引用徽标改为「发布」，已关闭工单行带 is-closed 删除线样式", async () => {
    const payload = {
      items: [
        {
          id: 5,
          key: "RELEASE-16",
          title: "Release 20261231T073326Z",
          projectName: "Release",
          columnCategory: "Closed",
          columnName: "Closed",
          isReference: true,
        },
        {
          id: 6,
          key: "AP-100",
          title: "开放工单",
          projectName: "Agent Pilot",
          columnCategory: "Todo",
          columnName: "Todo",
          isReference: false,
        },
      ],
      total: 2,
      page: 1,
      pageSize: 5,
      totalPages: 1,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => payload })),
    );
    renderRelated(false);

    await waitFor(() => expect(document.querySelectorAll(".related-item").length).toBe(2));
    const rows = Array.from(document.querySelectorAll(".related-item"));
    expect(rows[0].querySelector(".related-ref-badge")?.textContent).toBe("发布");
    expect(rows[0].classList.contains("is-closed")).toBe(true);
    expect(rows[1].classList.contains("is-closed")).toBe(false);
  });

  it("AP-366：添加相关工单弹窗只在按 Enter 或点击搜索时查询候选", async () => {
    const fetchMock = vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(url).includes("/candidates")
          ? {
              items: [{ id: 9, key: "AP-227", title: "候选工单", columnCategory: "Todo", columnName: "Todo" }],
              total: 1,
              page: 1,
              pageSize: 8,
              totalPages: 1,
            }
          : relatedPayload,
    }));
    vi.stubGlobal("fetch", fetchMock);
    renderRelated(true);

    await waitFor(() => expect(document.querySelectorAll(".related-item").length).toBe(2));
    fireEvent.click(screen.getByRole("button", { name: "添加相关工单" }));
    await waitFor(() => expect(screen.getByLabelText("搜索工单")).toBeInTheDocument());
    const candidatesBefore = fetchMock.mock.calls.filter(([url]) => String(url).includes("/candidates")).length;
    expect(candidatesBefore).toBe(1);

    fireEvent.change(screen.getByLabelText("搜索工单"), { target: { value: "AP-227" } });
    await new Promise((resolve) => setTimeout(resolve, 260));
    const candidatesAfterTyping = fetchMock.mock.calls.filter(([url]) => String(url).includes("/candidates")).length;
    expect(candidatesAfterTyping).toBe(candidatesBefore);

    fireEvent.click(screen.getByRole("button", { name: "搜索相关工单" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/candidates")).length).toBe(
        candidatesBefore + 1,
      ),
    );
    expect(String(fetchMock.mock.calls.at(-1)![0])).toContain("search=AP-227");
  });
});
