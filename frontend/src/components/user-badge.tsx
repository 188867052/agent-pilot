import { Avatar } from "./avatar";
import type { UserDto } from "../lib/types";

interface UserBadgeProps {
  user: UserDto | null;
  accountEmail: string;
  onSignOut: () => void;
}

/** 所有页面右上角统一展示当前用户与退出入口；资料未加载完成时先用邮箱占位。 */
export default function UserBadge({ user, accountEmail, onSignOut }: UserBadgeProps) {
  const displayName = user?.displayName || accountEmail || "用户";
  const avatarUser = user ?? {
    id: 0,
    email: accountEmail || "user@localhost",
    displayName,
    avatarColor: "#2563eb"
  };

  return (
    <div className="app-header-right">
      <span className="current-user">
        <Avatar user={avatarUser} size={26} tooltip={user ? undefined : null} />
        <span>{displayName}</span>
      </span>
      <button type="button" className="button ghost small" onClick={onSignOut}>
        退出
      </button>
    </div>
  );
}
