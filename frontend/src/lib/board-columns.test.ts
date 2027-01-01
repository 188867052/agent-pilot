import { beforeEach, describe, expect, it } from "vitest";
import {
  BOARD_COLUMNS_STORAGE_KEY,
  getBoardColumnsConfig,
  isBoardColumnVisible,
  normalizeBoardColumnsConfig,
  saveBoardColumnsConfig,
} from "./board-columns";
import { DEFAULT_STATUS_CONFIG, saveStatusConfig } from "./status-config";

describe("AP-284 board-columns 配置", () => {
  beforeEach(() => {
    localStorage.clear();
    saveStatusConfig(DEFAULT_STATUS_CONFIG);
  });

  it("默认全部显示，保存后写入本地缓存并规范化隐藏列表", () => {
    expect(getBoardColumnsConfig().hidden).toEqual([]);
    saveBoardColumnsConfig({ hidden: ["Closed", "Todo", "Closed", "Bogus" as never] });
    expect(getBoardColumnsConfig().hidden).toEqual(["Todo", "Closed"]);
    expect(JSON.parse(localStorage.getItem(BOARD_COLUMNS_STORAGE_KEY) || "{}")).toEqual({ hidden: ["Todo", "Closed"] });
    expect(isBoardColumnVisible(getBoardColumnsConfig(), "Todo")).toBe(false);
    expect(isBoardColumnVisible(getBoardColumnsConfig(), "InProgress")).toBe(true);
  });

  it("不允许隐藏全部状态列，至少保留最后一个", () => {
    expect(
      normalizeBoardColumnsConfig({
        hidden: ["Draft", "Todo", "InProgress", "WaitingReply", "PendingRelease", "Testing", "PendingReview", "Closed"],
      }).hidden,
    ).toEqual(["Draft", "Todo", "InProgress", "WaitingReply", "PendingRelease", "Testing", "PendingReview"]);
  });

  it("无本地缓存时从旧版 status-config.enabled 迁移隐藏列", () => {
    saveStatusConfig({
      ...DEFAULT_STATUS_CONFIG,
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled, PendingRelease: false, Closed: false },
    });
    expect(getBoardColumnsConfig().hidden).toEqual(["PendingRelease", "Closed"]);
  });
});
