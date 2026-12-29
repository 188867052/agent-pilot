/** AP-306：接口失败时的全局通知总线（api.ts 发出，ToastProvider 订阅展示）。 */
export interface ApiErrorNotice {
  message: string;
  status: number;
  correlationId?: string;
  path?: string;
}

type Listener = (notice: ApiErrorNotice) => void;
const listeners = new Set<Listener>();

export function subscribeApiErrors(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function notifyApiError(notice: ApiErrorNotice): void {
  listeners.forEach((listener) => {
    try {
      listener(notice);
    } catch {
      // 监听者异常不影响请求链路。
    }
  });
}
