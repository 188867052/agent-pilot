import { useEffect, useState } from "react";

/**
 * 看板每列每页显示条数：按视口高度估算列内可容纳的卡片数，尽量不出现纵向滚动条。
 * 卡片约 118px（含间距），列头 + 分页条约 120px，顶部导航约 60px。
 * 结果限制在 5–30 之间；无 window（SSR/测试）时退回 20。
 */
const CARD_HEIGHT = 118;
const COLUMN_CHROME = 150;
const MIN_SIZE = 5;
const MAX_SIZE = 30;
const FALLBACK = 20;

function computePageSize(): number {
  if (typeof window === "undefined" || typeof window.innerHeight !== "number") return FALLBACK;
  const available = window.innerHeight - COLUMN_CHROME - 60;
  const size = Math.floor(available / CARD_HEIGHT);
  return Math.max(MIN_SIZE, Math.min(MAX_SIZE, size));
}

export function useBoardPageSize(): number {
  const [pageSize, setPageSize] = useState(computePageSize);

  useEffect(() => {
    const onResize = () => setPageSize(computePageSize());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return pageSize;
}
