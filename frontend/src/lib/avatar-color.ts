/**
 * AP-123：按用户邮箱推导稳定的头像底色。
 *
 * 后端 AvatarColor 字段历史上都是同一个蓝色，不同用户的头像无法区分；
 * 邮箱是唯一且稳定的标识（不看角色、不受显示名重名影响），因此用邮箱哈希换算成 HSL 颜色，
 * 保证「同一用户颜色永远一致、不同用户颜色基本不重复」，且不依赖接口是否下发 AvatarColor。
 *
 * 用 HSL 而不是固定调色板：12 色调色板在 10 来个账号时就容易撞色，而色相有 360 档，
 * 再叠加饱和度/明度扰动后，实际账号几乎不会撞色；明度固定压到 42%~49%，保证白色首字母的对比度。
 */

/** 无邮箱时的兜底色（与历史默认色一致）。 */
export const DEFAULT_AVATAR_COLOR = "#2563eb";

/** FNV-1a 32 位哈希：实现简单、跨浏览器结果一致，避免依赖 locale。 */
function hashEmail(email: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < email.length; index += 1) {
    hash ^= email.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/**
 * 头像底色：优先用邮箱推导；没有邮箱时退回接口给的 avatarColor；都没有则用默认蓝。
 * 邮箱统一小写去空格，保证 `Agent@SSO.com` 与 `agent@sso.com` 得到同一种颜色。
 */
export function avatarColorFor(user?: { email?: string | null; avatarColor?: string | null } | null): string {
  const email = user?.email?.trim().toLowerCase();
  if (!email) return user?.avatarColor || DEFAULT_AVATAR_COLOR;
  const hash = hashEmail(email);
  const hue = hash % 360;
  const saturation = 62 + ((hash >>> 7) % 14);
  const lightness = 42 + ((hash >>> 15) % 8);
  return `hsl(${hue} ${saturation}% ${lightness}%)`;
}
