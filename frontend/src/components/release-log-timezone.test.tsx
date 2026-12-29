import { describe, expect, it } from "vitest";
import { formatReleaseDuration } from "./release-log-settings";

/** AP-310：Release 日志耗时计算统一按 UTC 解析无时区标识的服务端时间，避免与带 Z 数据混用或跨时区偏差 8 小时。 */
describe("AP-310 formatReleaseDuration 时区一致性", () => {
  it("无时区标识的 UTC 起止时间与带 Z 的结果一致", () => {
    expect(formatReleaseDuration("2026-12-29T07:36:54", "2026-12-29T07:37:18")).toBe("24 秒");
    expect(formatReleaseDuration("2026-12-29T07:36:54Z", "2026-12-29T07:37:18Z")).toBe("24 秒");
  });

  it("混用无时区标识与带 Z 的 UTC 时间仍按同一时区解析，不会出现 8 小时偏差", () => {
    expect(formatReleaseDuration("2026-12-29T07:36:54", "2026-12-29T07:37:18Z")).toBe("24 秒");
  });

  it("结束早于开始或非法值返回破折号", () => {
    expect(formatReleaseDuration("2026-12-29T07:38:00", "2026-12-29T07:37:00")).toBe("—");
    expect(formatReleaseDuration("bad", "2026-12-29T07:37:00")).toBe("—");
  });
});
