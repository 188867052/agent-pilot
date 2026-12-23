import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProjectReadmeDialog from "./project-readme-dialog";

describe("ProjectReadmeDialog", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/api/projects/AP/readme")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            repoUrl: "https://github.com/188867052/agent-pilot",
            readmeUrl: "https://github.com/188867052/agent-pilot#readme",
            markdown: "# Agent Pilot\n\n**Markdown** 格式正常显示。"
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("AP-95: 加载 README 并以 Markdown 格式渲染", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ProjectReadmeDialog projectKey="AP" onClose={vi.fn()} />
      </QueryClientProvider>
    );
    expect(await screen.findByRole("heading", { level: 1, name: "Agent Pilot" })).toBeInTheDocument();
    expect(screen.getByText("Markdown").tagName).toBe("STRONG");
    expect(screen.getByRole("link", { name: "在 GitHub 打开 README" })).toHaveAttribute("href", "https://github.com/188867052/agent-pilot#readme");
  });
});
