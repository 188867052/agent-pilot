import { afterEach, describe, expect, it, vi } from "vitest";
import { copyText } from "./clipboard";

describe("copyText", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    // jsdom 默认没有 execCommand，测试后清理临时定义的属性。
    Reflect.deleteProperty(document, "execCommand");
  });

  const mockExecCommand = (returnValue: boolean) => {
    const fn = vi.fn().mockReturnValue(returnValue);
    Object.defineProperty(document, "execCommand", { value: fn, configurable: true });
    return fn;
  };

  it("prefers navigator.clipboard when available", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    expect(await copyText("hello")).toBe(true);
    expect(writeText).toHaveBeenCalledWith("hello");
  });

  it("falls back to execCommand when clipboard rejects", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) } });
    const execCommand = mockExecCommand(true);
    expect(await copyText("fallback")).toBe(true);
    expect(execCommand).toHaveBeenCalledWith("copy");
  });

  it("returns false when both mechanisms fail", async () => {
    vi.stubGlobal("navigator", {});
    mockExecCommand(false);
    expect(await copyText("nope")).toBe(false);
  });
});
