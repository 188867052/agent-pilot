import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_STATUS_CONFIG,
  STATUS_CATEGORIES,
  getStatusConfig,
  isStatusEnabled,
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
});
