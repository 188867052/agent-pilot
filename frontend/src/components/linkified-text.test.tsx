import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { LinkifiedText } from "./linkified-text";

describe("LinkifiedText", () => {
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

  it("keeps plain text untouched", () => {
    render(<LinkifiedText text={"代码已提交，没有链接。"} />);
    expect(screen.getByText(/代码已提交/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });
});
