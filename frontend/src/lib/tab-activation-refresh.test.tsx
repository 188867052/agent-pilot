import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTabActivationRefresh } from "./tab-activation-refresh";

function Probe({ onFetch }: { onFetch: () => void }) {
  useTabActivationRefresh();
  const { data } = useQuery({
    queryKey: ["tab-activation-probe"],
    queryFn: async () => {
      onFetch();
      return "ok";
    },
    staleTime: Number.POSITIVE_INFINITY,
    refetchInterval: false,
  });
  return <div>{data}</div>;
}

describe("useTabActivationRefresh (AP-382)", () => {
  beforeEach(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
  });

  afterEach(() => vi.restoreAllMocks());

  it("标签页由隐藏恢复可见时立即刷新活跃查询，不等待轮询周期", async () => {
    const onFetch = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    render(
      <QueryClientProvider client={client}>
        <Probe onFetch={onFetch} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onFetch).toHaveBeenCalledTimes(1));

    // 隐藏标签页 → 暂停；此时不刷新。
    act(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(onFetch).toHaveBeenCalledTimes(1);

    // 恢复可见 → 立即触发一次刷新。
    act(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitFor(() => expect(onFetch).toHaveBeenCalledTimes(2));
  });

  it("窗口失焦后重新聚焦时立即刷新活跃查询", async () => {
    const onFetch = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
    render(
      <QueryClientProvider client={client}>
        <Probe onFetch={onFetch} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(onFetch).toHaveBeenCalledTimes(1));

    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(onFetch).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(() => expect(onFetch).toHaveBeenCalledTimes(2));
  });
});
