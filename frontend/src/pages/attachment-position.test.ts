import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(process.cwd(), "src/pages/IssuePage.tsx"), "utf-8");

describe("JIRA-34 附件模块位置", () => {
  it("附件模块紧跟在描述区块之后、活动区之前", () => {
    const descriptionHeading = source.indexOf("<h3>描述</h3>");
    const attachments = source.indexOf('className="issue-attachments-section"');
    const activity = source.indexOf('className="activity-section"');

    expect(descriptionHeading).toBeGreaterThanOrEqual(0);
    expect(attachments).toBeGreaterThanOrEqual(0);
    expect(activity).toBeGreaterThanOrEqual(0);
    expect(attachments).toBeGreaterThan(descriptionHeading);
    expect(attachments).toBeLessThan(activity);
  });

  it("附件模块不再位于活动区之后", () => {
    const attachments = source.indexOf('className="issue-attachments-section"');
    const activityEnd = source.lastIndexOf("</section>", source.indexOf('className="activity-section"'));
    // 附件块在活动区块结束标记之前即说明位置正确
    expect(attachments).toBeLessThan(activityEnd);
  });
});
