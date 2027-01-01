import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useActiveTab } from "./active-tab";

/**
 * AP-382：浏览器标签页从后台/失焦恢复为活跃时，立即刷新当前页面所有活跃查询。
 * AP-155 会在标签页隐藏时暂停轮询，且全局 QueryClient 关闭了 refetchOnWindowFocus；
 * 因此切回标签页后必须显式失效活跃查询，避免继续展示旧数据直到下一个轮询周期。
 */
export function useTabActivationRefresh(): void {
  const queryClient = useQueryClient();
  const active = useActiveTab();
  const wasActive = useRef(active);

  useEffect(() => {
    if (active && !wasActive.current) {
      void queryClient.invalidateQueries({ refetchType: "active" });
    }
    wasActive.current = active;
  }, [active, queryClient]);
}
