import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RelatedIssues } from "../components/related-issues";

function renderRelated(canWrite = true) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RelatedIssues issueId={1} canWrite={canWrite} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function pagePayload(page: number) {
  return {
    items: [
      {
        id: 100 + page,
        key: `AP-38${page}`,
        title: `第 ${page} 页候选`,
        projectName: "Agent Pilot",
        columnCategory: "Todo",
        columnName: "待办",
      },
    ],
    total: 16,
    page,
    pageSize: 8,
    totalPages: 2,
  };
}

const emptyRelated = { items: [], total: 0, page: 1, pageSize: 5, totalPages: 1 };

function deferred<T>() {
  let resolveFn: (value: T) => void = () => {};
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
}

describe("AP-386 添加相关工单弹窗：不重叠 / 翻页不闪烁且尺寸稳定 / 输入不卡顿", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("翻页时保留上一页候选（placeholderData），不闪回「正在搜索…」，翻页按钮加载中禁用", async () => {
    const pending = deferred<{ ok: boolean; status: number; json: () => Promise<unknown> }>();
    let candidateCalls = 0;
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/related/candidates")) {
        candidateCalls += 1;
        if (candidateCalls === 2) return pending.promise;
        const page = u.includes("page=2") ? 2 : 1;
        return { ok: true, status: 200, json: async () => pagePayload(page) };
      }
      if (u.includes("/related")) return { ok: true, status: 200, json: async () => emptyRelated };
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderRelated(true);

    await waitFor(() => expect(screen.getByRole("button", { name: "添加相关工单" })).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "添加相关工单" }));
    await waitFor(() => expect(document.querySelectorAll(".related-candidates .related-item").length).toBe(1));
    expect(document.querySelector(".related-candidates")?.textContent).toContain("AP-381");

    // 翻到第 2 页：请求未返回期间应继续展示第 1 页数据，不出现加载占位文案
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() => expect(candidateCalls).toBe(2));
    expect(screen.queryByText("正在搜索…")).toBeNull();
    expect(document.querySelector(".related-candidates")?.textContent).toContain("AP-381");
    // 加载中禁用翻页按钮，避免连点造成尺寸/内容抖动
    expect((screen.getByRole("button", { name: "下一页" }) as HTMLButtonElement).disabled).toBe(true);

    pending.resolve({ ok: true, status: 200, json: async () => pagePayload(2) });
    await waitFor(() => expect(document.querySelector(".related-candidates")?.textContent).toContain("AP-382"));
  });

  it("搜索框逐字输入不触发候选请求、不重建候选列表节点（memo 生效）", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("/related/candidates")) {
        return { ok: true, status: 200, json: async () => pagePayload(1) };
      }
      if (u.includes("/related")) return { ok: true, status: 200, json: async () => emptyRelated };
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderRelated(true);

    fireEvent.click(await screen.findByRole("button", { name: "添加相关工单" }));
    await waitFor(() => expect(document.querySelectorAll(".related-candidates .related-item").length).toBe(1));
    const listBefore = document.querySelector(".related-candidates");
    const callsBefore = fetchMock.mock.calls.filter(([url]) => String(url).includes("/candidates")).length;

    const input = screen.getByLabelText("搜索工单");
    for (const ch of ["A", "P", "-", "3", "8", "1"]) {
      fireEvent.change(input, {
        target: { value: input.getAttribute("value") ? `${input.getAttribute("value")}${ch}` : ch },
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
    const callsAfter = fetchMock.mock.calls.filter(([url]) => String(url).includes("/candidates")).length;
    expect(callsAfter).toBe(callsBefore);
    // 列表 DOM 节点保持同一引用（未因草稿输入重渲染）
    expect(document.querySelector(".related-candidates")).toBe(listBefore);
    expect((input as HTMLInputElement).value).toBe("AP-381");

    fireEvent.click(screen.getByRole("button", { name: "搜索相关工单" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("/candidates")).length).toBe(callsBefore + 1),
    );
    expect(String(fetchMock.mock.calls.at(-1)![0])).toContain("search=AP-381");
  });

  it("弹窗内容区固定最小高度且候选区独立滚动容器，翻页时尺寸不随列表内容变化", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");
    const block = (selector: string) => {
      const i = css.indexOf(`${selector} {`);
      expect(i).toBeGreaterThan(-1);
      return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
    };
    expect(block(".related-dialog")).toMatch(/min-height:\s*420px/);
    expect(block(".related-candidates-panel")).toMatch(/min-height:\s*316px/);
    // 搜索框此前继承全局 `input { width: 100% }` 被 flex 挤压/覆盖，这里必须显式 width: auto
    expect(block(".related-search")).toMatch(/width:\s*auto/);
    // 关联类型 select 继承全局 select 的 width:100% 会在 flex 行内溢出并与搜索框重叠，必须显式 width: auto
    const selectRule = css.slice(
      css.indexOf(".related-link-type select {"),
      css.indexOf("}", css.indexOf(".related-link-type select {")),
    );
    expect(selectRule).toMatch(/width:\s*auto/);
    expect(block(".related-controls-row")).toContain("flex-wrap: nowrap");
  });

  it("按截图 #1407 统一工具条与下拉菜单样式（灰底按钮 / 深蓝「更多」 / 浅灰高亮菜单项）", () => {
    const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");
    const block = (selector: string) => {
      const i = css.indexOf(`${selector} {`);
      expect(i).toBeGreaterThan(-1);
      return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
    };
    const ghost = block(".issue-jira-toolbar .button.ghost");
    expect(ghost).toContain("#ecedf0");
    expect(ghost).toMatch(/border-radius:\s*8px/);
    const trigger = block(".issue-jira-toolbar .button.ghost.issue-more-trigger");
    expect(trigger).toContain("#344563");
    expect(trigger).toContain("#ffffff");
    expect(trigger).toMatch(/border-radius:\s*8px/);
    const popover = block(".issue-more-popover");
    expect(popover).toMatch(/min-width:\s*191px/);
    expect(popover).toMatch(/border-radius:\s*8px/);
    const item = block(".issue-more-popover button");
    expect(item).toMatch(/height:\s*40px/);
    const hover = css.slice(css.indexOf(".issue-more-popover button:hover"));
    expect(hover.slice(0, hover.indexOf("}"))).toContain("#ecedf0");
  });
});
