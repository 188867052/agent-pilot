import type * as XlsxModule from "xlsx-js-style";
import { ISSUE_TYPE_LABEL, PRIORITY_LABEL } from "./enums";
import { formatDateTime } from "./format";
import { getStatusConfig, resolveDisplayStatusLabel } from "./status-config";
import type { ColumnCategory, IssuePriority, IssueSummary, IssueType } from "./types";

/** 工作表列定义：表头 + 从 IssueSummary 取值的方式。 */
const COLUMNS: { header: string; width: number; value: (issue: IssueSummary) => string | number | null }[] = [
  { header: "编号", width: 15, value: (issue) => issue.key },
  { header: "标题", width: 52, value: (issue) => issue.title },
  { header: "类型", width: 11, value: (issue) => ISSUE_TYPE_LABEL[issue.type] ?? issue.type },
  // AP-204: 状态与页面徽章共用同一解析入口，导出同样显示统一状态名。
  {
    header: "状态",
    width: 16,
    value: (issue) => resolveDisplayStatusLabel(getStatusConfig(), issue.columnCategory, issue.columnName),
  },
  { header: "优先级", width: 11, value: (issue) => PRIORITY_LABEL[issue.priority] ?? issue.priority },
  { header: "负责人", width: 26, value: (issue) => issue.assignee?.displayName ?? "未分配" },
  { header: "故事点", width: 11, value: (issue) => issue.storyPoints ?? "" },
  { header: "评论数", width: 11, value: (issue) => issue.commentCount },
  { header: "附件数", width: 11, value: (issue) => issue.attachmentCount },
  {
    header: "截止日期",
    width: 16,
    value: (issue) => (issue.dueDate ? formatDateTime(issue.dueDate).slice(0, 10) : ""),
  },
  { header: "更新时间", width: 22, value: (issue) => formatDateTime(issue.updatedAtUtc) },
];

/** 计算列字母（0 -> A，10 -> K），避免顶层依赖表格库。 */
function columnName(index: number): string {
  let remaining = index + 1;
  let name = "";
  while (remaining > 0) {
    remaining -= 1;
    name = String.fromCharCode(65 + (remaining % 26)) + name;
    remaining = Math.floor(remaining / 26);
  }
  return name;
}

const LAST_COLUMN = columnName(COLUMNS.length - 1);

/** 字体统一使用微软雅黑，与系统界面观感一致。 */
const FONT_NAME = "微软雅黑";

type Tint = { fill: string; color: string };

/** 状态按类别着色，对应页面上的 status-chip。 */
const STATUS_TINT: Record<ColumnCategory, Tint> = {
  Draft: { fill: "FFF1F5F9", color: "FF94A3B8" },
  Todo: { fill: "FFF1F5F9", color: "FF475569" },
  InProgress: { fill: "FFDBEAFE", color: "FF1D4ED8" },
  WaitingReply: { fill: "FFFFEDD5", color: "FFC2410C" },
  PendingRelease: { fill: "FFFEF3C7", color: "FFB45309" },
  Testing: { fill: "FFFEF3C7", color: "FFB45309" },
  PendingReview: { fill: "FFDCFCE7", color: "FF15803D" },
  Closed: { fill: "FFE2E8F0", color: "FF475569" },
};

/** 优先级着色，对应页面上的 priority-badge。 */
const PRIORITY_TINT: Record<IssuePriority, Tint> = {
  Highest: { fill: "FFFEE2E2", color: "FF991B1B" },
  High: { fill: "FFFFEDD5", color: "FFC2410C" },
  Medium: { fill: "FFFEF3C7", color: "FFB45309" },
  Low: { fill: "FFE0F2FE", color: "FF0369A1" },
  Lowest: { fill: "FFF1F5F9", color: "FF64748B" },
};

/** 问题类型着色，对应页面上的 type-badge。 */
const TYPE_TINT: Record<IssueType, Tint> = {
  Task: { fill: "FFEFF6FF", color: "FF1D4ED8" },
  Bug: { fill: "FFFEE2E2", color: "FFB91C1C" },
  Story: { fill: "FFDCFCE7", color: "FF15803D" },
  Epic: { fill: "FFEDE9FE", color: "FF7C3AED" },
  SubTask: { fill: "FFF1F5F9", color: "FF475569" },
};

const CELL_BORDER = "FFE2E8F0";

/** 构造单元格样式。rgb 使用 8 位 ARGB（FF 表示不透明）。 */
function makeStyle(options: {
  fill?: string;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  size?: number;
  align?: "left" | "center" | "right";
  wrap?: boolean;
  border?: string;
}): XlsxModule.CellStyle {
  const borderColor = options.border ?? CELL_BORDER;
  const side = { style: "thin" as const, color: { rgb: borderColor } };
  return {
    font: {
      name: FONT_NAME,
      sz: options.size ?? 10,
      bold: options.bold ?? false,
      italic: options.italic ?? false,
      color: { rgb: options.color ?? "FF334155" },
    },
    fill: options.fill ? { patternType: "solid", fgColor: { rgb: options.fill } } : undefined,
    alignment: { horizontal: options.align ?? "left", vertical: "center", wrapText: options.wrap ?? false },
    border: { top: side, bottom: side, left: side, right: side },
  };
}

