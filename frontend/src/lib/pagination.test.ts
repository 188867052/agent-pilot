import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAGE_SIZE,
  clampPage,
  normalizePage,
  normalizePageSize,
  pageNumbers,
  paginate
} from "./pagination";

describe("pagination", () => {
  it("normalizes page and pageSize from query strings", () => {
    expect(normalizePage("3")).toBe(3);
    expect(normalizePage("0")).toBe(1);
    expect(normalizePage("abc")).toBe(1);
    expect(normalizePage(null)).toBe(1);
    expect(normalizePageSize("50")).toBe(50);
    expect(normalizePageSize("7")).toBe(DEFAULT_PAGE_SIZE);
    expect(normalizePageSize(undefined)).toBe(DEFAULT_PAGE_SIZE);
  });

  it("slices items and reports 1-based range", () => {
    const result = paginate(["a", "b", "c", "d", "e"], 2, 2);
    expect(result.items).toEqual(["c", "d"]);
    expect(result.page).toBe(2);
    expect(result.total).toBe(5);
    expect(result.totalPages).toBe(3);
    expect(result.start).toBe(3);
    expect(result.end).toBe(4);
  });

  it("clamps out-of-range pages and handles empty data", () => {
    expect(clampPage(9, 3)).toBe(3);
    expect(clampPage(2, 1)).toBe(1);
    const empty = paginate([], 4, 10);
    expect(empty.items).toEqual([]);
    expect(empty.page).toBe(1);
    expect(empty.totalPages).toBe(1);
    expect(empty.start).toBe(0);
    expect(empty.end).toBe(0);
  });

  it("builds page numbers with ellipsis for many pages", () => {
    expect(pageNumbers(1, 3)).toEqual([1, 2, 3]);
    const many = pageNumbers(5, 10);
    expect(many[0]).toBe(1);
    expect(many[many.length - 1]).toBe(10);
    expect(many).toContain(5);
    expect(many).toContain(null);
  });
});
