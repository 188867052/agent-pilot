import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import IssuePage from "./IssuePage";

const detail = {
  id: 25,
  key: "WORKSPACE-38",
  title: "每日备份脚本失败告警",
  description: "备份失败时发邮件并写入告警表。",
  type: "Bug",
  priority: "Highest",
  projectId: 5,
  projectKey: "WORKSPACE",
  projectName: "Workspace",
  column: { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
  sprintId: null,
  sprintName: null,
  assignee: null,
  reporter: { id: 1, email: "admin@jira.local", displayName: "陈晓", avatarColor: "#2563eb" },
  storyPoints: null,
  dueDate: null,
  createdAtUtc: "2026-12-01T00:00:00Z",
  updatedAtUtc: "2026-12-20T00:00:00Z",
  completedAtUtc: null,
  rank: 0,
  autoExecute: true,
  comments: [],
  attachments: [],
};

function renderIssue(path = "/issues/WORKSPACE-38", user: typeof detail.reporter | null = null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "admin@jira.local", user, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/issues/:issueKey" element={<IssuePage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("IssuePage 扁平 key 路由", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          const body = JSON.parse(String(options.body));
          return { ok: true, status: 200, json: async () => ({ ...detail, title: body.title }) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("按 issue key 请求详情并展示标题", async () => {
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Workspace · WORKSPACE-38 · 每日备份脚本失败告警"));
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("/issues/key/WORKSPACE-38"))).toBe(true);
    expect(urls.some((url) => url.includes("/issues/25?"))).toBe(false);
  });

  it("AP-140: 详情页顶部显示项目导航链接", async () => {
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "项目导航" });
    const items = [
      ["看板", "board"],
      ["列表", "list"],
      ["Backlog", "backlog"],
      ["仪表盘", "dashboard"],
    ];
    for (const [label, to] of items) {
      expect(within(nav).getByRole("link", { name: label })).toHaveAttribute("href", `/WORKSPACE/${to}`);
    }
    expect(within(nav).queryByRole("link", { name: "成员" })).toBeNull();
  });

  it("AP-275 / AP-293: 导航右侧显示可配置的「设置」入口，三点菜单仍保留设置、我的账号与退出", async () => {
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "项目导航" });
    // AP-293：设置入口显示在仪表盘右侧的导航栏中，由全局导航链接的「设置」开关控制。
    expect(within(nav).getByRole("link", { name: "设置" })).toHaveAttribute("href", "/settings");
    expect(within(nav).queryByRole("link", { name: "成员" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "打开菜单" }));
    const menu = screen.getByRole("menu", { name: "主菜单" });
    expect(within(menu).getByRole("menuitem", { name: "设置" })).toHaveAttribute("href", "/settings");
    expect(within(menu).getByRole("menuitem", { name: "我的账号" })).toHaveAttribute("href", "/account");
    expect(within(menu).getByRole("menuitem", { name: "退出" })).toBeInTheDocument();
  });

  it("AP-225: 详情页顶部导航不再显示「最近访问」入口", async () => {
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();

    const nav = screen.getByRole("navigation", { name: "项目导航" });
    expect(screen.queryByRole("button", { name: "最近访问" })).toBeNull();
    expect(nav.querySelector(".recent-issues-menu")).toBeNull();
    // 导航栏只保留项目核心视图与设置入口，不含关于 / 最近访问。
    expect([...nav.children].map((el) => el.textContent?.trim())).toEqual([
      "看板",
      "列表",
      "Backlog",
      "仪表盘",
      "设置",
    ]);
  });

  it("AP-225: 历史 localStorage 里隐藏/显示最近访问的配置不再产生入口", async () => {
    window.localStorage.setItem("jl:nav-visibility", JSON.stringify({ "global:recent": true }));
    try {
      renderIssue();
      expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "最近访问" })).toBeNull();
      const nav = screen.getByRole("navigation", { name: "项目导航" });
      expect([...nav.children].map((el) => el.textContent?.trim())).toEqual([
        "看板",
        "列表",
        "Backlog",
        "仪表盘",
        "设置",
      ]);
    } finally {
      window.localStorage.removeItem("jl:nav-visibility");
    }
  });

  it("AP-157 / AP-178: 详情页顶部导航紧跟面包屑，状态统计为独立居中胶囊", async () => {
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "项目导航" });
    // AP-291：详情页视图导航与状态统计同处顶栏中部居中分组，导航紧邻状态统计左侧。
    const center = document.querySelector(".app-header-center")!;
    expect(nav.parentElement).toBe(center);
    expect(document.querySelector(".issue-header-right")).toBeNull();
    // 顺序：看板 / 列表 / Backlog / 仪表盘 / 设置（AP-293）；成员入口移入项目设置。
    const order = [...nav.children].map((el) => (el as HTMLElement).textContent?.trim());
    expect(order).toEqual(["看板", "列表", "Backlog", "仪表盘", "设置"]);
    expect(nav.querySelector(".global-stats")).toBeNull();
    const stats = nav.nextElementSibling!;
    expect(stats.classList.contains("global-stats")).toBe(true);
    expect(stats.parentElement).toBe(center);
    // AP-268 / AP-283 / AP-363: 待回复、待发布、待测试列上线后顶部胶囊为 待办 / 进行中 / 待回复 / 待发布 / 待测试 / 待验收 六项
    expect(stats.querySelectorAll("a")).toHaveLength(6);
  });

  it("非法 key 显示问题不存在且不请求详情", async () => {
    renderIssue("/issues/garbage");
    expect(await screen.findByText("问题不存在")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("/issues/key/"))).toBe(false);
  });

  it("AP-111: 详情加载中只显示 loading，不闪现「问题不存在」", async () => {
    const detailResolve: { current?: (value: Response) => void } = {};
    vi.mocked(fetch).mockImplementation(async (url: string | URL | Request) => {
      if (String(url).includes("/issues/key/WORKSPACE-38")) {
        return new Promise<Response>((resolve) => {
          detailResolve.current = resolve;
        });
      }
      if (String(url).includes("/projects/WORKSPACE/sprints")) {
        return { ok: true, status: 200, json: async () => [] } as unknown as Response;
      }
      if (String(url).includes("/projects/WORKSPACE")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
        } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => [] } as unknown as Response;
    });
    renderIssue();
    expect(await screen.findByText("正在加载问题…")).toBeInTheDocument();
    expect(screen.queryByText("问题不存在")).toBeNull();
    detailResolve.current?.({ ok: true, status: 200, json: async () => detail } as unknown as Response);
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    expect(screen.queryByText("问题不存在")).toBeNull();
  });

  it("AP-174: 详情页底部没有「返回 / 保存修改」操作栏，也没有删除问题按钮", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    expect(document.querySelector(".issue-actions")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存修改" })).toBeNull();
    expect(screen.queryByRole("button", { name: "返回" })).toBeNull();
    expect(screen.queryByRole("button", { name: "删除" })).toBeNull();
    // 顶部 ← 返回 导航仍在，用于回到看板。
    expect(screen.getByRole("button", { name: /返回/ })).toBeInTheDocument();
  });
});

