import { memo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { formatDateTime, formatListTime } from "../lib/format";

interface RelativeTimeProps {
  value?: string | null;
  className?: string;
}

/**
 * AP-238：问题列表的时间单元格。
 * 时间较短显示相对时间（xx 分钟/小时/天前），鼠标悬停或键盘聚焦时显示具体时间 tooltip。
 * tooltip 通过 portal 挂到 body 并使用 fixed 定位，避免被表格滚动容器裁切。
 * AP-309：memo 化——列表行重渲染时 value / className 不变则跳过。
 */
export const RelativeTime = memo(function RelativeTime({ value, className }: RelativeTimeProps) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  const text = formatListTime(value);
  const exact = formatDateTime(value);

  if (text === "—") {
    return <span className={className}>—</span>;
  }

  const show = () => {
    const rect = anchorRef.current?.getBoundingClientRect();
    if (rect) setAnchor({ x: rect.left + rect.width / 2, y: rect.top });
  };
  const hide = () => setAnchor(null);

  return (
    <>
      <span
        ref={anchorRef}
        className={`relative-time${className ? ` ${className}` : ""}`}
        role="img"
        aria-label={`${text}（${exact}）`}
        onMouseEnter={show}
        onMouseLeave={hide}
        onFocus={show}
        onBlur={hide}
      >
        {text}
      </span>
      {anchor
        ? createPortal(
            <span className="time-tooltip" role="tooltip" style={{ left: anchor.x, top: anchor.y }}>
              {exact}
            </span>,
            document.body,
          )
        : null}
    </>
  );
});
