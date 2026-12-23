import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "src/pages/IssuePage.tsx"), "utf-8");
const pagination = readFileSync(resolve(process.cwd(), "src/lib/pagination.ts"), "utf-8");

describe("JIRA-37 评论与变更历史 Tab 都有分页", () => {
  it("评论分页条在有数据时显示（不再要求超过一页）", () => {
    expect(source).toContain("{pagedComments.total > 0 ? (");
    expect(source).not.toContain("{pagedComments.totalPages > 1 ? (");
  });

  it("变更历史分页条在有数据时显示（不再要求超过一页）", () => {
    expect(source).toContain("{historyResult.total > 0 ? (");
    expect(source).not.toContain("{historyResult.totalPages > 1 ? (");
  });

  it("两个 Tab 的分页条都提供每页条数选择", () => {
    // 分页条里 PAGE_SIZE_OPTIONS 的使用次数 >= 2（评论 + 历史）。
    const occurrences = source.split("PAGE_SIZE_OPTIONS.map").length - 1;
    expect(occurrences).toBeGreaterThanOrEqual(2);
  });

  it("AP-112 返工：评论与变更历史默认每页 10 条，且每页条数可设置", () => {
    expect(pagination).toContain("export const DEFAULT_ACTIVITY_PAGE_SIZE = 10;");
    expect(source).toContain("useState<number>(DEFAULT_ACTIVITY_PAGE_SIZE)");
    expect(source.split("useState<number>(DEFAULT_ACTIVITY_PAGE_SIZE)").length - 1).toBe(2);
    expect(source).toContain("setCommentPageSize(Number(event.target.value))");
    expect(source).toContain("setHistoryPageSize(Number(event.target.value))");
  });
});