describe("IssuePage 标题失焦自动保存", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          const body = JSON.parse(String(options.body));
          return { ok: true, status: 200, json: async () => ({ ...detail, title: body.title }) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  const puts = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(
        (call) => String(call[0]).includes("/issues/25") && (call[1] as RequestInit | undefined)?.method === "PUT",
      );

  it("标题变更后失焦会提交保存，并显示已自动保存", async () => {
    renderIssue();
    const input = await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.change(input, { target: { value: "新的标题" } });
    fireEvent.blur(input);
    await waitFor(() => expect(puts().length).toBe(1));
    const body = JSON.parse(String(puts()[0][1]?.body));
    expect(body.title).toBe("新的标题");
    expect(await screen.findByText("已自动保存")).toBeInTheDocument();
  });

  it("标题未变更时失焦不提交保存", async () => {
    renderIssue();
    const input = await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.focus(input);
    fireEvent.blur(input);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(puts().length).toBe(0);
  });
});

const commentAuthor = { id: 1, email: "admin@jira.local", displayName: "陈晓", avatarColor: "#2563eb" };
const detailWithComments = {
  ...detail,
  comments: [
    {
      id: 101,
      body: "第一条评论（较早）",
      author: commentAuthor,
      createdAtUtc: "2026-12-20T00:00:00Z",
      updatedAtUtc: null,
    },
    {
      id: 102,
      body: "第二条评论（较新）",
      author: commentAuthor,
      createdAtUtc: "2026-12-21T00:00:00Z",
      updatedAtUtc: null,
    },
  ],
};

describe("IssuePage 评论排序", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detailWithComments };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  const commentBodies = () => Array.from(document.querySelectorAll(".comment-body p")).map((node) => node.textContent);

  it("默认最新在前，点击按钮切换为最早在前", async () => {
    renderIssue();
    await screen.findByText("第二条评论（较新）");
    expect(commentBodies()).toEqual(["第二条评论（较新）", "第一条评论（较早）"]);
    fireEvent.click(screen.getByRole("button", { name: "最新在前 ↓" }));
    expect(commentBodies()).toEqual(["第一条评论（较早）", "第二条评论（较新）"]);
    expect(screen.getByRole("button", { name: "最早在前 ↑" })).toBeInTheDocument();
  });
});

