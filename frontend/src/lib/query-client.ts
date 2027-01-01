import { QueryClient } from "@tanstack/react-query";

/** 全站共用的 QueryClient：禁用自动重试与窗口聚焦刷新，避免无谓请求。 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
    },
  },
});
