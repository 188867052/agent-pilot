import { apiRequest, authStorage } from "../api";

/**
 * AP-253：界面展示配置落库的前端同步层。
 *
 * 原来只存 localStorage 的配置现在都以数据库为准（GET/PUT /api/ui-settings）：
 * - 全局配置（status-config 状态显示名与启用开关、nav-visibility 导航显示/隐藏、board-columns 看板状态列显隐）：所有用户共享一份；
 * - 个人配置（table-columns 全局列表列配置、list-filters 列表筛选偏好、settings-pagination 设置页分页设置）：按登录用户各存一份。
 *
 * localStorage 降级为「首屏缓存」：登录后 loadUiSettings() 从后端拉取覆盖；保存时先写本地并立即生效，
 * 再 PUT 回服务端。loadUiSettings 完成前的保存调用会被忽略（页面挂载时用默认值回写不会覆盖服务端）。
 */
export type UiSettingKey =
  | "status-config"
  | "nav-visibility"
  | "board-columns"
  | "board-column-pagination"
  | "agent-roles"
  | "table-columns"
  | "list-filters"
  | "settings-pagination";

export const UI_SETTING_KEYS: UiSettingKey[] = [
  "status-config",
  "nav-visibility",
  "board-columns",
  "board-column-pagination",
  "agent-roles",
  "table-columns",
  "list-filters",
  "settings-pagination",
];

/** 站点级共享配置（含 AP-364 的 agent-roles：Agent 项目角色字典）：后端存 ScopeKey='global'，另一个客户端也能读到。 */
export const GLOBAL_UI_SETTING_KEYS: UiSettingKey[] = [
  "status-config",
  "nav-visibility",
  "board-columns",
  "board-column-pagination",
  "agent-roles",
];

const LOCAL_KEYS: Record<UiSettingKey, string> = {
  "status-config": "jl:status-config",
  "nav-visibility": "jl:nav-visibility",
  "board-columns": "jl:board-columns",
  "board-column-pagination": "jl:board-column-pagination",
  "agent-roles": "jl:agent-roles",
  "table-columns": "jl:global-list-columns",
  "list-filters": "jl:list-filters-map",
  "settings-pagination": "jl:settings-pagination",
};

/** 后端数据到达后需要通知各页面/模块刷新的事件名（沿用各模块已有的变更事件）。 */
const EVENTS: Record<UiSettingKey, string> = {
  "status-config": "jl:status-config",
  "nav-visibility": "jl:nav-visibility-change",
  "board-columns": "jl:board-columns-change",
  "board-column-pagination": "jl:board-column-pagination-change",
  "agent-roles": "jl:agent-roles-change",
  "table-columns": "jl:ui-settings-loaded",
  "list-filters": "jl:ui-settings-loaded",
  "settings-pagination": "jl:settings-pagination-change",
};

/** 全局列表（未选项目）的筛选偏好桶名。 */
export const GLOBAL_LIST_FILTER_BUCKET = "__global__";

let hydrated = false;
let inflight: Promise<void> | null = null;
const lastSynced = new Map<UiSettingKey, string>();

function readLocal(key: UiSettingKey): string | null {
  try {
    return window.localStorage.getItem(LOCAL_KEYS[key]);
  } catch {
    return null;
  }
}

function writeLocal(key: UiSettingKey, value: string): void {
  try {
    window.localStorage.setItem(LOCAL_KEYS[key], value);
  } catch {
    // 隐私模式下忽略本地缓存失败（服务端仍已保存）。
  }
}

function push(key: UiSettingKey, serialized: string): Promise<unknown> {
  return apiRequest(`/ui-settings/${key}`, {
    method: "PUT",
    body: JSON.stringify({ value: serialized }),
  });
}