describe("IssuePage AP-322 评论置顶 / 搜索 / 定位（回归）", () => {
  let comments: Array<(typeof detailWithComments.comments)[number] & { isPinned?: boolean }>;
  let pinCalls: Array<{ url: string; body: { isPinned: boolean } }>;

  beforeEach(() => {
    comments = detailWithComments.comments.map((comment) => ({ ...comment }));
    pinCalls = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && /\/comments\/\d+\/pin$/.test(url)) {
          const id = Number(url.match(/\/comments\/(\d+)\/pin$/)![1]);
          const body = JSON.parse(String(options.body));
          pinCalls.push({ url, body });
          comments = comments.map((comment) => (comment.id === id ? { ...comment, isPinned: body.isPinned } : comment));
          return { ok: true, status: 200, json: async () => comments.find((comment) => comment.id === id) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => ({ ...detail, comments }) };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  const commentBodies = () => Array.from(document.querySelectorAll(".comment-body p")).map((node) => node.textContent);

  it("管理员可点击图钉置顶评论，置顶后始终排在最前并显示置顶徽标", async () => {
    renderIssue("/issues/WORKSPACE-38", commentAuthor);
    await screen.findByText("第二条评论（较新）");
    const pinButton = screen.getByRole("button", { name: "置顶评论 101" });
    fireEvent.click(pinButton);
    await waitFor(() => expect(pinCalls).toHaveLength(1));
    expect(pinCalls[0].body).toEqual({ isPinned: true });
    await waitFor(() => expect(commentBodies()).toEqual(["第一条评论（较早）", "第二条评论（较新）"]));
    expect(screen.getByTitle("已置顶")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "取消置顶评论 101" })).toBeInTheDocument();
  });

  it("评论搜索框按 ID 或内容过滤，并显示匹配条数", async () => {
    renderIssue();
    await screen.findByText("第二条评论（较新）");
    const search = screen.getByRole("searchbox", { name: "搜索评论 ID 或内容" });
    fireEvent.change(search, { target: { value: "101" } });
    expect(commentBodies()).toEqual(["第一条评论（较早）"]);
    expect(screen.getByText(/匹配 1 条/)).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "不存在的关键词" } });
    expect(screen.getByText("没有匹配的评论。")).toBeInTheDocument();
    fireEvent.change(search, { target: { value: "" } });
    expect(commentBodies()).toHaveLength(2);
  });

  it("评论卡片显示 #ID 锚点，点击正文里引用的评论 ID 会高亮对应评论", async () => {
    comments = [{ ...comments[0], body: "见管理员评论 102 的说明" }, comments[1]];
    renderIssue();
    await screen.findByText(/管理员评论 102/);
    const ref = document.querySelector('.comment-body a.comment-ref[data-comment-id="102"]');
    expect(ref).not.toBeNull();
    fireEvent.click(ref!);
    await waitFor(() => {
      const anchor = document.querySelector('[data-comment-anchor="102"]');
      expect(anchor?.classList.contains("highlighted")).toBe(true);
    });
  });
});

