import { beforeEach, describe, expect, it } from "vitest";
import {
  customStatusLabel,
  DEFAULT_STATUS_CONFIG,
  defaultStatusDisplayName,
  getStatusConfig,
  isStatusEnabled,
  resolveDisplayStatusLabel,
  STATUS_CATEGORIES,
  saveStatusConfig,
  statusDisplayNameByLabel,
} from "./status-config";

describe("status-config", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("AP-204: STATUS_CATEGORIES 与默认标签保持与后端列定义一致", () => {
    expect(STATUS_CATEGORIES).toEqual([
      "Draft",
      "Todo",
      "InProgress",
      "WaitingReply",
      "PendingRelease",
      "Testing",
      "PendingReview",
      "Closed",
    ]);
    expect(getStatusConfig().labels.WaitingReply).toBe("待回复");
    expect(getStatusConfig().labels.Todo).toBe("待办");
    expect(STATUS_CATEGORIES.every((category) => isStatusEnabled(category))).toBe(true);
  });

  it("AP-293: statsHideZero 默认关闭，保存后可持久化读取", () => {
    expect(getStatusConfig().statsHideZero).toBe(false);
    saveStatusConfig({ ...DEFAULT_STATUS_CONFIG, statsHideZero: true });
    expect(getStatusConfig().statsHideZero).toBe(true);
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
    expect(getStatusConfig().statsHideZero).toBe(false);
  });

  it("AP-138: 保存后自定义显示名称与启用开关生效", () => {
    saveStatusConfig({
      labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理", InProgress: "   " },
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled, Closed: false },
    });
    expect(getStatusConfig().labels.Todo).toBe("待处理");
    expect(getStatusConfig().labels.InProgress).toBe("进行中");
    expect(isStatusEnabled("Todo")).toBe(true);
    expect(isStatusEnabled("Closed")).toBe(false);
    expect(getStatusConfig().enabled.Closed).toBe(false);
  });

  it("恢复默认后状态配置回到初始值", () => {
    saveStatusConfig({
      labels: { ...DEFAULT_STATUS_CONFIG.labels, Draft: "草稿" },
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled, Draft: false },
    });
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
    expect(getStatusConfig().labels.Draft).toBe("草稿");
    expect(isStatusEnabled("Draft")).toBe(true);
  });

  it("AP-141: resolveDisplayStatusLabel 设置文字优先，未设置时回退中文映射", () => {
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "Todo", "To Do")).toBe("待办");
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "Closed", "Closed")).toBe("已关闭");
    expect(
      resolveDisplayStatusLabel(
        { ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理" } },
        "Todo",
        "To Do",
      ),
    ).toBe("待处理");
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "PendingReview", "Pending Verification")).toBe("待验收");
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "PendingRelease", "Pending Release")).toBe("待发布");
    expect(
      resolveDisplayStatusLabel(
        { ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, PendingReview: "已归档" } },
        "PendingReview",
        "Pending Review",
      ),
    ).toBe("已归档");
  });

  it("AP-204: customStatusLabel 只返回用户自定义文字", () => {
    expect(customStatusLabel(DEFAULT_STATUS_CONFIG, "Todo")).toBeUndefined();
    expect(
      customStatusLabel({ ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "  " } }, "Todo"),
    ).toBeUndefined();
    expect(
      customStatusLabel(
        { ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理" } },
        "Todo",
      ),
    ).toBe("待处理");
  });

  it("AP-204: defaultStatusDisplayName 给设置面板提供统一中文名", () => {
    expect(defaultStatusDisplayName("Draft")).toBe("草稿");
    expect(defaultStatusDisplayName("Todo")).toBe("待办");
    expect(defaultStatusDisplayName("InProgress")).toBe("进行中");
    expect(defaultStatusDisplayName("PendingRelease")).toBe("待发布");
    expect(defaultStatusDisplayName("PendingReview")).toBe("待验收");
    expect(defaultStatusDisplayName("Closed")).toBe("已关闭");
  });

  it("AP-204: statusDisplayNameByLabel 按英文列名反查类别统一显示", () => {
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "Todo")).toBe("待办");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "To Do")).toBe("待办");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "Pending Verification")).toBe("待验收");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "Pending Review")).toBe("待验收");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "Pending Release")).toBe("待发布");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "In Progress")).toBe("进行中");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "QA 验证")).toBe("QA 验证");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, null)).toBeNull();
    expect(
      statusDisplayNameByLabel(
        { ...DEFAULT_STATUS_CONFIG, labels: { ...DEFAULT_STATUS_CONFIG.labels, Todo: "待处理" } },
        "To Do",
      ),
    ).toBe("待处理");
  });

  it("AP-222: 历史保存的英文默认显示名自动迁移为中文，自定义中文不受影响", () => {
    localStorage.setItem(
      "jl:status-config",
      JSON.stringify({
        labels: { Draft: "Draft", Todo: "To Do", InProgress: "In Progress", Done: "待验证", Closed: "Closed" },
        enabled: { Draft: true, Todo: true, InProgress: true, Done: true, Closed: true },
      }),
    );
    const cfg = getStatusConfig();
    expect(cfg.labels.Draft).toBe("草稿");
    expect(cfg.labels.Todo).toBe("待办");
    expect(cfg.labels.InProgress).toBe("进行中");
    expect(cfg.labels.Closed).toBe("已关闭");
    expect(cfg.labels.PendingReview).toBe("待验证");
    expect(customStatusLabel(cfg, "PendingReview")).toBe("待验证");
    expect(statusDisplayNameByLabel(cfg, "Pending Review")).toBe("待验证");
    expect(statusDisplayNameByLabel(cfg, "Done")).toBe("待验证");
  });
});
