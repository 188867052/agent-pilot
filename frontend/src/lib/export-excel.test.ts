import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { buildWorkbook, issuesToRows } from "./export-excel";
import { formatDateTime } from "./format";
import type { IssueSummary } from "./types";

function makeIssue(overrides: Partial<IssueSummary> = {}): IssueSummary {
  return {
    id: 1,
    key: "QUANT-1",
    title: "测试标题",
    type: "Bug",
    priority: "High",
    columnId: 1,
    columnName: "To Do",
    columnCategory: "Todo",
    sprintId: null,
    assignee: { id: 1, email: "a@b.com", displayName: "陈曦", avatarColor: "#fff" },
    storyPoints: 3,
    commentCount: 2,
    attachmentCount: 1,
    updatedAtUtc: "2026-12-21T10:30:00Z",
    dueDate: "2026-12-25T00:00:00Z",
    rank: 0,
    ...overrides
  };
}

describe("issuesToRows", () => {
  it("输出中文表头与对应的数据行", () => {
    const rows = issuesToRows([makeIssue()]);
    expect(rows[0]).toEqual(["编号", "标题", "类型", "状态", "优先级", "负责人", "故事点", "评论数", "附件数", "截止日期", "更新时间"]);
    expect(rows[1]).toEqual([
      "QUANT-1",
      "测试标题",
      "缺陷",
      "To Do",
      "高",
      "陈曦",
      3,
      2,
      1,
      formatDateTime("2026-12-25T00:00:00Z").slice(0, 10),
      formatDateTime("2026-12-21T10:30:00Z")
    ]);
  });

  it("未分配负责人与空缺值以空单元格表示", () => {
    const rows = issuesToRows([makeIssue({ assignee: null, storyPoints: null, dueDate: null })]);
    expect(rows[1][5]).toBe("未分配");
    expect(rows[1][6]).toBe("");
    expect(rows[1][9]).toBe("");
  });

  it("特殊字符与公式前缀保留为普通文本，不产生公式注入", () => {
    const rows = issuesToRows([makeIssue({ title: "=1+1 与 <script> 逗号,引号\"测试" })]);
    const cell = rows[1][1];
    expect(typeof cell).toBe("string");
    expect(cell).toContain("<script>");
    // xlsx 写入时公式前缀需要显式标记为字符串，这里保证数据层不外泄为公式。
    const workbook = buildWorkbook([makeIssue({ title: "=1+1 危险标题" })]);
    const sheet = workbook.Sheets["问题列表"];
    expect(sheet["B2"]).toEqual({ t: "s", v: "=1+1 危险标题" });
  });

  it("空列表也包含表头行", () => {
    expect(issuesToRows([])).toEqual([["编号", "标题", "类型", "状态", "优先级", "负责人", "故事点", "评论数", "附件数", "截止日期", "更新时间"]]);
  });
});

describe("buildWorkbook", () => {
  it("生成单个工作表，设置列宽、冻结表头与筛选范围", () => {
    const workbook = buildWorkbook([makeIssue(), makeIssue({ id: 2, key: "QUANT-2" })]);
    expect(workbook.SheetNames).toEqual(["问题列表"]);
    const sheet = workbook.Sheets["问题列表"];
    expect(sheet["!cols"]?.length).toBe(11);
    expect(sheet["!freeze"]).toBe("A2");
    expect(sheet["!autofilter"]).toEqual({ ref: "A1:K3" });
    const back = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
    expect(back).toHaveLength(3);
    expect(back[2][0]).toBe("QUANT-2");
  });
});