describe("IssuePage 评论编辑", () => {
  let comments: Array<
    Omit<(typeof detailWithComments.comments)[number], "updatedAtUtc"> & { updatedAtUtc?: string | null }
  >;

  beforeEach(() => {
    comments = detailWithComments.comments.map((comment) => ({ ...comment }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/comments/")) {
          const id = Number(url.split("/").pop());
          const body = JSON.parse(String(options.body));
          comments = comments.map((comment) =>
            comment.id === id ? { ...comment, body: body.body, updatedAtUtc: "2026-12-22T00:00:00Z" } : comment,
          );
          return { ok: true, status: 200, json: async () => comments.find((comment) => comment.id === id) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => ({ ...detail, comments }) };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  // 描述区也有一个「编辑」按钮，这里只统计评论卡片内的编辑按钮。
  const commentEditButtons = () =>
    screen.getAllByRole("button", { name: "编辑" }).filter((button) => button.closest(".comment"));

  it("自己的评论显示编辑按钮，他人评论不显示", async () => {
    renderIssue("/issues/WORKSPACE-38", { ...commentAuthor });
    await screen.findByText("第二条评论（较新）");
    expect(commentEditButtons()).toHaveLength(2);
  });

  it("以其他用户身份查看时不显示编辑按钮", async () => {
    renderIssue("/issues/WORKSPACE-38", { ...commentAuthor, id: 999 });
    await screen.findByText("第二条评论（较新）");
    expect(commentEditButtons()).toHaveLength(0);
  });

  it("编辑自己的评论改用富文本框（含工具栏）", async () => {
    renderIssue("/issues/WORKSPACE-38", { ...commentAuthor });
    await screen.findByText("第二条评论（较新）");
    expect(document.querySelector(".comment-edit textarea")).toBeNull();
    fireEvent.click(commentEditButtons()[0]);
    // 编辑态应是带工具栏的富文本编辑器，而不是普通 textarea。
    expect(await screen.findByLabelText("评论编辑编辑器")).toBeInTheDocument();
    expect(document.querySelector(".comment-edit .rich-editor")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "保存" })).toBeInTheDocument();
  });
});

describe("IssuePage 复制标题按钮", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, _options?: RequestInit) => {
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("标题旁只显示图标按钮，点击后复制带 KEY-NUMBER 前缀的完整标题", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    const button = screen.getByRole("button", { name: "复制标题" });
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).not.toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("WORKSPACE-38 每日备份脚本失败告警"));
    expect(await screen.findByText("已复制")).toBeInTheDocument();
  });

  it("详情页标题框只显示纯标题，不显示可编辑的 KEY-NUMBER 前缀", async () => {
    renderIssue();
    const input = (await screen.findByDisplayValue("每日备份脚本失败告警")) as HTMLInputElement;
    expect(input.value.startsWith("WORKSPACE-38")).toBe(false);
    // KEY-NUMBER 前缀仍由独立 key 元素默认展示。
    expect(screen.getAllByText("WORKSPACE-38").length).toBeGreaterThan(0);
  });

  it("KEY-NUMBER 前缀显示在标题前且只读，卡片内不再出现项目名徽标与重复的 key 行", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    const row = document.querySelector(".issue-title-row")!;
    const prefix = row.querySelector(".issue-title-prefix");
    expect(prefix).not.toBeNull();
    expect(prefix!.textContent).toBe("WORKSPACE-38");
    // 前缀只读：不在可编辑输入框内。
    expect(row.querySelector("input")!.value.startsWith("WORKSPACE-38")).toBe(false);
    // AP-278: 去掉卡片内的项目徽标（keyline）和卡片上方的「key · 项目名」顶栏
    expect(document.querySelector(".issue-keyline")).toBeNull();
    expect(document.querySelector(".issue-topbar")).toBeNull();
    const head = document.querySelector(".issue-head")!;
    // 项目名不再以徽标形式出现在卡片头部（标题行只保留只读 key 前缀）
    expect(head.textContent).not.toContain("Workspace");
    // AP-278: 返回按钮位于卡片左上角、标题上方
    const back = screen.getByRole("button", { name: /返回/ });
    expect(back.closest(".issue-shell")).not.toBeNull();
    expect(back.closest(".issue-head-top")).not.toBeNull();
    expect(document.querySelector(".issue-head-top")!.firstElementChild).toBe(back);
  });
});

describe("IssuePage 自动执行开关", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          const body = JSON.parse(String(options.body));
          return { ok: true, status: 200, json: async () => ({ ...detail, autoExecute: body.autoExecute }) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("AP-174: 默认勾选自动执行，取消勾选后立即自动保存 autoExecute=false", async () => {
    renderIssue();
    const checkbox = await screen.findByRole("checkbox", { name: /自动 merge 代码并部署/ });
    expect(checkbox).toBeChecked();

    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();

    await waitFor(() => {
      const put = vi
        .mocked(fetch)
        .mock.calls.find(
          (call) => String(call[0]).includes("/issues/25") && (call[1] as RequestInit | undefined)?.method === "PUT",
        );
      expect(put).toBeDefined();
      expect(JSON.parse(String(put![1]?.body)).autoExecute).toBe(false);
    });
  });
});

