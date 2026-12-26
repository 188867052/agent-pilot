import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RelativeTime } from "./relative-time";

describe("RelativeTime (AP-238)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("时间较短显示相对时间，hover 时显示具体时间 tooltip", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 10, 30));
    const value = new Date(2026, 11, 26, 10, 14).toISOString();

    render(<RelativeTime value={value} />);
    const cell = document.querySelector(".relative-time") as HTMLElement;
    expect(cell.textContent).toBe("16 分钟前");
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.mouseEnter(cell);
    expect(screen.getByRole("tooltip").textContent).toBe("2026-12-26 10:14");
    expect(cell.getAttribute("aria-label")).toBe("16 分钟前（2026-12-26 10:14）");

    fireEvent.mouseLeave(cell);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("较旧的时间显示具体月日时间，悬停给出完整日期", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 10, 30));
    const value = new Date(2026, 11, 10, 9, 5).toISOString();

    render(<RelativeTime value={value} />);
    const cell = document.querySelector(".relative-time") as HTMLElement;
    expect(cell.textContent).toBe("12 月 10 日 09:05");
    fireEvent.focus(cell);
    expect(screen.getByRole("tooltip").textContent).toBe("2026-12-10 09:05");
  });

  it("空值显示占位符且不弹 tooltip", () => {
    render(<RelativeTime value={null} />);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    expect(document.body.textContent).toBe("—");
  });
});
