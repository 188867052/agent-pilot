import { describe, expect, it } from "vitest";
import { sortIssues } from "./sort-issues";
import type { IssueSummary } from "./types";

function issue(overrides: Partial<IssueSummary> & { id: number }): IssueSummary {
  return {
    key: `TEST-${overrides.id}`,
    title: `标题 ${overrides.id}`,
    type: "Task",
    priority: "Medium",
    columnId: 1,
    columnName: "待办",
    columnCategory: "Todo",
    sprintId: null,
    assignee: null,
    storyPoints: null,
    commentCount: 0,
    attachmentCount: 0,
    updatedAtUtc: "2026-12-20T00:00:00Z",
    createdAtUtc: "2026-12-20T00:00:00Z",
    dueDate: null,
    rank: overrides.id,
    autoExecute: true,
    ...overrides,
  };
}

const sample = [
  issue({
    id: 1,
    title: "beta",
    priority: "Low",
    columnId: 2,
    columnName: "进行中",
    storyPoints: 3,
    updatedAtUtc: "2026-12-22T00:00:00Z",
  }),
  issue({
    id: 2,
    title: "alpha",
    priority: "Highest",
    columnId: 1,
    columnName: "待办",
    storyPoints: null,
    updatedAtUtc: "2026-12-20T00:00:00Z",
  }),
  issue({
    id: 3,
    title: "gamma",
    priority: "Medium",
    columnId: 3,
    columnName: "已完成",
    storyPoints: 8,
    updatedAtUtc: "2026-12-21T00:00:00Z",
  }),
];

describe("sortIssues", () => {
  it("returns original array when no field is given", () => {
    expect(sortIssues(sample, null, "asc")).toBe(sample);
  });

  it("sorts by title ascending and descending", () => {
    expect(sortIssues(sample, "title", "asc").map((item) => item.title)).toEqual(["alpha", "beta", "gamma"]);
    expect(sortIssues(sample, "title", "desc").map((item) => item.title)).toEqual(["gamma", "beta", "alpha"]);
  });

  it("sorts by priority with highest first when descending", () => {
    expect(sortIssues(sample, "priority", "desc").map((item) => item.priority)).toEqual(["Highest", "Medium", "Low"]);
    expect(sortIssues(sample, "priority", "asc").map((item) => item.priority)).toEqual(["Low", "Medium", "Highest"]);
  });

  it("sorts by column order", () => {
    expect(sortIssues(sample, "column", "asc").map((item) => item.columnName)).toEqual(["待办", "进行中", "已完成"]);
    expect(sortIssues(sample, "column", "desc").map((item) => item.columnName)).toEqual(["已完成", "进行中", "待办"]);
  });

  it("sorts by updated time", () => {
    expect(sortIssues(sample, "updated", "desc").map((item) => item.id)).toEqual([1, 3, 2]);
  });

  it("puts null points and unassigned last in ascending order", () => {
    const withAssignee = sample.map((item, index) => ({
      ...item,
      assignee: index === 1 ? { id: 9, displayName: "张三", email: "a@b.c", avatarColor: "#2563eb" } : null,
    }));
    expect(sortIssues(withAssignee, "points", "asc").map((item) => item.storyPoints)).toEqual([3, 8, null]);
    expect(sortIssues(withAssignee, "assignee", "asc").map((item) => item.assignee?.displayName ?? null)).toEqual([
      "张三",
      null,
      null,
    ]);
  });

  it("does not mutate the input array", () => {
    const before = sample.map((item) => item.id);
    sortIssues(sample, "title", "asc");
    expect(sample.map((item) => item.id)).toEqual(before);
  });
});