describe("IssuePage AP-174 字段编辑完离开焦点即自动保存", () => {
  const project = {
    key: "WORKSPACE",
    name: "Workspace",
    myRole: "Admin",
    members: [{ user: { id: 2, email: "dev@sso.com", displayName: "开发", avatarColor: "#2563eb" }, role: "Member" }],
    columns: [
      { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
      { id: 7, name: "To Do", category: "Todo", sortOrder: 0, wipLimit: null },
    ],
  };
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          const body = JSON.parse(String(options.body));
          return { ok: true, status: 200, json: async () => ({ ...detail, ...body }) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [{ id: 3, name: "Sprint 1", state: "Active" }] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return { ok: true, status: 200, json: async () => project };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  const puts = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(
        (call) => String(call[0]).includes("/issues/25") && (call[1] as RequestInit | undefined)?.method === "PUT",
      )
      .map((call) => JSON.parse(String((call[1] as RequestInit).body)));
  const lastPut = async () => {
    await waitFor(() => expect(puts().length).toBeGreaterThan(0));
    return puts()[puts().length - 1];
  };

  it("切换优先级后立即保存", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.change(screen.getByLabelText("优先级"), { target: { value: "Low" } });
    expect((await lastPut()).priority).toBe("Low");
  });

  it("切换类型后立即保存", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.change(screen.getByLabelText("类型"), { target: { value: "Task" } });
    expect((await lastPut()).type).toBe("Task");
  });

  it("切换负责人后立即保存", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.change(screen.getByLabelText("负责人"), { target: { value: "2" } });
    expect((await lastPut()).assigneeId).toBe(2);
  });

  it("切换迭代后立即保存", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.change(screen.getByLabelText("迭代"), { target: { value: "3" } });
    expect((await lastPut()).sprintId).toBe(3);
  });

  it("故事点输入后失焦保存，未改动失焦不提交", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    const points = screen.getByLabelText("故事点");
    fireEvent.focus(points);
    fireEvent.blur(points);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(puts().length).toBe(0);

    fireEvent.change(points, { target: { value: "5" } });
    fireEvent.blur(points);
    expect((await lastPut()).storyPoints).toBe(5);
  });

  it("选择截止日期后立即保存", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.change(screen.getByLabelText("截止日期"), { target: { value: "2026-12-31" } });
    expect((await lastPut()).dueDate).toBe("2026-12-31");
  });

  it("描述编辑不再有「保存」按钮，按钮为「完成」且位于编辑器内；未改动失焦不提交", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
    const finish = screen.getByRole("button", { name: "完成" });
    const wrapper = document.querySelector(".description-editor-wrap")!;
    expect(wrapper.contains(finish)).toBe(true);
    expect(finish.closest(".rich-footer .rich-actions")).not.toBeNull();

    // 未改动描述时离开编辑器不发起 PUT（真实的编辑-失焦自动保存由线上 e2e 覆盖）。
    const editable = wrapper.querySelector("[contenteditable='true']")!;
    fireEvent.focus(editable);
    fireEvent.blur(editable, { relatedTarget: null });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(puts().length).toBe(0);

    fireEvent.click(finish);
    expect(screen.queryByRole("button", { name: "完成" })).toBeNull();
  });
});

const historyRows = [
  {
    id: 1,
    field: "priority",
    fieldLabel: "优先级",
    oldValue: "Medium",
    newValue: "High",
    actor: commentAuthor,
    createdAtUtc: "2026-12-22T10:00:00Z",
  },
  {
    id: 2,
    field: "columnId",
    fieldLabel: "状态",
    oldValue: "To Do",
    newValue: "In Progress",
    actor: commentAuthor,
    createdAtUtc: "2026-12-22T09:00:00Z",
  },
];

describe("IssuePage 评论与变更历史双页签", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/issues/25/history")) {
          const page = Number(new URL(url, "http://localhost").searchParams.get("page") ?? "1");
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: page === 1 ? historyRows : [],
              page: 1,
              pageSize: 20,
              total: 2,
              totalPages: 1,
            }),
          };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detailWithComments };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("默认显示评论页签，切换到变更历史后请求历史接口并渲染字段变更", async () => {
    renderIssue();
    await screen.findByText("第二条评论（较新）");
    expect(screen.getByRole("tab", { name: /评论/ })).toHaveAttribute("aria-selected", "true");

    fireEvent.click(screen.getByRole("tab", { name: "变更历史" }));
    expect(await screen.findByText("修改了 优先级")).toBeInTheDocument();
    expect(screen.getByText("修改了 状态")).toBeInTheDocument();
    expect(screen.getByText("Medium")).toBeInTheDocument();
    const changes = Array.from(document.querySelectorAll(".history-change")).map((node) => node.textContent);
    expect(changes.some((text) => text?.includes("进行中"))).toBe(true);
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("/issues/25/history?page=1"))).toBe(true);
  });

  it("切换回评论页签后仍显示评论内容", async () => {
    renderIssue();
    await screen.findByText("第二条评论（较新）");
    fireEvent.click(screen.getByRole("tab", { name: "变更历史" }));
    await screen.findByText("修改了 优先级");
    fireEvent.click(screen.getByRole("tab", { name: /评论/ }));
    expect(screen.getByText("第一条评论（较早）")).toBeInTheDocument();
  });
});

