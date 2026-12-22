import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "src/pages/IssuePage.tsx"), "utf-8");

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
});
