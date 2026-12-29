const NAIVE_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/;

/**
 * 服务端的 DateTime 有两种输出：新写入的数据带 Z，数据库读出的历史数据不带时区。
 * 统一按 UTC 解析，避免浏览器把不带时区的时间当成本地时间导致时差。
 */
export function parseServerDate(value?: string | null): Date | null {
  if (!value) return null;
  const normalized = NAIVE_UTC.test(value) ? `${value}Z` : value;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** yyyy-MM-dd（用于 <input type="date"> 与图表轴）。 */
export function formatDateInput(value?: string | null): string {
  const date = parseServerDate(value);
  if (!date) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** 5 月 12 日 */
export function formatMonthDay(value?: string | null): string {
  const date = parseServerDate(value);
  if (!date) return "—";
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

/** AP-113：5 月 12 日 14:30（精确到分钟） */
export function formatMonthDayTime(value?: string | null): string {
  const date = parseServerDate(value);
  if (!date) return "—";
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 2026-05-12 14:30 */
export function formatDateTime(value?: string | null): string {
  const date = parseServerDate(value);
  if (!date) return "—";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/**
 * AP-309：相对时间公共计算（formatRelative 与 formatListTime 原先各写了一遍分钟/小时/天换算）。
 * 1 分钟内「刚刚」、1 小时内「xx 分钟前」、24 小时内「xx 小时前」、7 天内「xx 天前」；
 * 更早返回 null，由调用方决定绝对时间格式。yesterdayLabel 为 true 时 1 天前显示「昨天」（formatRelative 口径）。
 */
function elapsedText(date: Date, yesterdayLabel = false): string | null {
  const minutes = Math.floor((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes} 分钟前`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;

  const days = Math.floor(hours / 24);
  if (days === 1 && yesterdayLabel) return "昨天";
  if (days < 7) return `${days} 天前`;
  return null;
}

/** 刚刚 / 12 分钟前 / 3 小时前 / 昨天 / 4 天前 / 具体日期 */
export function formatRelative(value?: string | null): string {
  const date = parseServerDate(value);
  if (!date) return "—";
  return elapsedText(date, true) ?? formatMonthDay(value);
}

/**
 * AP-238：列表时间列——时间较短显示相对时间（xx 分钟前 / xx 小时前 / xx 天前），
 * 超过 7 天显示具体月日与时间（如 12 月 20 日 09:36）。
 */
export function formatListTime(value?: string | null): string {
  const date = parseServerDate(value);
  if (!date) return "—";
  return elapsedText(date) ?? formatMonthDayTime(value);
}

/** 头像文字：中文取首字，英文取首字母（最多两位）。 */
export function initials(name?: string | null): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "?";
  if (/[\u4e00-\u9fa5]/.test(trimmed[0])) return trimmed[0];
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export function formatFileSize(bytes?: number | null): string {
  const size = bytes ?? 0;
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

/** 距离结束日期还有几天（负数表示已过期）。 */
export function daysUntil(value?: string | null): number | null {
  const date = parseServerDate(value);
  if (!date) return null;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const target = new Date(date);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - startOfToday.getTime()) / 86400000);
}