describe("IssuePage 评论操作区", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("AP-196: 详情页不再渲染右下角悬浮「发表评论」按钮", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");

    expect(document.querySelector(".float-comment-button")).toBeNull();
    expect(document.querySelector(".issue-actions .float-comment-button")).toBeNull();
    // 评论区唯一的发布按钮仍在。
    expect(screen.getAllByRole("button", { name: "发布评论" })).toHaveLength(1);
  });

  it("评论框只在列表下方一个、无顶部框与 +需求，发布按钮默认可见", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");

    expect(screen.getByRole("button", { name: "编辑" })).toBeInTheDocument();
    expect(document.querySelectorAll(".comment-form-top")).toHaveLength(0);
    expect(document.querySelectorAll(".comment-form")).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "发布评论" })).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "+ 需求" })).toBeNull();

    // AP-329：唯一评论输入区默认展示完整富文本编辑器，发布按钮始终可见。
    expect(screen.getAllByLabelText("评论编辑器")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "发布评论" })).toBeEnabled();
    expect(await screen.findByTitle("代码块")).toBeInTheDocument();
    expect(screen.getByTitle("插入链接")).toBeInTheDocument();
  });

  it("AP-166: 标题下方状态显示中文并可直接下拉修改，右侧栏不再有状态下拉", async () => {
    window.localStorage.setItem(
      "jl:status-config",
      JSON.stringify({
        labels: { InProgress: "进行中", PendingReview: "待验收" },
        enabled: { InProgress: true, PendingReview: true },
      }),
    );
    const columns = [
      { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
      { id: 8, name: "Pending Verification", category: "PendingReview", sortOrder: 3, wipLimit: null },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          const body = JSON.parse(String(options.body));
          return {
            ok: true,
            status: 200,
            json: async () => ({ ...detail, column: { ...detail.column, id: body.columnId } }),
          };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) return { ok: true, status: 200, json: async () => detail };
        if (url.includes("/projects/WORKSPACE/sprints")) return { ok: true, status: 200, json: async () => [] };
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    const { container } = renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");

    const badges = container.querySelector(".issue-badges");
    const statusSelect = badges?.querySelector('select[aria-label="状态"]') as HTMLSelectElement | null;
    expect(statusSelect).not.toBeNull();
    expect(statusSelect?.value).toBe("6");
    expect([...(statusSelect?.options ?? [])].map((option) => option.textContent?.trim())).toEqual([
      "进行中",
      "待验收",
    ]);
    expect(container.querySelector(".issue-side")?.textContent).not.toContain("状态");

    fireEvent.change(statusSelect!, { target: { value: "8" } });
    await waitFor(() => {
      const putCall = vi
        .mocked(fetch)
        .mock.calls.find((call) => call[1]?.method === "PUT" && String(call[0]).includes("/issues/25"));
      expect(putCall).toBeTruthy();
      expect(JSON.parse(String(putCall![1]?.body)).columnId).toBe(8);
    });
    window.localStorage.removeItem("jl:status-config");
  });

  it("AP-294: 看板隐藏部分状态列后，详情页状态下拉仍列出全部状态（含待发布、已关闭）", async () => {
    // 复现线上状态配置：待发布、已关闭在看板显示设置中被取消勾选。
    window.localStorage.setItem(
      "jl:status-config",
      JSON.stringify({
        labels: {},
        enabled: {
          Draft: true,
          Todo: true,
          InProgress: true,
          WaitingReply: true,
          PendingRelease: false,
          PendingReview: true,
          Closed: false,
        },
      }),
    );
    const columns = [
      { id: 127, name: "Draft", category: "Draft", sortOrder: 0, wipLimit: null },
      { id: 14, name: "Todo", category: "Todo", sortOrder: 1, wipLimit: null },
      { id: 15, name: "In Progress", category: "InProgress", sortOrder: 2, wipLimit: null },
      { id: 657, name: "Waiting Reply", category: "WaitingReply", sortOrder: 3, wipLimit: null },
      { id: 644, name: "Pending Release", category: "PendingRelease", sortOrder: 4, wipLimit: null },
      { id: 128, name: "Pending Verification", category: "PendingReview", sortOrder: 5, wipLimit: null },
      { id: 129, name: "Closed", category: "Closed", sortOrder: 6, wipLimit: null },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/issues/key/WORKSPACE-38")) return { ok: true, status: 200, json: async () => detail };
        if (url.includes("/projects/WORKSPACE/sprints")) return { ok: true, status: 200, json: async () => [] };
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    const { container } = renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    const statusSelect = container.querySelector('select[aria-label="状态"]') as HTMLSelectElement | null;
    expect(statusSelect).not.toBeNull();
    expect([...(statusSelect?.options ?? [])].map((option) => option.textContent?.trim())).toEqual([
      "草稿",
      "待办",
      "进行中",
      "待回复",
      "待发布",
      "待验收",
      "已关闭",
    ]);
    fireEvent.change(statusSelect!, { target: { value: "129" } });
    await waitFor(() => {
      const putCall = vi
        .mocked(fetch)
        .mock.calls.find((call) => call[1]?.method === "PUT" && String(call[0]).includes("/issues/25"));
      expect(putCall).toBeTruthy();
      expect(JSON.parse(String(putCall![1]?.body)).columnId).toBe(129);
    });
    window.localStorage.removeItem("jl:status-config");
  });

  it("AP-133: 去掉状态操作功能，详情页不再显示状态操作下拉", async () => {
    const columns = [
      { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
      { id: 8, name: "Pending Verification", category: "PendingReview", sortOrder: 3, wipLimit: null },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/issues/key/WORKSPACE-38")) return { ok: true, status: 200, json: async () => detail };
        if (url.includes("/projects/WORKSPACE/sprints")) return { ok: true, status: 200, json: async () => [] };
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    const { container } = renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");

    expect(screen.queryByText(/状态操作/)).not.toBeInTheDocument();
    expect(container.querySelector(".status-action-dropdown")).toBeNull();
    // AP-385 返工：复制问题收进「更多」下拉，展开后可见。
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(screen.getByRole("menuitem", { name: /复制问题/ })).toBeInTheDocument();
  });

  it("AP-70 / AP-91 / AP-174: 编辑描述时「完成」位于富文本编辑器右下角，失焦自动保存不再有「保存」按钮", async () => {
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");

    fireEvent.click(screen.getByRole("button", { name: "编辑" }));
    expect(screen.queryByRole("button", { name: "保存" })).toBeNull();
    const finish = screen.getByRole("button", { name: "完成" });
    expect(finish.closest(".rich-editor")).not.toBeNull();
    expect(finish.closest(".rich-footer .rich-actions")).not.toBeNull();
    fireEvent.click(finish);
    expect(screen.queryByRole("button", { name: "完成" })).toBeNull();
  });

  it("AP-65 返工：复制问题弹出确认框，仅复制标题/描述、可选项目、状态默认 Draft", async () => {
    const columns = [
      { id: 4, name: "Draft", category: "Draft", sortOrder: 0, wipLimit: null },
      { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
    ];
    const apColumns = [
      { id: 14, name: "Draft", category: "Draft", sortOrder: 0, wipLimit: null },
      { id: 15, name: "To Do", category: "Todo", sortOrder: 1, wipLimit: null },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (
          options?.method === "POST" &&
          (url.includes("/projects/WORKSPACE/issues") || url.includes("/projects/AP/issues"))
        ) {
          const body = JSON.parse(String(options.body));
          return { ok: true, status: 201, json: async () => ({ id: 99, key: "AP-99", ...body }) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) return { ok: true, status: 200, json: async () => detail };
        if (url.includes("/projects/WORKSPACE/sprints") || url.includes("/projects/AP/sprints"))
          return { ok: true, status: 200, json: async () => [] };
        if (url.endsWith("/api/projects"))
          return {
            ok: true,
            status: 200,
            json: async () => [
              { key: "WORKSPACE", name: "Workspace" },
              { key: "AP", name: "Agent Pilot" },
            ],
          };
        if (url.includes("/projects/AP")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "AP", name: "Agent Pilot", myRole: "Admin", members: [], columns: apColumns }),
          };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");

    // AP-385 返工：复制问题收进「更多」下拉，需先展开菜单再点击菜单项。
    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /复制问题/ }));
    const dialog = await screen.findByRole("dialog", { name: "复制问题" });
    expect(within(dialog).getByDisplayValue("每日备份脚本失败告警 - Copy")).toBeInTheDocument();
    expect(within(dialog).getByRole("combobox", { name: "选择复制目标项目" })).toBeInTheDocument();
    // 未点确认前不得创建
    expect(
      vi.mocked(fetch).mock.calls.some(([u, init]) => String(u).endsWith("/issues") && init?.method === "POST"),
    ).toBe(false);

    fireEvent.change(within(dialog).getByRole("combobox", { name: "选择复制目标项目" }), { target: { value: "AP" } });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "创建问题" })).not.toBeDisabled());
    fireEvent.click(within(dialog).getByRole("button", { name: "创建问题" }));
    await waitFor(() => {
      const post = vi
        .mocked(fetch)
        .mock.calls.find(([u, init]) => String(u).endsWith("/api/projects/AP/issues") && init?.method === "POST");
      expect(post).toBeTruthy();
      const body = JSON.parse(String(post![1]!.body));
      expect(body.columnId).toBe(14);
      expect(body.title).toBe("每日备份脚本失败告警 - Copy");
      expect(body.description).toContain("备份失败时发邮件并写入告警表。");
      // 其余字段使用创建默认值，不复制原 issue 的类型/优先级/负责人/故事点/迭代/自动执行
      expect(body.type).toBe("Task");
      expect(body.priority).toBe("Medium");
      expect(body.assigneeId).toBeNull();
      expect(body.storyPoints).toBeNull();
      expect(body.sprintId).toBeNull();
      expect(body.autoExecute).toBe(true);
    });
  });
});

