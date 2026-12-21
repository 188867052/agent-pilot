import { initials } from "../lib/format";

interface AvatarUser {
  displayName: string;
  avatarColor: string;
}

export function Avatar({ user, size = 24, title }: { user?: AvatarUser | null; size?: number; title?: string }) {
  const style = { width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.42)) };

  if (!user) {
    return (
      <span className="avatar avatar-empty" style={style} title={title ?? "未分配"}>
        ?
      </span>
    );
  }

  return (
    <span className="avatar" style={{ ...style, background: user.avatarColor }} title={title ?? user.displayName}>
      {initials(user.displayName)}
    </span>
  );
}