/** 把问题列表转换为「表头行 + 数据行」二维字符串/数字数组。 */
export function issuesToRows(issues: IssueSummary[]): (string | number)[][] {
  const header = COLUMNS.map((column) => column.header);
  const rows = issues.map((issue) => COLUMNS.map((column) => column.value(issue) ?? ""));
  return [header, ...rows];
}

/** 生成工作簿：xlsx-js-style 按需动态加载，不进入首屏与列表页主包。 */
export async function buildWorkbook(
  issues: IssueSummary[],
  sheetName = "问题列表",
  options: { projectKey?: string; exportDate?: string } = {},
): Promise<XlsxModule.WorkBook> {
  const XLSX = await import("xlsx-js-style");
  const workbook = XLSX.utils.book_new();

  const title = `${options.projectKey ? `${options.projectKey} · ` : ""}问题列表${options.exportDate ? `（导出于 ${options.exportDate}）` : ""}`;
  const titleRow: (string | number)[][] = [[title, ...Array<string>(COLUMNS.length - 1).fill("")]];
  const worksheet = XLSX.utils.aoa_to_sheet([...titleRow, ...issuesToRows(issues)]);

  // 合并标题行、设置列宽与行高。
  worksheet["!merges"] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: COLUMNS.length - 1 } }];
  worksheet["!cols"] = COLUMNS.map((column) => ({ wch: column.width }));
  worksheet["!rows"] = [
    { hpt: 36 }, // 标题
    { hpt: 28 }, // 表头
    ...issues.map(() => ({ hpt: 24 })), // 数据行
  ];
  // 冻结标题行与表头行，滚动时始终可见。
  worksheet["!freeze"] = "A3";
  // 所有列启用筛选（从第 2 行表头开始）。
  if (issues.length > 0) {
    worksheet["!autofilter"] = { ref: `A2:${LAST_COLUMN}${issues.length + 2}` };
  }

  // 标题行：深蓝底、白色加粗大字。
  const titleStyle = makeStyle({ fill: "FF1E3A8A", color: "FFFFFFFF", bold: true, size: 15, border: "FF1E3A8A" });
  for (let c = 0; c < COLUMNS.length; c += 1) {
    const cell = worksheet[XLSX.utils.encode_cell({ r: 0, c })] ?? { t: "s", v: "" };
    cell.s = titleStyle;
    worksheet[XLSX.utils.encode_cell({ r: 0, c })] = cell;
  }

  // 表头行：主色底、白色加粗、居中。
  const headerStyle = makeStyle({
    fill: "FF2563EB",
    color: "FFFFFFFF",
    bold: true,
    size: 11,
    align: "center",
    border: "FF1D4ED8",
  });
  for (let c = 0; c < COLUMNS.length; c += 1) {
    const cell = worksheet[XLSX.utils.encode_cell({ r: 1, c })];
    if (cell) cell.s = headerStyle;
  }

  // 数据行：斑马纹 + 边框；状态、优先级、类型按标签色着色；数字与日期列居中。
  issues.forEach((issue, index) => {
    const row = index + 2;
    const stripe = index % 2 === 1 ? "FFF8FAFC" : "FFFFFFFF";
    for (let c = 0; c < COLUMNS.length; c += 1) {
      const address = XLSX.utils.encode_cell({ r: row, c });
      const cell = worksheet[address] ?? { t: "s", v: "" };
      let style = makeStyle({ fill: stripe, align: c >= 6 && c <= 9 ? "center" : "left" });

      if (c === 0) {
        // 编号：主色加粗，类似链接。
        style = makeStyle({ fill: stripe, color: "FF2563EB", bold: true, align: "center" });
      } else if (c === 2) {
        const tint = TYPE_TINT[issue.type];
        if (tint) style = makeStyle({ fill: tint.fill, color: tint.color, bold: true, align: "center" });
      } else if (c === 3) {
        const tint = STATUS_TINT[issue.columnCategory];
        if (tint) style = makeStyle({ fill: tint.fill, color: tint.color, bold: true, align: "center" });
      } else if (c === 4) {
        const tint = PRIORITY_TINT[issue.priority];
        if (tint) style = makeStyle({ fill: tint.fill, color: tint.color, bold: true, align: "center" });
      } else if (c === 5 && !issue.assignee) {
        // 未分配：灰色斜体。
        style = makeStyle({ fill: stripe, color: "FF94A3B8", italic: true });
      } else if (c === 1) {
        style = makeStyle({ fill: stripe, wrap: true });
      }

      cell.s = style;
      worksheet[address] = cell;
    }
  });

  workbook.Props = {
    Title: title,
    Subject: "问题列表导出",
    Author: "Agent Pilot",
    Comments: `导出于 ${options.exportDate ?? ""}，共 ${issues.length} 条问题`,
  };

  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  return workbook;
}

/** 触发浏览器下载 .xlsx 文件（首次导出时按需加载表格库）。 */
export async function downloadIssuesExcel(issues: IssueSummary[], projectKey: string): Promise<void> {
  const date = new Date().toISOString().slice(0, 10);
  const XLSX = await import("xlsx-js-style");
  const workbook = await buildWorkbook(issues, "问题列表", { projectKey, exportDate: date });
  XLSX.writeFile(workbook, `${projectKey || "issues"}-问题列表-${date}.xlsx`);
}
