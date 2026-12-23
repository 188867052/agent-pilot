import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ApKeyBadge, RobotIcon } from "./robot-icon";

describe("AP-107 AP 项目机器人图标", () => {
  it("机器人图标与站点 favicon 一致", () => {
    const { container } = render(<RobotIcon />);
    const svg = container.querySelector("svg.ap-robot-icon");
    expect(svg).not.toBeNull();
    expect(svg!.querySelector('path[d="M16 4.5v3.5"]')).not.toBeNull();
    expect(svg!.querySelector('circle[cx="12.5"]')).not.toBeNull();
    expect(svg!.querySelector('circle[cx="19.5"]')).not.toBeNull();
    expect(svg!.querySelector('path[d="M12 20.5h8"]')).not.toBeNull();
  });

  it("AP 徽章显示机器人图标，其他项目保留原字母徽章", () => {
    const { container, rerender } = render(<ApKeyBadge projectKey="AP" />);
    expect(container.querySelector("svg.ap-robot-icon")).not.toBeNull();
    expect(container.textContent).toContain("AP");

    rerender(<ApKeyBadge projectKey="QH" />);
    expect(container.querySelector("svg.ap-robot-icon")).toBeNull();
    expect(screen.getByText("QH")).toBeInTheDocument();
  });
});
