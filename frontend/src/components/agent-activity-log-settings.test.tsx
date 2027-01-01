import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentActivityLogSettings from "./agent-activity-log-settings";

const payload = {
  items: [
    {
      id: 2,
      projectName: "Agent Pilot",
      agentName: "Work Buddy",
      issueKey: "AP-220",
      processedAtUtc: "2026-12-26T03:30:00Z",
      startedAtUtc: "2026-12-26T03:00:00Z",
      finishedAtUtc: "2026-12-26T03:29:00Z",
      summary: "新增 Agent 处理日志模块",
      createdAtUtc: "2026-12-26T03:30:01Z",
    },
    {
      id: 1,
      projectName: "Agent Pilot",
      agentName: "千问Go-3号",
      issueKey: "AP-219",
      processedAtUtc: "2026-12-26T01:00:00Z",
      startedAtUtc: "2026-12-26T00:30:00Z",
      finishedAtUtc: "2026-12-26T00:59:00Z",
      summary: "Release 日志模块",
      createdAtUtc: "2026-12-26T01:00:01Z",
    },
  ],
  total: 2,
  page: 1,
  pageSize: 20,
  totalPages: 1,
};

describe("AgentActivityLogSettings", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => payload })),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AP-220: 展示 Agent 处理日志（处理时间、Agent 名称、项目名称、起止时间、处理说明）", async () => {
    render(<AgentActivityLogSettings />);
    const section = await screen.findByRole("region", { name: "Agent 处理日志列表" });
    expect(within(section).getByText("Work Buddy")).toBeInTheDocument();
    expect(within(section).getByText("千问Go-3号")).toBeInTheDocument();
    expect(within(section).getAllByText("AP-220").length).toBeGreaterThan(0);
    expect(within(section).getByText("新增 Agent 处理日志模块")).toBeInTheDocument();
    expect(within(section).getByText("共 2 条记录")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/agent-activity-logs?"), expect.anything());
  });

  it("AP-220: 点击表头可切换升/降序并带 sortBy/sortDir 重新查询", async () => {
    render(<AgentActivityLogSettings />);
    await screen.findByText("Work Buddy");
    expect(screen.getByRole("columnheader", { name: /处理时间/ }).getAttribute("aria-sort")).toBe("descending");

    fireEvent.click(screen.getByRole("button", { name: "按Agent 名称排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    let url = String(vi.mocked(fetch).mock.calls[1][0]);
    expect(url).toContain("sortBy=agentName");
    expect(url).toContain("sortDir=asc");

    fireEvent.click(screen.getByRole("button", { name: "按处理时间排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    url = String(vi.mocked(fetch).mock.calls[2][0]);
    expect(url).toContain("sortBy=processedAt");
    expect(url).toContain("sortDir=desc");
  });

  it("AP-220: 搜索 Agent 名称或处理说明后带 search 重新查询", async () => {
    render(<AgentActivityLogSettings />);
    await screen.findByText("Work Buddy");

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索 Agent 处理日志" }), {
      target: { value: "Work Buddy" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(String(vi.mocked(fetch).mock.calls[1][0])).toContain("search=Work+Buddy");
  });
});