describe("IssuePage AP-96 分配给我", () => {
  const currentUser = { id: 42, email: "agent@sso.com", displayName: "Agent", avatarColor: "#2563eb" };

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          return { ok: true, status: 200, json: async () => ({ ...detail, title: "每日备份脚本失败告警" }) };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              key: "WORKSPACE",
              name: "Workspace",
              myRole: "Admin",
              members: [{ user: currentUser, role: "Admin" }],
              columns: [],
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("负责人右侧提供「分配给我」快捷按钮并立即保存", async () => {
    renderIssue("/issues/WORKSPACE-38", currentUser);
    const button = await screen.findByRole("button", { name: "分配给我" });
    fireEvent.click(button);
    await waitFor(() => {
      const put = vi
        .mocked(fetch)
        .mock.calls.find(([u, init]) => String(u).includes("/issues/25") && init?.method === "PUT");
      expect(put).toBeTruthy();
      expect(JSON.parse(String(put![1]!.body)).assigneeId).toBe(42);
    });
  });
});

describe("IssuePage AP-172 待验证状态一键关闭", () => {
  function stub(columnName: string, columnCategory: string) {
    const calls: string[] = [];
    const payload = {
      ...detail,
      column: { id: 8, name: columnName, category: columnCategory, sortOrder: 3, wipLimit: null },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === "PUT") {
          calls.push(`${init.method} ${url} ${String(init.body ?? "")}`);
          return { ok: true, status: 200, json: async () => payload };
        }
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => payload };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              key: "WORKSPACE",
              name: "Workspace",
              myRole: "Admin",
              members: [],
              columns: [
                { id: 8, name: columnName, category: columnCategory, sortOrder: 3, wipLimit: null },
                { id: 9, name: "Closed", category: "Closed", sortOrder: 4, wipLimit: null },
              ],
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
    return calls;
  }

  it("设置里显示文字为「待验证」时显示【关闭】按钮，点击后状态改为已关闭", async () => {
    // 模拟系统设置把 PendingReview 的显示文字配置为「待验证」。
    window.localStorage.setItem(
      "jl:status-config",
      JSON.stringify({
        labels: { Draft: "草稿", Todo: "待办", InProgress: "进行中", PendingReview: "待验证", Closed: "已关闭" },
        enabled: { Draft: true, Todo: true, InProgress: true, PendingReview: true, Closed: true },
      }),
    );
    const calls = stub("Pending Review", "PendingReview");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() =>
      expect(calls.some((call) => call.startsWith("PUT") && call.includes('"columnId":9'))).toBe(true),
    );
    window.localStorage.removeItem("jl:status-config");
  });

  it("AP-172 追评：PendingReview 类别默认即显示【关闭】按钮（无需自定义显示文字）", async () => {
    window.localStorage.removeItem("jl:status-config");
    const calls = stub("Pending Review", "PendingReview");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    await waitFor(() =>
      expect(calls.some((call) => call.startsWith("PUT") && call.includes('"columnId":9'))).toBe(true),
    );
  });

  it("非待验证状态（InProgress）不显示【关闭】按钮", async () => {
    stub("In Progress", "InProgress");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "关闭" })).toBeNull();
  });
});

