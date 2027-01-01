import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_ROLES_STORAGE_KEY,
  ALL_AGENT_PROJECT_ROLES,
  getAgentRoles,
  normalizeAgentRole,
  saveAgentRoles,
} from "./agent-roles";
import { __resetUiSettingsForTests, loadUiSettings } from "./ui-settings";

describe("AP-364 Agent 项目角色", () => {
  beforeEach(() => {
    window.localStorage.clear();
    __resetUiSettingsForTests();
  });

  it("归一旧类型为项目角色，白名单角色原样返回", () => {
    expect(normalizeAgentRole("WorkBuddy")).toBe("开发 Agent");
    expect(normalizeAgentRole("General")).toBe("开发 Agent");
    expect(normalizeAgentRole("AI Agent")).toBe("开发 Agent");
    expect(normalizeAgentRole("千问Go")).toBe("开发 Agent");
    expect(normalizeAgentRole("ReleaseAgent")).toBe("Release Agent");
    expect(normalizeAgentRole("架构评审")).toBe("架构评审 Agent");
    expect(normalizeAgentRole("测试")).toBe("测试 Agent");
    expect(normalizeAgentRole("测试 Agent")).toBe("测试 Agent");
    expect(normalizeAgentRole("")).toBe("开发 Agent");
  });

  it("默认启用全部四个项目角色，配置可保存并在加载服务端配置后生效", async () => {
    expect(getAgentRoles()).toEqual([...ALL_AGENT_PROJECT_ROLES]);

    // 服务端全局配置覆盖本地缓存。
    window.localStorage.setItem("jl_token", "test-token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ "agent-roles": JSON.stringify(["开发 Agent", "测试 Agent"]) }),
      })),
    );
    await loadUiSettings();
    expect(getAgentRoles()).toEqual(["开发 Agent", "测试 Agent"]);

    // 保存：只保留白名单角色并去重，写入本地缓存。
    saveAgentRoles(["测试 Agent", "测试 Agent", "未知角色"]);
    expect(getAgentRoles()).toEqual(["测试 Agent"]);
    expect(JSON.parse(window.localStorage.getItem(AGENT_ROLES_STORAGE_KEY)!)).toEqual(["测试 Agent"]);
    vi.unstubAllGlobals();
  });
});
