import { type CSSProperties, useId } from "react";

/** AP-107: 与站点 favicon 一致的机器人图标，用于 AP 项目所有徽标位置。 */
export function RobotIcon({ size = 20, label = "AP 机器人" }: { size?: number; label?: string }) {
  const gradientId = useId();
  return (
    <svg className="ap-robot-icon" width={size} height={size} viewBox="0 0 32 32" role="img" aria-label={label}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7c3aed" />
          <stop offset="1" stopColor="#2563eb" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#${gradientId})`} />
      <path d="M16 4.5v3.5" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
      <circle cx="16" cy="4.2" r="1.8" fill="#ffffff" />
      <rect x="7" y="9" width="18" height="15" rx="4" fill="#ffffff" />
      <circle cx="12.5" cy="15.5" r="2" fill="#2563eb" />
      <circle cx="19.5" cy="15.5" r="2" fill="#2563eb" />
      <path d="M12 20.5h8" fill="none" stroke="#7c3aed" strokeWidth="1.8" strokeLinecap="round" />
      <path d="M5 14.5v4M27 14.5v4" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** AP-107: AP 徽标统一显示机器人图标；保留隐藏 AP 文本便于无障碍读取与断言。 */
export function ApProjectIcon({ size = 20 }: { size?: number }) {
  return (
    <>
      <RobotIcon size={size} />
      <span className="sr-only">AP</span>
    </>
  );
}

/** AP-107: AP 项目的 Key 徽章统一渲染机器人图标，其他项目沿用原有字母配色徽章。 */
export function ApKeyBadge({ projectKey, accentStyle }: { projectKey: string; accentStyle?: CSSProperties }) {
  if (projectKey.toUpperCase() !== "AP") {
    return (
      <span className="project-key accent" style={accentStyle}>
        {projectKey}
      </span>
    );
  }
  return (
    <span
      className="project-key accent ap-robot-badge"
      style={{ ...accentStyle, background: "transparent", padding: 0 }}
    >
      <ApProjectIcon size={22} />
    </span>
  );
}
