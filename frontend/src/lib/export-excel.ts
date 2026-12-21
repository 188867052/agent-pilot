import * as XLSX from "xlsx";
import { ISSUE_TYPE_LABEL, PRIORITY_LABEL } from "./enums";
import { formatDateTime } from "./format";
import type { IssueSummary } from "./types";

/** 工作表列定义：表头 + 从 IssueSummary 取值的方式。 */
const COLUMNS: { header: string; width: number; value: (issue: IssueSummary) => string | number | null }[] = [
  { header: "编号", width: 14, value: (issue) => issue.key },
  { header: "标题", width: 48, value: (issue) => issue.title },
  { header: "类型", width: 10, value: (issue) => ISSUE_TYPE_LABEL[issue.type] ?? issue.type },
  { header: "状态", width: 14, value: (issue) => issue.columnName },
  { header: "优先级", width: 10, value: (issue) => PRIORITY_LABEL[issue.priority] ?? issue.priority },
  { header: "负责人", width: 24, value: (issue) => issue.assignee?.displayName ?? "未分配" },
  { header: "故事点", width: 10, value: (issue) => issue.storyPoints ?? "" },
  { header: "评论数", width: 10, value: (issue) => issue.commentCount },
  { header: "附件数", width: 10, value: (issue) => issue.attachmentCount },
  { header: "截止日期", width: 14, value: (issue) => (issue.dueDate ? formatDateTime(issue.dueDate).slice(0, 10) : "") },
  { header: "更新时间", width: 20, value: (issue) => formatDateTime(issue.updatedAtUtc) }
];

/** 把问题列表转换为「表头行 + 数据行」二维字符串/数字数组。 */
export function issuesToRows(issues: IssueSummary[]): (string | number)[][] {
  const header = COLUMNS.map((column) => column.header);
  const rows = issues.map((issue) => COLUMNS.map((column) => column.value(issue) ?? ""));
  return [header, ...rows];
}

/** 生成工作簿，供下载或测试使用。 */
export function buildWorkbook(issues: IssueSummary[], sheetName = "问题列表"): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet(issuesToRows(issues));

  // 列宽让标题、负责人等字段打开即可读。
  worksheet["!cols"] = COLUMNS.map((column) => ({ wch: column.width }));
  // 冻结首行表头，滚动时始终可见。
  worksheet["!freeze"] = "A2";
  // 所有列启用筛选。
  if (issues.length > 0) {
    worksheet["!autofilter"] = { ref: `A1:${XLSX.utils.encode_col(COLUMNS.length - 1)}${issues.length + 1}` };
  }

  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  return workbook;
}

/** 触发浏览器下载 .xlsx 文件。 */
export function downloadIssuesExcel(issues: IssueSummary[], projectKey: string): void {
  const workbook = buildWorkbook(issues);
  const date = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${projectKey || "issues"}-问题列表-${date}.xlsx`);
}
