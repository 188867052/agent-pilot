import { describe, expect, it, vi } from "vitest";
import {
  daysUntil,
  formatDateInput,
  formatFileSize,
  formatListTime,
  formatMonthDayTime,
  formatRelative,
  initials,
  parseServerDate,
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

  it("AP-309：1 天前 formatRelative 显示「昨天」，formatListTime 显示「1 天前」", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T02:00:00Z"));
    try {
      const oneDayAgo = new Date(Date.now() - 86400000).toISOString();
      expect(formatRelative(oneDayAgo)).toBe("昨天");
      expect(formatListTime(oneDayAgo)).toBe("1 天前");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("formatListTime (AP-238)", () => {
  it("短时间内显示 xx 分钟 / 小时 / 天前", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T02:00:00Z"));
    try {
      const now = Date.now();
      expect(formatListTime(new Date(now - 20 * 1000).toISOString())).toBe("刚刚");
      expect(formatListTime(new Date(now - 12 * 60000).toISOString())).toBe("12 分钟前");
      expect(formatListTime(new Date(now - 3 * 3600000).toISOString())).toBe("3 小时前");
      expect(formatListTime(new Date(now - 2 * 86400000).toISOString())).toBe("2 天前");
      expect(formatListTime(null)).toBe("—");
    } finally {
      vi.useRealTimers();
    }
  });

  it("超过 7 天回退为具体月日与时间", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 10, 0));
    try {
      const old = new Date(2026, 11, 18, 9, 36);
      expect(formatListTime(old.toISOString())).toBe("12 月 18 日 09:36");
    } finally {
      vi.useRealTimers();
    }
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
