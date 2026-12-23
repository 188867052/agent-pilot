/** AP-81: 页面右侧固定提供返回顶部与返回底部按钮。 */
export default function ScrollControls() {
  const scrollToTop = () => window.scrollTo({ top: 0, behavior: "smooth" });
  const scrollToBottom = () =>
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });

  return (
    <div className="page-scroll-controls" aria-label="页面滚动控制">
      <button
        type="button"
        className="scroll-control-button"
        aria-label="返回顶部"
        title="返回顶部"
        onClick={scrollToTop}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
    </div>
  );
}
