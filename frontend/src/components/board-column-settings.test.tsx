import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { getBoardColumnPageSize } from "../lib/board-column-pagination";
import { getBoardColumnsConfig, isBoardColumnVisible, saveBoardColumnsConfig } from "../lib/board-columns";
import { DEFAULT_STATUS_CONFIG, getStatusConfig, saveStatusConfig } from "../lib/status-config";
import BoardColumnSettings from "./board-column-settings";

const categories = [
  { category: "Todo" as const, name: "Todo" },
  { category: "InProgress" as const, name: "In Progress" },
  { category: "Closed" as const, name: "Closed" },
];

describe("AP-284 看板状态卡片显示设置", () => {
  beforeEach(() => {
    localStorage.clear();
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
    saveBoardColumnsConfig({ hidden: [] });
  });

  it("点击设置图标弹出状态列表，取消勾选后隐藏对应状态并写入独立配置", () => {
    render(<BoardColumnSettings categories={categories} />);
    expect(screen.queryByRole("dialog", { name: "状态卡片显示设置" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "状态卡片显示设置" }));
    expect(screen.getByRole("dialog", { name: "状态卡片显示设置" })).toBeTruthy();

    const todo = screen.getByRole("checkbox", { name: "显示状态：待办" }) as HTMLInputElement;
    expect(todo.checked).toBe(true);
    fireEvent.click(todo);
    expect(isBoardColumnVisible(getBoardColumnsConfig(), "Todo")).toBe(false);
    expect(getBoardColumnsConfig().hidden).toEqual(["Todo"]);
    // AP-284/AP-294：不再改写全局 status-config.enabled，避免影响详情页状态下拉。
    expect(getStatusConfig().enabled.Todo).toBe(true);
    expect((screen.getByRole("checkbox", { name: "显示状态：待办" }) as HTMLInputElement).checked).toBe(false);

    expect(localStorage.getItem("jl:board-columns")).toContain("Todo");
    fireEvent.click(screen.getByRole("button", { name: "全部显示" }));
    expect(getBoardColumnsConfig().hidden).toEqual([]);
  });

  it("至少保留一个显示的状态列，最后一个不可取消", () => {
    saveBoardColumnsConfig({
      hidden: ["Draft", "Todo", "InProgress", "WaitingReply", "PendingRelease", "Testing", "PendingReview"],
    });
    render(<BoardColumnSettings categories={categories} />);
    fireEvent.click(screen.getByRole("button", { name: "状态卡片显示设置" }));
    const closed = screen.getByRole("checkbox", { name: "显示状态：已关闭" }) as HTMLInputElement;
    expect(closed.checked).toBe(true);
    expect(closed.disabled).toBe(true);
    fireEvent.click(closed);
    expect(isBoardColumnVisible(getBoardColumnsConfig(), "Closed")).toBe(true);
  });

  it("AP-363：设置弹窗可配置每页显示状态数并持久化", () => {
    render(<BoardColumnSettings categories={categories} />);
    fireEvent.click(screen.getByRole("button", { name: "状态卡片显示设置" }));
    const select = screen.getByRole("combobox", { name: "每页显示状态数" }) as HTMLSelectElement;
    expect(select.value).toBe("5");
    fireEvent.change(select, { target: { value: "3" } });
    expect(getBoardColumnPageSize()).toBe(3);
    expect(localStorage.getItem("jl:board-column-pagination")).toBe('{"pageSize":3}');
  });

  it("AP-284 迁移：首次读取时继承旧版 status-config.enabled 中的隐藏列", () => {
    localStorage.removeItem("jl:board-columns");
    saveStatusConfig({
      ...DEFAULT_STATUS_CONFIG,
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled, PendingRelease: false, Closed: false },
    });
    expect(getBoardColumnsConfig().hidden).toEqual(["PendingRelease", "Closed"]);
  });
});
