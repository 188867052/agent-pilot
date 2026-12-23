import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProjectReadmePage from "./ProjectReadmePage";

describe("ProjectReadmePage", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/api/projects/AP/readme")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            repoUrl: "https://github.com/188867052/agent-pilot",
            readmeUrl: "https://github.com/188867052/agent-pilot/blob/main/README.md",
            markdown: "# Agent Pilot\n\n**Markdown** 格式正常显示。"
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("AP-95 返工: 独立页面加载 README 并以 Markdown 格式渲染（无弹出框）", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={["/p/AP/readme"]}>
          <Routes>
            <Route path="/p/:projectKey/readme" element={<ProjectReadmePage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Agent Pilot" })).toBeInTheDocument();
    expect(screen.getByText("Markdown").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: "在 GitHub 打开 README" })).toHaveAttribute("href", "https://github.com/188867052/agent-pilot/blob/main/README.md");
    expect(container.querySelector(".modal-backdrop")).toBeNull();
  });
});
