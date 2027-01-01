import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { copyText } from "../lib/clipboard";
import { subscribeApiErrors } from "../lib/error-notifications";

export type ToastKind = "info" | "success" | "error";

export interface ToastOptions {
  kind?: ToastKind;
  correlationId?: string;
  durationMs?: number;
}

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  correlationId?: string;
}

interface ToastContextValue {
  pushToast: (message: string, options?: ToastOptions) => number;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/** 全局 Toast：接口失败自动弹出并展示可复制的 X-Correlation-Id。 */
export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  return context ?? { pushToast: () => 0 };
}

function ToastRow({ item, onDismiss }: { item: ToastItem; onDismiss: (id: number) => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={`toast toast-${item.kind}`} role={item.kind === "error" ? "alert" : "status"}>
      <div className="toast-body">
        <span className="toast-message">{item.message}</span>
        {item.correlationId ? (
          <span className="toast-correlation">
            <span className="toast-correlation-label">X-Correlation-Id：</span>
            <code>{item.correlationId}</code>
            <button
              type="button"
              className="link-button tiny"
              onClick={async () => {
                const ok = await copyText(item.correlationId ?? "");
                if (ok) {
                  setCopied(true);
                  window.setTimeout(() => setCopied(false), 1500);
                }
              }}
            >
              {copied ? "已复制" : "复制"}
            </button>
          </span>
        ) : null}
      </div>
      <button
        type="button"
        className="icon-button toast-close"
        aria-label="关闭提示"
        onClick={() => onDismiss(item.id)}
      >
        ×
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback(
    (message: string, options: ToastOptions = {}) => {
      const kind = options.kind ?? "info";
      const id = nextId.current++;
      const duration = options.durationMs ?? (kind === "error" ? 8000 : 4000);
      setToasts((current) => [...current.slice(-3), { id, kind, message, correlationId: options.correlationId }]);
      if (duration > 0) window.setTimeout(() => dismiss(id), duration);
      return id;
    },
    [dismiss],
  );

  useEffect(
    () =>
      subscribeApiErrors((notice) => {
        pushToast(notice.message || `请求失败 (${notice.status})`, {
          kind: "error",
          correlationId: notice.correlationId,
        });
      }),
    [pushToast],
  );

  const value = useMemo(() => ({ pushToast }), [pushToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-viewport" aria-live="polite" aria-atomic="false">
        {toasts.map((toast) => (
          <ToastRow key={toast.id} item={toast} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
