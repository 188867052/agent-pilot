import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GlobalStatusStats from "./global-status-stats";
import { DEFAULT_STATS_REFRESH_MS, saveStatsRefreshMs } from "../lib/stats-refresh";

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

  it("AP-132: 统计数据默认每 3 秒自动刷新，可按系统设置改为 1 秒", async () => {
    vi.useFakeTimers();
    try {
      saveStatsRefreshMs(DEFAULT_STATS_REFRESH_MS);
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <GlobalStatusStats />
          </MemoryRouter>
        </QueryClientProvider>
      );
      await vi.advanceTimersByTimeAsync(50);
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(fetch).toHaveBeenCalledTimes(2);
      unmount();

      saveStatsRefreshMs(1000);
      const queryClient2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient2}>
          <MemoryRouter>
            <GlobalStatusStats />
          </MemoryRouter>
        </QueryClientProvider>
      );
      await vi.advanceTimersByTimeAsync(50);
      expect(fetch).toHaveBeenCalledTimes(3);
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetch).toHaveBeenCalledTimes(4);
    } finally {
      saveStatsRefreshMs(DEFAULT_STATS_REFRESH_MS);
      vi.useRealTimers();
    }
  });
});
