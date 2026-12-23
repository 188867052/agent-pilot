import type { CSSProperties } from "react";

/**
 * AP-68: 根据项目 Key 的字母稳定计算一个强调色，
 * 保证不同项目徽章颜色不同、同一项目在页面各处颜色一致。
 */
export function projectAccentColor(key: string): string {
  const normalized = (key || "PROJECT").toUpperCase();
  let hash = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 31 + normalized.charCodeAt(index)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue} 72% 46%)`;
}

export function projectAccentStyle(key: string): CSSProperties {
  return { "--project-accent": projectAccentColor(key) } as CSSProperties;
}
