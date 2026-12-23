import { describe, expect, it } from "vitest";
import {
  daysUntil,
  formatDateInput,
  formatFileSize,
  formatMonthDayTime,
  formatRelative,
  initials,
  parseServerDate
} from "./format";

describe("parseServerDate", () => {
  it("把不带时区的服务端时间按 UTC 解析", () => {
    expect(parseServerDate("2026-05-12T10:30:00")?.toISOString()).toBe("2026-05-12T10:30:00.000Z");
  });

  it("保留已带时区的时间", () => {
    expect(parseServerDate("2026-05-12T10:30:00Z")?.toISOString()).toBe("2026-05-12T10:30:00.000Z");
  });

  it("空值与非法值返回 null", () => {
    expect(parseServerDate(null)).toBeNull();
    expect(parseServerDate("not-a-date")).toBeNull();
  });
});

describe("formatDateInput", () => {
  it("输出 <input type=date> 需要的格式", () => {
    expect(formatDateInput("2026-05-12T00:00:00")).toBe("2026-05-12");
    expect(formatDateInput(null)).toBe("");
  });
});

describe("formatMonthDayTime", () => {
  it("AP-113：输出精确到分钟的月日与时间", () => {
    const local = new Date(2026, 4, 12, 10, 30);
    expect(formatMonthDayTime(local.toISOString())).toBe("5 月 12 日 10:30");
    expect(formatMonthDayTime(null)).toBe("—");
  });
});

describe("formatRelative", () => {
  it("刚刚发生的时间显示为「刚刚」", () => {
    expect(formatRelative(new Date().toISOString())).toBe("刚刚");
  });

  it("几天前显示天数", () => {
    const threeDaysAgo = new Date(Date.now() - 3 * 86400000).toISOString();
    expect(formatRelative(threeDaysAgo)).toBe("3 天前");
  });
});

describe("initials", () => {
  it("中文取首字", () => {
    expect(initials("陈晓")).toBe("陈");
  });

  it("英文取首尾字母", () => {
    expect(initials("Maya Patel")).toBe("MP");
    expect(initials("kai")).toBe("KA");
  });

  it("空值兜底", () => {
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
  });
});

describe("formatFileSize", () => {
  it("按 B / KB / MB 缩放", () => {
    expect(formatFileSize(512)).toBe("512 B");
    expect(formatFileSize(2048)).toBe("2.0 KB");
    expect(formatFileSize(3.5 * 1024 * 1024)).toBe("3.5 MB");
    expect(formatFileSize(null)).toBe("0 B");
  });
});

describe("daysUntil", () => {
  it("按自然日计算剩余天数", () => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    expect(daysUntil(tomorrow.toISOString())).toBe(1);
    expect(daysUntil(null)).toBeNull();
  });
});
