/** AP-306：前端错误上报（未捕获异常 / Promise 拒绝 / 接口失败），批量 POST /api/client-errors。 */
export interface ClientErrorInput {
  source: string;
  message: string;
  stack?: string;
  route?: string;
  correlationId?: string;
  statusCode?: number;
  userAgent?: string;
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api";
const MAX_BATCH = 20;
const MAX_QUEUE = 50;
const FLUSH_DELAY_MS = 4000;
const TOKEN_KEY = "jl_token";

const queue: ClientErrorInput[] = [];
const seen = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let installed = false;

function currentRoute(): string | undefined {
  if (typeof window === "undefined") return undefined;
  return `${window.location.pathname}${window.location.search}`;
}

function enqueue(input: ClientErrorInput): void {
  const message = (input.message || "").trim();
  if (!message) return;
  const key = `${input.source}|${message.slice(0, 160)}|${input.correlationId ?? ""}|${input.route ?? ""}`;
  if (seen.has(key)) return;
  seen.add(key);
  queue.push({
    ...input,
    message: message.slice(0, 500),
    stack: input.stack?.slice(0, 4000),
    route: (input.route ?? currentRoute())?.slice(0, 300),
    userAgent: input.userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : undefined),
  });
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  scheduleFlush();
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushClientErrors();
  }, FLUSH_DELAY_MS);
}

/** 把队列里的错误批量发给服务端；返回是否发送成功（测试可直接调用）。 */
export async function flushClientErrors(): Promise<boolean> {
  if (queue.length === 0) return true;
  const batch = queue.splice(0, MAX_BATCH);
  try {
    const token = typeof localStorage !== "undefined" ? localStorage.getItem(TOKEN_KEY) : null;
    const response = await fetch(`${API_BASE}/client-errors`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ errors: batch }),
    });
    if (!response.ok) {
      // 服务端不可用时丢弃本批，避免无限重试拖垮页面。
      return false;
    }
    if (queue.length > 0) scheduleFlush();
    return true;
  } catch {
    return false;
  }
}

/** 记录一条前端错误（自动去重 + 4 秒后批量上报）。 */
export function reportClientError(input: ClientErrorInput): void {
  try {
    enqueue(input);
  } catch {
    // 上报本身不得影响页面。
  }
}

/** 安装全局未捕获异常 / Promise 拒绝监听（幂等，应用启动时调用一次）。 */
export function installGlobalErrorReporting(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("error", (event) => {
    const error = event.error instanceof Error ? event.error : null;
    reportClientError({
      source: "window.error",
      message: error?.message || event.message || "Unknown script error",
      stack: error?.stack,
    });
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const error = reason instanceof Error ? reason : null;
    reportClientError({
      source: "unhandledrejection",
      message: error?.message || String(reason ?? "Unhandled rejection"),
      stack: error?.stack,
    });
  });
}

/** 仅测试使用：清空队列与去重集合。 */
export function resetClientErrorReporter(): void {
  queue.length = 0;
  seen.clear();
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  installed = false;
}
