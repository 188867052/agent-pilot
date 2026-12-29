import { useEffect, useRef, useState } from "react";
import { RichText } from "../../components/rich-text";

/** AP-306：从 IssuePage 抽出的可折叠描述展示框（AP-255 / AP-278）。 */
/** AP-255: 描述框折叠高度阈值（px）。查看态内容超过该高度即折叠，只露出前几行。 */
export const DESCRIPTION_COLLAPSE_HEIGHT = 220;

/**
 * AP-255: 可折叠的描述展示框。
 * - 内容高度超过阈值时默认折叠（受 max-height 限制 + 底部渐隐），点「展开全部 / 收起」切换；
 * - 查看态不再保留固定最小高度：描述较短时框体随内容收缩，下方不再显示空白区域。
 */
export function CollapsibleDescription({ html }: { html: string }) {
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  // AP-278: 折叠开关整页只保留一个，按描述框与视口中线的相对位置决定放在框上方还是下方。
  const [toggleBelow, setToggleBelow] = useState(true);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const measure = () => {
      setOverflow(el.scrollHeight > DESCRIPTION_COLLAPSE_HEIGHT + 1);
    };
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(el);
    }
    return () => observer?.disconnect();
  }, [html]);

  // AP-278: 滚动 / 缩放时重新判断唯一开关的位置——描述框在上半屏时放下方离中线更近，
  // 在（或越过）下半屏时放上方离中线更近，页面不再同时出现两个开关。
  useEffect(() => {
    if (!overflow) return;
    const update = () => {
      const el = bodyRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const center = rect.top + rect.height / 2;
      setToggleBelow(center <= window.innerHeight / 2);
    };
    update();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
    };
  }, [overflow, html, expanded]);

  const collapsed = overflow && !expanded;
  // AP-278: 折叠开关改为图标按钮（展开=向下箭头，收起=向上箭头），名称仍由 aria-label / title 提供。
  const toggleButton = (
    <button
      type="button"
      className="description-collapse-toggle"
      aria-label={expanded ? "收起" : "展开全部"}
      title={expanded ? "收起" : "展开全部"}
      aria-expanded={expanded}
      onClick={() => setExpanded((value) => !value)}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {expanded ? <path d="M6 15l6-6 6 6" /> : <path d="M6 9l6 6 6-6" />}
      </svg>
    </button>
  );
  return (
    <div className="issue-description-collapse">
      {overflow && !toggleBelow ? toggleButton : null}
      <div
        className={`issue-description-view${collapsed ? " is-collapsed" : ""}${overflow ? " is-collapsible" : ""}`}
        data-collapsed={collapsed ? "true" : "false"}
      >
        <div className="issue-description-body" ref={bodyRef}>
          <RichText value={html} />
        </div>
      </div>
      {overflow && toggleBelow ? toggleButton : null}
    </div>
  );
}
