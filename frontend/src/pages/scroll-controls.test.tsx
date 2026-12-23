import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import ScrollControls from "../components/scroll-controls";

describe("AP-81 右侧返回顶部/底部按钮", () => {
  it("点击返回顶部滚动到 0，点击返回底部滚动到页面末尾", () => {
    const scrollTo = vi.fn();
    Object.defineProperty(window, "scrollTo", { value: scrollTo, configurable: true });
    Object.defineProperty(document.documentElement, "scrollHeight", { value: 2400, configurable: true });

    render(<ScrollControls />);
    fireEvent.click(screen.getByRole("button", { name: "返回顶部" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });

    fireEvent.click(screen.getByRole("button", { name: "返回底部" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 2400, behavior: "smooth" });
  });
});
