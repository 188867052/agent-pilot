import { describe, expect, it } from "vitest";
import { toQuery } from "./api";

describe("toQuery", () => {
  it("跳过空值、false 与空字符串", () => {
    expect(toQuery({ search: "", type: undefined, unassigned: false, sprintId: null, priority: "High" })).toBe(
      "?priority=High",
    );
  });

  it("保留数字与 true", () => {
    expect(toQuery({ columnId: 3, backlog: true })).toBe("?columnId=3&backlog=true");
  });

  it("没有参数时不返回问号", () => {
    expect(toQuery({})).toBe("");
  });
});
