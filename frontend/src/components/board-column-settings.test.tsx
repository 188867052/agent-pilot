import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import BoardColumnSettings from "./board-column-settings";
import { DEFAULT_STATUS_CONFIG, getStatusConfig, saveStatusConfig } from "../lib/status-config";

const categories = [
  { category: "Todo" as const, name: "Todo" },
  { category: "InProgress" as const, name: "In Progress" },
  { category: "Closed" as const, name: "Closed" }
];

describe("AP-284 看板状态卡片显示设置", () => {
  beforeEach(() => {
    localStorage.clear();
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
  });

  it("点击设置图标弹出状态列表，取消勾选后隐藏对应状态并持久化", () => {
    render(<BoardColumnSettings categories={categories} />);
    expect(screen.queryByRole("dialog", { name: "状态卡片显示设置" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "状态卡片显示设置" }));
    expect(screen.getByRole("dialog", { name: "状态卡片显示设置" })).toBeTruthy();

    const todo = screen.getByRole("checkbox", { name: "显示状态：待办" }) as HTMLInputElement;
    expect(todo.checked).toBe(true);
    fireEvent.click(todo);
    expect(getStatusConfig().enabled.Todo).toBe(false);
    expect((screen.getByRole("checkbox", { name: "显示状态：待办" }) as HTMLInputElement).checked).toBe(false);
    expect(getStatusConfig().enabled.InProgress).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "全部显示" }));
    expect(getStatusConfig().enabled.Todo).toBe(true);
  });

  it("至少保留一个显示的状态列，最后一个不可取消", () => {
    saveStatusConfig({
      ...DEFAULT_STATUS_CONFIG,
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled, Todo: false, InProgress: false, WaitingReply: false, PendingRelease: false, PendingReview: false, Closed: true }
    });
    render(<BoardColumnSettings categories={categories} />);
    fireEvent.click(screen.getByRole("button", { name: "状态卡片显示设置" }));
    const closed = screen.getByRole("checkbox", { name: "显示状态：已关闭" }) as HTMLInputElement;
    expect(closed.checked).toBe(true);
    expect(closed.disabled).toBe(true);
    fireEvent.click(closed);
    expect(getStatusConfig().enabled.Closed).toBe(true);
  });
});
