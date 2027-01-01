import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// Biome 会按 120 列宽折行，源码级断言统一去掉空白后再比较，避免与格式化结果耦合。
const compact = (text: string) => text.replace(/\s+/g, "");
const source = readFileSync(resolve(process.cwd(), "src/pages/DashboardPage.tsx"), "utf-8");
const globalSource = readFileSync(resolve(process.cwd(), "src/pages/GlobalDashboardPage.tsx"), "utf-8");

describe("JIRA-36 Dashboard 数字与图表快捷链接", () => {
  it("四个 KPI 卡片都是列表页链接，并带对应筛选参数", () => {
    expect(source).toContain("listHref(projectKey, { columnIds: allColumnIds })"); // 总问题=全部状态列
    expect(source).toContain("listHref(projectKey, { columnIds: openColumnIds })"); // 未完成
    expect(source).toContain("listHref(projectKey, { columnIds: doneColumnIds })"); // 已完成
    expect(source).toContain("listHref(projectKey, { unassigned: 1 })"); // 未分配
  });

  it("状态/优先级/类型/负责人/迭代图表都带对应筛选参数", () => {
    expect(source).toContain("listHref(projectKey, { columnIds: item.columnId })");
    expect(source).toContain("listHref(projectKey, { priorities: item.priority })");
    expect(source).toContain("listHref(projectKey, { types: item.type })");
    expect(source).toContain("listHref(projectKey, { assigneeIds: item.userId })");
    expect(source).toContain("listHref(projectKey, { sprintIds: dashboard.activeSprint.id })");
  });

  it("未完成与已完成列按类别拆分（Draft/Todo/InProgress/WaitingReply/PendingRelease/Testing vs PendingReview/Closed）", () => {
    expect(compact(source)).toContain(
      compact(
        'item.category === "Draft" || item.category === "Todo" || item.category === "InProgress" || item.category === "WaitingReply" || item.category === "PendingRelease" || item.category === "Testing"',
      ),
    );
    expect(compact(source)).toContain(compact('item.category === "PendingReview" || item.category === "Closed"'));
  });

  it("AP-207 打回：趋势卡片标题为普通文本，日期柱状图每根柱子可点击跳转当天列表", () => {
    // revert：卡片标题不再是链接
    expect(compact(source)).toContain(
      compact('<h2 className="panel-title"><DashIcon name="trend" /> 最近 14 天新建问题</h2>'),
    );
    // 每根柱子是链接，带 from/to 日期范围查询参数
    expect(source).toContain("listHref(projectKey, { from: day.date, to: day.date })");
    expect(globalSource).toContain("listHref({ from: day.date, to: day.date })");
  });
});
