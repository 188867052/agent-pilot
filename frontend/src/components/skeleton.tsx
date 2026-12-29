/** AP-306：列表 / 看板首屏骨架屏。 */
export function SkeletonLine({ width = "100%" }: { width?: string }) {
  return <span className="skeleton skeleton-line" style={{ width }} aria-hidden="true" />;
}

export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="skeleton-list" role="status" aria-busy="true" aria-label="列表加载中">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="skeleton-row" key={index}>
          <SkeletonLine width={`${28 + ((index * 13) % 34)}%`} />
          <SkeletonLine width={`${14 + ((index * 7) % 12)}%`} />
          <SkeletonLine width="10%" />
        </div>
      ))}
      <span className="sr-only">正在加载…</span>
    </div>
  );
}

export function BoardSkeleton({ columns = 4, cards = 3 }: { columns?: number; cards?: number }) {
  return (
    <div className="skeleton-board" role="status" aria-busy="true" aria-label="看板加载中">
      {Array.from({ length: columns }).map((_, column) => (
        <div className="skeleton-column" key={column}>
          <SkeletonLine width="52%" />
          {Array.from({ length: cards }).map((__, card) => (
            <div className="skeleton-card" key={card}>
              <SkeletonLine width={`${58 + ((card * 11) % 30)}%`} />
              <SkeletonLine width="36%" />
            </div>
          ))}
        </div>
      ))}
      <span className="sr-only">正在加载…</span>
    </div>
  );
}
