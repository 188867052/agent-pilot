import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STATS_REFRESH_MS, saveStatsRefreshMs } from "../lib/stats-refresh";
import { DEFAULT_STATUS_CONFIG, saveStatusConfig } from "../lib/status-config";
import GlobalStatusStats from "./global-status-stats";

describe("GlobalStatusStats", () => {
  beforeEach(() => {
    localStorage.clear();
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => [
          {
            id: 1,
            key: "AP",
            name: "Agent Pilot",
            description: "",
            issueCount: 6,
            openIssueCount: 4,
            todoCount: 2,
            inProgressCount: 1,
            waitingReplyCount: 1,
            pendingReleaseCount: 0,
            testingCount: 1,
            doneCount: 2,
            closeCount: 0,
            memberCount: 1,
            myRole: "Admin",
            lead: null,
            sortOrder: 10,
          },
        ],
      })),
    );
  });

  it("AP-103 / AP-204: 待办 / 进行中 / 待发布 / 待验收 统计分别链接到按状态筛选的全局列表", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <GlobalStatusStats />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("link", { name: /2 待办/ })).toHaveAttribute("href", "/issues?status=Todo");
    expect(screen.getByRole("link", { name: /1 进行中/ })).toHaveAttribute("href", "/issues?status=In%20Progress");
    expect(screen.getByRole("link", { name: /1 待回复/ })).toHaveAttribute("href", "/issues?status=Waiting%20Reply");
    expect(screen.getByRole("link", { name: /0 待发布/ })).toHaveAttribute("href", "/issues?status=Pending%20Release");
    expect(screen.getByRole("link", { name: /1 待测试/ })).toHaveAttribute("href", "/issues?status=Testing");
    expect(screen.getByRole("link", { name: /2 待验收/ })).toHaveAttribute(
      "href",
      "/issues?status=Pending%20Verification",
    );
  });

  it("AP-289: 显示设置可控制顶部状态统计显示哪几种状态", async () => {
    saveStatusConfig({
      ...DEFAULT_STATUS_CONFIG,
      statsEnabled: {
        Todo: true,
        InProgress: false,
        WaitingReply: false,
        PendingRelease: true,
        Testing: false,
        PendingReview: false,
      },
    });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <GlobalStatusStats />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("link", { name: /2 待办/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /0 待发布/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /1 进行中/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /1 待回复/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /2 待验收/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /1 待测试/ })).toBeNull();
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
  });

  it("AP-293: 可设置隐藏数量为 0 的状态", async () => {
    saveStatusConfig({ ...DEFAULT_STATUS_CONFIG, statsHideZero: true });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <GlobalStatusStats />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole("link", { name: /2 待办/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /1 进行中/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /1 待回复/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /2 待验收/ })).toBeInTheDocument();
    // 数量为 0 的「待发布」被隐藏
    expect(screen.queryByRole("link", { name: /0 待发布/ })).toBeNull();
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
  });

  it("AP-132: 统计数据默认每 3 秒自动刷新，可按系统设置改为 1 秒", async () => {
    vi.useFakeTimers();
    // AP-176: 刷新间隔改存到后端系统变量表，写变量会额外发 PUT /api/system-variables/...，这里只统计状态统计接口的请求次数。
    const statFetches = () =>
      vi.mocked(fetch).mock.calls.filter((call) => String(call[0]).includes("/api/projects")).length;
    try {
      saveStatsRefreshMs(DEFAULT_STATS_REFRESH_MS);
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { unmount } = render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter>
            <GlobalStatusStats />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await vi.advanceTimersByTimeAsync(50);
      expect(statFetches()).toBe(1);
      await vi.advanceTimersByTimeAsync(1000);
      expect(statFetches()).toBe(1);
      await vi.advanceTimersByTimeAsync(2000);
      expect(statFetches()).toBe(2);
      unmount();

      saveStatsRefreshMs(1000);
      const queryClient2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={queryClient2}>
          <MemoryRouter>
            <GlobalStatusStats />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      await vi.advanceTimersByTimeAsync(50);
      expect(statFetches()).toBe(3);
      await vi.advanceTimersByTimeAsync(1000);
      expect(statFetches()).toBe(4);
      // 修改后的刷新间隔已写入系统变量表缓存（PUT /api/system-variables/stats.refreshSeconds）。
      expect(window.localStorage.getItem("jl:system-variables")).toContain('"stats.refreshSeconds":"1"');
    } finally {
      saveStatsRefreshMs(DEFAULT_STATS_REFRESH_MS);
      vi.useRealTimers();
    }
  });
});