describe("IssuePage AP-165 已关闭不再提示逾期", () => {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  function stubIssue(columnCategory: string, columnName: string) {
    const payload = {
      ...detail,
      dueDate: yesterday,
      column: { id: 9, name: columnName, category: columnCategory, sortOrder: 4, wipLimit: null },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/issues/key/WORKSPACE-38")) {
          return { ok: true, status: 200, json: async () => payload };
        }
        if (url.includes("/projects/WORKSPACE/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/WORKSPACE")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  }

  it("Close 状态的 issue 保留截止日期但不显示「已逾期」", async () => {
    stubIssue("Closed", "Closed");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    expect(document.querySelector(".due-chip")?.textContent).toContain("截止");
    expect(screen.queryByText(/已逾期/)).not.toBeInTheDocument();
    expect(document.querySelector(".due-chip")?.classList.contains("overdue")).toBe(false);
  });

  it("Pending Review 状态的 issue 同样不显示「已逾期」", async () => {
    stubIssue("PendingReview", "Pending Review");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    expect(screen.queryByText(/已逾期/)).not.toBeInTheDocument();
  });

  it("In Progress 状态的 issue 仍然显示「已逾期」", async () => {
    stubIssue("InProgress", "In Progress");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    expect(screen.getByText(/已逾期/)).toBeInTheDocument();
    expect(document.querySelector(".due-chip")?.classList.contains("overdue")).toBe(true);
  });
});
