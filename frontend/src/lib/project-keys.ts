import { useProjects } from "../hooks/use-project-data";

// AP-136: issue key 自动链接必须依据后端真实项目标识，不能仅靠正则匹配
// （否则 UTF-8 这类编码/版本号会被误判成 UTF 项目的 issue 链接）。
const STORAGE_KEY = "jl:project-keys";
const ISSUE_KEY_PATTERN = /^([A-Z][A-Z0-9_]*)-(\d+)$/;

let cachedKeys: ReadonlySet<string> = new Set();

function readStoredKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return new Set(
        parsed.filter((item): item is string => typeof item === "string").map((item) => item.trim().toUpperCase()),
      );
    }
  } catch {
    // 隐私模式或损坏缓存时忽略。
  }
  return new Set();
}

export function getProjectKeys(): ReadonlySet<string> {
  if (cachedKeys.size === 0) cachedKeys = readStoredKeys();
  return cachedKeys;
}

export function registerProjectKeys(keys: readonly string[]): void {
  const next = new Set(keys.map((key) => key.trim().toUpperCase()).filter(Boolean));
  cachedKeys = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // 隐私模式忽略。
  }
}

export function isProjectIssueKey(candidate: string, keys?: ReadonlySet<string> | readonly string[]): boolean {
  const match = ISSUE_KEY_PATTERN.exec(candidate);
  if (!match) return false;
  const projectKey = match[1];
  if (keys) {
    return keys instanceof Set
      ? keys.has(projectKey)
      : Array.from(keys).some((key) => String(key).toUpperCase() === projectKey);
  }
  return getProjectKeys().has(projectKey);
}

/** 组件中同步真实项目标识；useProjects 已由 react-query 共享缓存，不产生额外请求。 */
export function useProjectKeys(): ReadonlySet<string> {
  const { data } = useProjects();
  if (data) {
    const current = getProjectKeys();
    const same = current.size === data.length && data.every((project) => current.has(project.key.toUpperCase()));
    if (!same) registerProjectKeys(data.map((project) => project.key));
  }
  return getProjectKeys();
}
