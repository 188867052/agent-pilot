import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MarkdownContent } from "./markdown";

describe("MarkdownContent", () => {
  it("AP-95: 正确渲染标题、加粗、链接、列表、引用与代码块", () => {
    const { container } = render(
      <MarkdownContent
        markdown={
          "# Agent Pilot\n\n" +
          "**加粗** 与 `inline code` 和 [仓库](https://github.com/188867052/agent-pilot)\n\n" +
          "- 第一项\n- 第二项\n\n" +
          "> 引用说明\n\n" +
          "```bash\necho hello\n```"
        }
      />,
    );
    expect(screen.getByRole("heading", { level: 1, name: "Agent Pilot" })).toBeInTheDocument();
    expect(screen.getByText("加粗").tagName).toBe("STRONG");
    expect(screen.getByText("inline code").tagName).toBe("CODE");
    const link = screen.getByRole("link", { name: "仓库" });
    expect(link).toHaveAttribute("href", "https://github.com/188867052/agent-pilot");
    expect(link).toHaveAttribute("target", "_blank");
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(screen.getByText("引用说明").closest("blockquote")).not.toBeNull();
    expect(container.querySelector("pre code")?.textContent).toBe("echo hello");
  });

  it("不安全的 URL 不渲染为链接", () => {
    const { container } = render(<MarkdownContent markdown="[bad](javascript:alert(1))" />);
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("bad");
  });
});
