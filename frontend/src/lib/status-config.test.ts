import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_STATUS_CONFIG,
  STATUS_CATEGORIES,
  getStatusConfig,
  isStatusEnabled,
  resolveDisplayStatusLabel,
  resolveStatLabel,
  resolveStatusLabel,
  saveStatusConfig,
  statusLabel
} from "./status-config";

describe("status-config", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("默认与后端列定义保持一致", () => {
    expect(STATUS_CATEGORIES).toEqual(["Draft", "Todo", "InProgress", "Done", "Closed"]);
    expect(statusLabel("Todo")).toBe("To Do");
    expect(statusLabel("InProgress")).toBe("In Progress");
    expect(STATUS_CATEGORIES.every((category) => isStatusEnabled(category))).toBe(true);
  });

  it("AP-138: 保存后自定义显示名称与启用开关生效", () => {
    saveStatusConfig({
      labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理", InProgress: "   " },
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled, Closed: false }
    });
    expect(statusLabel("Todo")).toBe("待处理");
    expect(statusLabel("InProgress")).toBe("In Progress");
    expect(isStatusEnabled("Todo")).toBe(true);
    expect(isStatusEnabled("Closed")).toBe(false);
    expect(getStatusConfig().enabled.Closed).toBe(false);
  });

  it("恢复默认后状态配置回到初始值", () => {
    saveStatusConfig({
      labels: { ...DEFAULT_STATUS_CONFIG.labels, Draft: "草稿" },
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled, Draft: false }
    });
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
    expect(statusLabel("Draft")).toBe("Draft");
    expect(isStatusEnabled("Draft")).toBe(true);
  });

  it("AP-143: resolveStatusLabel 配置标签优先，缺省时回退列原名", () => {
    expect(resolveStatusLabel(DEFAULT_STATUS_CONFIG, "Todo", "待办")).toBe("To Do");
    expect(resolveStatusLabel({ ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理" } }, "Todo", "待办")).toBe("待处理");
    expect(resolveStatusLabel({ ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "  " } }, "Todo", "待办")).toBe("待办");
  });

  it("AP-141: resolveDisplayStatusLabel 设置文字优先，未设置时回退中文映射", () => {
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "Todo", "To Do")).toBe("待办");
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "Closed", "Closed")).toBe("已关闭");
    expect(
      resolveDisplayStatusLabel({ ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理" } }, "Todo", "To Do")
    ).toBe("待处理");
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "Done", "Done")).toBe("已完成");
    expect(
      resolveDisplayStatusLabel({ ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Done: "已归档" } }, "Done", "Done")
    ).toBe("已归档");
  });

  it("AP-143: resolveStatLabel 默认 To Do 显示 TODO，自定义后跟随配置", () => {
    expect(resolveStatLabel(DEFAULT_STATUS_CONFIG, "Todo")).toBe("TODO");
    expect(resolveStatLabel(DEFAULT_STATUS_CONFIG, "InProgress")).toBe("In Progress");
    expect(resolveStatLabel(DEFAULT_STATUS_CONFIG, "Closed")).toBe("Closed");
    expect(resolveStatLabel({ ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理" } }, "Todo")).toBe("待处理");
  });
});
