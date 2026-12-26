import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, waitFor } from "@testing-library/react";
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
    </QueryClientProvider>
  );
}

const relatedPayload = {
  items: [
    { id: 5, key: "SHAREDKIT-2", title: "sso 迁移运行器改为引用 SharedKit", projectName: "SharedKit", columnCategory: "Todo", columnName: "Todo", isReference: true },
    { id: 6, key: "SHAREDKIT-3", title: "cloud 迁移运行器改为引用 SharedKit", projectName: "SharedKit", columnCategory: "InProgress", columnName: "In Progress", isReference: false }
  ],
  total: 2,
  page: 1,
  pageSize: 5,
  totalPages: 1
};

describe("RelatedIssues (AP-243 相关工单 issue id 前显示状态)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("每行在 issue key 之前渲染中文状态徽章", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => relatedPayload })));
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
});
