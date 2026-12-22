import { describe, expect, it } from "vitest";
import { parseIssueKey } from "./issue-key";
import { issueDetailPath } from "../hooks/use-open-issue";

describe("parseIssueKey", () => {
  it("解析标准 issue key", () => {
    expect(parseIssueKey("WORKSPACE-38")).toEqual({ projectKey: "WORKSPACE", number: 38 });
    expect(parseIssueKey("QUANT-1")).toEqual({ projectKey: "QUANT", number: 1 });
  });

  it("项目 key 转大写，支持多个连字符时按最后一个切分", () => {
    expect(parseIssueKey("my-proj-12")).toEqual({ projectKey: "MY-PROJ", number: 12 });
  });

  it("非法格式返回 null", () => {
    expect(parseIssueKey(undefined)).toBeNull();
    expect(parseIssueKey("")).toBeNull();
    expect(parseIssueKey("garbage")).toBeNull();
    expect(parseIssueKey("-38")).toBeNull();
    expect(parseIssueKey("QUANT-")).toBeNull();
    expect(parseIssueKey("QUANT-0")).toBeNull();
    expect(parseIssueKey("QUANT-abc")).toBeNull();
    expect(parseIssueKey("QUANT-1.5")).toBeNull();
  });
});

describe("issueDetailPath", () => {
  it("生成扁平化的详情页 URL", () => {
    expect(issueDetailPath("WORKSPACE-38")).toBe("/p/issues/WORKSPACE-38");
  });
});
