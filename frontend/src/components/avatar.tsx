import { memo } from "react";
import { avatarColorFor } from "../lib/avatar-color";
import { initials } from "../lib/format";

interface AvatarUser {
  displayName: string;
  avatarColor: string;
  email?: string;
}

interface AvatarProps {
  user?: AvatarUser | null;
  size?: number;
  title?: string;
  role?: string;
  /** 传 null 可关闭 tooltip（例如用户资料尚未加载完成时避免重复展示占位邮箱）。 */
  tooltip?: string | null;
}

/** 圆形头像徽章；悬停显示含姓名、邮箱（及可选角色）的 tooltip。AP-309：memo 化，列表行 / 看板卡片重渲染时跳过未变化的头像。 */
export const Avatar = memo(function Avatar({ user, size = 24, title, role, tooltip }: AvatarProps) {
  const style = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.42)) };
  const displayName = title ?? user?.displayName ?? "未分配";
  const tooltipText = tooltip === null ? "" : (tooltip ?? [displayName, user?.email, role].filter(Boolean).join(" · "));

  return (
    <span
      className="avatar-tooltip-host"
      role="img"
      aria-label={tooltipText}
      tabIndex={tooltip === null ? undefined : 0}
    >
      {user ? (
        <span className="avatar" style={{ ...style, background: avatarColorFor(user) }} aria-hidden="true">
          {initials(user.displayName)}
        </span>
      ) : (
        <span className="avatar avatar-empty" style={style} aria-hidden="true">
          ?
        </span>
      )}
      {tooltip === null ? null : (
        <span className="avatar-tooltip" role="tooltip">
          <strong>{displayName}</strong>
          {user?.email ? <span>{user.email}</span> : null}
          {role ? <span>{role}</span> : null}
        </span>
      )}
    </span>
  );
});