/** 登录后从后端拉取全部界面配置并覆盖本地首屏缓存；失败时保留本地缓存。 */
export function loadUiSettings(force = false): Promise<void> {
  if (!authStorage.token()) return Promise.resolve();
  if (inflight && !force) return inflight;
  inflight = apiRequest<Record<string, string>>("/ui-settings")
    .then((rows) => {
      const server: Record<string, string> = rows ?? {};
      for (const key of UI_SETTING_KEYS) {
        const remote = server[key];
        if (typeof remote === "string" && remote.length > 0) {
          lastSynced.set(key, remote);
          writeLocal(key, remote);
          window.dispatchEvent(new Event(EVENTS[key]));
          continue;
        }
        // 服务端尚无这项全局配置：把本机旧版 localStorage 里的值一次性迁移入库。
        if (!GLOBAL_UI_SETTING_KEYS.includes(key)) continue;
        const local = readLocal(key);
        if (!local) continue;
        lastSynced.set(key, local);
        void push(key, local).catch(() => {
          if (lastSynced.get(key) === local) lastSynced.delete(key);
        });
      }
    })
    .catch(() => undefined)
    .finally(() => {
      hydrated = true;
      inflight = null;
    });
  return inflight;
}

/**
 * 保存一项界面配置：写入本地缓存（已由各模块完成）后同步到服务端。
 * 配置未变化（与服务端/上次保存值相同）时不重复提交；未登录或尚未完成首次加载时不提交。
 */
export function persistUiSetting(key: UiSettingKey, value: unknown): void {
  if (!hydrated || !authStorage.token()) return;
  const serialized = JSON.stringify(value);
  if (lastSynced.get(key) === serialized) return;
  lastSynced.set(key, serialized);
  void push(key, serialized).catch(() => {
    // 保存失败时清除基线，下次修改会重试。
    if (lastSynced.get(key) === serialized) lastSynced.delete(key);
  });
}

function normalizePrefs(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  Object.entries(value as Record<string, unknown>).forEach(([name, raw]) => {
    if (typeof raw === "string") result[name] = raw;
  });
  return result;
}

/** 读取某个桶（项目 key 或 GLOBAL_LIST_FILTER_BUCKET）的列表筛选偏好；旧版单桶 localStorage 键做兼容读取。 */
export function readListFilterPrefs(bucket: string): Record<string, string> {
  const raw = readLocal("list-filters");
  if (raw) {
    try {
      const map = JSON.parse(raw) as Record<string, unknown>;
      // 桶映射已存在时以它为准（服务端为准的完整快照）；仅在旧版本没有该映射时才回退单桶旧键。
      if (map && typeof map === "object" && !Array.isArray(map)) {
        return bucket in map ? normalizePrefs(map[bucket]) : {};
      }
    } catch {
      // 损坏的本地缓存按无数据处理，回退旧键。
    }
  }
  const legacyKey = bucket === GLOBAL_LIST_FILTER_BUCKET ? "jl:global-list-filters" : `jl:list-filters:${bucket}`;
  try {
    const legacy = window.localStorage.getItem(legacyKey);
    return legacy ? normalizePrefs(JSON.parse(legacy)) : {};
  } catch {
    return {};
  }
}

/** 保存某个桶的列表筛选偏好：更新本地桶映射，并同步整份 list-filters 到服务端（按用户隔离）。 */
export function saveListFilterPrefs(bucket: string, prefs: Record<string, string>): void {
  let map: Record<string, Record<string, string>> = {};
  const raw = readLocal("list-filters");
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        Object.entries(parsed).forEach(([name, value]) => {
          map[name] = normalizePrefs(value);
        });
      }
    } catch {
      map = {};
    }
  }
  const normalized = normalizePrefs(prefs);
  if (Object.keys(normalized).length > 0) map[bucket] = normalized;
  else delete map[bucket];
  writeLocal("list-filters", JSON.stringify(map));
  // 兼容旧版单桶键（其他代码/测试仍可能读取）；数据库中的 list-filters 才是唯一权威来源。
  try {
    const legacyKey = bucket === GLOBAL_LIST_FILTER_BUCKET ? "jl:global-list-filters" : `jl:list-filters:${bucket}`;
    window.localStorage.setItem(legacyKey, JSON.stringify(normalized));
  } catch {
    // 忽略本地存储不可用。
  }
  persistUiSetting("list-filters", map);
}

/** 仅供测试重置模块内状态。 */
export function __resetUiSettingsForTests(): void {
  hydrated = false;
  inflight = null;
  lastSynced.clear();
}
