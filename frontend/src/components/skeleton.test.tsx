import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { BoardSkeleton, ListSkeleton } from "./skeleton";

describe("AP-306 骨架屏", () => {
  it("列表骨架屏按行数渲染并标记加载中", () => {
    const { container } = render(<ListSkeleton rows={4} />);
    expect(screen.getByRole("status").getAttribute("aria-label")).toBe("列表加载中");
    expect(container.querySelectorAll(".skeleton-row")).toHaveLength(4);
  });

  it("看板骨架屏按列数渲染", () => {
    const { container } = render(<BoardSkeleton columns={3} cards={2} />);
    expect(container.querySelectorAll(".skeleton-column")).toHaveLength(3);
    expect(container.querySelectorAll(".skeleton-card")).toHaveLength(6);
  });
});
