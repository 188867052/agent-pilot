import { useEffect, useState } from "react";

/** AP-81: 仅当页面出现上下滚动条时，在右侧显示返回顶部与返回底部按钮。 */
export default function ScrollControls() {
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const update = () => setScrollable(document.documentElement.scrollHeight > window.innerHeight + 1);
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(update) : null;
    observer?.observe(document.body);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, []);

  if (!scrollable) return null;

  const scrollToTop = () => window.scrollTo({ top: 0, behavior: "smooth" });
  const scrollToBottom = () => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });

  return (
    <div className="page-scroll-controls" role="group" aria-label="页面滚动控制">
      <button
        type="button"
        className="scroll-control-button"
        aria-label="返回顶部"
        title="返回顶部"
        onClick={scrollToTop}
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
          <path d="m6 15 6-6 6 6" />
        </svg>
      </button>
      <button
        type="button"
        className="scroll-control-button"
        aria-label="返回底部"
        title="返回底部"
        onClick={scrollToBottom}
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
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
    </div>
  );
}
