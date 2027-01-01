import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_BOARD_COLUMN_PAGE_SIZE,
  getBoardColumnPageSize,
  MAX_BOARD_COLUMN_PAGE_SIZE,
  MIN_BOARD_COLUMN_PAGE_SIZE,
  normalizeBoardColumnPageSize,
  saveBoardColumnPageSize,
} from "./board-column-pagination";

describe("AP-363 看板每页状态数配置", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("默认显示 5 个状态，保存与读取持久化到本地缓存", () => {
    expect(getBoardColumnPageSize()).toBe(DEFAULT_BOARD_COLUMN_PAGE_SIZE);
    expect(DEFAULT_BOARD_COLUMN_PAGE_SIZE).toBe(5);
    saveBoardColumnPageSize(3);
    expect(getBoardColumnPageSize()).toBe(3);
    expect(localStorage.getItem("jl:board-column-pagination")).toBe('{"pageSize":3}');
  });

  it("非法与越界值归一到合法区间", () => {
    expect(normalizeBoardColumnPageSize("not a number")).toBe(DEFAULT_BOARD_COLUMN_PAGE_SIZE);
    expect(normalizeBoardColumnPageSize(0)).toBe(MIN_BOARD_COLUMN_PAGE_SIZE);
    expect(normalizeBoardColumnPageSize(100)).toBe(MAX_BOARD_COLUMN_PAGE_SIZE);
    saveBoardColumnPageSize(-5);
    expect(getBoardColumnPageSize()).toBe(MIN_BOARD_COLUMN_PAGE_SIZE);
  });
});
