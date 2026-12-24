import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { registerProjectKeys } from "../lib/project-keys";
import { LinkifiedText } from "./linkified-text";

describe("LinkifiedText", () => {
  beforeEach(() => registerProjectKeys(["WORKSPACE", "JIRA", "AP"]));
  it("renders markdown links as anchors", () => {
    render(<LinkifiedText text="提交见 [GitHub 修改链接](https://github.com/188867052/workspace/commit/abc123)。" />);
    const link = screen.getByRole("link", { name: "GitHub 修改链接" });
    expect(link).toHaveAttribute("href", "https://github.com/188867052/workspace/commit/abc123");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders bare urls as anchors without trailing punctuation", () => {
    render(<LinkifiedText text={"详情：https://github.com/188867052/jira.git。"} />);
    const link = screen.getByRole("link", { name: "https://github.com/188867052/jira.git" });
    expect(link).toHaveAttribute("href", "https://github.com/188867052/jira.git");
    expect(screen.getByText(/。/)).toBeInTheDocument();
  });

  it("stops bare urls before following Chinese text", () => {
    render(<LinkifiedText text={"线上地址：http://122.51.32.81:8082（部署结果稍后以 comment 补充）"} />);
    const link = screen.getByRole("link", { name: "http://122.51.32.81:8082" });
    expect(link).toHaveAttribute("href", "http://122.51.32.81:8082");
    expect(screen.getByText(/部署结果稍后以/)).toBeInTheDocument();
    expect(link).not.toHaveTextContent("部署结果稍后以");
  });

  it("keeps plain text untouched", () => {
    render(<LinkifiedText text={"代码已提交，没有链接。"} />);
    expect(screen.getByText(/代码已提交/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("renders issue keys as links to the new detail route", () => {
    render(<LinkifiedText text={"请见 WORKSPACE-5 和 JIRA-3。"} />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", "/p/issues/WORKSPACE-5");
    expect(links[0]).toHaveTextContent("WORKSPACE-5");
    expect(links[1]).toHaveAttribute("href", "/p/issues/JIRA-3");
    expect(screen.getByText(/。/)).toBeInTheDocument();
  });

  it("AP-136: does not linkify non-project tokens like UTF-8", () => {
    render(<LinkifiedText text={"按 UTF-8 发送 AP-130 评论，PR #200 已合并。"} />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/p/issues/AP-130");
    expect(screen.getByText(/UTF-8 发送/)).toBeInTheDocument();
  });

  it("does not linkify issue keys already inside urls or markdown labels", () => {
    render(
      <LinkifiedText
        text={"见 https://example.com/p/issues/WORKSPACE-5 和 [JIRA-3](https://example.com/jira-3)。"}
      />
    );
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute("href", "https://example.com/p/issues/WORKSPACE-5");
    expect(links[1]).toHaveAttribute("href", "https://example.com/jira-3");
  });
});
