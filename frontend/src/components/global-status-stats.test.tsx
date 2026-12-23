import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GlobalStatusStats from "./global-status-stats";

describe("GlobalStatusStats", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => [{
        id: 1, key: "AP", name: "Agent Pilot", description: "",
        issueCount: 5, openIssueCount: 3, todoCount: 2, inProgressCount: 1, doneCount: 2,
        closeCount: 0, memberCount: 1, myRole: "Admin", lead: null, sortOrder: 10
      }]
    })));
  });

  it("AP-103: TODO / In Progress / Done 统计分别链接到按状态筛选的全局列表", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <GlobalStatusStats />
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(await screen.findByRole("link", { name: /2 TODO/ })).toHaveAttribute("href", "/issues?status=To%20Do");
    expect(screen.getByRole("link", { name: /1 In Progress/ })).toHaveAttribute("href", "/issues?status=In%20Progress");
    expect(screen.getByRole("link", { name: /2 Done/ })).toHaveAttribute("href", "/issues?status=Done");
  });

  it("AP-110: 统计数据每秒自动刷新一次", async () => {
    vi.useFakeTimers();
    try {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <GlobalStatusStats />
          </MemoryRouter>
        </QueryClientProvider>
      );
      await vi.advanceTimersByTimeAsync(50);
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetch).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetch).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});
