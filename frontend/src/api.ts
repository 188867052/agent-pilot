import { reportClientError } from "./lib/client-errors";
import { notifyApiError } from "./lib/error-notifications";

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "/api";

const TOKEN_KEY = "jl_token";
const EMAIL_KEY = "jl_email";

export const authStorage = {
  token: () => localStorage.getItem(TOKEN_KEY),
  email: () => localStorage.getItem(EMAIL_KEY),
  save: (token: string, email: string) => {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(EMAIL_KEY, email);
  },
  clear: () => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(EMAIL_KEY);
  },
};

export interface ApiRequestOptions {
  method?: string;
  body?: BodyInit | null;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export class ApiRequestError extends Error {
  status: number;
  /** AP-306：服务端返回的 X-Correlation-Id，便于排查与复制给后台。 */
  correlationId?: string;
  path?: string;

  constructor(message: string, status: number, correlationId?: string, path?: string) {
    super(message);
    this.name = "ApiRequestError";
    this.status = status;
    this.correlationId = correlationId;
    this.path = path;
  }
}

function handleUnauthorized(response: Response) {
  if (response.status === 401 && authStorage.token()) {
    authStorage.clear();
    window.dispatchEvent(new Event("jl:unauthorized"));
  }
}

function correlationIdOf(response: Response): string | undefined {
  const value = response.headers?.get?.("X-Correlation-Id");
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

async function toRequestError(response: Response, path: string): Promise<ApiRequestError> {
  const body = await response.json().catch(() => null);
  const correlationId = correlationIdOf(response);
  const message =
    body?.message ?? (response.status === 401 ? "登录状态已失效，请重新登录。" : `请求失败 (${response.status})`);
  // AP-306：接口失败统一通知（全局 Toast 展示 + 可复制 correlationId），5xx 额外上报客户端错误。
  if (response.status !== 401) {
    notifyApiError({ message, status: response.status, correlationId, path });
    if (response.status >= 500) {
      reportClientError({
        source: "api",
        message: `${response.status} ${path}: ${message}`,
        correlationId,
        statusCode: response.status,
      });
    }
  }
  return new ApiRequestError(message, response.status, correlationId, path);
}

async function fetchOrNotify(input: string, init: RequestInit, path: string): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch (error) {
    if ((error as { name?: string } | null)?.name !== "AbortError") {
      notifyApiError({ message: "网络异常，请检查网络后重试。", status: 0, path });
      reportClientError({
        source: "network",
        message: `${path}: ${(error as Error | null)?.message ?? "fetch failed"}`,
        statusCode: 0,
      });
    }
    throw error;
  }
}

export async function apiRequest<T = any>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const token = authStorage.token();
  const response = await fetchOrNotify(
    `${API_BASE}${path}`,
    {
      ...options,
      headers: {
        ...(options.body ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers ?? {}),
      },
    },
    path,
  );

  if (!response.ok) {
    handleUnauthorized(response);
    throw await toRequestError(response, path);
  }

  return response.status === 204 ? (null as T) : ((await response.json()) as T);
}

/** multipart 上传：不要手动设置 Content-Type，交给浏览器拼 boundary。 */
export async function apiUpload<T = any>(path: string, formData: FormData): Promise<T> {
  const token = authStorage.token();
  const response = await fetchOrNotify(
    `${API_BASE}${path}`,
    {
      method: "POST",
      body: formData,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    },
    path,
  );

  if (!response.ok) {
    handleUnauthorized(response);
    throw await toRequestError(response, path);
  }

  return (await response.json()) as T;
}

function fileNameFromDisposition(header: string | null): string {
  if (!header) return "attachment";
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim().replace(/^"|"$/g, ""));
    } catch {
      // 编码异常时退回普通文件名。
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(header) ?? /filename\s*=\s*([^;]+)/i.exec(header);
  return plain ? plain[1].trim() : "attachment";
}

/** 带登录令牌下载二进制文件（附件），返回内容与文件名。 */
export async function apiDownload(path: string): Promise<{ blob: Blob; fileName: string }> {
  const token = authStorage.token();
  const response = await fetchOrNotify(
    `${API_BASE}${path}`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    },
    path,
  );
  if (!response.ok) {
    handleUnauthorized(response);
    throw await toRequestError(response, path);
  }
  return {
    blob: await response.blob(),
    fileName: fileNameFromDisposition(response.headers.get("Content-Disposition")),
  };
}

export function saveBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/** 把筛选对象转成 querystring，自动跳过空值。 */
export function toQuery(params: Record<string, unknown> = {}): string {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "" || value === false) return;
    search.set(key, String(value));
  });
  const query = search.toString();
  return query ? `?${query}` : "";
}
