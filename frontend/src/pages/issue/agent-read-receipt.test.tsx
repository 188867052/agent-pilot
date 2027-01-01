import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AgentReadReceipt } from "./agent-read-receipt";

describe("AgentReadReceipt", () => {
  it("renders nothing without receipts", () => {
    const { container } = render(<AgentReadReceipt />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a single agent and distinguishes read from processed", () => {
    render(<AgentReadReceipt reads={[{ agentName: "WorkBuddy-1252", readAtUtc: "2026-12-30T01:00:00Z" }]} />);
    expect(screen.getByLabelText("WorkBuddy-1252 已读，不代表已处理")).toBeTruthy();
  });

  it("aggregates multiple agents in the hover detail", () => {
    render(
      <AgentReadReceipt
        reads={[
          { agentName: "WorkBuddy-1252", readAtUtc: "2026-12-30T01:00:00Z" },
          { agentName: "TRAE", readAtUtc: "2026-12-30T01:01:00Z" },
        ]}
      />,
    );
    const receipt = screen.getByLabelText("2 个 Agent 已读，不代表已处理");
    expect(receipt.getAttribute("title")).toContain("WorkBuddy-1252");
    expect(receipt.getAttribute("title")).toContain("TRAE");
  });
});
