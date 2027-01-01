import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx-js-style";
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
    createdAtUtc: "2026-12-21T10:30:00Z",
    dueDate: "2026-12-25T00:00:00Z",
    rank: 0,
    autoExecute: true,
    ...overrides,
  };
}

describe("issuesToRows", () => {
  it("输出中文表头与对应的数据行", () => {
    const rows = issuesToRows([makeIssue()]);
    expect(rows[0]).toEqual([
      "编号",
      "标题",
      "类型",
      "状态",
      "优先级",
      "负责人",
      "故事点",
      "评论数",
      "附件数",
      "截止日期",
      "更新时间",
    ]);
    expect(rows[1]).toEqual([
      "QUANT-1",
      "测试标题",
      "缺陷",
      "待办",
      "高",
      "陈曦",
      3,
      2,
      1,
      formatDateTime("2026-12-25T00:00:00Z").slice(0, 10),
      formatDateTime("2026-12-21T10:30:00Z"),
    ]);
  });

  it("未分配负责人与空缺值以空单元格表示", () => {
    const rows = issuesToRows([makeIssue({ assignee: null, storyPoints: null, dueDate: null })]);
    expect(rows[1][5]).toBe("未分配");
    expect(rows[1][6]).toBe("");
    expect(rows[1][9]).toBe("");
  });

  it("特殊字符与公式前缀保留为普通文本，不产生公式注入", async () => {
    const rows = issuesToRows([makeIssue({ title: '=1+1 与 <script> 逗号,引号"测试' })]);
    const cell = rows[1][1];
    expect(typeof cell).toBe("string");
    expect(cell).toContain("<script>");
    // xlsx 写入时公式前缀需要显式标记为字符串，这里保证数据层不外泄为公式。
    const workbook = await buildWorkbook([makeIssue({ title: "=1+1 危险标题" })]);
    const sheet = workbook.Sheets.问题列表;
    expect(sheet.B3).toEqual({ t: "s", v: "=1+1 危险标题", s: expect.any(Object) });
  });

  it("空列表也包含表头行", () => {
    expect(issuesToRows([])).toEqual([
      ["编号", "标题", "类型", "状态", "优先级", "负责人", "故事点", "评论数", "附件数", "截止日期", "更新时间"],
    ]);
  });
});

describe("buildWorkbook", () => {
  it("生成标题行、表头与筛选范围", async () => {
    const workbook = await buildWorkbook([makeIssue(), makeIssue({ id: 2, key: "QUANT-2" })], "问题列表", {
      projectKey: "QUANT",
      exportDate: "2026-12-21",
    });
    expect(workbook.SheetNames).toEqual(["问题列表"]);
    const sheet = workbook.Sheets.问题列表;
    expect(sheet["!cols"]?.length).toBe(11);
    expect(sheet["!freeze"]).toBe("A3");
    expect(sheet["!autofilter"]).toEqual({ ref: "A2:K4" });
    expect(sheet.A1.v).toBe("QUANT · 问题列表（导出于 2026-12-21）");
    expect(sheet["!merges"]).toEqual([{ s: { r: 0, c: 0 }, e: { r: 0, c: 10 } }]);
    const back = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
    expect(back).toHaveLength(4);
    expect(back[3][0]).toBe("QUANT-2");
  });

  it("表头为蓝色加粗、标题为深蓝大字", async () => {
    const sheet = (await buildWorkbook([makeIssue()])).Sheets.问题列表;
    const titleStyle = (sheet.A1 as { s: XLSX.CellStyle }).s;
    expect(titleStyle.font?.bold).toBe(true);
    expect(titleStyle.font?.sz).toBe(15);
    expect(titleStyle.fill?.fgColor?.rgb).toBe("FF1E3A8A");

    const headerStyle = (sheet.A2 as { s: XLSX.CellStyle }).s;
    expect(headerStyle.font?.bold).toBe(true);
    expect(headerStyle.font?.color?.rgb).toBe("FFFFFFFF");
    expect(headerStyle.fill?.fgColor?.rgb).toBe("FF2563EB");
    expect(headerStyle.alignment?.horizontal).toBe("center");
  });

  it("数据行按类型、状态、优先级着色并带斑马纹与边框", async () => {
    const sheet = (
      await buildWorkbook([
        makeIssue(),
        makeIssue({ id: 2, key: "QUANT-2", type: "Story", priority: "Lowest", columnCategory: "PendingReview" }),
      ])
    ).Sheets.问题列表;

    // 第 3 行：Bug / To Do / High
    expect((sheet.B3 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFFFFFFF");
    expect((sheet.B3 as { s: XLSX.CellStyle }).s.border?.top?.style).toBe("thin");
    expect((sheet.C3 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFFEE2E2");
    expect((sheet.D3 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFF1F5F9");
    expect((sheet.E3 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFFFEDD5");

    // 第 4 行：Story / Done / Lowest，斑马纹为浅灰
    expect((sheet.B4 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFF8FAFC");
    expect((sheet.C4 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFDCFCE7");
    expect((sheet.D4 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFDCFCE7");
    expect((sheet.E4 as { s: XLSX.CellStyle }).s.fill?.fgColor?.rgb).toBe("FFF1F5F9");

    // 数字列居中
    expect((sheet.G3 as { s: XLSX.CellStyle }).s.alignment?.horizontal).toBe("center");
  });

  it("未分配负责人显示灰色斜体", async () => {
    const sheet = (await buildWorkbook([makeIssue({ assignee: null })])).Sheets.问题列表;
    const style = (sheet.F3 as { s: XLSX.CellStyle }).s;
    expect(style.font?.italic).toBe(true);
    expect(style.font?.color?.rgb).toBe("FF94A3B8");
  });
});
