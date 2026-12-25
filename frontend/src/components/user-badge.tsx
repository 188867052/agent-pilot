import { Avatar } from "./avatar";
import HeaderMenu from "./header-menu";
import type { UserDto } from "../lib/types";

interface UserBadgeProps {
  user: UserDto | null;
  accountEmail: string;
  onSignOut: () => void;
  /** AP-231：项目页 / 工单详情页传入 projectKey，右上角显示三点「导航栏设置」菜单。 */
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
        <span>{displayName}</span>
      </span>
      <button type="button" className="button ghost small" onClick={onSignOut}>
        退出
      </button>
      {projectKey ? <HeaderMenu projectKey={projectKey} /> : null}
    </div>
  );
}
