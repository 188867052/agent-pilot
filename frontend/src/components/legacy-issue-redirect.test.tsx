import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import LegacyIssueRedirect from "./legacy-issue-redirect";

function renderRedirect() {
  return render(
    <MemoryRouter initialEntries={["/p/issues/JIRA-53"]}>
      <Routes>
        <Route path="/p/issues/JIRA-53" element={<LegacyIssueRedirect legacyNumber="53" />} />
        <Route path="/issues/:issueKey" element={<div data-testid="resolved" />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("AP-84 旧 JIRA 链接目标项目 Key 从数据库获取", () => {
  it("按 /api/projects 返回的项目解析而不是硬编码 AP", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(String(url));
        if (String(url).endsWith("/api/projects")) {
          return { ok: true, status: 200, json: async () => [{ id: 1, key: "QUANT", name: "Quant Hub" }] };
        }
        if (String(url).includes("/issues/key/QUANT-53")) {
          return { ok: true, status: 200, json: async () => ({ id: 53, key: "QUANT-53" }) };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
    renderRedirect();
    expect(screen.getByText("正在解析问题链接…")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("resolved")).toBeInTheDocument());
    expect(calls).toContain("/api/issues/key/QUANT-53");
  });
});
