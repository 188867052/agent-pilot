import { Avatar } from "./avatar";
import HeaderMenu from "./header-menu";
import type { UserDto } from "../lib/types";

interface UserBadgeProps {
  user: UserDto | null;
  accountEmail: string;
  onSignOut: () => void;
  /** 兼容旧调用方；AP-275 起菜单不再区分项目页与全局页。 */
  projectKey?: string;
}

/** 所有页面右上角统一展示当前用户与退出入口；资料未加载完成时先用邮箱占位。 */
export default function UserBadge({ user, accountEmail, onSignOut, projectKey }: UserBadgeProps) {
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
        {/* AP-295：右上角直接显示当前登录用户名称（如「管理员」）。 */}
        <span className="current-user-name">{displayName}</span>
      </span>
      <HeaderMenu onSignOut={onSignOut} />
    </div>
  );
}
