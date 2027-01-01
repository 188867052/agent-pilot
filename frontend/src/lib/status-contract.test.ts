import { beforeEach, describe, expect, it } from "vitest";
import {
  applyStatusDictionary,
  DEFAULT_STATUS_CONFIG,
  DEFAULT_STATUS_LABELS,
  defaultStatusDisplayName,
  resetStatusDictionary,
  resolveDisplayStatusLabel,
  STATUS_CATEGORIES,
  STATUS_COLUMN_NAMES,
  statusDisplayNameByLabel,
} from "./status-config";

/**
 * AP-303：前端状态契约测试。
 * 与后端 `backend/tests/api.tests/StatusDictionaryTests.cs` 使用同一份期望表：
 * 类别顺序 / 默认英文列名 / 默认中文名 / 是否计入完成；任何一侧改名都会让其中一侧失败。
 */
const CONTRACT: Array<{ category: (typeof STATUS_CATEGORIES)[number]; columnName: string; label: string }> = [
  { category: "Draft", columnName: "Draft", label: "草稿" },
  { category: "Todo", columnName: "Todo", label: "待办" },
  { category: "InProgress", columnName: "In Progress", label: "进行中" },
  { category: "WaitingReply", columnName: "Waiting Reply", label: "待回复" },
  { category: "PendingRelease", columnName: "Pending Release", label: "待发布" },
  { category: "Testing", columnName: "Testing", label: "待测试" },
  { category: "PendingReview", columnName: "Pending Verification", label: "待验收" },
  { category: "Closed", columnName: "Closed", label: "已关闭" },
];

describe("AP-303 状态字典契约", () => {
  beforeEach(() => {
    localStorage.clear();
    resetStatusDictionary();
  });

  it("类别顺序、默认列名与默认中文名与后端字典契约一致", () => {
    expect(STATUS_CATEGORIES).toEqual(CONTRACT.map((item) => item.category));
    for (const item of CONTRACT) {
      expect(STATUS_COLUMN_NAMES[item.category]).toBe(item.columnName);
      expect(DEFAULT_STATUS_LABELS[item.category]).toBe(item.label);
      expect(defaultStatusDisplayName(item.category)).toBe(item.label);
    }
  });

  it("resolveDisplayStatusLabel 作为唯一展示入口，对每个类别与列名都返回契约中文名", () => {
    for (const item of CONTRACT) {
      expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, item.category, item.columnName)).toBe(item.label);
      expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, item.category)).toBe(item.label);
    }
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "PendingReview", "Done")).toBe("待验收");
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "Todo", "To Do")).toBe("待办");
  });

  it("后端 /api/status-dictionary 下发字典后，默认名与别名解析随之更新", () => {
    applyStatusDictionary([
      { category: "Todo", columnName: "待处理列", label: "待处理" },
      { category: "PendingRelease", columnName: "Pending Release", label: "待发布", aliases: ["等待发布"] },
    ]);
    expect(defaultStatusDisplayName("Todo")).toBe("待处理");
    expect(resolveDisplayStatusLabel(DEFAULT_STATUS_CONFIG, "Todo", "Todo")).toBe("待处理");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "待处理列")).toBe("待处理");
    expect(statusDisplayNameByLabel(DEFAULT_STATUS_CONFIG, "等待发布")).toBe("待发布");
    // 未下发的类别仍使用本地默认值。
    expect(defaultStatusDisplayName("Closed")).toBe("已关闭");
    resetStatusDictionary();
    expect(defaultStatusDisplayName("Todo")).toBe("待办");
  });
});
