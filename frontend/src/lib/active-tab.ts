import { useEffect, useState } from "react";

/** AP-155: Tab 隐藏或窗口失去焦点时暂停所有定时刷新，避免后台标签页继续请求数据。 */
export function useActiveTab(): boolean {
  const [active, setActive] = useState(() => (typeof document === "undefined" ? true : !document.hidden));

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    let blurred = false;
    const evaluate = () => setActive(!document.hidden && !blurred);
    const onBlur = () => {
      blurred = true;
      evaluate();
    };
    const onFocus = () => {
      blurred = false;
      evaluate();
    };
    const onVisibility = () => {
      blurred = document.hidden;
      evaluate();
    };
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    evaluate();
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return active;
}
