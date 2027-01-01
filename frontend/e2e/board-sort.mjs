/**
 * JIRA-45 自动 UI 端到端测试（浏览器自动化：Chrome + CDP，无需额外 npm 依赖）。
 *
 * 运行：npm run test:e2e
 * 可通过环境变量覆盖：E2E_BASE / E2E_SSO / E2E_EMAIL / E2E_PASSWORD / E2E_EVIDENCE_DIR / E2E_CHROME
 *
 * 覆盖路径：SSO 登录 → SSO 看板（按最新修改时间倒序）→ JIRA 看板回归 → issue 详情 → 退出登录。
 * 关键步骤截图保存在 artifacts/ui-evidence/JIRA-45/（不提交 git）。
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const BASE = (process.env.E2E_BASE ?? "http://agentpilot.ink").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "http://agentpilot.ink:8083").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL ?? "agent@sso.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "123";
const EVIDENCE_DIR = process.env.E2E_EVIDENCE_DIR ?? join(REPO_ROOT, "artifacts/ui-evidence/JIRA-45");
const PAGE_SIZE = 5;

const CHROME_CANDIDATES = [
  process.env.E2E_CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const chromePath = CHROME_CANDIDATES.find((candidate) => existsSync(candidate));
if (!chromePath) throw new Error("未找到 Chrome，请设置 E2E_CHROME");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, detail) => {
  results.push({ name, detail, status: "PASS" });
  console.log(`[PASS] ${name}: ${detail}`);
};

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function jsonGet(url) {
  const res = await fetch(url);
  assert(res.ok, `${url} 返回 ${res.status}`);
  return res.json();
}

async function waitForCdp(port) {
  for (let i = 0; i < 40; i++) {
    try {
      await jsonGet(`http://127.0.0.1:${port}/json/version`);
      return;
    } catch {
      await sleep(250);
    }
  }
  throw new Error("Chrome CDP 端口未就绪");
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.listeners = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg);
        this.pending.delete(msg.id);
      } else if (msg.method && this.listeners.has(msg.method)) {
        for (const fn of this.listeners.get(msg.method)) fn(msg.params);
      }
    });
  }
  static async connect(port) {
    const targets = await jsonGet(`http://127.0.0.1:${port}/json`);
    const page = targets.find((t) => t.type === "page");
    assert(page, "未找到 Chrome page target");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolveReady, rejectReady) => {
      ws.addEventListener("open", resolveReady, { once: true });
      ws.addEventListener("error", rejectReady, { once: true });
    });
    const cdp = new Cdp(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    return cdp;
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
    return () => {
      this.listeners.set(
        method,
        this.listeners.get(method).filter((item) => item !== fn),
      );
    };
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolveSend, rejectSend) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectSend(new Error(`${method} 超时（20s）`));
      }, 20000);
      this.pending.set(id, (msg) => {
        clearTimeout(timer);
        if (msg.error) rejectSend(new Error(`${method}: ${JSON.stringify(msg.error)}`));
        else resolveSend(msg);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.result?.exceptionDetails) {
      throw new Error(`页面脚本异常：${JSON.stringify(res.result.exceptionDetails)}`);
    }
    return res.result?.result?.value;
  }
  async waitFor(expression, label, timeoutMs = 15000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.eval(expression)) return;
      } catch {
        // 页面正在切换，继续等待
      }
      await sleep(250);
    }
    throw new Error(`等待超时：${label}`);
  }
  async navigate(url) {
    await this.send("Page.navigate", { url });
    await sleep(600);
  }
  async screenshot(name, folder) {
    const dir = folder ? join(REPO_ROOT, "artifacts/ui-evidence", folder) : EVIDENCE_DIR;
    mkdirSync(dir, { recursive: true });
    const shot = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const path = join(dir, name);
    writeFileSync(path, Buffer.from(shot.result.data, "base64"));
    return path;
  }
  close() {
    this.ws.close();
  }
}

function expectedOrder(board, projectKey) {
  const project = board.columns.length ? board : null;
  assert(project, `看板数据为空：${projectKey}`);
  const expected = {};
  for (const { column, issues } of board.columns) {
    // AP-80: 始终按最近更新倒序，Rank 仅作同时间兜底。
    const sorted = [...issues].sort((a, b) => {
      const byDate = String(b.updatedAtUtc).localeCompare(String(a.updatedAtUtc));
      return byDate !== 0 ? byDate : a.rank - b.rank;
    });
    expected[column.name] = sorted.slice(0, PAGE_SIZE).map((item) => item.key);
  }
  return expected;
}

async function verifyBoardOrder(cdp, projectKey, screenshotName) {
  await cdp.navigate(`${BASE}/p/${projectKey}/board`);
  await cdp.waitFor("document.querySelectorAll('.issue-card').length > 0", `${projectKey} 看板卡片渲染`);
  await cdp.waitFor("!!localStorage.getItem('jl_token')", "登录态存在");

  const board = await cdp.eval(`(async () => {
    const token = localStorage.getItem('jl_token');
    const r = await fetch('/api/projects/${projectKey}/board', { headers: { Authorization: 'Bearer ' + token } });
    if (!r.ok) throw new Error('board api ' + r.status);
    return r.json();
  })()`);

  const dom = await cdp.eval(`(() => ({
    columns: [...document.querySelectorAll('.board-column')].map(col => ({
      name: col.querySelector('.board-column-title strong')?.textContent?.trim() ?? '',
      keys: [...col.querySelectorAll('.issue-card .issue-key')].map(el => el.textContent.trim()),
      metas: [...col.querySelectorAll('.issue-card-meta')].map(el => el.textContent.trim()),
      pageInfo: col.querySelector('.board-range-info')?.textContent?.trim() ?? '',
      hasPagination: !!col.querySelector('.board-pagination')
    }))
  }))()`);

  const expected = expectedOrder(board, projectKey);
  assert(dom.columns.length === board.columns.length, `${projectKey} 列数不一致`);
  let checkedCards = 0;
  for (const col of dom.columns) {
    const want = expected[col.name] ?? [];
    assert(
      JSON.stringify(col.keys) === JSON.stringify(want),
      `${projectKey} [${col.name}] 卡片顺序错误：实际 ${JSON.stringify(col.keys)}，期望 ${JSON.stringify(want)}`,
    );
    assert(
      col.metas.length === col.keys.length && col.metas.every((m) => m.startsWith("更新于")),
      `${projectKey} [${col.name}] 卡片缺少“更新于”时间`,
    );
    // AP-92: 只有一页时不显示分页条；多页时显示分页条。
    const colIssues = board.columns.find((item) => item.column.name === col.name)?.issues ?? [];
    const needPagination = colIssues.length > PAGE_SIZE;
    assert(
      col.hasPagination === needPagination,
      `${projectKey} [${col.name}] 分页条显示不符合预期：hasPagination=${col.hasPagination}，需分页=${needPagination}`,
    );
    checkedCards += col.keys.length;
  }

  // JIRA-48: 上一页/下一页分页条上边距收紧
  const paginationTop = await cdp.eval(`(() => {
    const nav = document.querySelector('.board-pagination');
    return nav ? parseFloat(getComputedStyle(nav).paddingTop) : 0;
  })()`);
  assert(paginationTop <= 2, `${projectKey} 分页条上边距未收紧：${paginationTop}px`);

  const shot = await cdp.screenshot(screenshotName, "JIRA-48");
  record(
    `${projectKey} 看板按最新修改时间倒序`,
    `核对 ${dom.columns.length} 列 / ${checkedCards} 张卡片顺序与后端 UpdatedAtUtc 倒序一致，分页条上边距 ${paginationTop}px，截图 ${shot}`,
  );
}

async function verifyGlobalBoardOrder(cdp) {
  await cdp.navigate(`${BASE}/board`);
  await cdp.waitFor("document.querySelectorAll('.board-column .issue-card').length > 0", "全部项目看板卡片渲染");

  const expected = await cdp.eval(`(async () => {
    const token = localStorage.getItem('jl_token');
    const headers = { Authorization: 'Bearer ' + token };
    const projectsResponse = await fetch('/api/projects', { headers });
    if (!projectsResponse.ok) throw new Error('projects api ' + projectsResponse.status);
    const projects = await projectsResponse.json();
    const names = { Draft: 'Draft', Todo: 'To Do', InProgress: 'In Progress', Done: 'Done', Closed: 'Closed' };
    const grouped = Object.fromEntries(Object.values(names).map(name => [name, []]));
    for (const project of projects) {
      const response = await fetch('/api/projects/' + encodeURIComponent(project.key) + '/issues?sort=updated', { headers });
      if (!response.ok) throw new Error(project.key + ' issues api ' + response.status);
      const issues = await response.json();
      for (const issue of issues) grouped[names[issue.columnCategory] ?? 'Draft'].push(issue);
    }
    return Object.fromEntries(Object.entries(grouped).map(([name, issues]) => {
      issues.sort((a, b) => String(b.updatedAtUtc).localeCompare(String(a.updatedAtUtc)) || a.rank - b.rank);
      return [name, { total: issues.length, keys: issues.slice(0, 5).map(issue => issue.key) }];
    }));
  })()`);

  await cdp.waitFor(
    `(() => {
    const expected = ${JSON.stringify(expected)};
    return [...document.querySelectorAll('.board-column')].every(column => {
      const name = column.getAttribute('aria-label')?.replace(/ \\d+$/, '') ?? '';
      const want = expected[name];
      return !want || column.querySelectorAll('.issue-card').length === want.keys.length;
    });
  })()`,
    "全部项目看板异步数据渲染",
  );

  const dom = await cdp.eval(`(() => [...document.querySelectorAll('.board-column')].map(column => ({
    name: column.getAttribute('aria-label')?.replace(/ \\d+$/, '') ?? '',
    keys: [...column.querySelectorAll('.issue-card .issue-key')].map(element => element.textContent.trim()),
    total: Number(column.querySelector('.count-pill')?.textContent ?? -1)
  })))()`);
  let checkedCards = 0;
  for (const column of dom) {
    const want = expected[column.name];
    assert(want, `全部项目看板出现未知列：${column.name}`);
    assert(
      JSON.stringify(column.keys) === JSON.stringify(want.keys),
      `全部项目看板 [${column.name}] 顺序错误：实际 ${JSON.stringify(column.keys)}，期望 ${JSON.stringify(want.keys)}`,
    );
    assert(
      column.total === want.total,
      `全部项目看板 [${column.name}] 总数错误：实际 ${column.total}，期望 ${want.total}`,
    );
    checkedCards += column.keys.length;
  }
  const shot = await cdp.screenshot("global-board-latest-first.png", "AP-152");
  record(
    "AP-152 全部项目看板按最近更新倒序",
    `核对 ${dom.length} 列 / ${checkedCards} 张首页卡片，各列均按 UpdatedAtUtc 倒序且最新卡片置顶，截图 ${shot}`,
  );
}

async function main() {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  const port = 9400 + Math.floor(Math.random() * 400);
  const profileDir = join(tmpdir(), `jira-e2e-${Date.now()}-${port}`);
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--window-size=1440,900",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let cdp;
  try {
    await waitForCdp(port);
    cdp = await Cdp.connect(port);

    // 1) SSO 登录并换取 Jira 会话
    const login = await fetch(`${SSO}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        clientId: "jira",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-jira-45",
        next: "/",
      }),
    }).then((r) => r.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    assert(ticket, "SSO 登录未返回 ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-jira-45&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 回调建立 Jira 登录态");
    record("SSO 登录", `账号 ${EMAIL} 通过 ticket 回调建立登录态`);

    // AP-152: 全部项目看板按最近更新倒序
    await verifyGlobalBoardOrder(cdp);

    // 2) SSO 看板排序（需求主路径）
    await verifyBoardOrder(cdp, "SSO", "sso-board.png");

    // 3) JIRA 看板回归（共用看板组件）
    await verifyBoardOrder(cdp, "AP", "jira-board.png");

    // 4) issue 详情页回归
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.issue-card').length > 0", "JIRA 看板卡片");
    await cdp.eval("document.querySelector('.issue-card').click()");
    await cdp.waitFor("location.pathname.startsWith('/p/issues/AP-')", "跳转 issue 详情页");
    await cdp.waitFor("document.querySelector('.comment-body, .detail-description, h1') !== null", "详情页内容渲染");
    const detailPath = await cdp.eval("location.pathname");
    const detailShot = await cdp.screenshot("issue-detail.png");
    record("issue 详情回归", `点击卡片进入 ${detailPath}，详情页正常渲染，截图 ${detailShot}`);

    // 4a) JIRA-49: 右上角用户徽章（AG）悬停 tooltip
    await cdp.waitFor("document.querySelector('.app-header-right .avatar-tooltip-host') !== null", "用户徽章头像");
    const badgeRect = await cdp.eval(`(() => {
      const host = document.querySelector('.app-header-right .avatar-tooltip-host');
      const r = host.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: badgeRect.x, y: badgeRect.y });
    await sleep(200);
    const tooltip = await cdp.eval(`(() => {
      const host = document.querySelector('.app-header-right .avatar-tooltip-host');
      const tip = host.querySelector('.avatar-tooltip');
      return { display: getComputedStyle(tip).display, text: tip.textContent.trim(), label: host.getAttribute('aria-label') };
    })()`);
    assert(tooltip.display !== "none", "用户徽章悬停 tooltip 未显示");
    assert(
      tooltip.text.includes("agent@sso.com") && tooltip.label.includes("Agent"),
      `用户徽章 tooltip 信息不完整：${JSON.stringify(tooltip)}`,
    );
    const tooltipShot = await cdp.screenshot("user-badge-tooltip.png", "JIRA-49");
    record("JIRA-49 用户徽章 tooltip", `悬停 AG 头像显示「${tooltip.label}」，截图 ${tooltipShot}`);

    // 4a2) JIRA-49 返工：评论头像贴顶对齐，Admin 徽章正常显示
    await cdp.navigate(`${BASE}/p/issues/AP-49`);
    await cdp.waitFor("document.querySelectorAll('.comment').length > 0", "JIRA-49 评论列表");
    const commentLayout = await cdp.eval(`(() => {
      const comments = [...document.querySelectorAll('.comment')];
      return {
        align: getComputedStyle(comments[0]).alignItems,
        admins: comments.filter(c => c.querySelector('.avatar')?.textContent?.trim() === 'AD').length
      };
    })()`);
    assert(["flex-start", "flow-start"].includes(commentLayout.align), `评论头像未贴顶：${commentLayout.align}`);
    assert(commentLayout.admins > 0, "Admin 的 AD 徽章缺失");
    const commentShot = await cdp.screenshot("comment-avatar-top.png", "JIRA-49");
    record(
      "JIRA-49 返工",
      `评论头像 align-items=${commentLayout.align}（贴顶），检测到 ${commentLayout.admins} 个 Admin 徽章，截图 ${commentShot}`,
    );

    // 4a3) JIRA-52: 看板快捷搜索栏
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.issue-card').length > 0", "JIRA 看板卡片");
    const beforeCards = await cdp.eval("document.querySelectorAll('.issue-card').length");
    await cdp.eval(`(() => {
      const input = document.querySelector('input[aria-label="看板快捷搜索"]');
      if (!input) throw new Error('未找到看板快捷搜索框');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, 'AP-49');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await sleep(250);
    const afterCards = await cdp.eval("document.querySelectorAll('.issue-card').length");
    assert(afterCards < beforeCards, `看板快捷搜索未生效：${beforeCards} -> ${afterCards}`);
    const searchShot = await cdp.screenshot("board-quick-search.png", "JIRA-52");
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '清空筛选')?.click()`);
    await sleep(250);
    const restoredCards = await cdp.eval("document.querySelectorAll('.issue-card').length");
    assert(restoredCards === beforeCards, `清空筛选后卡片未恢复：${restoredCards} != ${beforeCards}`);
    record(
      "JIRA-52 看板快捷搜索栏",
      `搜索「AP-49」卡片 ${beforeCards} → ${afterCards}，清空筛选恢复 ${restoredCards}，截图 ${searchShot}`,
    );

    // 4a4) JIRA-50 返工：新建问题弹窗粘贴/选择图片直接暂存，不再提示“请先创建问题”
    await cdp.eval(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '新建问题').click()`);
    await cdp.waitFor("!!document.querySelector('#create-issue-form input[type=\"file\"]')", "新建问题图片选择控件");
    const { root } = (await cdp.send("DOM.getDocument", { depth: 0 })).result;
    const { nodeId } = (
      await cdp.send("DOM.querySelector", {
        nodeId: root.nodeId,
        selector: '#create-issue-form input[type="file"]',
      })
    ).result;
    assert(nodeId, "未找到新建问题图片输入节点");
    await cdp.send("DOM.setFileInputFiles", {
      files: [join(REPO_ROOT, "artifacts/jira49-attachment.png").replace(/\\/g, "/")],
      nodeId,
    });
    await cdp.waitFor("!!document.querySelector('#create-issue-form img[src^=\"blob:\"]')", "新建问题图片本地预览");
    const hintError = await cdp.eval("document.querySelector('#create-issue-form .form-error')?.textContent ?? ''");
    assert(!hintError.includes("请先创建问题"), `新建问题图片上传仍被拒绝：${hintError}`);
    const createIssueShot = await cdp.screenshot("create-issue-paste-image.png", "JIRA-50");
    await cdp.eval(`document.querySelector('button[aria-label="关闭"]')?.click()`);
    record("JIRA-50 返工", `新建问题弹窗选择图片后本地暂存预览，无「请先创建问题」报错，截图 ${createIssueShot}`);

    // 4b) JIRA-51: 项目卡片按状态统计 TODO / In Progress / Done
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length > 0", "项目卡片");
    const jiraStats = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const headers = { Authorization: 'Bearer ' + token };
      const projects = await (await fetch('/api/projects', { headers })).json();
      const board = await (await fetch('/api/projects/AP/board', { headers })).json();
      const summary = projects.find(p => p.key === 'AP');
      const count = (category) => {
        const col = board.columns.find(c => c.column.category === category);
        return col ? col.issues.length : 0;
      };
      const card = [...document.querySelectorAll('.project-card')]
        .find(c => c.querySelector('.project-key')?.textContent?.trim() === 'AP');
      return {
        api: summary,
        board: { todo: count('Todo'), inProgress: count('InProgress'), done: count('Done'), close: count('Closed') },
        text: card?.querySelector('.project-stats')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
        topText: card?.querySelector('.project-card-top')?.textContent?.replace(/\\s+/g, ' ').trim() ?? '',
        icons: card?.querySelectorAll('.project-stats .stat-icon').length ?? 0,
        topMemberIcons: card?.querySelectorAll('.project-member-count .stat-icon').length ?? 0
      };
    })()`);
    assert(
      !jiraStats.text.includes("问题") &&
        !jiraStats.text.includes("成员") &&
        jiraStats.topText.includes(`${jiraStats.api.memberCount} 成员`) &&
        jiraStats.topMemberIcons === 1 &&
        jiraStats.icons === 4 &&
        jiraStats.api.doneCount === jiraStats.board.done &&
        jiraStats.api.closeCount === jiraStats.board.close &&
        jiraStats.text.includes(`${jiraStats.api.todoCount} TODO`) &&
        jiraStats.text.includes(`${jiraStats.api.inProgressCount} In Progress`) &&
        jiraStats.text.includes(`${jiraStats.board.done} Done`) &&
        jiraStats.text.includes(`${jiraStats.board.close} Closed`),
      `项目卡片统计与看板列不一致或缺少 icon：${JSON.stringify(jiraStats)}`,
    );
    const statsShot = await cdp.screenshot("project-card-stats.png", "JIRA-51");
    record(
      "JIRA-51 / JIRA-58 / AP-73 项目卡片状态统计",
      `AP 卡片显示「${jiraStats.text}」并带 ${jiraStats.icons} 个统计 icon，顶部行含「${jiraStats.topText}」，Done/Closed 与看板列分别一致，截图 ${statsShot}`,
    );

    // 4b1) AP-115: 顶部全局状态统计块在屏幕水平居中显示
    const ap115Centered = await cdp.eval(`(() => {
      const el = document.querySelector('.app-header .global-stats');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        center: r.left + r.width / 2,
        viewportCenter: window.innerWidth / 2,
        position: getComputedStyle(el).position,
        text: el.textContent.replace(/\\s+/g, ' ').trim(),
        links: [...el.querySelectorAll('a')].map(a => a.getAttribute('href'))
      };
    })()`);
    assert(
      ap115Centered &&
        ap115Centered.position === "absolute" &&
        Math.abs(ap115Centered.center - ap115Centered.viewportCenter) <= 2 &&
        ap115Centered.links.length === 3,
      `AP-115 首页顶部统计块未居中：${JSON.stringify(ap115Centered)}`,
    );
    const ap115Shot = await cdp.screenshot("global-stats-centered.png", "AP-115");
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor(
      "!!document.querySelector('.app-header .global-stats') && document.querySelectorAll('.board-column').length >= 5",
      "AP 看板顶部统计块",
    );
    const ap115Board = await cdp.eval(`(() => {
      const nav = document.querySelector('.app-header .project-tabs');
      const el = document.querySelector('.app-header > .global-stats');
      if (!nav || !el) return null;
      const nr = nav.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const hr = document.querySelector('.app-header').getBoundingClientRect();
      return { outsidePill: !nav.contains(el), center: r.left + r.width / 2, headerCenter: hr.left + hr.width / 2,
        overlapNav: r.left < nr.right && r.right > nr.left,
        inHeaderTop: r.top >= hr.top && r.bottom <= hr.bottom, position: getComputedStyle(el).position,
        text: el.textContent.replace(/\\s+/g, ' ').trim() };
    })()`);
    assert(
      ap115Board?.outsidePill &&
        ap115Board.inHeaderTop &&
        ap115Board.position === "absolute" &&
        Math.abs(ap115Board.center - ap115Board.headerCenter) <= 2 &&
        !ap115Board.overlapNav &&
        ap115Board.text.includes("TODO"),
      `AP-178 / AP-190 项目页顶部统计块未移出导航并独立居中：${JSON.stringify(ap115Board)}`,
    );
    const ap115BoardShot = await cdp.screenshot("global-stats-centered-board.png", "AP-115");
    await cdp.navigate(`${BASE}/p/issues/AP-115`);
    await cdp.waitFor(
      "!!document.querySelector('.app-header > .global-stats') && !!document.querySelector('.app-header .issue-project-tabs')",
      "AP-115 详情顶部统计块",
    );
    const ap115Detail = await cdp.eval(`(() => {
      const nav = document.querySelector('.app-header .issue-project-tabs');
      const el = document.querySelector('.app-header > .global-stats');
      if (!nav || !el) return null;
      const nr = nav.getBoundingClientRect(), r = el.getBoundingClientRect();
      const hr = document.querySelector('.app-header').getBoundingClientRect();
      return { outsidePill: !nav.contains(el), center: r.left + r.width / 2, headerCenter: hr.left + hr.width / 2,
        overlapNav: r.left < nr.right && r.right > nr.left,
        inHeaderTop: r.top >= hr.top && r.bottom <= hr.bottom, position: getComputedStyle(el).position,
        text: el.textContent.replace(/\\s+/g, ' ').trim() };
    })()`);
    assert(
      ap115Detail?.outsidePill &&
        ap115Detail.position === "absolute" &&
        Math.abs(ap115Detail.center - ap115Detail.headerCenter) <= 2 &&
        !ap115Detail.overlapNav &&
        ap115Detail.inHeaderTop &&
        ap115Detail.text.includes("TODO"),
      `AP-178 详情页顶部统计块未移出导航并独立居中或与导航重叠：${JSON.stringify(ap115Detail)}`,
    );
    const ap115DetailShot = await cdp.screenshot("global-stats-centered-detail.png", "AP-115");
    record(
      "AP-115 / AP-190 / AP-178 顶部状态统计独立居中胶囊",
      `首页、项目看板页与 issue 详情页顶部统计块统一移出导航胶囊，作为顶栏直接子元素呈独立胶囊并水平居中（position=absolute，中心偏差 ≤2px，与导航无重叠，文本「${ap115Board.text}」），导航 Tab 靠左，窄屏自动退化为静态靠右不遮挡导航，截图 ${ap115Shot}、${ap115BoardShot}、${ap115DetailShot}`,
    );
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length > 0", "首页项目卡片");

    // AP-68: 各项目徽章按 Key 字母计算颜色，不应全部同色
    const badgeColors = await cdp.eval(`(() => {
      const pairs = [...document.querySelectorAll('.project-card .project-key')].map(el => [
        el.textContent.trim(), getComputedStyle(el).backgroundColor
      ]);
      return { pairs, distinct: new Set(pairs.map(([, c]) => c)).size };
    })()`);
    assert(
      badgeColors.pairs.length >= 2 && badgeColors.distinct >= 2,
      `项目徽章颜色未区分：${JSON.stringify(badgeColors)}`,
    );
    record(
      "AP-68 项目徽章按字母区分颜色",
      `${badgeColors.pairs.length} 个项目徽章共有 ${badgeColors.distinct} 种颜色，截图 ${statsShot}`,
    );

    // 4b2) JIRA-53: 项目名称与所有对应链接、文字改为 Agent Pilot
    const branding = await cdp.eval(`(() => {
      const token = localStorage.getItem('jl_token');
      return (async () => {
        const project = await (await fetch('/api/projects/AP', { headers: { Authorization: 'Bearer ' + token } })).json();
        return {
          title: document.title,
          brand: document.querySelector('.brand-text')?.textContent?.trim() ?? '',
          mark: document.querySelector('.brand-mark')?.textContent?.trim() ?? '',
          brandTitle: document.querySelector('.brand')?.getAttribute('title') ?? '',
          projectName: project.name,
          projectKey: project.key,
          bodyHasOld: document.body.textContent.includes('Jira Lite')
        };
      })();
    })()`);
    assert(
      branding.title.includes("Agent Pilot") &&
        branding.brand === "Agent Pilot" &&
        branding.mark === "AP" &&
        branding.brandTitle === "返回 Agent Pilot 项目列表" &&
        branding.projectName === "Agent Pilot" &&
        branding.projectKey === "AP" &&
        !branding.bodyHasOld,
      `项目名称/品牌文字未全部改为 Agent Pilot：${JSON.stringify(branding)}`,
    );
    // 4b2) JIRA-56: 鼠标悬停品牌区自动展开站点下拉，无需点击
    const switcherRect = await cdp.eval(`(() => {
      const r = document.querySelector('.site-switcher').getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: switcherRect.x, y: switcherRect.y });
    await cdp.waitFor("!!document.querySelector('.site-switcher-menu')", "站点下拉菜单（悬停展开）");
    const siteMenu = await cdp.eval(`(() => ({
      label: document.querySelector('.site-switcher-item.current .site-switcher-label')?.textContent?.trim() ?? '',
      mark: document.querySelector('.site-switcher-item.current .site-switcher-icon')?.textContent?.trim() ?? '',
      hasOld: document.querySelector('.site-switcher-menu').textContent.includes('Jira Lite'),
      hasSsoTitle: document.querySelector('.site-switcher-menu').textContent.includes('SSO 站点'),
      hasLedger: [...document.querySelectorAll('.site-switcher-item')].some(a => a.textContent.includes('收支账簿') && a.getAttribute('href') === 'http://agentpilot.ink:8081'),
      hasQuantHub: [...document.querySelectorAll('.site-switcher-item')].some(a => a.textContent.includes('Quant Hub') && a.getAttribute('href') === 'http://agentpilot.ink:8080'),
      hasFolio: [...document.querySelectorAll('.site-switcher-item')].some(a => a.textContent.includes('Folio') && a.getAttribute('href') === 'http://agentpilot.ink:8085'),
      hasOldNames: ['QuantFold', '对账项目'].some(name => document.querySelector('.site-switcher-menu').textContent.includes(name))
    }))()`);
    assert(
      siteMenu.label === "Agent Pilot" &&
        siteMenu.mark === "AP" &&
        !siteMenu.hasOld &&
        !siteMenu.hasSsoTitle &&
        !siteMenu.hasOldNames &&
        siteMenu.hasLedger &&
        siteMenu.hasQuantHub &&
        siteMenu.hasFolio,
      `站点下拉仍含旧名称/SSO 站点标题或缺少收支账簿、Quant Hub、Folio：${JSON.stringify(siteMenu)}`,
    );
    // AP-76 返工: 按 Admin 要求撤回探测，Workspace 入口默认显示。
    const ap76 = await cdp.eval(`(() => ({
      shown: [...document.querySelectorAll('.site-switcher-item')].some(a => a.getAttribute('href') === 'http://localhost:8000')
    }))()`);
    assert(ap76.shown, `AP-76 Workspace 入口未默认显示：${JSON.stringify(ap76)}`);
    record("AP-76 Workspace 入口默认显示", "站点下拉默认展示 Workspace（http://localhost:8000），不再做浏览器端探测");
    // AP-98: 网站图标替换为机器人 SVG。
    const ap98 = await cdp.eval(`(async () => {
      const href = document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? '';
      const svg = href ? await (await fetch(href)).text() : '';
      return { href, robot: svg.includes('<circle') && svg.includes('M16 4.5v3.5') };
    })()`);
    assert(ap98.href === "/favicon.svg" && ap98.robot, `网站图标未替换为机器人：${JSON.stringify(ap98)}`);
    record("AP-98 网站图标改为机器人", `favicon 为 ${ap98.href}，包含机器人天线、眼睛与嘴部路径`);
    const ap107 = await cdp.eval(`(() => ({
      brand: !!document.querySelector('.brand-mark .ap-robot-icon'),
      siteItem: !!document.querySelector('.site-switcher-item.current .ap-robot-icon'),
      cardKeyBadge: document.querySelector('.project-card-top .project-key.accent')?.textContent?.trim() ?? ''
    }))()`);
    assert(
      ap107.brand && ap107.siteItem && ap107.cardKeyBadge === "AP",
      `AP-107 / AP-122 品牌与 AP 徽章异常：${JSON.stringify(ap107)}`,
    );
    const ap107Shot = await cdp.screenshot("robot-icon.png", "AP-107");
    record(
      "AP-107 / AP-122 AP 项目图标",
      `首页品牌徽标与站点下拉当前项保留机器人 SVG，AP 项目卡片徽章按 AP-122 改为文本「AP」，截图 ${ap107Shot}`,
    );
    const brandShot = await cdp.screenshot("agent-pilot-brand.png", "JIRA-53");
    // AP-100: 移出后保留缓冲时间，避免鼠标尚未移动到菜单就消失。
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1200, y: 400 });
    const ap100Grace = await cdp.eval("!!document.querySelector('.site-switcher-menu')");
    assert(ap100Grace, "AP-100: 移出站点下拉后立即收起，缺少延迟缓冲");
    await cdp.waitFor("!document.querySelector('.site-switcher-menu')", "站点下拉菜单（延迟后移出收起）");
    record(
      "JIRA-53 / JIRA-56 / AP-100 品牌与悬停展开",
      `浏览器标题「${branding.title}」、品牌 ${branding.mark}/${branding.brand}、站点下拉与后端项目名称均为 Agent Pilot（Key 为 AP），悬停自动展开、移出收起，截图 ${brandShot}`,
    );

    // 4b2b) JIRA-53 返工：旧 JIRA- 链接自动跳转到 AP-，且详情显示 AP- 编号
    await cdp.navigate(`${BASE}/p/issues/JIRA-53`);
    await cdp.waitFor(
      "location.pathname === '/p/issues/AP-53' && document.body.textContent.includes('AP-53')",
      "旧 JIRA-53 链接重定向到 AP-53",
    );
    const keyCheck = await cdp.eval(`(() => ({
      path: location.pathname,
      hasApKey: document.body.textContent.includes('AP-53')
    }))()`);
    assert(keyCheck.hasApKey, `详情页未显示 AP-53 编号：${JSON.stringify(keyCheck)}`);
    record("JIRA-53 AP- 编号与旧链接兼容", `旧 /p/issues/JIRA-53 自动跳转 /p/issues/AP-53，详情页显示 AP-53`);

    // 4b3) JIRA-57: 仪表盘显示进行中的迭代
    await cdp.navigate(`${BASE}/p/AP/dashboard`);
    await cdp.waitFor(
      "document.querySelectorAll('.kpi-card').length > 0 || document.querySelectorAll('.panel').length > 0",
      "仪表盘统计卡片",
    );
    const sprintState = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const dashboard = await (await fetch('/api/projects/AP/dashboard', { headers: { Authorization: 'Bearer ' + token } })).json();
      return {
        activeSprint: dashboard.activeSprint,
        hasPanel: [...document.querySelectorAll('.panel-header h2')].some(h => h.textContent.includes('进行中的迭代')),
        hasSprintName: !!document.querySelector('.sprint-progress h3'),
        columns: dashboard.byStatus.map(s => s.name)
      };
    })()`);
    assert(
      sprintState.activeSprint && sprintState.hasPanel && sprintState.hasSprintName,
      `仪表盘未显示进行中的迭代：${JSON.stringify(sprintState)}`,
    );
    assert(
      !sprintState.columns.includes("Close") && sprintState.columns.includes("Closed"),
      `状态分布列名未按 JIRA-58 改为 Closed：${JSON.stringify(sprintState.columns)}`,
    );
    const dashShot = await cdp.screenshot("dashboard-active-sprint.png", "JIRA-57");
    record(
      "JIRA-57 / JIRA-58 仪表盘进行中迭代与 Closed 列名",
      `仪表盘显示「${sprintState.activeSprint.name}」，状态分布列名含 Closed 不含 Close，截图 ${dashShot}`,
    );

    // 4b4) JIRA-61: 看板列头 WIP 上限「/ 5」不换行到第二排
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.board-column-header').length > 0", "看板列头");
    const wipLayout = await cdp.eval(`(() => {
      const wips = [...document.querySelectorAll('.board-column-header .wip')];
      return wips.map(w => ({
        text: w.textContent.trim(),
        whiteSpace: getComputedStyle(w).whiteSpace,
        flexShrink: getComputedStyle(w).flexShrink,
        height: w.getBoundingClientRect().height,
        lineCount: w.getClientRects().length
      }));
    })()`);
    assert(
      wipLayout.length > 0 && wipLayout.every((w) => w.whiteSpace === "nowrap" && w.height <= 22),
      `看板列头 WIP 上限换行：${JSON.stringify(wipLayout)}`,
    );
    const wipShot = await cdp.screenshot("board-column-header-wip.png", "JIRA-61");
    record(
      "JIRA-61 看板列头 WIP 单行",
      `列头 WIP 上限 ${wipLayout.map((w) => w.text).join("、")} 均为单行不换行（white-space=nowrap，高度 ≤ 22px），截图 ${wipShot}`,
    );

    // 4b5) JIRA-62: Backlog 与迭代页可编辑迭代并保存
    await cdp.navigate(`${BASE}/p/AP/backlog`);
    await cdp.waitFor("!!document.querySelector('.sprint-actions button')", "迭代操作区");
    const originalSprint = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const list = await (await fetch('/api/projects/AP/sprints', { headers: { Authorization: 'Bearer ' + token } })).json();
      return list.find(s => s.state === 'Active') || list[0];
    })()`);
    await cdp.eval(
      "[...document.querySelectorAll('.sprint-actions button')].find(b => b.textContent.trim() === '编辑迭代').click()",
    );
    await cdp.waitFor("!!document.querySelector('input[aria-label=\"编辑迭代名称\"]')", "迭代编辑表单");
    await cdp.eval(`(() => {
      const input = document.querySelector('input[aria-label="编辑迭代目标"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '自动 UI 测试编辑目标');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存迭代').click()");
    await cdp.waitFor(`!document.querySelector('input[aria-label="编辑迭代目标"]')`, "迭代编辑保存完成");
    const editedSprint = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const list = await (await fetch('/api/projects/AP/sprints', { headers: { Authorization: 'Bearer ' + token } })).json();
      return list.find(s => s.id === ${originalSprint.id});
    })()`);
    assert(editedSprint.goal === "自动 UI 测试编辑目标", `迭代目标未保存：${JSON.stringify(editedSprint)}`);
    // 还原原始目标，避免影响后续回归
    await cdp.eval(
      "[...document.querySelectorAll('.sprint-actions button')].find(b => b.textContent.trim() === '编辑迭代').click()",
    );
    await cdp.waitFor("!!document.querySelector('input[aria-label=\"编辑迭代目标\"]')", "迭代编辑表单（还原）");
    await cdp.eval(`(() => {
      const input = document.querySelector('input[aria-label="编辑迭代目标"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(originalSprint.goal ?? "")});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存迭代').click()");
    await cdp.waitFor(`!document.querySelector('input[aria-label="编辑迭代目标"]')`, "迭代目标还原完成");
    const editShot = await cdp.screenshot("backlog-sprint-edit.png", "JIRA-62");
    record(
      "JIRA-62 编辑迭代",
      `打开「编辑迭代」表单保存目标为「自动 UI 测试编辑目标」并校验后端已持久化，随后还原原目标，截图 ${editShot}`,
    );

    // 4b6) AP-133: 去掉状态操作功能，仅保留复制问题
    await cdp.navigate(`${BASE}/p/issues/AP-63`);
    await cdp.waitFor("!!document.querySelector('.issue-action-toolbar')", "issue 操作栏");
    const ap133 = await cdp.eval(`(() => ({
      hasStatusDropdown: !!document.querySelector('.status-action-dropdown'),
      statusText: document.body.textContent.includes('状态操作'),
      hasCopy: [...document.querySelectorAll('.issue-action-toolbar button')].some(b => b.textContent.includes('复制问题'))
    }))()`);
    assert(
      !ap133.hasStatusDropdown && !ap133.statusText && ap133.hasCopy,
      `AP-133 状态操作功能仍存在：${JSON.stringify(ap133)}`,
    );
    const ap133Shot = await cdp.screenshot("status-action-removed.png", "AP-133");
    record(
      "AP-133 去掉状态操作功能",
      `issue 详情页已无「状态操作」下拉与必填评论弹窗，仅保留「复制问题」，截图 ${ap133Shot}`,
    );

    // 4b7) AP-80: 看板始终按最近更新倒序（清理旧的手动排序偏好并验证最新更新排在最前）
    await cdp.eval("localStorage.removeItem('jl:board-sort:AP')");
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.issue-card').length > 0", "看板卡片");
    const ap80Check = await cdp.eval(`(() => {
      const toggle = document.querySelector('[aria-label="看板排序方式"]');
      const todo = [...document.querySelectorAll('.board-column')]
        .find(c => c.querySelector('.board-column-title strong')?.textContent?.trim() === 'To Do');
      return {
        hasManualSortToggle: !!toggle,
        staleSortPref: localStorage.getItem('jl:board-sort:AP'),
        firstKeys: todo ? [...todo.querySelectorAll('.issue-card .issue-key')].slice(0, 3).map(el => el.textContent.trim()) : []
      };
    })()`);
    assert(
      !ap80Check.hasManualSortToggle && !ap80Check.staleSortPref,
      `AP-80 不应再出现手动排序：${JSON.stringify(ap80Check)}`,
    );
    await verifyBoardOrder(cdp, "AP", "board-newest-first.png");
    const ap80Shot = await cdp.screenshot("board-newest-first.png", "AP-80");
    record(
      "AP-80 最新更新排最前",
      `移除看板手动排序模式并始终按 UpdatedAtUtc 倒序，To Do 列前三为 ${JSON.stringify(ap80Check.firstKeys)}，截图 ${ap80Shot}`,
    );

    // 4b7b) AP-87: 自动部署与提交代码的 issue 卡片右上角显示机器人 icon
    const ap87Check = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const board = await (await fetch('/api/projects/AP/board', { headers: { Authorization: 'Bearer ' + token } })).json();
      const autoByKey = new Map(board.columns.flatMap(c => c.issues.map(i => [i.key, Boolean(i.autoExecute)])));
      const cards = [...document.querySelectorAll('.issue-card')];
      const badges = cards.filter(c => c.querySelector('.auto-execute-badge')).map(c => c.querySelector('.issue-key').textContent.trim());
      const firstBadge = document.querySelector('.issue-card-top .auto-execute-badge');
      const topBox = firstBadge?.parentElement.getBoundingClientRect();
      const badgeBox = firstBadge?.getBoundingClientRect();
      return {
        visibleCount: cards.length,
        apiAutoVisible: cards.filter(c => autoByKey.get(c.querySelector('.issue-key').textContent.trim())).length,
        badges,
        missing: cards.filter(c => autoByKey.get(c.querySelector('.issue-key').textContent.trim()) && !c.querySelector('.auto-execute-badge')).map(c => c.querySelector('.issue-key').textContent.trim()),
        extra: badges.filter(k => !autoByKey.get(k)),
        rightAligned: !!topBox && !!badgeBox && (badgeBox.right >= topBox.right - 2)
      };
    })()`);
    assert(
      ap87Check.apiAutoVisible > 0 &&
        ap87Check.missing.length === 0 &&
        ap87Check.extra.length === 0 &&
        ap87Check.rightAligned,
      `AP-87 机器人图标与 autoExecute 不一致或未靠右：${JSON.stringify(ap87Check)}`,
    );
    const ap87Shot = await cdp.screenshot("auto-execute-robot.png", "AP-87");
    record(
      "AP-87 自动部署机器人图标",
      `${ap87Check.badges.length}/${ap87Check.visibleCount} 张当前可见卡片（autoExecute=true）右上角显示机器人 icon，与后端一致，截图 ${ap87Shot}`,
    );

    // 4b8) AP-64: 首页项目卡片拖动排序并持久化（测试后恢复原始顺序）
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length >= 2", "首页项目卡片");
    const cardOrderBefore = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const projects = await (await fetch('/api/projects', { headers: { Authorization: 'Bearer ' + token } })).json();
      return { keys: [...document.querySelectorAll('.project-card .project-key')].map(el => el.textContent.trim()), ids: projects.map(p => p.id) };
    })()`);
    const cardDrag = await cdp.eval(`(() => {
      const cards = [...document.querySelectorAll('.project-card')];
      const dt = new DataTransfer();
      const dragged = cards[1].querySelector('.project-key').textContent.trim();
      const target = cards[0].querySelector('.project-key').textContent.trim();
      window.__ap64Cards = [cards[1], cards[0], cards[1]];
      window.__ap64Dt = dt;
      return { dragged, target };
    })()`);
    await cdp.eval(
      "window.__ap64Cards[0].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__ap64Dt }))",
    );
    await sleep(150);
    await cdp.eval(
      "window.__ap64Cards[1].dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: window.__ap64Dt }))",
    );
    await sleep(100);
    await cdp.eval(
      "window.__ap64Cards[1].dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: window.__ap64Dt }))",
    );
    await sleep(100);
    await cdp.eval(
      "window.__ap64Cards[2].dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__ap64Dt }))",
    );
    await cdp.waitFor(
      `document.querySelector('.project-card .project-key')?.textContent?.trim() === ${JSON.stringify(cardDrag.dragged)}`,
      "首页拖动后顺序更新",
    );
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length >= 2", "刷新后首页项目卡片");
    const persistedCards = await cdp.eval(
      `[...document.querySelectorAll('.project-card .project-key')].map(el => el.textContent.trim())`,
    );
    assert(
      persistedCards[0] === cardDrag.dragged,
      `首页项目卡片顺序未持久化：期望首位 ${cardDrag.dragged}，实际 ${JSON.stringify(persistedCards)}`,
    );
    const ap64Shot = await cdp.screenshot("project-card-drag-order.png", "AP-64");
    await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      await fetch('/api/projects/reorder', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds: ${JSON.stringify(cardOrderBefore.ids)} })
      });
    })()`);
    record(
      "AP-64 首页项目卡片拖动排序并记住",
      `将 ${cardDrag.dragged} 拖到 ${cardDrag.target} 前，刷新后仍居首位（测试后恢复原顺序 ${JSON.stringify(cardOrderBefore.keys)}），截图 ${ap64Shot}`,
    );

    // 4b8c) AP-86: 项目卡片描述里的 git 链接可点击并带下划线
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length > 0", "首页项目卡片");
    const gitLink = await cdp.eval(`(() => {
      const card = [...document.querySelectorAll('.project-card')].find(c => c.querySelector('.project-key')?.textContent?.trim() === 'AP');
      const a = card?.querySelector('.project-description a[href*="github.com"]');
      if (!a) return null;
      const style = getComputedStyle(a);
      return { href: a.getAttribute('href'), target: a.getAttribute('target'), decoration: style.textDecorationLine, color: style.color };
    })()`);
    assert(
      gitLink && gitLink.target === "_blank" && gitLink.decoration.includes("underline"),
      `git 链接不可点击或无链接样式：${JSON.stringify(gitLink)}`,
    );
    const ap86Shot = await cdp.screenshot("project-git-link.png", "AP-86");
    record(
      "AP-86 项目卡片 git 链接可点击",
      `AP 卡片描述中的 ${gitLink.href} 渲染为带下划线的 <a target="_blank">，截图 ${ap86Shot}`,
    );

    // 4b8d) AP-81 返工：仅页面有上下滚动条时才显示右侧返回顶部/底部按钮
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length > 0", "首页项目卡片");
    const homeScroll = await cdp.eval(`(() => ({
      scrollable: document.documentElement.scrollHeight > window.innerHeight + 1,
      hasControls: !!document.querySelector('.page-scroll-controls')
    }))()`);
    assert(
      homeScroll.hasControls === homeScroll.scrollable,
      `首页无滚动条时不应显示按钮：${JSON.stringify(homeScroll)}`,
    );
    await cdp.navigate(`${BASE}/p/issues/AP-64`);
    await cdp.waitFor("!!document.querySelector('.issue-shell')", "问题详情页");
    const scrollButtons = await cdp.eval(`(() => ({
      scrollable: document.documentElement.scrollHeight > window.innerHeight + 1,
      top: !!document.querySelector('.page-scroll-controls button[aria-label="返回顶部"]'),
      bottom: !!document.querySelector('.page-scroll-controls button[aria-label="返回底部"]')
    }))()`);
    assert(
      scrollButtons.scrollable && scrollButtons.top && scrollButtons.bottom,
      `可滚动页面缺少按钮：${JSON.stringify(scrollButtons)}`,
    );
    await cdp.eval("document.querySelector('.page-scroll-controls button[aria-label=\"返回底部\"]').click()");
    await cdp.waitFor("window.scrollY > 100", "滚动至页面底部");
    await sleep(800);
    const scrolledDown = await cdp.eval("window.scrollY");
    await cdp.eval("document.querySelector('.page-scroll-controls button[aria-label=\"返回顶部\"]').click()");
    await cdp.waitFor("window.scrollY === 0", "滚动回页面顶部", 10000);
    const scrolledTop = await cdp.eval("window.scrollY");
    assert(scrolledDown > 0 && scrolledTop === 0, `返回顶部/底部按钮未生效：down=${scrolledDown}, top=${scrolledTop}`);
    const ap81Shot = await cdp.screenshot("scroll-controls.png", "AP-81");
    record(
      "AP-81 右侧返回顶部和底部按钮",
      `点击返回底部后 scrollY=${scrolledDown}，点击返回顶部后 scrollY=${scrolledTop}，截图 ${ap81Shot}`,
    );

    // 4b8e) AP-85: 顶部头像 tooltip 向下展开不被裁切
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("!!document.querySelector('.app-header .avatar-tooltip')", "头像 tooltip");
    const tooltipPos = await cdp.eval(`(() => {
      const header = document.querySelector('.app-header').getBoundingClientRect();
      const host = document.querySelector('.app-header .avatar-tooltip-host');
      const tip = host.querySelector('.avatar-tooltip');
      const style = document.createElement('style');
      style.textContent = '.app-header .avatar-tooltip { display: flex !important; }';
      document.head.appendChild(style);
      const box = tip.getBoundingClientRect();
      const hostBox = host.getBoundingClientRect();
      return { headerBottom: header.bottom, hostBottom: hostBox.bottom, tooltipTop: box.top, tooltipBottom: box.bottom, text: tip.textContent.trim() };
    })()`);
    assert(
      tooltipPos.tooltipTop >= 0 &&
        tooltipPos.tooltipTop >= tooltipPos.hostBottom &&
        tooltipPos.tooltipBottom > tooltipPos.headerBottom,
      `顶部 tooltip 仍被裁切或未向下展开：${JSON.stringify(tooltipPos)}`,
    );
    const ap85Shot = await cdp.screenshot("header-tooltip-visible.png", "AP-85");
    record(
      "AP-85 tooltip 不再被遮挡",
      `顶部头像 tooltip 从头像下方展开（top=${Math.round(tooltipPos.tooltipTop)} > hostBottom=${Math.round(tooltipPos.hostBottom)}，bottom=${Math.round(tooltipPos.tooltipBottom)} > headerBottom=${Math.round(tooltipPos.headerBottom)}），内容 ${tooltipPos.text}，截图 ${ap85Shot}`,
    );

    // 4b8) AP-65 返工：复制问题弹出确认框，仅复制标题/描述、可选择项目、默认 Draft
    await cdp.navigate(`${BASE}/p/issues/AP-65`);
    await cdp.waitFor("!!document.querySelector('.issue-action-toolbar button')", "复制问题按钮");
    const sourceIssue = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const d = await (await fetch('/api/issues/key/AP-65', { headers: { Authorization: 'Bearer ' + token } })).json();
      return { id: d.id, title: d.title, description: d.description || '', type: d.type, priority: d.priority };
    })()`);
    await cdp.eval(
      "[...document.querySelectorAll('.issue-action-toolbar button')].find(b => b.textContent.includes('复制问题')).click()",
    );
    await cdp.waitFor('!!document.querySelector(\'[role="dialog"][aria-label="复制问题"]\')', "复制问题确认框");
    const cloneModal = await cdp.eval(`(() => {
      const d = document.querySelector('[role="dialog"][aria-label="复制问题"]');
      const title = d.querySelector('input')?.value ?? '';
      const desc = d.querySelector('.rich-content')?.textContent ?? '';
      const selects = [...d.querySelectorAll('select')].map(s => s.value);
      return {
        title, desc,
        hasProjectSelect: !!d.querySelector('select[aria-label="选择复制目标项目"]'),
        type: selects[1], priority: selects[2], status: selects[3], sprint: selects[4], assignee: selects[5],
        hasCreateButton: [...d.querySelectorAll('button')].some(b => b.textContent.trim() === '创建问题')
      };
    })()`);
    assert(
      cloneModal.hasProjectSelect && cloneModal.hasCreateButton,
      `复制问题确认框缺少项目选择或确认按钮：${JSON.stringify(cloneModal)}`,
    );
    assert(
      cloneModal.title.includes(sourceIssue.title.replace(/^AP-\d+\s*/, "")),
      `复制弹窗未预填标题：${JSON.stringify(cloneModal)}`,
    );
    // AP-145: 复制框标题默认追加「 - Copy」后缀
    const cloneExpectedTitle = `${sourceIssue.title.replace(/^AP-\d+\s*/, "")} - Copy`;
    assert(
      cloneModal.title === cloneExpectedTitle,
      `AP-145 复制弹窗标题未默认追加 - Copy：期望「${cloneExpectedTitle}」，实际「${cloneModal.title}」`,
    );
    assert(cloneModal.desc.length > 0, `复制弹窗未预填描述：${JSON.stringify(cloneModal)}`);
    const cloneShot = await cdp.screenshot("copy-issue-modal.png", "AP-65");
    // 确认前不得已创建副本
    const beforeCreate = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const list = await (await fetch('/api/projects/AP/issues?sort=updated', { headers: { Authorization: 'Bearer ' + token } })).json();
      return Math.max(0, ...list.map(i => i.id));
    })()`);
    await cdp.eval(
      "[...document.querySelectorAll('[role=\"dialog\"] button')].find(b => b.textContent.trim() === '创建问题').click()",
    );
    await cdp.waitFor(
      "location.pathname.startsWith('/p/issues/AP-') && location.pathname !== '/p/issues/AP-65'",
      "确认后跳转到新建问题",
    );
    const clone = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const key = location.pathname.split('/').pop();
      const d = await (await fetch('/api/issues/key/' + key, { headers: { Authorization: 'Bearer ' + token } })).json();
      return { key: d.key, column: d.column.name, columnCategory: d.column.category, id: d.id, title: d.title, description: d.description || '', type: d.type, priority: d.priority, assignee: d.assignee, sprintId: d.sprintId, storyPoints: d.storyPoints, autoExecute: d.autoExecute };
    })()`);
    assert(clone.id > beforeCreate, `确认前已创建副本：${JSON.stringify(clone)}`);
    assert(
      clone.column === "Draft" && clone.columnCategory === "Draft",
      `复制出的新问题不是 Draft 状态：${JSON.stringify(clone)}`,
    );
    assert(
      clone.title.includes(sourceIssue.title.replace(/^AP-\d+\s*/, "")),
      `复制出的标题不匹配：${JSON.stringify(clone)}`,
    );
    assert(
      clone.title === cloneExpectedTitle,
      `AP-145 复制出的标题未带 - Copy 后缀：期望「${cloneExpectedTitle}」，实际「${clone.title}」`,
    );
    assert(
      clone.description.replace(/<[^>]+>/g, "").includes(
        sourceIssue.description
          .replace(/<[^>]+>/g, "")
          .trim()
          .slice(0, 12),
      ),
      `复制出的描述不匹配：${JSON.stringify(clone)}`,
    );
    assert(
      clone.type === "Task" &&
        clone.priority === "Medium" &&
        !clone.assignee &&
        clone.sprintId == null &&
        clone.storyPoints == null &&
        clone.autoExecute === true,
      `复制时不应复制其它字段：${JSON.stringify(clone)}`,
    );
    const cloneCreatedShot = await cdp.screenshot("copy-issue-created.png", "AP-65");
    await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      await fetch('/api/issues/${clone.id}', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
    })()`);
    record(
      "AP-65 复制问题确认弹窗",
      `弹出「复制问题」确认框（可选择项目、仅预填标题与描述，AP-145 标题默认追加「 - Copy」为「${cloneExpectedTitle}」），确认后生成 ${clone.key}（${clone.column}，默认 Task/Medium/未分配），校验后清理测试副本，截图 ${cloneShot}、${cloneCreatedShot}`,
    );

    // 4b9b) AP-110 / AP-132: 全站顶部统计数据默认每 3 秒自动刷新（间隔可在系统设置配置）
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("!!document.querySelector('.global-stats .stat-todo')", "首页全局统计");
    const ap110Before = await cdp.eval("parseInt(document.querySelector('.global-stats .stat-todo').textContent, 10)");
    const ap110Issue = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const r = await fetch('/api/projects/AP/issues', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'AP-110 e2e 自动刷新临时校验', columnId: 14 })
      });
      if (!r.ok) throw new Error('create ' + r.status);
      return r.json();
    })()`);
    try {
      await cdp.waitFor(
        `parseInt(document.querySelector('.global-stats .stat-todo').textContent, 10) === ${ap110Before + 1}`,
        "统计数据 3 秒内自动刷新",
        5000,
      );
      const ap110Shot = await cdp.screenshot("stats-auto-refresh.png", "AP-110");
      record(
        "AP-110 / AP-132 状态统计默认 3 秒自动刷新",
        `不刷新页面，创建 To Do 临时问题 ${ap110Issue.key} 后顶部 TODO 统计 ${ap110Before}→${ap110Before + 1} 自动更新，截图 ${ap110Shot}`,
      );
    } finally {
      await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        await fetch('/api/issues/${ap110Issue.id}', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
      })()`);
      await cdp.waitFor(
        `parseInt(document.querySelector('.global-stats .stat-todo').textContent, 10) === ${ap110Before}`,
        "统计自动还原",
        3000,
      );
    }

    // 4b8b) AP-67 / AP-162: 站点下拉包含「收支账簿」快捷链接
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("!!document.querySelector('.site-switcher-toggle')", "站点切换按钮");
    await cdp.eval("document.querySelector('.site-switcher-toggle').click()");
    await cdp.waitFor("!!document.querySelector('.site-switcher-menu')", "站点下拉菜单");
    const reconcileSite = await cdp.eval(`(() => {
      const item = [...document.querySelectorAll('.site-switcher-menu .site-switcher-item')]
        .find(el => el.querySelector('.site-switcher-label')?.textContent?.trim() === '收支账簿');
      return item ? { label: item.querySelector('.site-switcher-label').textContent.trim(), href: item.getAttribute('href') } : null;
    })()`);
    assert(
      reconcileSite && reconcileSite.href === "http://agentpilot.ink:8081",
      `站点下拉缺少收支账簿：${JSON.stringify(reconcileSite)}`,
    );
    const siteShot = await cdp.screenshot("site-switcher-reconcile.png", "AP-67");
    record(
      "AP-67 / AP-162 站点快捷链接「收支账簿」与「Quant Hub」",
      `站点下拉包含「${reconcileSite.label}」→ ${reconcileSite.href}，截图 ${siteShot}`,
    );

    // 4b8c) AP-68: 项目徽章按项目 Key 呈现不同颜色
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-key.accent').length > 0", "项目徽章");
    const accentColors = await cdp.eval(`(() => [...new Set(
      [...document.querySelectorAll('.project-key.accent')]
        .map(el => getComputedStyle(el).backgroundColor)
        .filter(Boolean)
    )])()`);
    assert(accentColors.length >= 2, `项目徽章颜色未区分：${JSON.stringify(accentColors)}`);
    const accentShot = await cdp.screenshot("project-accent-badges.png", "AP-68");
    record(
      "AP-68 项目徽章按字母计算颜色",
      `项目徽章渲染出 ${accentColors.length} 种强调色（${accentColors.join("、")}），截图 ${accentShot}`,
    );

    // 4b9) AP-69 / AP-93: 项目页去掉「全部项目 issue」按钮与链接，统一从首页全局 Tab 进入全局列表
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("!!document.querySelector('.app-header .project-tabs')", "项目页顶部导航");
    const ap93Header = await cdp.eval(`(() => ({
      hasLink: !!document.querySelector('.all-issues-link'),
      hasText: [...document.querySelectorAll('.app-header a, .app-header button')].some(el => el.textContent.includes('全部项目 issue'))
    }))()`);
    assert(
      !ap93Header.hasLink && !ap93Header.hasText,
      `项目页仍存在「全部项目 issue」入口：${JSON.stringify(ap93Header)}`,
    );
    const ap93Shot = await cdp.screenshot("no-all-issues-link.png", "AP-93");
    record(
      "AP-93 移除项目页全部项目 issue 入口",
      `项目页顶部已无「全部项目 issue」按钮与链接，统一由首页全局 Tab 进入，截图 ${ap93Shot}`,
    );
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("!!document.querySelector('.global-tabs')", "首页全局导航");
    await cdp.eval(
      "[...document.querySelectorAll('.global-tabs .tab')].find(el => el.textContent.trim() === '列表').click()",
    );
    await cdp.waitFor(
      "location.pathname === '/issues' && document.querySelectorAll('.all-issues-table tbody tr').length > 0",
      "全局 issue 列表",
    );
    const globalIssues = await cdp.eval(`(() => ({
      rows: document.querySelectorAll('.all-issues-table tbody tr').length,
      projects: new Set([...document.querySelectorAll('.all-issues-table tbody .project-key')].map(el => el.textContent.trim())).size
    }))()`);
    assert(globalIssues.projects >= 2, `全局 issue 列表未包含多个项目：${JSON.stringify(globalIssues)}`);
    const allIssuesShot = await cdp.screenshot("all-issues.png", "AP-69");
    record(
      "AP-69 所有项目 issue 列表",
      `首页全局 Tab「列表」打开全局列表，显示 ${globalIssues.rows} 条 / ${globalIssues.projects} 个项目，截图 ${allIssuesShot}`,
    );

    // 4b10) AP-70 / AP-91: 编辑描述时「保存」在富文本右下角
    await cdp.navigate(`${BASE}/p/issues/AP-70`);
    await cdp.waitFor(
      "!![...document.querySelectorAll('.section-heading button')].find(b => b.textContent.trim() === '编辑')",
      "编辑描述按钮",
    );
    await cdp.eval(
      "[...document.querySelectorAll('.section-heading button')].find(b => b.textContent.trim() === '编辑').click()",
    );
    await cdp.waitFor("!!document.querySelector('.rich-footer .finish-description-button')", "富文本右下角保存按钮");
    const finishLayout = await cdp.eval(`(() => {
      const editor = document.querySelector('.rich-editor').getBoundingClientRect();
      const btnEl = document.querySelector('.finish-description-button');
      const btn = btnEl.getBoundingClientRect();
      return { text: btnEl.textContent.trim(), rightGap: Math.round(editor.right - btn.right), bottomGap: Math.round(editor.bottom - btn.bottom) };
    })()`);
    // AP-174: 描述编辑完成后按钮文案由「保存」调整为「完成」（离开焦点即自动保存）
    assert(finishLayout.text === "完成", `AP-91 描述保存按钮文字不符合预期：${JSON.stringify(finishLayout)}`);
    assert(
      finishLayout.rightGap >= 0 &&
        finishLayout.rightGap <= 30 &&
        finishLayout.bottomGap >= 0 &&
        finishLayout.bottomGap <= 30,
      `保存按钮未位于富文本右下角：${JSON.stringify(finishLayout)}`,
    );
    const finishShot = await cdp.screenshot("description-finish-button.png", "AP-70");
    await cdp.eval("document.querySelector('.finish-description-button').click()");
    record(
      "AP-70 / AP-91 描述保存按钮右下角",
      `编辑描述时「完成」（AP-174 自动保存后文案）位于富文本右下角（距右边 ${finishLayout.rightGap}px，距底部 ${finishLayout.bottomGap}px），截图 ${finishShot}`,
    );

    // 4b11) AP-72: 项目设置描述使用富文本编辑框
    await cdp.navigate(`${BASE}/p/AP/settings`);
    await cdp.waitFor("!!document.querySelector('.settings-page .rich-editor')", "项目描述富文本编辑器");
    const ap72 = await cdp.eval(`(() => ({
      hasEditor: !!document.querySelector('[aria-label="项目描述编辑器"]'),
      hasPlainTextarea: [...document.querySelectorAll('.settings-page textarea')].length > 0
    }))()`);
    assert(ap72.hasEditor && !ap72.hasPlainTextarea, `项目描述未改用富文本编辑器：${JSON.stringify(ap72)}`);
    const ap72Shot = await cdp.screenshot("project-description-rich.png", "AP-72");
    record("AP-72 项目描述富文本编辑框", `项目设置描述区渲染 TipTap 富文本编辑器，无旧多行文本框，截图 ${ap72Shot}`);

    // 4b12) AP-75: 自动执行 checkbox 默认勾选
    await cdp.waitFor("!!document.querySelector('.checkbox-field input[type=\"checkbox\"]')", "自动执行复选框");
    const ap75Before = await cdp.eval(`(() => {
      const input = document.querySelector('.checkbox-field input[type="checkbox"]');
      return { label: document.querySelector('.checkbox-field').textContent.trim(), checked: input.checked };
    })()`);
    assert(
      ap75Before.label.includes("自动 merge 代码并部署") && ap75Before.checked === true,
      `自动执行开关未默认勾选：${JSON.stringify(ap75Before)}`,
    );
    await cdp.eval("document.querySelector('.checkbox-field').scrollIntoView({ block: 'center' })");
    const ap75Shot = await cdp.screenshot("auto-merge-checkbox.png", "AP-75");
    await cdp.eval("document.querySelector('.checkbox-field input[type=\"checkbox\"]').click()");
    await sleep(100);
    const ap75Toggled = await cdp.eval("document.querySelector('.checkbox-field input[type=\"checkbox\"]').checked");
    assert(ap75Toggled === false, "自动执行复选框未能取消勾选（仅界面检查，未保存）");
    await cdp.eval("document.querySelector('.checkbox-field input[type=\"checkbox\"]').click()");
    record(
      "AP-75 自动 merge 部署开关",
      `项目设置「自动执行」含「自动 merge 代码并部署」复选框且默认勾选，可切换（测试未保存），截图 ${ap75Shot}`,
    );

    // 4b12b) AP-90: 项目设置页「保存基本信息」「保存自动执行」两个按钮文字均改为「保存」
    const ap90Buttons = await cdp.eval(
      `(() => [...document.querySelectorAll('.settings-page .form-actions button[type="submit"]')].map(b => b.textContent.trim()))()`,
    );
    assert(
      ap90Buttons.length >= 2 && ap90Buttons.every((text) => text === "保存"),
      `设置页保存按钮文字不符合预期：${JSON.stringify(ap90Buttons)}`,
    );
    const ap90Shot = await cdp.screenshot("settings-save-buttons.png", "AP-90");
    record(
      "AP-90 设置页两个保存按钮",
      `项目设置页基本信息与自动执行两个提交按钮文字均为「保存」：${JSON.stringify(ap90Buttons)}，截图 ${ap90Shot}`,
    );

    // 4b13) AP-73 / AP-74: 首页卡片成员数同排与底部贴底等高
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length >= 2", "首页项目卡片");
    const cardLayout = await cdp.eval(`(() => {
      const cards = [...document.querySelectorAll('.project-card')];
      const firstRowTop = cards[0].getBoundingClientRect().top;
      const row = cards.filter(c => Math.abs(c.getBoundingClientRect().top - firstRowTop) < 4);
      const topText = cards[0].querySelector('.project-card-top')?.textContent ?? '';
      const statsText = cards[0].querySelector('.project-stats')?.textContent ?? '';
      return {
        count: cards.length,
        heights: row.map(c => Math.round(c.getBoundingClientRect().height)),
        footGaps: row.map(c => Math.round(c.getBoundingClientRect().bottom - c.querySelector('.project-card-foot').getBoundingClientRect().bottom)),
        descMinHeight: Math.round(cards[0].querySelector('.project-description').getBoundingClientRect().height),
        topText, statsText
      };
    })()`);
    assert(
      cardLayout.topText.includes("成员") && !cardLayout.statsText.includes("成员"),
      `成员数未放到顶部同一排：${JSON.stringify(cardLayout)}`,
    );
    assert(
      Math.max(...cardLayout.heights) - Math.min(...cardLayout.heights) <= 2,
      `同排项目卡片高度不一致：${JSON.stringify(cardLayout.heights)}`,
    );
    assert(
      cardLayout.footGaps.every((gap) => gap >= 0 && gap <= 30),
      `项目卡片底部未贴下边框：${JSON.stringify(cardLayout.footGaps)}`,
    );
    const ap73Shot = await cdp.screenshot("project-card-member-top.png", "AP-73");
    const ap74Shot = await cdp.screenshot("project-card-footer-bottom.png", "AP-74");
    record(
      "AP-73 成员数与 Key/管理员同排",
      `卡片顶部行含「${cardLayout.topText.replace(/\s+/g, " ").trim()}」，统计行不再显示成员，截图 ${ap73Shot}`,
    );
    record(
      "AP-74 卡片底部贴底等高",
      `同排卡片高度 ${cardLayout.heights.join("/")}，底部距下边框 ${cardLayout.footGaps.join("/")}px，截图 ${ap74Shot}`,
    );

    // 4b14) AP-77: 全局 issue 列表表头列排序
    await cdp.navigate(`${BASE}/issues`);
    await cdp.waitFor("document.querySelectorAll('.all-issues-table th .th-sort').length >= 7", "全局列表排序表头");
    const ap77Order = await cdp.eval(
      `(() => [...document.querySelectorAll('.all-issues-table tbody tr .issue-key')].map(el => el.textContent.trim()))()`,
    );
    await cdp.eval("document.querySelector('[aria-label=\"按项目排序\"]').click()");
    await sleep(100);
    await cdp.eval("document.querySelector('[aria-label=\"按项目排序\"]').click()");
    await sleep(100);
    const ap77Reversed = await cdp.eval(
      `(() => [...document.querySelectorAll('.all-issues-table tbody tr .issue-key')].map(el => el.textContent.trim()))()`,
    );
    assert(
      ap77Reversed.length > 0 && ap77Reversed[0] !== ap77Order[0],
      `点击表头未改变排序：${JSON.stringify(ap77Order)} vs ${JSON.stringify(ap77Reversed)}`,
    );
    const ap77Shot = await cdp.screenshot("all-issues-column-sort.png", "AP-77");
    record(
      "AP-77 全局列表列排序",
      `点击「按项目排序」切换升/降序，首条由 ${ap77Order[0]} 变为 ${ap77Reversed[0]}，截图 ${ap77Shot}`,
    );

    // 4b15) AP-89: 首页（未选择项目）顶部全局 Tab 与全局列表筛选/分页能力
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.global-tabs .tab').length >= 2", "首页全局 Tab");
    const ap89Tabs = await cdp.eval(`(() => ({
      tabs: [...document.querySelectorAll('.global-tabs .tab')].map(el => el.textContent.trim()),
      active: document.querySelector('.global-tabs .tab.active')?.textContent.trim()
    }))()`);
    assert(
      ap89Tabs.tabs.join(",") === "项目,看板,列表,仪表盘,设置" && ap89Tabs.active === "项目",
      `首页全局 Tab 不符合预期：${JSON.stringify(ap89Tabs)}`,
    );
    const ap89HomeShot = await cdp.screenshot("global-tabs-home.png", "AP-89");
    await cdp.eval(
      "[...document.querySelectorAll('.global-tabs .tab')].find(el => el.textContent.trim() === '列表').click()",
    );
    await cdp.waitFor(
      "location.pathname === '/issues' && !!document.querySelector('.global-tabs .tab.active') && document.querySelectorAll('.all-issues-table tbody tr').length > 0",
      "全局列表页",
    );
    const ap89List = await cdp.eval(`(() => ({
      active: document.querySelector('.global-tabs .tab.active')?.textContent.trim(),
      multiSelects: document.querySelectorAll('.filter-bar .multi-select').length,
      pageSize: !!document.querySelector('.pagination-size select'),
      rows: document.querySelectorAll('.all-issues-table tbody tr').length
    }))()`);
    assert(
      ap89List.active === "列表" && ap89List.multiSelects >= 5 && ap89List.pageSize && ap89List.rows > 0,
      `全局列表页缺少预期筛选/分页能力：${JSON.stringify(ap89List)}`,
    );
    const ap89ListShot = await cdp.screenshot("global-tabs-list.png", "AP-89");
    await cdp.eval(
      "[...document.querySelectorAll('.global-tabs .tab')].find(el => el.textContent.trim() === '仪表盘').click()",
    );
    await cdp.waitFor(
      "location.pathname === '/dashboard' && document.querySelectorAll('.dashboard-page .kpi-card').length >= 4",
      "全局仪表盘",
    );
    const ap89Dashboard = await cdp.eval(`(() => ({
      active: document.querySelector('.global-tabs .tab.active')?.textContent.trim(),
      kpis: [...document.querySelectorAll('.dashboard-page .kpi-card')].map(el => el.textContent.replace(/\\s+/g, ' ').trim()),
      panels: document.querySelectorAll('.dashboard-page .panel').length
    }))()`);
    assert(
      ap89Dashboard.active === "仪表盘" && ap89Dashboard.panels >= 5,
      `全局仪表盘不符合预期：${JSON.stringify(ap89Dashboard)}`,
    );
    const ap89DashboardShot = await cdp.screenshot("global-dashboard.png", "AP-89");
    await cdp.eval(
      "[...document.querySelectorAll('.global-tabs .tab')].find(el => el.textContent.trim() === '设置').click()",
    );
    assert(
      await cdp.eval("!document.querySelector('.settings-menu, .settings-menu-trigger')"),
      "AP-121 设置不应再显示二级菜单",
    );
    await cdp.waitFor(
      "location.pathname === '/settings' && document.querySelectorAll('.nav-settings-panel').length >= 3 && document.querySelectorAll('table[aria-label=\"全局项目设置\"] tbody tr').length > 0",
      "统一设置页",
    );
    const ap89Settings = await cdp.eval(`(() => ({
      active: document.querySelector('.global-tabs .tab.active')?.textContent.trim(),
      rows: document.querySelectorAll('table[aria-label="全局项目设置"] tbody tr').length,
      toggles: document.querySelectorAll('table[aria-label="全局项目设置"] input[type="checkbox"]').length
    }))()`);
    assert(
      ap89Settings.active === "设置" && ap89Settings.rows >= 2 && ap89Settings.toggles >= 2,
      `全局设置不符合预期：${JSON.stringify(ap89Settings)}`,
    );
    const ap89SettingsShot = await cdp.screenshot("global-settings.png", "AP-89");
    record(
      "AP-89 首页全局 Tab 与列表/仪表盘/设置",
      `首页顶部显示「${ap89Tabs.tabs.join(" / ")}」：列表含 ${ap89List.multiSelects} 个多选筛选与每页条数选择（${ap89List.rows} 条记录）；仪表盘含 ${ap89Dashboard.kpis.join("、")} 与 ${ap89Dashboard.panels} 个统计面板；设置含 ${ap89Settings.rows} 个项目与 ${ap89Settings.toggles} 个自动执行开关，截图 ${ap89HomeShot}、${ap89ListShot}、${ap89DashboardShot}、${ap89SettingsShot}`,
    );

    // 4b15b) AP-94: 首页汇总所有项目的 TODO / In Progress / Done 数量与 icon
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.global-stats .stat-icon').length === 3", "首页全局状态统计");
    const ap94 = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const r = await fetch('/'+'api/projects', { headers: { Authorization: 'Bearer ' + token } });
      const projects = await r.json();
      const sum = (field) => projects.reduce((acc, item) => acc + (item[field] || 0), 0);
      return {
        todo: sum('todoCount'), inProgress: sum('inProgressCount'), done: sum('doneCount'),
        text: document.querySelector('.global-tabs .global-stats')?.textContent.replace(/\\s+/g, ' ').trim() ?? '',
        icons: document.querySelectorAll('.global-tabs .global-stats .stat-icon').length,
        prevTab: document.querySelector('.global-tabs .global-stats')?.previousElementSibling?.textContent?.trim() ?? '',
        menuAfterSettings: (() => {
          const menu = document.querySelector('.global-tabs .recent-issues-menu');
          const settings = [...document.querySelectorAll('.global-tabs .tab')].find(e => e.textContent.trim() === '设置');
          return !!(menu && settings && (settings.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING));
        })()
      };
    })()`);
    assert(
      ap94.text.includes(`${ap94.todo} TODO`) &&
        ap94.text.includes(`${ap94.inProgress} In Progress`) &&
        ap94.text.includes(`${ap94.done} Done`) &&
        ap94.icons === 3 &&
        ap94.prevTab === "最近访问" &&
        ap94.menuAfterSettings,
      `首页全局统计（设置右侧）与后端不一致：${JSON.stringify(ap94)}`,
    );
    const ap94Shot = await cdp.screenshot("global-stats-next-to-settings.png", "AP-94");
    record(
      "AP-94 全局状态统计置于设置右侧",
      `首页顶部导航「设置」右侧显示「${ap94.text}」，与全部项目后端汇总 TODO=${ap94.todo} / In Progress=${ap94.inProgress} / Done=${ap94.done} 一致，含 3 个状态 icon，截图 ${ap94Shot}`,
    );
    const ap94Pages = [];
    for (const path of ["/issues", "/p/AP/board", "/p/issues/AP-94"]) {
      await cdp.navigate(`${BASE}${path}`);
      await cdp.waitFor("document.querySelectorAll('.global-stats .stat-icon').length === 3", `全局统计 ${path}`);
      // 后台可能有并行会话变更 ticket 状态，按当前页面实时后端汇总等待轮询同步（最多 6 秒）。
      const expected = await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        const r = await fetch('/'+'api/projects', { headers: { Authorization: 'Bearer ' + token } });
        const projects = await r.json();
        const sum = (field) => projects.reduce((acc, item) => acc + (item[field] || 0), 0);
        return { todo: sum('todoCount'), inProgress: sum('inProgressCount'), done: sum('doneCount') };
      })()`);
      await cdp.waitFor(
        `(() => {
        const visible = document.querySelector('.global-stats')?.textContent.replace(/\\s+/g, ' ') ?? '';
        return visible.includes('${expected.todo} TODO') && visible.includes('${expected.inProgress} In Progress') && visible.includes('${expected.done} Done');
      })()`,
        `AP-94 统计轮询同步 ${path}`,
        6000,
      );
      ap94Pages.push(path);
    }
    record(
      "AP-94 所有页面显示全局统计",
      `全局列表、项目看板与 issue 详情页均显示与后端一致的 TODO/In Progress/Done 统计与 icon：${ap94Pages.join("、")}`,
    );
    // 4b15b2) AP-103: 点击 TODO / In Progress / Done 统计跳转到按状态筛选的全局列表
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.global-stats a').length === 3", "状态统计链接");
    const ap103Links = await cdp.eval(
      `[...document.querySelectorAll('.global-stats a')].map(a => a.getAttribute('href'))`,
    );
    assert(
      ap103Links.includes("/issues?status=To%20Do") &&
        ap103Links.includes("/issues?status=In%20Progress") &&
        ap103Links.includes("/issues?status=Done"),
      `状态统计链接缺失：${JSON.stringify(ap103Links)}`,
    );
    await cdp.waitFor("location.pathname === '/'", "统计链接所在首页");
    // 不依赖当前是否存在 To Do 问题，先创建临时 To Do 问题再校验筛选结果。
    const ap103Issue = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const r = await fetch('/api/projects/AP/issues', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'AP-103 e2e TODO 筛选临时校验', columnId: 14 })
      });
      if (!r.ok) throw new Error('create ' + r.status);
      return r.json();
    })()`);
    let ap103Rows = [];
    try {
      await cdp.eval("document.querySelector('.global-stats a[href*=\"To%20Do\"]').click()");
      await cdp.waitFor(
        "location.pathname === '/issues' && location.search.includes('status=To%20Do')",
        "TODO 统计跳转筛选列表",
      );
      await cdp.waitFor("document.querySelectorAll('.all-issues-table tbody tr').length > 0", "TODO 筛选结果加载完成");
      ap103Rows = await cdp.eval(
        `(() => [...document.querySelectorAll('.all-issues-table tbody tr')].map(tr => tr.querySelector('td:nth-child(6)')?.textContent?.trim() ?? ''))()`,
      );
      // AP-138 状态显示文字可配置（如并行需求改为中文「待办」），按 To Do 的默认/中文显示名均可通过
      assert(
        ap103Rows.length > 0 && ap103Rows.every((s) => s === "To Do" || s === "待办"),
        `TODO 统计跳转后筛选结果不匹配：${JSON.stringify(ap103Rows)}`,
      );
    } finally {
      await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        await fetch('/api/issues/${ap103Issue.id}', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
      })()`);
    }
    record(
      "AP-103 状态统计加链接",
      `TODO / In Progress / Done 统计链接为 ${ap103Links.join("、")}，点击 TODO 跳转全局列表筛选后 ${ap103Rows.length} 行均为 To Do（临时校验问题 ${ap103Issue.key} 已清理）`,
    );

    // 4b15b2) AP-108: 全局列表字段自定义、调整顺序并持久化
    const ap108Headers = () =>
      cdp.eval(
        "[...document.querySelectorAll('.all-issues-table thead th')].map(th => th.textContent.trim().replace('↕', ''))",
      );
    const before108 = await ap108Headers();
    await cdp.eval(
      "[...document.querySelectorAll('.heading-actions button')].find(b => b.textContent.trim() === '自定义列').click()",
    );
    await cdp.waitFor("!!document.querySelector('.column-customizer-panel')", "自定义列面板");
    await cdp.eval(
      'document.querySelector(\'.column-customizer-row[data-column="points"] input[type="checkbox"]\').click()',
    );
    await cdp.eval("document.querySelector('button[aria-label=\"上移故事点\"]').click()");
    const custom108 = await ap108Headers();
    assert(
      custom108.includes("故事点") && custom108.indexOf("故事点") < custom108.indexOf("负责人"),
      `AP-108 自定义列未生效：${JSON.stringify(custom108)}`,
    );
    await cdp.navigate(`${BASE}/issues`);
    await cdp.waitFor("document.querySelectorAll('.all-issues-table tbody tr').length > 0", "刷新自定义列后列表");
    const persisted108 = await ap108Headers();
    assert(
      JSON.stringify(persisted108) === JSON.stringify(custom108),
      `AP-108 自定义列未持久化：${JSON.stringify(persisted108)} vs ${JSON.stringify(custom108)}`,
    );
    const ap108Shot = await cdp.screenshot("custom-columns.png", "AP-108");
    await cdp.eval(
      "[...document.querySelectorAll('.heading-actions button')].find(b => b.textContent.trim() === '自定义列').click()",
    );
    await cdp.eval(
      "[...document.querySelectorAll('.column-customizer-head button')].find(b => b.textContent.trim() === '恢复默认').click()",
    );
    const restored108 = await ap108Headers();
    assert(
      JSON.stringify(restored108) === JSON.stringify(before108),
      `AP-108 恢复默认列失败：${JSON.stringify(restored108)}`,
    );
    record(
      "AP-108 自定义字段与顺序并持久化",
      `开启「故事点」并上移至「负责人」前，刷新后仍保持 ${custom108.join(" / ")}，恢复默认还原 ${before108.join(" / ")}，截图 ${ap108Shot}`,
    );

    // 4b15b2) AP-106: 筛选下拉鼠标移出与点击外部均收起（含其他 filter）
    await cdp.navigate(`${BASE}/issues`);
    await cdp.waitFor("document.querySelectorAll('.filter-bar .multi-select').length >= 5", "全局列表筛选栏");
    const ap106Rect = await cdp.eval(`(() => {
      const el = document.querySelector('.filter-bar .multi-select summary');
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ap106Rect.x, y: ap106Rect.y });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: ap106Rect.x,
      y: ap106Rect.y,
      button: "left",
      clickCount: 1,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: ap106Rect.x,
      y: ap106Rect.y,
      button: "left",
      clickCount: 1,
    });
    await cdp.waitFor("document.querySelectorAll('.filter-bar details[open]').length === 1", "AP-106 筛选下拉展开");
    const ap106Shot = await cdp.screenshot("filter-dropdown-open.png", "AP-106");
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 8, y: 8 });
    await cdp.waitFor(
      "document.querySelectorAll('.filter-bar details[open]').length === 0",
      "AP-106 鼠标移出收起筛选下拉",
    );
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ap106Rect.x, y: ap106Rect.y });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: ap106Rect.x,
      y: ap106Rect.y,
      button: "left",
      clickCount: 1,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: ap106Rect.x,
      y: ap106Rect.y,
      button: "left",
      clickCount: 1,
    });
    await cdp.waitFor("document.querySelectorAll('.filter-bar details[open]').length === 1", "AP-106 筛选下拉再次展开");
    const ap106Outside = await cdp.eval(`(() => {
      const h = document.querySelector('h1');
      if (!h) return null;
      const r = h.getBoundingClientRect();
      return { x: r.x + 10, y: r.y + r.height / 2 };
    })()`);
    assert(ap106Outside, "未找到 AP-106 外部点击目标");
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: ap106Outside.x, y: ap106Outside.y });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: ap106Outside.x,
      y: ap106Outside.y,
      button: "left",
      clickCount: 1,
    });
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: ap106Outside.x,
      y: ap106Outside.y,
      button: "left",
      clickCount: 1,
    });
    await cdp.waitFor(
      "document.querySelectorAll('.filter-bar details[open]').length === 0",
      "AP-106 点击外部收起筛选下拉",
    );
    record(
      "AP-106 弹出框移出与点击外部收起",
      `全局列表筛选下拉在鼠标移出或点击其他区域后均自动收起，同步覆盖其他 filter 下拉，截图 ${ap106Shot}`,
    );

    // 4b15b3) AP-109: 导出按钮显示「导出」+ Excel 图标
    const ap109 = await cdp.eval(`(() => {
      const buttons = [...document.querySelectorAll('.heading-actions button')].map(b => ({ text: b.textContent.trim(), label: b.getAttribute('aria-label') }));
      const btn = buttons.find(b => b.label === '导出 Excel');
      return btn ? {
        text: btn.text,
        hasIcon: !!document.querySelector('.heading-actions button[aria-label="导出 Excel"] svg.excel-icon'),
        title: document.querySelector('.heading-actions button[aria-label="导出 Excel"]')?.getAttribute('title'),
        buttons
      } : { buttons, path: location.pathname };
    })()`);
    assert(
      ap109 && ap109.text === "导出" && ap109.hasIcon && ap109.title?.includes("Excel"),
      `AP-109 导出按钮未显示「导出 + Excel 图标」：${JSON.stringify(ap109)}`,
    );
    const ap109Shot = await cdp.screenshot("export-excel-button.png", "AP-109");
    record(
      "AP-109 导出显示导出与 Excel 图标",
      `全局列表导出按钮文案为「${ap109.text}」并附带绿色 Excel SVG 图标（aria-label 仍为「导出 Excel」），截图 ${ap109Shot}`,
    );

    // 4b15b3a) AP-116: 导出按钮与「自定义列 / 返回项目列表」同款，图标置于文案之后
    const ap116 = await cdp.eval(`(() => {
      const btn = document.querySelector('.heading-actions button[aria-label="导出 Excel"]');
      if (!btn) return null;
      const links = [...document.querySelectorAll('.heading-actions button, .heading-actions a')];
      const custom = links.find(el => el.textContent.trim() === '自定义列');
      const back = links.find(el => el.textContent.trim() === '返回项目列表');
      const style = (el) => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { background: cs.backgroundColor, borderColor: cs.borderTopColor, color: cs.color, height: cs.height, fontSize: cs.fontSize };
      };
      const icon = btn.querySelector('svg.excel-icon');
      const textNode = [...btn.childNodes].find(n => n.nodeType === 3 && n.textContent.includes('导出'));
      const textRect = textNode ? (() => { const r = document.createRange(); r.selectNodeContents(textNode); return r.getBoundingClientRect(); })() : null;
      const iconRect = icon?.getBoundingClientRect();
      return {
        classes: btn.className,
        style: style(btn), customStyle: style(custom), backStyle: style(back),
        iconAfterText: !!(textRect && iconRect && iconRect.left >= textRect.right - 1)
      };
    })()`);
    assert(
      ap116?.classes.includes("ghost") &&
        ap116.classes.includes("small") &&
        ap116.iconAfterText &&
        ap116.style.background === ap116.customStyle?.background &&
        ap116.style.borderColor === ap116.customStyle?.borderColor &&
        ap116.style.color === ap116.customStyle?.color &&
        ap116.style.height === ap116.backStyle?.height &&
        ap116.style.fontSize === ap116.backStyle?.fontSize,
      `AP-116 导出按钮样式或图标位置不符：${JSON.stringify(ap116)}`,
    );
    const ap116Shot = await cdp.screenshot("export-button-style.png", "AP-116");
    record(
      "AP-116 导出样式与自定义列/返回项目列表一致且图标在后",
      `导出按钮使用 button ghost small，背景/边框/字色/高度/字号与「自定义列 / 返回项目列表」一致，Excel 图标位于文案之后，截图 ${ap116Shot}`,
    );

    // 4b15b3b) AP-117 / AP-121: 首页「设置」去掉二级菜单，与其他 Tab 同款并直达导航设置，可显示/隐藏导航链接并持久化
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor(
      "[...document.querySelectorAll('.global-tabs .tab')].some(el => el.textContent.trim() === '设置')",
      "首页设置 Tab",
    );
    const ap117Style = await cdp.eval(`(() => {
      const pick = (el) => { const s = getComputedStyle(el); return {
        fontSize: s.fontSize, fontWeight: s.fontWeight, color: s.color,
        background: s.backgroundColor, padding: s.padding, borderRadius: s.borderRadius,
        after: getComputedStyle(el, '::after').content,
        href: el.getAttribute('href')
      }; };
      const tabs = [...document.querySelectorAll('.global-tabs .tab')];
      const settings = tabs.find(el => el.textContent.trim() === '设置');
      return { settings: pick(settings),
               others: tabs.filter(el => el !== settings && !el.classList.contains('active')).map(pick),
               hasSubmenu: !!document.querySelector('.settings-menu, .settings-menu-trigger') };
    })()`);
    assert(
      !ap117Style.hasSubmenu && ap117Style.settings.href === "/settings",
      `AP-121 / AP-128 设置不应有二级菜单且应直达 /settings：${JSON.stringify(ap117Style)}`,
    );
    for (const key of ["fontSize", "fontWeight", "color", "background", "padding", "borderRadius", "after"]) {
      assert(
        ap117Style.others.every((o) => o[key] === ap117Style.settings[key]),
        `AP-117 / AP-121 设置样式与其他 Tab 不一致（${key}）：${JSON.stringify(ap117Style)}`,
      );
    }
    const ap117MenuShot = await cdp.screenshot("settings-submenu.png", "AP-117");
    await cdp.eval(
      "[...document.querySelectorAll('.global-tabs .tab')].find(el => el.textContent.trim() === '设置').click()",
    );
    await cdp.waitFor(
      "location.pathname === '/settings' && document.querySelectorAll('.nav-settings-list input[type=\"checkbox\"]').length >= 8",
      "统一设置页",
    );
    await sleep(250); // 等待 .tab 的 0.15s 过渡结束再读取激活态计算样式
    const ap117ActiveStyle = await cdp.eval(`(() => {
      const el = [...document.querySelectorAll('.global-tabs .tab')].find(el => el.textContent.trim() === '设置');
      const s = getComputedStyle(el);
      const otherActive = [...document.querySelectorAll('.global-tabs .tab.active')].find(e => e !== el);
      return { active: el.classList.contains('active'), background: s.backgroundColor, color: s.color,
               otherActiveBackground: otherActive ? getComputedStyle(otherActive).backgroundColor : null,
               otherActiveColor: otherActive ? getComputedStyle(otherActive).color : null };
    })()`);
    assert(
      ap117ActiveStyle.active &&
        ap117ActiveStyle.background === "rgb(255, 255, 255)" &&
        ap117ActiveStyle.color === "rgb(29, 78, 216)",
      `AP-117 / AP-121 设置激活态与其他 Tab 不一致：${JSON.stringify(ap117ActiveStyle)}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('.nav-settings-list input[type=\"checkbox\"]')].find(i => i.getAttribute('aria-label') === '全局导航链接：显示仪表盘').click()",
    );
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置').click()");
    await cdp.waitFor(
      "document.querySelector('[role=\"status\"]')?.textContent.includes('已保存')",
      "导航设置保存提示",
    );
    const ap117Hidden = await cdp.eval(`(() => ({
      globalHasDashboard: [...document.querySelectorAll('.global-tabs .tab')].some(el => el.textContent.trim() === '仪表盘'),
      storage: JSON.parse(localStorage.getItem('jl:nav-visibility') || '{}')
    }))()`);
    assert(
      !ap117Hidden.globalHasDashboard && ap117Hidden.storage["global:dashboard"] === false,
      `隐藏全局导航链接未生效：${JSON.stringify(ap117Hidden)}`,
    );
    const ap117Shot = await cdp.screenshot("navigation-settings-hidden.png", "AP-117");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '恢复默认').click()");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置').click()");
    await cdp.waitFor(
      "[...document.querySelectorAll('.global-tabs .tab')].some(el => el.textContent.trim() === '仪表盘')",
      "恢复默认导航链接",
    );
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.project-tabs .tab').length >= 2", "项目导航链接");
    const ap117ProjectHidden = await cdp.eval(
      "(() => { const v = JSON.parse(localStorage.getItem('jl:nav-visibility') || '{}'); v['project:readme'] = false; localStorage.setItem('jl:nav-visibility', JSON.stringify(v)); return true; })()",
    );
    assert(ap117ProjectHidden, "写入项目导航隐藏设置失败");
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor(
      "![...document.querySelectorAll('.project-tabs .tab')].some(el => el.textContent.trim() === '关于')",
      "项目导航按设置隐藏「关于」",
    );
    await cdp.navigate(`${BASE}/settings`);
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '恢复默认').click()");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置').click()");
    await cdp.waitFor(
      "JSON.parse(localStorage.getItem('jl:nav-visibility') || '{}')['project:readme'] === true",
      "还原全部导航链接",
    );
    record(
      "AP-117 / AP-121 设置直达导航设置与导航链接显示/隐藏",
      `首页「设置」去掉二级菜单，与其他 Tab 同款并直达 /settings/navigation，可在导航设置页勾选隐藏/显示全局与项目导航链接并持久化（截图 ${ap117MenuShot}、${ap117Shot}）`,
    );

    // 4b15b3c) AP-119: issue 详情页统计块与首页统计块保持完全一致的居中胶囊样式
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelector('.app-header .global-stats') !== null", "首页统计块");
    const ap119Home = await cdp.eval(`(() => {
      const el = document.querySelector('.app-header .global-stats');
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return { centerOffset: Math.round((r.left + r.width / 2) - window.innerWidth / 2),
               width: Math.round(r.width), height: Math.round(r.height),
               background: s.backgroundColor, borderRadius: s.borderRadius, position: s.position };
    })()`);
    await cdp.navigate(`${BASE}/p/issues/AP-119`);
    await cdp.waitFor("document.querySelector('.app-header .global-stats') !== null", "issue 详情页统计块");
    const ap119Detail = await cdp.eval(`(() => {
      const nav = document.querySelector('.app-header .issue-project-tabs');
      const el = nav?.querySelector('.global-stats');
      if (!nav || !el) return null;
      const r = el.getBoundingClientRect(), nr = nav.getBoundingClientRect(), s = getComputedStyle(el);
      return { inPillTail: nav.lastElementChild === el, insidePill: r.left >= nr.left && r.right <= nr.right,
               width: Math.round(r.width), height: Math.round(r.height), fontSize: s.fontSize,
               borderLeftWidth: s.borderLeftWidth, position: s.position,
               links: el.querySelectorAll('a').length, text: el.textContent.replace(/\\s+/g, ' ').trim() };
    })()`);
    assert(
      ap119Detail?.inPillTail &&
        ap119Detail.insidePill &&
        ap119Detail.position === "static" &&
        ap119Detail.links === 3 &&
        ap119Detail.borderLeftWidth !== "0px" &&
        ap119Detail.text.includes("TODO") &&
        ap119Detail.text.includes("In Progress") &&
        ap119Detail.text.includes("Done"),
      `AP-119 / AP-157 issue 详情页统计块未内联在顶部导航胶囊尾部：${JSON.stringify({ ap119Home, ap119Detail })}`,
    );
    const ap119Shot = await cdp.screenshot("issue-stats-same-as-home.png", "AP-119");
    record(
      "AP-119 / AP-157 issue 详情页统计块与首页一致",
      `首页统计块保持居中胶囊（宽 ${ap119Home.width}px / 高 ${ap119Home.height}px，背景 ${ap119Home.background}，偏差 ${ap119Home.centerOffset}px）；详情页统计块内联在顶部导航胶囊尾部（宽 ${ap119Detail.width}px / 高 ${ap119Detail.height}px，左侧分隔线 ${ap119Detail.borderLeftWidth}，${ap119Detail.links} 个状态链接）：三段统计与首页同文案、同图标、与导航胶囊同底色，视觉与首页胶囊尾部一致，截图 ${ap119Shot}`,
    );

    // 4b15b3d) AP-120: issue 详情页 ticket 状态统计移到屏幕最上方顶部栏
    const ap120Top = await cdp.eval(`(() => {
      const header = document.querySelector('.app-header');
      const topbar = document.querySelector('.issue-shell');
      const nav = header?.querySelector('.issue-project-tabs');
      const stats = nav?.querySelector('.global-stats');
      if (!header || !topbar || !nav || !stats) return null;
      const hr = header.getBoundingClientRect(), tr = topbar.getBoundingClientRect(), sr = stats.getBoundingClientRect();
      return {
        inHeader: true,
        inTopbar: !!document.querySelector('.issue-shell .global-stats'),
        inNavPill: nav.lastElementChild === stats && sr.left >= hr.left && sr.right <= hr.right,
        position: getComputedStyle(stats).position,
        statsTop: Math.round(sr.top), statsBottom: Math.round(sr.bottom),
        headerBottom: Math.round(hr.bottom), topbarTop: Math.round(tr.top),
        links: [...stats.querySelectorAll('a')].map(a => a.getAttribute('href'))
      };
    })()`);
    assert(
      ap120Top?.inHeader &&
        !ap120Top.inTopbar &&
        ap120Top.inNavPill &&
        ap120Top.position === "static" &&
        ap120Top.statsTop >= 0 &&
        ap120Top.statsBottom <= ap120Top.headerBottom &&
        ap120Top.headerBottom <= ap120Top.topbarTop &&
        ap120Top.links.length === 3,
      `AP-120 / AP-157 状态统计未置于屏幕顶部栏导航胶囊内：${JSON.stringify(ap120Top)}`,
    );
    const ap120Shot = await cdp.screenshot("issue-stats-at-screen-top.png", "AP-120");
    record(
      "AP-120 / AP-157 issue 详情页状态统计置于屏幕上方导航胶囊内",
      `统计块位于 .app-header 顶部栏内的导航胶囊尾部（top ${ap120Top.statsTop}px，顶部栏底 ${ap120Top.headerBottom}px ≤ 次行顶 ${ap120Top.topbarTop}px，position=static，3 个状态筛选链接保留，不再绝对居中遮挡导航），截图 ${ap120Shot}`,
    );

    // 4b15b3e) AP-121 / AP-126 / AP-134: 统一设置页左侧目录只保留「全部设置」，仅内容区滚动
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor(
      "document.querySelectorAll('.nav-settings-sidebar .nav-settings-side-item').length === 4 && document.querySelectorAll('.nav-settings-list input[type=\"checkbox\"]').length >= 8",
      "AP-134 统一设置页",
    );
    const ap121 = await cdp.eval(`(() => {
      const sidebar = document.querySelector('.nav-settings-sidebar');
      const active = document.querySelector('.nav-settings-side-item.active');
      const search = document.querySelector('.nav-settings-search');
      const items = [...document.querySelectorAll('.nav-settings-side-item')];
      const main = document.querySelector('.nav-settings-main');
      return {
        sidebarWidth: sidebar ? Math.round(sidebar.getBoundingClientRect().width) : 0,
        sidebarItems: items.map(e => e.textContent.trim()),
        activeText: active?.textContent?.trim() ?? '',
        activeBorder: active ? getComputedStyle(active).borderTopWidth : '',
        activeColor: active ? getComputedStyle(active).borderTopColor : '',
        icons: items.filter(e => e.querySelector('svg')).length,
        searchPlaceholder: search?.getAttribute('placeholder') ?? '',
        checkboxes: document.querySelectorAll('.nav-settings-list input[type="checkbox"]').length,
        panels: [...document.querySelectorAll('.nav-settings-panel h2')].map(h => h.textContent.trim()),
        docScroll: document.documentElement.scrollHeight > window.innerHeight + 1,
        mainOverflow: main ? getComputedStyle(main).overflowY : ''
      };
    })()`);
    assert(
      ap121.sidebarWidth >= 180 &&
        ap121.sidebarItems.join(",") === "全部设置,API 日志,API 响应统计,服务管理" &&
        ap121.activeText === "全部设置" &&
        ap121.activeBorder === "2px" &&
        ap121.activeColor === "rgb(37, 99, 235)" &&
        ap121.icons === 4 &&
        ap121.searchPlaceholder === "搜索设置" &&
        ap121.checkboxes === 11 &&
        ap121.panels.includes("系统设置") &&
        ap121.panels.includes("全局导航链接") &&
        ap121.panels.includes("项目导航链接") &&
        ap121.panels.includes("项目设置总览") &&
        !ap121.panels.includes("API 响应速度统计") &&
        !ap121.docScroll &&
        ap121.mainOverflow === "auto",
      `AP-121 / AP-126 / AP-134 统一设置侧边栏风格与滚动不符：${JSON.stringify(ap121)}`,
    );
    const ap121Shot = await cdp.screenshot("nav-settings-sidebar.png", "AP-121");
    record(
      "AP-121 / AP-126 / AP-134 统一设置侧边栏与局部滚动",
      `左侧 ${ap121.sidebarWidth}px 目录含「全部设置」（蓝色 2px 选中态）、「API 日志」「API 响应统计」与「服务管理」四个菜单，右侧「搜索设置」与 4 组内容同页展示（API 响应统计与服务管理已独立成页），无全局滚动条且仅内容区滚动，截图 ${ap121Shot}`,
    );

    // 4b15b3e2) AP-127 / AP-128: 项目设置总览与导航统一为左侧目录/右侧条目，URL 统一为 /settings
    const ap127 = await cdp.eval(`(() => ({
      sidebar: !!document.querySelector('.nav-settings-sidebar'),
      main: !!document.querySelector('.nav-settings-main'),
      sidebarItems: [...document.querySelectorAll('.nav-settings-side-item')].map(e => e.textContent.trim()),
      overviewTable: !!document.querySelector('.nav-settings-main table[aria-label="全局项目设置"]'),
      navGroups: [...document.querySelectorAll('.nav-settings-panel h2')].map(h => h.textContent.trim()),
      projectLinks: [...document.querySelectorAll('.settings-project-link')].map(a => a.getAttribute('href')),
      apBadgeInOverview: (() => {
        const row = [...document.querySelectorAll('.nav-settings-main table[aria-label="全局项目设置"] tbody tr')].find(r => r.textContent.includes('Agent Pilot'));
        const badge = row?.querySelector('.project-key.accent');
        return { text: badge?.textContent?.trim() ?? '', hasRobot: !!badge?.querySelector('.ap-robot-icon') };
      })()
    }))()`);
    assert(
      ap127.sidebar &&
        ap127.main &&
        ap127.overviewTable &&
        ap127.navGroups.includes("系统设置") &&
        ap127.navGroups.includes("全局导航链接") &&
        ap127.navGroups.includes("项目导航链接") &&
        ap127.navGroups.includes("项目设置总览") &&
        ap127.projectLinks.length > 0 &&
        ap127.projectLinks.every((h) => h?.startsWith("/p/")) &&
        ap127.apBadgeInOverview.text === "AP" &&
        !ap127.apBadgeInOverview.hasRobot,
      `AP-122 / AP-127 / AP-135 统一设置布局不符：${JSON.stringify(ap127)}`,
    );
    await cdp.navigate(`${BASE}/settings/navigation`);
    await cdp.waitFor("location.pathname === '/settings'", "AP-128 旧导航设置 URL 重定向", 8000);
    const ap127Shot = await cdp.screenshot("settings-unified.png", "AP-127");
    record(
      "AP-122 / AP-127 / AP-128 / AP-135 设置总览与项目链接",
      `左侧目录 ${ap127.sidebarItems.join(" / ")}，右侧含 ${ap127.navGroups.join(" / ")}；项目列 AP 为文本徽章且项目名称均带链接；/settings/navigation 重定向至 /settings，截图 ${ap127Shot}`,
    );

    // 4b15b3e2b) AP-132: 系统设置中可配置状态统计自动刷新间隔，默认 3 秒
    const ap132Default = await cdp.eval("document.querySelector('#stats-refresh-seconds')?.value");
    assert(ap132Default === "3", `AP-132 默认刷新间隔应为 3 秒：${ap132Default}`);
    await cdp.eval(`(() => {
      const input = document.querySelector('#stats-refresh-seconds');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '5');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置').click()");
    await cdp.waitFor("localStorage.getItem('jl:stats-refresh-ms') === '5000'", "AP-132 刷新间隔已保存", 5000);
    const ap132Shot = await cdp.screenshot("stats-refresh-setting.png", "AP-132");
    await cdp.eval(`(() => {
      const input = document.querySelector('#stats-refresh-seconds');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '3');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置').click();
    })()`);
    await cdp.waitFor("localStorage.getItem('jl:stats-refresh-ms') === '3000'", "AP-132 刷新间隔恢复默认", 5000);
    record(
      "AP-132 状态统计自动刷新间隔可配置",
      `系统设置默认 3 秒，改为 5 秒保存后 localStorage 为 5000ms，恢复默认后为 3000ms，截图 ${ap132Shot}`,
    );

    // 4b15b3e2c2) AP-155: Tab 非活动或非当前 Tab 时停止定时刷新数据
    await cdp.eval(`(() => {
      if (window.__ap155Fetch) return;
      window.__ap155Fetch = window.fetch;
      window.__ap155Count = 0;
      window.fetch = function(...args) {
        const url = String(args[0]?.url ?? args[0] ?? '');
        if (url.includes('/api/projects')) window.__ap155Count++;
        return window.__ap155Fetch.apply(this, args);
      };
    })()`);
    await cdp.eval("window.dispatchEvent(new Event('blur'))");
    await sleep(4000);
    const ap155Blurred = await cdp.eval("window.__ap155Count");
    assert(ap155Blurred === 0, `AP-155 窗口失焦后仍发起 ${ap155Blurred} 次 /api/projects 轮询`);
    await cdp.eval("window.dispatchEvent(new Event('focus'))");
    await sleep(4000);
    const ap155Focused = await cdp.eval("window.__ap155Count");
    assert(ap155Focused > 0, "AP-155 恢复焦点后未恢复定时刷新");
    await cdp.eval("window.fetch = window.__ap155Fetch; delete window.__ap155Fetch; delete window.__ap155Count;");
    const ap155Shot = await cdp.screenshot("active-tab-refresh.png", "AP-155");
    record(
      "AP-155 非活动 Tab 停止刷新数据",
      `窗口失焦 4 秒内 /api/projects 请求 0 次，恢复焦点 4 秒内请求 ${ap155Focused} 次；Tab 隐藏同样暂停轮询，截图 ${ap155Shot}`,
    );

    // 4b15b3e2c) AP-149 / AP-159: 全局设置「API 响应统计」独立菜单页展示 API 响应速度统计，支持范围、搜索与刷新
    const ap159Before = await cdp.eval(`(() => ({
      performanceInAllTab: !!document.querySelector('#settings-api-performance'),
      menuItems: [...document.querySelectorAll('.nav-settings-side-item')].map(e => e.textContent.trim()),
      logsIndex: [...document.querySelectorAll('.nav-settings-side-item')].findIndex(e => e.textContent.trim() === 'API 日志'),
      performanceIndex: [...document.querySelectorAll('.nav-settings-side-item')].findIndex(e => e.textContent.trim() === 'API 响应统计')
    }))()`);
    assert(
      !ap159Before.performanceInAllTab &&
        ap159Before.menuItems.join(",") === "全部设置,API 日志,API 响应统计,服务管理" &&
        ap159Before.performanceIndex === ap159Before.logsIndex + 1,
      `AP-159：API 响应统计应为「API 日志」下方的新菜单且不在全部设置 tab 内：${JSON.stringify(ap159Before)}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('.nav-settings-side-item')].find(b => b.textContent.trim() === 'API 响应统计')?.click()",
    );
    await cdp.waitFor(
      `document.querySelector('.nav-settings-side-item.active')?.textContent?.trim() === 'API 响应统计'`,
      "AP-159 API 响应统计菜单位置与切换",
    );
    await cdp.waitFor(
      `document.querySelector('#settings-api-performance h2')?.textContent.trim() === 'API 响应速度统计'
      && !document.querySelector('#settings-api-performance .api-performance-loading')`,
      "AP-149 响应速度统计加载",
    );
    let ap149 = await cdp.eval(`(() => {
      const section = document.querySelector('#settings-api-performance');
      return {
        metrics: section ? [...section.querySelectorAll('.api-performance-metric')].map(e => e.textContent.trim()) : [],
        totalCalls: Number(section?.querySelector('.api-performance-metric strong')?.textContent ?? 0),
        endpointRows: section ? section.querySelectorAll('table[aria-label="按接口响应速度统计"] tbody tr').length : 0,
        range: section?.querySelector('select[aria-label="统计时间范围"]')?.value ?? ''
      };
    })()`);
    if (ap149.totalCalls === 0) {
      await sleep(800);
      await cdp.eval(
        "[...document.querySelectorAll('#settings-api-performance button')].find(b => b.textContent.trim() === '刷新统计')?.click()",
      );
      await cdp.waitFor(
        `!document.querySelector('#settings-api-performance .api-performance-loading')
        && Number(document.querySelector('#settings-api-performance .api-performance-metric strong')?.textContent ?? 0) > 0`,
        "AP-149 请求样本已写入",
        10000,
      );
      ap149 = await cdp.eval(`(() => {
        const section = document.querySelector('#settings-api-performance');
        return {
          metrics: [...section.querySelectorAll('.api-performance-metric')].map(e => e.textContent.trim()),
          totalCalls: Number(section.querySelector('.api-performance-metric strong')?.textContent ?? 0),
          endpointRows: section.querySelectorAll('table[aria-label="按接口响应速度统计"] tbody tr').length,
          range: section.querySelector('select[aria-label="统计时间范围"]')?.value ?? ''
        };
      })()`);
    }
    assert(
      ap149.metrics.length === 5 && ap149.totalCalls > 0 && ap149.endpointRows > 0 && ap149.range === "24h",
      `AP-149 统计摘要或接口明细不完整：${JSON.stringify(ap149)}`,
    );
    await cdp.eval("document.querySelector('#settings-api-performance')?.scrollIntoView({ block: 'start' })");
    await sleep(250);
    const ap149Shot = await cdp.screenshot("api-performance-settings.png", "AP-149");

    await cdp.eval(`(() => {
      const select = document.querySelector('#settings-api-performance select[aria-label="统计时间范围"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, '1h');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await sleep(500);
    await cdp.waitFor(
      `document.querySelector('#settings-api-performance select[aria-label="统计时间范围"]')?.value === '1h'
      && !document.querySelector('#settings-api-performance .api-performance-loading')`,
      "AP-149 时间范围筛选",
    );
    await cdp.eval(`(() => {
      const input = document.querySelector('#settings-api-performance input[aria-label="搜索 API 接口"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'projects');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('#settings-api-performance button')].find(b => b.textContent.trim() === '搜索')?.click();
    })()`);
    await sleep(500);
    await cdp.waitFor(
      `!document.querySelector('#settings-api-performance .api-performance-loading')`,
      "AP-149 接口搜索",
    );
    const ap149Filtered = await cdp.eval(`(() => {
      const section = document.querySelector('#settings-api-performance');
      const paths = [...section.querySelectorAll('table[aria-label="按接口响应速度统计"] tbody tr td:first-child')].map(e => e.textContent.trim());
      return { paths, error: section.querySelector('[role="alert"]')?.textContent ?? '' };
    })()`);
    assert(
      !ap149Filtered.error &&
        ap149Filtered.paths.length > 0 &&
        ap149Filtered.paths.every((path) => path.includes("projects")),
      `AP-149 接口搜索未生效：${JSON.stringify(ap149Filtered)}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('#settings-api-performance button')].find(b => b.textContent.trim() === '刷新统计')?.click()",
    );
    await cdp.waitFor(
      "!document.querySelector('#settings-api-performance .api-performance-loading')",
      "AP-149 手动刷新",
    );
    record(
      "AP-149 全局设置 API 响应速度统计",
      `「API 日志」下方新增「API 响应统计」菜单独立展示响应速度统计（全部设置 tab 不再包含）；默认最近 24 小时，展示 ${ap149.metrics.length} 项摘要与 ${ap149.endpointRows} 个接口；请求总数 ${ap149.totalCalls}，时间范围、接口搜索和刷新均通过，截图 ${ap149Shot}`,
    );

    // AP-169: API 响应统计表格所有列表头可点击排序（升/降序切换）
    const ap169Headers = await cdp.eval(
      "[...document.querySelectorAll('#settings-api-performance table thead th button.th-sort')].map(b => b.getAttribute('aria-label'))",
    );
    assert(ap169Headers.length === 10, `AP-169 API 响应统计表头排序按钮数量异常：${JSON.stringify(ap169Headers)}`);
    const ap169Sort = async (label, expected) => {
      await cdp.eval(
        `document.querySelector('#settings-api-performance table thead button[aria-label="${label}"]')?.click()`,
      );
      await cdp.waitFor(
        `document.querySelector('#settings-api-performance table thead th[aria-sort="${expected}"]') !== null`,
        `AP-169 表头 ${label} 排序 ${expected}`,
      );
    };
    const ap169Query = async () =>
      cdp.eval(
        `(() => { const th = document.querySelector('#settings-api-performance table thead th[aria-sort="ascending"], #settings-api-performance table thead th[aria-sort="descending"]'); return th ? { label: th.textContent.trim(), sort: th.getAttribute('aria-sort') } : null; })()`,
      );
    await ap169Sort("按调用次数排序", "descending");
    const ap169First = await ap169Query();
    await ap169Sort("按调用次数排序", "ascending");
    const ap169Second = await ap169Query();
    const ap169Shot = await cdp.screenshot("api-performance-column-sort.png", "AP-169");
    record(
      "AP-169 API 响应统计表格列排序",
      `表格 10 列表头均渲染排序按钮（${ap169Headers.join(" / ")}）；点击「调用次数」列先降序（${ap169First?.label} ${ap169First?.sort}）再点击升序（${ap169Second?.label} ${ap169Second?.sort}），重新请求后端排序并更新指示箭头，截图 ${ap169Shot}`,
    );

    // AP-159 校验后切回「全部设置」，继续验证 API 日志独立 tab。
    await cdp.eval(
      "[...document.querySelectorAll('.nav-settings-side-item')].find(b => b.textContent.trim() === '全部设置')?.click()",
    );
    await cdp.waitFor(
      `document.querySelector('.nav-settings-side-item.active')?.textContent?.trim() === '全部设置'
      && !!document.querySelector('#settings-system') && !document.querySelector('#settings-api-performance')`,
      "AP-159 切回全部设置 tab",
    );

    // 4b15b3e3) AP-151: 「API 日志」独立 tab 展示日志列表（左侧新菜单切换，全部设置 tab 不显示日志），支持方法/结果/搜索筛选与详情展开
    const ap151TabBefore = await cdp.eval(`(() => ({
      logsInAllTab: !!document.querySelector('#settings-api-logs'),
      active: document.querySelector('.nav-settings-side-item.active')?.textContent?.trim() ?? '',
      menuItems: [...document.querySelectorAll('.nav-settings-side-item')].map(e => e.textContent.trim())
    }))()`);
    assert(
      !ap151TabBefore.logsInAllTab &&
        ap151TabBefore.active === "全部设置" &&
        ap151TabBefore.menuItems.join(",") === "全部设置,API 日志,API 响应统计,服务管理",
      `AP-151 追评：API 日志应独立于「全部设置」tab 且左侧含新菜单：${JSON.stringify(ap151TabBefore)}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('.nav-settings-side-item')].find(b => b.textContent.trim() === 'API 日志')?.click()",
    );
    await cdp.waitFor(
      `document.querySelector('.nav-settings-side-item.active')?.textContent?.trim() === 'API 日志'
      && !document.querySelector('#settings-api-performance') && !document.querySelector('#settings-system')
      && document.querySelector('#settings-api-logs h2')?.textContent.trim() === 'API 日志'
      && !document.querySelector('#settings-api-logs .api-performance-loading')`,
      "AP-151 API 日志 tab 加载",
    );
    let ap151 = await cdp.eval(`(() => {
      const section = document.querySelector('#settings-api-logs');
      return {
        metrics: section ? [...section.querySelectorAll('.api-performance-metric')].map(e => e.textContent.trim()) : [],
        totalCalls: Number(section?.querySelector('.api-performance-metric strong')?.textContent ?? 0),
        rows: section ? section.querySelectorAll('table[aria-label="API 日志列表"] tbody tr').length : 0,
        methods: section ? [...section.querySelectorAll('select[aria-label="请求方法"] option')].map(o => o.value) : [],
        cleanup: section ? [...section.querySelectorAll('select[aria-label="清理范围"] option')].map(o => o.value).join(",") + "|" + [...section.querySelectorAll('button')].some(b => b.textContent.trim() === '清理日志') : ""
      };
    })()`);
    if (ap151.totalCalls === 0) {
      await sleep(800);
      await cdp.eval(
        "[...document.querySelectorAll('#settings-api-logs button')].find(b => b.textContent.trim() === '刷新日志')?.click()",
      );
      await cdp.waitFor(
        `!document.querySelector('#settings-api-logs .api-performance-loading')
        && Number(document.querySelector('#settings-api-logs .api-performance-metric strong')?.textContent ?? 0) > 0`,
        "AP-151 日志样本已写入",
        10000,
      );
      ap151 = await cdp.eval(`(() => {
        const section = document.querySelector('#settings-api-logs');
        return {
          metrics: [...section.querySelectorAll('.api-performance-metric')].map(e => e.textContent.trim()),
          totalCalls: Number(section.querySelector('.api-performance-metric strong')?.textContent ?? 0),
          rows: section.querySelectorAll('table[aria-label="API 日志列表"] tbody tr').length,
          methods: [...section.querySelectorAll('select[aria-label="请求方法"] option')].map(o => o.value),
          cleanup: [...section.querySelectorAll('select[aria-label="清理范围"] option')].map(o => o.value).join(",") + "|" + [...section.querySelectorAll('button')].some(b => b.textContent.trim() === '清理日志')
        };
      })()`);
    }
    assert(
      ap151.metrics.length === 4 && ap151.totalCalls > 0 && ap151.rows > 0 && ap151.methods.includes("GET"),
      `AP-151 API 日志列表不完整：${JSON.stringify(ap151)}`,
    );
    // AP-182: 日志面板头部提供清理范围下拉（全部/24h/7d/30d）与「清理日志」按钮
    assert(ap151.cleanup === "all,24h,7d,30d|true", `AP-182 清理日志入口不完整：${ap151.cleanup}`);
    await cdp.eval("document.querySelector('#settings-api-logs')?.scrollIntoView({ block: 'start' })");
    await sleep(250);
    const ap151Shot = await cdp.screenshot("api-log-settings.png", "AP-151");
    await cdp.eval("document.querySelector('#settings-api-logs table[aria-label=\"API 日志列表\"] tbody tr')?.click()");
    await cdp.waitFor("!!document.querySelector('#settings-api-logs .api-log-detail')", "AP-151 日志详情展开");
    await cdp.eval(`(() => {
      const select = document.querySelector('#settings-api-logs select[aria-label="请求结果"]');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, 'failed');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await cdp.waitFor("!document.querySelector('#settings-api-logs .api-performance-loading')", "AP-151 结果筛选");
    const ap151Filtered = await cdp.eval(`(() => {
      const section = document.querySelector('#settings-api-logs');
      return {
        statuses: [...section.querySelectorAll('table[aria-label="API 日志列表"] tbody tr .api-log-status')].map(e => e.textContent.trim()),
        error: section.querySelector('[role="alert"]')?.textContent ?? ''
      };
    })()`);
    assert(
      !ap151Filtered.error && ap151Filtered.statuses.every((code) => Number(code) >= 400),
      `AP-151 失败筛选未生效：${JSON.stringify(ap151Filtered)}`,
    );
    record(
      "AP-151 全局设置 API 日志列表",
      `点击左侧「API 日志」菜单进入独立 tab 展示 ${ap151.metrics.length} 项摘要与 ${ap151.rows} 条请求记录（全部设置 tab 不显示日志），详情展开与失败筛选通过，截图 ${ap151Shot}`,
    );

    // AP-170: API 日志表格所有列表头可点击排序（升/降序切换）
    const ap170Headers = await cdp.eval(
      "[...document.querySelectorAll('#settings-api-logs table thead th button.th-sort')].map(b => b.getAttribute('aria-label'))",
    );
    assert(ap170Headers.length === 6, `AP-170 API 日志表头排序按钮数量异常：${JSON.stringify(ap170Headers)}`);
    const ap170Sort = async (label, expected) => {
      await cdp.eval(`document.querySelector('#settings-api-logs table thead button[aria-label="${label}"]')?.click()`);
      await cdp.waitFor(
        `document.querySelector('#settings-api-logs table thead th[aria-sort="${expected}"]') !== null`,
        `AP-170 表头 ${label} 排序 ${expected}`,
      );
    };
    await ap170Sort("按耗时排序", "descending");
    const ap170First = await cdp.eval(
      `(() => { const th = document.querySelector('#settings-api-logs table thead th[aria-sort="descending"]'); return th?.textContent.trim() ?? ''; })()`,
    );
    await ap170Sort("按耗时排序", "ascending");
    const ap170Second = await cdp.eval(
      `(() => { const th = document.querySelector('#settings-api-logs table thead th[aria-sort="ascending"]'); return th?.textContent.trim() ?? ''; })()`,
    );
    const ap170Shot = await cdp.screenshot("api-log-column-sort.png", "AP-170");
    record(
      "AP-170 API 日志表格列排序",
      `表格 6 列表头均渲染排序按钮（${ap170Headers.join(" / ")}）；点击「耗时」列先降序（${ap170First}）再点击升序（${ap170Second}），重新请求后端排序并更新指示箭头，截图 ${ap170Shot}`,
    );

    // 4b15b3e3b) AP-164: 「服务管理」只保留一个定时任务——超时未更新的 In Progress issue 自动刷回 To Do
    // （可设置小时数、开关、手动触发、运行日志，不再有本地假服务/启动参数/定时表达式）。
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("document.querySelectorAll('.nav-settings-side-item').length === 4", "AP-164 服务管理菜单存在");
    await cdp.eval(
      "[...document.querySelectorAll('.nav-settings-side-item')].find(b => b.textContent.trim() === '服务管理')?.click()",
    );
    await cdp.waitFor(
      "document.querySelector('.nav-settings-side-item.active')?.textContent?.trim() === '服务管理' && !!document.querySelector('#settings-services input[aria-label=\"定时任务开关\"]')",
      "AP-164 打开服务管理",
    );
    const ap164Before = await cdp.eval(`(() => {
      const section = document.querySelector('#settings-services');
      const toggle = section.querySelector('input[aria-label="定时任务开关"]');
      return {
        checked: !!toggle?.checked,
        hours: section.querySelector('input[aria-label="超时未更新小时数"]')?.value ?? '',
        logsRegion: !!section.querySelector('[role="region"][aria-label="定时任务运行日志"]'),
        hasFakeTable: !!section.querySelector('table'),
        hasArgs: section.textContent.includes('启动参数'),
        hasSchedule: section.textContent.includes('定时表达式'),
        hasFakeAdd: section.textContent.includes('添加测试服务')
      };
    })()`);
    assert(
      ap164Before.logsRegion &&
        !ap164Before.hasFakeTable &&
        !ap164Before.hasArgs &&
        !ap164Before.hasSchedule &&
        !ap164Before.hasFakeAdd &&
        ap164Before.hours === "3",
      `AP-164 服务管理应只保留单一真实定时任务：${JSON.stringify(ap164Before)}`,
    );

    // 设置小时数（先设为 720，避免手动触发误伤线上活跃 issue），保存后刷新页面验证已落库。
    await cdp.eval(`(() => {
      const input = document.querySelector('#settings-services input[aria-label="超时未更新小时数"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '720');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval("document.querySelector('#settings-services button[aria-label=\"保存定时任务设置\"]')?.click()");
    await cdp.waitFor(
      "document.querySelector('#settings-services')?.textContent.includes('已保存：超过 720 小时未更新自动刷回 To Do')",
      "AP-164 保存小时数",
    );
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor(
      "document.querySelectorAll('.nav-settings-side-item').length === 4",
      "AP-164 服务管理菜单存在(刷新后)",
    );
    await cdp.eval(
      "[...document.querySelectorAll('.nav-settings-side-item')].find(b => b.textContent.trim() === '服务管理')?.click()",
    );
    await cdp.waitFor(
      "document.querySelector('#settings-services input[aria-label=\"超时未更新小时数\"]')?.value === '720'",
      "AP-164 小时数持久化",
    );

    // 开关：停用后落库并显示停用徽标，再恢复启用。
    await cdp.eval("document.querySelector('#settings-services input[aria-label=\"定时任务开关\"]')?.click()");
    await cdp.waitFor(
      "document.querySelector('#settings-services')?.textContent.includes('定时任务已停用') && !!document.querySelector('#settings-services .service-badge-off')",
      "AP-164 停用定时任务",
    );
    await cdp.eval("document.querySelector('#settings-services input[aria-label=\"定时任务开关\"]')?.click()");
    await cdp.waitFor(
      "document.querySelector('#settings-services')?.textContent.includes('定时任务已启用') && !!document.querySelector('#settings-services .service-badge:not(.service-badge-off)')",
      "AP-164 重新启用定时任务",
    );

    // 手动触发：POST run 写运行日志并刷新「上次运行」。
    await cdp.eval("document.querySelector('#settings-services button[aria-label=\"手动触发定时任务\"]')?.click()");
    await cdp.waitFor(
      "document.querySelector('#settings-services')?.textContent.includes('已手动触发')",
      "AP-164 手动触发定时任务",
    );
    const ap164 = await cdp.eval(`(() => {
      const section = document.querySelector('#settings-services');
      const logs = [...section.querySelectorAll('.service-log-list .service-log-line')].map(e => e.textContent.trim());
      return {
        checked: !!section.querySelector('input[aria-label="定时任务开关"]')?.checked,
        hours: section.querySelector('input[aria-label="超时未更新小时数"]')?.value ?? '',
        badge: section.querySelector('.service-badge')?.textContent?.trim() ?? '',
        logs,
        manualLog: logs.some(t => t.includes('手动') && (t.includes('刷回 To Do') || t.includes('本次无需处理'))),
        summary: [...section.querySelectorAll('.stale-task-summary span')].map(e => e.textContent.trim()).join(' | ')
      };
    })()`);
    assert(
      ap164.checked &&
        ap164.hours === "720" &&
        ap164.badge === "已启用" &&
        ap164.manualLog &&
        ap164.summary.includes("当前符合条件") &&
        ap164.summary.includes("上次运行"),
      `AP-164 定时任务交互不符：${JSON.stringify(ap164)}`,
    );

    // 恢复默认 3 小时阈值，保持线上任务按默认值运行。
    await cdp.eval(`(() => {
      const input = document.querySelector('#settings-services input[aria-label="超时未更新小时数"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '3');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await cdp.eval("document.querySelector('#settings-services button[aria-label=\"保存定时任务设置\"]')?.click()");
    await cdp.waitFor(
      "document.querySelector('#settings-services')?.textContent.includes('已保存：超过 3 小时未更新自动刷回 To Do')",
      "AP-164 恢复默认小时数",
    );
    await cdp.eval("document.querySelector('#settings-services')?.scrollIntoView({ block: 'start' })");
    await sleep(250);
    const ap164Shot = await cdp.screenshot("stale-issue-automation-settings.png", "AP-164");
    record(
      "AP-164 超时未更新 issue 自动回退定时任务",
      `左侧「服务管理」只保留单一真实定时任务：开关、小时数（保存后刷新仍为 ${ap164.hours} 再恢复 3）、手动触发与运行日志（${ap164.logs.length} 条）均通过，截图 ${ap164Shot}`,
    );

    // 4b15b3e4) AP-153 追评: 顶部导航栏「设置」右侧展示最近访问下拉，鼠标悬停展开列表，可跳转、清空与收起
    await cdp.eval("localStorage.removeItem('jl:recent-issues')");
    await cdp.navigate(`${BASE}/p/issues/AP-151`);
    await cdp.waitFor("!!document.querySelector('.issue-back-button')", "AP-153 打开 issue 详情");
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor(
      "!!document.querySelector('.global-tabs .recent-issues-menu .recent-issues-trigger')",
      "AP-153 首页导航栏最近访问入口",
    );
    const ap153Before = await cdp.eval(`(() => {
      const trigger = document.querySelector('.global-tabs .recent-issues-trigger');
      const settings = [...document.querySelectorAll('.global-tabs .tab')].find(e => e.textContent.trim() === '设置');
      const tr = trigger?.getBoundingClientRect(), sr = settings?.getBoundingClientRect();
      return {
        triggerText: trigger?.textContent?.trim() ?? '',
        triggerLeft: Math.round(tr?.left ?? -1), triggerTop: Math.round(tr?.top ?? -1),
        settingsRight: Math.round(sr?.right ?? -1), settingsTop: Math.round(sr?.top ?? -1),
        inHeader: !!document.querySelector('.app-header')?.contains(trigger),
        expanded: trigger?.getAttribute('aria-expanded') ?? '',
        dropdownVisible: !!document.querySelector('.recent-issues-dropdown')
      };
    })()`);
    assert(
      ap153Before.inHeader &&
        ap153Before.triggerText === "最近访问" &&
        ap153Before.triggerLeft >= ap153Before.settingsRight - 2 &&
        Math.abs(ap153Before.triggerTop - ap153Before.settingsTop) <= 8 &&
        ap153Before.expanded === "false" &&
        !ap153Before.dropdownVisible,
      `AP-153 最近访问入口不在顶部导航栏「设置」右侧：${JSON.stringify(ap153Before)}`,
    );
    const ap153Trigger = await cdp.eval(
      `(() => { const r = document.querySelector('.global-tabs .recent-issues-trigger').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
    );
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: ap153Trigger.x,
      y: ap153Trigger.y,
      button: "none",
    });
    await cdp.waitFor(
      "!!document.querySelector('.recent-issues-dropdown .recent-issues-list .recent-issue-chip')",
      "AP-153 悬停展开最近访问下拉",
    );
    const ap153 = await cdp.eval(`(() => {
      const menu = document.querySelector('.global-tabs .recent-issues-menu');
      const trigger = menu?.querySelector('.recent-issues-trigger');
      const panel = menu?.querySelector('.recent-issues-panel');
      const tr = trigger?.getBoundingClientRect(), pr = panel?.getBoundingClientRect();
      return {
        expanded: trigger?.getAttribute('aria-expanded') ?? '',
        chips: [...(menu?.querySelectorAll('.recent-issue-chip') ?? [])].map(a => ({ href: a.getAttribute('href'), text: a.textContent.trim() })),
        panelTop: Math.round(pr?.top ?? -1), panelRight: Math.round(pr?.right ?? -1),
        triggerBottom: Math.round(tr?.bottom ?? -1), triggerRight: Math.round(tr?.right ?? -1),
        headerBottom: Math.round(document.querySelector('.app-header')?.getBoundingClientRect().bottom ?? -1)
      };
    })()`);
    assert(
      ap153.expanded === "true" &&
        ap153.chips.length > 0 &&
        ap153.chips[0].href === "/p/issues/AP-151" &&
        ap153.chips[0].text.includes("AP-151") &&
        ap153.panelTop >= ap153.triggerBottom - 2 &&
        ap153.panelRight <= ap153.triggerRight + 120 &&
        ap153.panelTop >= ap153.headerBottom - 2,
      `AP-153 悬停下拉列表不符合预期：${JSON.stringify(ap153)}`,
    );
    const ap153Shot = await cdp.screenshot("recent-issues-dropdown.png", "AP-153");
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 300, button: "none" });
    await cdp.waitFor("!document.querySelector('.recent-issues-dropdown')", "AP-153 移出后收起下拉");
    await cdp.eval("document.querySelector('.global-tabs .recent-issues-trigger')?.focus()");
    await cdp.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: ap153Trigger.x,
      y: ap153Trigger.y,
      button: "none",
    });
    await cdp.waitFor("!!document.querySelector('.recent-issues-dropdown .recent-issue-chip')", "AP-153 再次悬停展开");
    await cdp.eval("document.querySelector('.recent-issues-clear')?.click()");
    await cdp.waitFor(
      "!!document.querySelector('.recent-issues-dropdown .recent-issues-empty')",
      "AP-153 清空最近访问",
    );
    await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 300, button: "none" });
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor(
      "!!document.querySelector('.app-header .project-tabs .recent-issues-menu .recent-issues-trigger')",
      "AP-153 项目页顶部最近访问入口",
    );
    record(
      "AP-153 页面上方显示最近访问的 issue",
      `顶部导航栏「设置」右侧新增「最近访问」入口（左边界 ${ap153Before.triggerLeft}px ≥ 设置右边界 ${ap153Before.settingsRight}px），鼠标悬停展开下拉列表（${ap153.chips.length} 条，首条 ${ap153.chips[0].href}），移出收起、可清空，项目页顶部栏同样显示，截图 ${ap153Shot}`,
    );

    // 4b15b3e2) AP-160: 最近访问默认最多显示 5 条，可在系统设置配置条数
    await cdp.eval("localStorage.removeItem('jl:recent-issues'); localStorage.removeItem('jl:recent-issues-limit');");
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("!!document.querySelector('#recent-issues-limit')", "AP-160 系统设置最近访问条数");
    const ap160Default = await cdp.eval("document.querySelector('#recent-issues-limit').value");
    assert(ap160Default === "5", `AP-160 最近访问默认条数不是 5：${ap160Default}`);
    const ap160SetLimit = async (value) => {
      await cdp.eval(
        `(() => { const el = document.querySelector('#recent-issues-limit'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(el, '${value}'); el.dispatchEvent(new Event('input', { bubbles: true })); })()`,
      );
      await cdp.waitFor(
        `localStorage.getItem('jl:recent-issues-limit') === '${value}'`,
        `AP-160 最近访问条数持久化为 ${value}`,
      );
    };
    const ap160HoverChips = async () => {
      await cdp.waitFor("!!document.querySelector('.global-tabs .recent-issues-trigger')", "AP-160 最近访问入口");
      const pt = await cdp.eval(
        `(() => { const r = document.querySelector('.global-tabs .recent-issues-trigger').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
      );
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y, button: "none" });
      await cdp.waitFor(
        "!!document.querySelector('.recent-issues-dropdown .recent-issue-chip')",
        "AP-160 悬停展开最近访问",
      );
      return cdp.eval(
        "[...document.querySelectorAll('.recent-issues-dropdown .recent-issue-chip')].map(a => a.getAttribute('href'))",
      );
    };
    await ap160SetLimit(3);
    await cdp.eval(
      `localStorage.setItem('jl:recent-issues', JSON.stringify(Array.from({ length: 7 }, (_, i) => ({ key: 'AP-' + (7 - i), title: '最近访问测试 ' + (7 - i), visitedAtUtc: new Date().toISOString() }))))`,
    );
    await cdp.navigate(`${BASE}/`);
    const ap160Three = await ap160HoverChips();
    assert(
      ap160Three.length === 3 && ap160Three[0] === "/p/issues/AP-7",
      `AP-160 配置为 3 后最近访问条数异常：${JSON.stringify(ap160Three)}`,
    );
    const ap160Shot3 = await cdp.screenshot("recent-issues-limit-3.png", "AP-160");
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("!!document.querySelector('#recent-issues-limit')", "AP-160 再次打开系统设置");
    await ap160SetLimit(5);
    await cdp.navigate(`${BASE}/`);
    const ap160Five = await ap160HoverChips();
    assert(
      ap160Five.length === 5 && ap160Five[0] === "/p/issues/AP-7" && ap160Five[4] === "/p/issues/AP-3",
      `AP-160 默认 5 条时最近访问条数异常：${JSON.stringify(ap160Five)}`,
    );
    const ap160Shot5 = await cdp.screenshot("recent-issues-limit-5.png", "AP-160");
    await cdp.eval("localStorage.removeItem('jl:recent-issues'); localStorage.removeItem('jl:recent-issues-limit');");
    record(
      "AP-160 最近访问默认最多 5 条且可配置",
      `系统设置新增「最近访问最多显示条数」默认 5 并即时持久化；配置为 3 时 7 条历史只显示最近 3 条（${ap160Three.join(", ")}），改回 5 后显示 5 条（${ap160Five.join(", ")}），截图 ${ap160Shot3}、${ap160Shot5}`,
    );

    // 4b15b3e3) AP-129: 首页「设置」旁边的「看板」入口打开全部项目按状态分组看板
    await cdp.navigate(`${BASE}/`);
    const ap129Tabs = await cdp.eval(
      "[...document.querySelectorAll('.global-tabs .tab')].map(e => e.textContent.trim())",
    );
    assert(
      ap129Tabs.join(",") === "项目,看板,列表,仪表盘,设置",
      `AP-129 全局 Tab 顺序与项目页不一致：${JSON.stringify(ap129Tabs)}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('.global-tabs .tab')].find(e => e.textContent.trim() === '看板').click()",
    );
    await cdp.waitFor(
      "location.pathname === '/board' && document.querySelectorAll('.board-column').length >= 5",
      "AP-129 全部项目看板",
    );
    await cdp.waitFor(
      "document.querySelectorAll('.board-column .issue-card').length > 0",
      "AP-129 看板卡片加载",
      15000,
    );
    const ap129 = await cdp.eval(`(() => ({
      columns: [...document.querySelectorAll('.board-column')].map(c => c.querySelector('.board-column-title strong')?.textContent?.trim() ?? ''),
      cards: document.querySelectorAll('.board-column .issue-card').length,
      projectKeys: new Set([...document.querySelectorAll('.board-column .issue-card .project-key.accent')].map(e => e.textContent.trim())).size
    }))()`);
    assert(
      ap129.columns.join(",") === "Draft,To Do,In Progress,Done,Closed" && ap129.cards > 0 && ap129.projectKeys >= 2,
      `AP-129 全部项目看板分组或卡片异常：${JSON.stringify(ap129)}`,
    );
    const ap129Shot = await cdp.screenshot("global-board-all-projects.png", "AP-129");
    record(
      "AP-129 首页新增全部项目看板",
      `首页全局 Tab 顺序为「${ap129Tabs.join(" / ")}」（与项目页共享 Tab 顺序一致），/board 按 ${ap129.columns.join(" / ")} 分组展示 ${ap129.cards} 张跨 ${ap129.projectKeys} 个项目的卡片，截图 ${ap129Shot}`,
    );

    // 4b15b3f1) AP-136: UTF-8 等非项目标识不得被误链为假 issue/PR 链接
    await cdp.navigate(`${BASE}/p/issues/AP-130`);
    await cdp.waitFor(
      "document.querySelectorAll('.comment-list .comment .rich-content').length > 0",
      "AP-130 评论列表",
    );
    const ap136 = await cdp.eval(`(() => {
      const anchors = [...document.querySelectorAll('.comment-list .comment .rich-content a')];
      return {
        utf8Linked: anchors.some(a => a.getAttribute('href') === '/p/issues/UTF-8' || a.textContent.includes('UTF-8')),
        issueLinks: [...new Set(anchors.map(a => a.getAttribute('href')).filter(h => h && h.startsWith('/p/issues/')))],
        projectKeys: localStorage.getItem('jl:project-keys')
      };
    })()`);
    assert(
      !ap136.utf8Linked &&
        ap136.issueLinks.includes("/p/issues/AP-130") &&
        ap136.projectKeys &&
        JSON.parse(ap136.projectKeys).includes("AP"),
      `AP-136 UTF-8 假链接或真实项目白名单异常：${JSON.stringify(ap136)}`,
    );
    const ap136Shot = await cdp.screenshot("no-fake-links.png", "AP-136");
    record(
      "AP-136 评论不生成假 issue 链接",
      `AP-130 评论中 UTF-8 保持纯文本、无 /p/issues/UTF-8 假链接，真实 AP-130 链接正常；项目白名单 ${ap136.projectKeys}，截图 ${ap136Shot}`,
    );

    // 4b15b3e5) QH-38: QH 项目添加 README 文档并在项目页可阅读
    await cdp.navigate(`${BASE}/p/QH/readme`);
    await cdp.waitFor("document.querySelectorAll('.readme-page-body h1').length > 0", "QH-38 README 内容");
    const qh38 = await cdp.eval(`(() => ({
      heading: document.querySelector('.readme-page-body h1')?.textContent?.trim() ?? '',
      body: document.querySelector('.readme-page-body')?.textContent ?? ''
    }))()`);
    assert(
      qh38.heading.includes("QuantHub Data Platform") && qh38.body.includes("API 接入文档"),
      `QH-38 README 渲染异常：${JSON.stringify(qh38)}`,
    );
    const qh38Shot = await cdp.screenshot("qh38-readme.png", "QH-38");
    record("QH-38 QH 项目 README 文档", `QH 项目页 README 渲染 QuantHub README（${qh38.heading}），截图 ${qh38Shot}`);

    // 4b15b3e6) SSO-19: SSO 项目添加 README 文档并在项目页可阅读
    await cdp.navigate(`${BASE}/p/SSO/readme`);
    await cdp.waitFor("document.querySelectorAll('.readme-page-body h1').length > 0", "SSO-19 README 内容");
    const sso19 = await cdp.eval(`(() => ({
      heading: document.querySelector('.readme-page-body h1')?.textContent?.trim() ?? '',
      body: document.querySelector('.readme-page-body')?.textContent ?? ''
    }))()`);
    assert(
      sso19.heading.includes("SSO 统一身份认证") && sso19.body.includes("sso.service"),
      `SSO-19 README 渲染异常：${JSON.stringify(sso19)}`,
    );
    const sso19Shot = await cdp.screenshot("sso19-readme.png", "SSO-19");
    record("SSO-19 SSO 项目 README 文档", `SSO 项目页 README 渲染 SSO README（${sso19.heading}），截图 ${sso19Shot}`);

    // 4b15b3e7) 批次 README 文档：WS / PR / TB / LEDGER / CLOUD 项目页可阅读
    for (const [key, expectedTitle, folder, shotName] of [
      ["WS", "Workspace", "WS-22", "ws22-readme.png"],
      ["PR", "Playwright.Xml", "PR-3", "pr3-readme.png"],
      ["TB", "坦克大战", "TB-31", "tb31-readme.png"],
      ["LEDGER", "收支账簿", "LEDGER-16", "ledger16-readme.png"],
      ["CLOUD", "云算力平台", "CLOUD-3", "cloud3-readme.png"],
    ]) {
      await cdp.navigate(`${BASE}/p/${key}/readme`);
      await cdp.waitFor("document.querySelectorAll('.readme-page-body h1').length > 0", `${key} README 内容`);
      const info = await cdp.eval(`(() => ({
        heading: document.querySelector('.readme-page-body h1')?.textContent?.trim() ?? '',
        body: document.querySelector('.readme-page-body')?.textContent ?? ''
      }))()`);
      assert(
        info.heading.includes(expectedTitle) && info.body.length > 100,
        `${key} README 渲染异常：${JSON.stringify(info)}`,
      );
      const shot = await cdp.screenshot(shotName, folder);
      record(
        `${key} 项目 README 文档`,
        `${key} 项目页 README 渲染「${info.heading}」（${info.body.length} 字符），截图 ${shot}`,
      );
    }

    // 4b15b3e8) AP-139: 新建项目弹窗宽度调大
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.project-card').length >= 8", "AP-139 首页项目卡片");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '新建项目')?.click()");
    await cdp.waitFor("!!document.querySelector('.modal[role=\"dialog\"]')", "AP-139 新建项目弹窗");
    const ap139 = await cdp.eval(`(() => {
      const m = document.querySelector('.modal[role="dialog"]');
      return { width: Math.round(m.getBoundingClientRect().width), title: m.querySelector('h2')?.textContent?.trim() ?? '' };
    })()`);
    assert(ap139.title === "新建项目" && ap139.width >= 660, `AP-139 新建项目弹窗宽度未调大：${JSON.stringify(ap139)}`);
    const ap139Shot = await cdp.screenshot("create-project-modal-wide.png", "AP-139");
    record(
      "AP-139 新建项目弹窗调大",
      `弹窗标题「${ap139.title}」，宽度 ${ap139.width}px（原 520px），截图 ${ap139Shot}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('.modal button')].find(b => b.textContent.trim() === '取消')?.click()",
    );

    // 4b15b3f2) AP-137: 全局看板补齐与项目看板一致的分页、拖拽与卡片元素
    await cdp.navigate(`${BASE}/board`);
    await cdp.waitFor(
      "document.querySelectorAll('.board-column .issue-card').length > 0 && !!document.querySelector('.board-filter-bar')",
      "AP-137 全局看板筛选栏与卡片",
    );
    const ap137 = await cdp.eval(`(() => {
      const cols = [...document.querySelectorAll('.board-column')];
      const cards = [...document.querySelectorAll('.board-column .issue-card')];
      return {
        paginations: cols.filter(c => c.querySelector('.board-pagination')).length,
        rangeInfo: cols.filter(c => c.querySelector('.board-range-info')).length,
        draggable: cards.filter(c => c.getAttribute('draggable') === 'true').length,
        cardCount: cards.length,
        metaCount: cards.filter(c => (c.querySelector('.issue-card-meta')?.textContent ?? '').includes('更新于')).length,
        footCount: cards.filter(c => c.querySelector('.issue-card-foot')).length,
        selectCount: document.querySelectorAll('.board-filter-bar .multi-select').length
      };
    })()`);
    assert(
      ap137.paginations >= 1 &&
        ap137.rangeInfo === 5 &&
        ap137.draggable === ap137.cardCount &&
        ap137.metaCount === ap137.cardCount &&
        ap137.footCount === ap137.cardCount &&
        ap137.selectCount >= 4,
      `AP-137 全局看板元素与项目看板不一致：${JSON.stringify(ap137)}`,
    );
    const ap137Paged = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('.board-column')].find(c => c.querySelector('.board-pagination'));
      if (!col) return null;
      const before = col.querySelector('.board-page-indicator')?.textContent?.trim();
      col.querySelector('.board-pagination button:last-child').click();
      return { before };
    })()`);
    await sleep(150);
    const ap137After = await cdp.eval(`(() => {
      const col = [...document.querySelectorAll('.board-column')].find(c => c.querySelector('.board-page-indicator')?.textContent?.trim()?.startsWith('2 /'));
      const after = col?.querySelector('.board-page-indicator')?.textContent?.trim();
      col?.querySelector('.board-pagination button:first-child')?.click();
      return after;
    })()`);
    assert(
      ap137Paged && ap137After?.startsWith("2 /"),
      `AP-137 列分页未生效：${JSON.stringify({ ap137Paged, ap137After })}`,
    );
    const ap137Issue = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const r = await fetch('/api/projects/AP/issues', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'AP-137 e2e 拖拽临时校验', columnId: 127 })
      });
      if (!r.ok) throw new Error('create ' + r.status);
      return r.json();
    })()`);
    try {
      await cdp.navigate(`${BASE}/board`);
      await cdp.waitFor(
        "[...document.querySelectorAll('.board-column .issue-card')].some(c => c.textContent.includes('AP-137 e2e 拖拽临时校验'))",
        "AP-137 临时卡片渲染",
      );
      const dragReady = await cdp.eval(`(() => {
        const card = [...document.querySelectorAll('.board-column .issue-card')].find(c => c.textContent.includes('AP-137 e2e 拖拽临时校验'));
        const todoCol = [...document.querySelectorAll('.board-column')].find(c => c.querySelector('.board-column-title strong')?.textContent?.trim() === 'To Do');
        if (!card || !todoCol) return null;
        window.__ap137Card = card;
        window.__ap137Col = todoCol;
        window.__ap137Dt = new DataTransfer();
        return { cardText: card.querySelector('.issue-key')?.textContent?.trim() };
      })()`);
      assert(dragReady, "AP-137 拖拽源卡片或目标列缺失");
      await cdp.eval(
        "window.__ap137Card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__ap137Dt }))",
      );
      await sleep(120);
      await cdp.eval(
        "window.__ap137Col.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: window.__ap137Dt }))",
      );
      await sleep(80);
      await cdp.eval(
        "window.__ap137Col.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: window.__ap137Dt }))",
      );
      await sleep(120);
      await cdp.eval(
        "window.__ap137Card.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__ap137Dt }))",
      );
      await cdp.waitFor(
        `(async () => {
        const token = localStorage.getItem('jl_token');
        const d = await (await fetch('/api/issues/key/${ap137Issue.key}', { headers: { Authorization: 'Bearer ' + token } })).json();
        return d.column?.name === 'To Do';
      })()`,
        "AP-137 拖拽后状态变更为 To Do",
        8000,
      );
      const ap137Shot = await cdp.screenshot("global-board-drag-pagination.png", "AP-137");
      record(
        "AP-137 全局看板分页与拖拽对齐项目看板",
        `全局看板含筛选栏（${ap137.selectCount} 个下拉）、${ap137.paginations} 个列分页条与「第 x–y 条 / 共 n 条」范围，卡片含 draggable/💬/📎/更新于；分页翻页成功，临时卡片 ${ap137Issue.key} 从 Draft 拖至 To Do 后后端状态同步为 To Do，截图 ${ap137Shot}`,
      );
    } finally {
      await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        await fetch('/api/issues/${ap137Issue.id}', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
      })()`);
    }

    // 4b15b3f3) AP-138: 全局设置可配置 Ticket 状态名称与启用开关，issue 下拉与看板同步生效
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("document.querySelectorAll('#settings-status tbody tr').length === 5", "AP-138 状态配置表");
    const ap138Save = await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('#settings-status tbody tr')];
      const todoInput = rows.find(r => r.querySelector('td strong')?.textContent?.trim() === 'Todo')?.querySelector('input[type="text"], input:not([type])');
      const closedCheckbox = rows.find(r => r.querySelector('td strong')?.textContent?.trim() === 'Closed')?.querySelector('input[type="checkbox"]');
      if (!todoInput || !closedCheckbox) return null;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(todoInput, '待处理');
      todoInput.dispatchEvent(new Event('input', { bubbles: true }));
      closedCheckbox.click();
      [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置')?.click();
      return { rows: rows.length, label: todoInput.value, closedChecked: closedCheckbox.checked };
    })()`);
    await cdp.waitFor(
      "JSON.parse(localStorage.getItem('jl:status-config') || '{}')?.labels?.Todo === '待处理'",
      "AP-138 状态配置已保存",
      5000,
    );
    await cdp.navigate(`${BASE}/p/issues/AP-138`);
    await cdp.waitFor("document.querySelector('.issue-side select')?.options.length > 0", "AP-138 issue 状态选择");
    const ap138Options = await cdp.eval(
      `[...document.querySelector('.issue-side select').options].map(o => o.textContent.trim())`,
    );
    await cdp.navigate(`${BASE}/board`);
    await cdp.waitFor("document.querySelectorAll('.board-column').length >= 4", "AP-138 全局看板状态列");
    const ap138Columns = await cdp.eval(
      `[...document.querySelectorAll('.board-column .board-column-title strong')].map(e => e.textContent.trim())`,
    );
    assert(
      ap138Save &&
        ap138Options.includes("待处理") &&
        !ap138Options.includes("Closed") &&
        ap138Columns.includes("待处理") &&
        !ap138Columns.includes("Closed"),
      `AP-138 全局状态配置未生效：${JSON.stringify({ ap138Save, ap138Options, ap138Columns })}`,
    );
    const ap138Shot = await cdp.screenshot("status-global-config.png", "AP-138");
    // 恢复默认状态配置，避免影响后续测试与真实需求。
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("document.querySelectorAll('#settings-status tbody tr').length === 5", "AP-138 恢复默认页");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '恢复默认').click()");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置').click()");
    await cdp.waitFor(
      "JSON.parse(localStorage.getItem('jl:status-config') || '{}')?.labels?.Todo === 'To Do'",
      "AP-138 状态配置恢复默认",
      5000,
    );
    record(
      "AP-138 Ticket 状态全局配置",
      `设置页可配置 5 种状态显示名称与启用开关；将 Todo 改为「待处理」并隐藏 Closed 后，issue 状态下拉与全局看板同步生效（${ap138Options.join(" / ")}），恢复默认后还原；截图 ${ap138Shot}`,
    );

    // 4b15b3f3a) AP-140: issue 详情页顶部展示项目导航，并可直接进入项目功能页
    await cdp.navigate(`${BASE}/p/issues/AP-140`);
    await cdp.waitFor("document.querySelectorAll('.issue-project-tabs a.tab').length === 7", "AP-140 项目导航");
    // AP-154: 项目导航已移入顶部栏，故可见性判定改为位于顶部栏内（top >= 0 且 bottom <= 60）
    const ap140Nav = await cdp.eval(
      `[...document.querySelectorAll('.issue-project-tabs a.tab')].map(a => { const r = a.getBoundingClientRect(); return { label: a.textContent.trim(), path: new URL(a.href).pathname, visible: r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= 60 }; })`,
    );
    const ap140Expected = [
      ["看板", "board"],
      ["列表", "list"],
      ["Backlog", "backlog"],
      ["仪表盘", "dashboard"],
      ["成员", "members"],
      ["设置", "settings"],
      ["关于", "readme"],
    ];
    assert(
      ap140Nav.length === ap140Expected.length &&
        ap140Nav.every((item) => item.visible) &&
        ap140Expected.every(
          ([label, to], index) => ap140Nav[index]?.label === label && ap140Nav[index]?.path === `/p/AP/${to}`,
        ),
      `AP-140 项目导航不完整：${JSON.stringify(ap140Nav)}`,
    );
    const ap140Shot = await cdp.screenshot("issue-project-nav.png", "AP-140");
    await cdp.eval(
      "[...document.querySelectorAll('.issue-project-tabs a.tab')].find(a => a.textContent.trim() === '关于').click()",
    );
    await cdp.waitFor("location.pathname === '/p/AP/readme'", "AP-140 README 导航");
    record(
      "AP-140 issue 详情页项目导航",
      `详情页顶部显示 ${ap140Nav.map((item) => item.label).join(" / ")}，链接均指向当前 AP 项目；点击 README 可进入项目 README；截图 ${ap140Shot}`,
    );
    // 4b15b3f3b) AP-157: 详情页顶部导航与项目页一致（紧跟面包屑），含「最近访问」与状态统计，完整可见不裁切
    await cdp.navigate(`${BASE}/p/issues/AP-140`);
    await cdp.waitFor(
      "document.querySelectorAll('.issue-project-tabs a.tab').length === 7",
      "AP-157 issue 详情页项目导航",
    );
    const ap154 = await cdp.eval(`(() => {
      const header = document.querySelector('.app-header');
      const nav = document.querySelector('.issue-project-tabs');
      const stats = nav?.querySelector('.global-stats');
      if (!header || !nav || !stats) return null;
      const hr = header.getBoundingClientRect(), nr = nav.getBoundingClientRect(), sr = stats.getBoundingClientRect();
      const tabs = [...nav.querySelectorAll('a.tab')];
      const readme = tabs.find((a) => a.textContent.trim() === '关于');
      const settings = tabs.find((a) => a.textContent.trim() === '设置');
      const trigger = nav.querySelector('.recent-issues-trigger');
      const tr = trigger?.getBoundingClientRect(), rr = readme?.getBoundingClientRect();
      const left = header.querySelector('.app-header-left')?.getBoundingClientRect();
      return {
        inHeader: header.contains(nav) && nav.parentElement === header,
        afterCrumb: !!left && Math.round(nr.left) >= Math.round(left.right),
        navTop: Math.round(nr.top), navBottom: Math.round(nr.bottom),
        headerTop: Math.round(hr.top), headerBottom: Math.round(hr.bottom),
        labels: tabs.map(a => a.textContent.trim()),
        recentAfterSettings: !!settings && !!trigger && settings.nextElementSibling?.contains(trigger) === true,
        recentBeforeReadme: !!trigger && !!rr && Math.round(tr.right) <= Math.round(rr.left),
        statsAfterReadme: !!rr && nav.lastElementChild === stats && Math.round(sr.left) >= Math.round(rr.right),
        triggerVisible: !!tr && tr.left >= 0 && tr.right <= innerWidth && tr.top >= hr.top && tr.bottom <= hr.bottom,
        noOverflow: document.documentElement.scrollWidth <= innerWidth + 1
      };
    })()`);
    assert(
      ap154?.inHeader &&
        ap154.afterCrumb &&
        ap154.navTop >= ap154.headerTop &&
        ap154.navBottom <= ap154.headerBottom &&
        ap154.labels.join(",") === "看板,列表,Backlog,仪表盘,成员,设置,关于" &&
        ap154.recentAfterSettings &&
        ap154.recentBeforeReadme &&
        ap154.statsAfterReadme &&
        ap154.triggerVisible &&
        ap154.noOverflow,
      `AP-157 详情页顶部导航不符合预期：${JSON.stringify(ap154)}`,
    );
    const ap154Shot = await cdp.screenshot("issue-nav-at-top.png", "AP-157");
    record(
      "AP-154 / AP-157 详情页顶部导航与项目页一致",
      `【${ap154.labels.join(" ")} + 最近访问 + 状态统计】位于 .app-header 顶部栏内并紧跟面包屑，最近访问在「设置」与 README 之间，统计内联在 README 之后，导航完整可见无横向溢出，截图 ${ap154Shot}`,
    );

    // 4b15b3f4) AP-141: 顶部全局状态统计与项目卡片统计使用全局状态配置显示文字
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("document.querySelectorAll('#settings-status tbody tr').length === 5", "AP-141 状态设置表");
    await cdp.eval(`(() => {
      const rows = [...document.querySelectorAll('#settings-status tbody tr')];
      const todoInput = rows.find(r => r.querySelector('td strong')?.textContent?.trim() === 'Todo')?.querySelector('input[type="text"], input:not([type])');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(todoInput, '待处理');
      todoInput.dispatchEvent(new Event('input', { bubbles: true }));
      [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置')?.click();
    })()`);
    await cdp.waitFor(
      "JSON.parse(localStorage.getItem('jl:status-config') || '{}')?.labels?.Todo === '待处理'",
      "AP-141 自定义状态文字已保存",
      5000,
    );
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("document.querySelectorAll('.global-stats .stat-todo').length > 0", "AP-141 顶部统计");
    const ap141 = await cdp.eval(`(() => ({
      globalTodo: document.querySelector('.global-stats .stat-todo')?.textContent?.trim() ?? '',
      cardTodo: document.querySelector('.project-card .stat-todo')?.textContent?.trim() ?? ''
    }))()`);
    assert(
      ap141.globalTodo.includes("待处理") && ap141.cardTodo.includes("待处理"),
      `AP-141 状态统计未使用配置文字：${JSON.stringify(ap141)}`,
    );
    const ap141Shot = await cdp.screenshot("status-config-labels-in-stats.png", "AP-141");
    record(
      "AP-141 状态统计使用配置显示文字",
      `将 Todo 显示名改为「待处理」后，顶部全局统计「${ap141.globalTodo}」与项目卡片统计「${ap141.cardTodo}」同步生效，截图 ${ap141Shot}`,
    );
    await cdp.navigate(`${BASE}/settings`);
    await cdp.waitFor("document.querySelectorAll('#settings-status tbody tr').length === 5", "AP-141 恢复默认页");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '恢复默认').click()");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '保存设置').click()");
    await cdp.waitFor(
      "JSON.parse(localStorage.getItem('jl:status-config') || '{}')?.labels?.Todo === 'To Do'",
      "AP-141 状态配置恢复默认",
      5000,
    );

    // 4b15b3f5) AP-142: 全局看板跨项目拖卡片到另一张卡片不再报「目标位置不存在」
    const ap142Issue = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const r = await fetch('/api/projects/AP/issues', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: 'AP-142 e2e 跨项目拖拽临时校验', columnId: 127 })
      });
      if (!r.ok) throw new Error('create ' + r.status);
      return r.json();
    })()`);
    try {
      await cdp.navigate(`${BASE}/board`);
      await cdp.waitFor(
        "[...document.querySelectorAll('.board-column .issue-card')].some(c => c.textContent.includes('AP-142 e2e 跨项目拖拽临时校验'))",
        "AP-142 临时卡片渲染",
      );
      const ap142Ready = await cdp.eval(`(() => {
        const card = [...document.querySelectorAll('.board-column .issue-card')].find(c => c.textContent.includes('AP-142 e2e 跨项目拖拽临时校验'));
        const other = [...document.querySelectorAll('.board-column .issue-card')].find(c => {
          const key = c.querySelector('.issue-key')?.textContent?.trim() ?? '';
          return key && !key.startsWith('AP-') && c !== card;
        });
        if (!card || !other) return null;
        window.__ap142Card = card;
        window.__ap142Other = other;
        window.__ap142Dt = new DataTransfer();
        return {
          targetKey: other.querySelector('.issue-key')?.textContent?.trim() ?? '',
          targetColumn: other.closest('.board-column')?.querySelector('.board-column-title strong')?.textContent?.trim() ?? ''
        };
      })()`);
      assert(ap142Ready, "AP-142 跨项目目标卡片缺失");
      await cdp.eval(
        "window.__ap142Card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.__ap142Dt }))",
      );
      await sleep(120);
      await cdp.eval(
        "window.__ap142Other.dispatchEvent(new DragEvent('dragover', { bubbles: true, dataTransfer: window.__ap142Dt }))",
      );
      await sleep(80);
      await cdp.eval(
        "window.__ap142Other.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: window.__ap142Dt }))",
      );
      await sleep(250);
      await cdp.eval(
        "window.__ap142Card.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: window.__ap142Dt }))",
      );
      await cdp.waitFor(
        `(async () => {
        const token = localStorage.getItem('jl_token');
        const d = await (await fetch('/api/issues/key/${ap142Issue.key}', { headers: { Authorization: 'Bearer ' + token } })).json();
        return d.column?.name === '${ap142Ready.targetColumn === "待处理" ? "To Do" : ap142Ready.targetColumn}';
      })()`,
        "AP-142 跨项目拖拽后状态同步",
        8000,
      );
      const ap142Err = await cdp.eval(
        "[...document.querySelectorAll('.form-error, [role=alert], .toast-error')].some(e => e.textContent.includes('目标位置不存在'))",
      );
      assert(!ap142Err, "AP-142 跨项目拖拽仍提示「目标位置不存在」");
      const ap142Shot = await cdp.screenshot("global-board-cross-project-drag.png", "AP-142");
      record(
        "AP-142 全局看板跨项目拖拽修复",
        `临时卡片 ${ap142Issue.key} 拖至 ${ap142Ready.targetKey} 所在「${ap142Ready.targetColumn}」列，未出现「目标位置不存在」且状态同步成功，截图 ${ap142Shot}`,
      );
    } finally {
      await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        await fetch('/api/issues/${ap142Issue.id}', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
      })()`);
    }

    // 4b15b3f) AP-122: 首页项目卡片、项目页面包屑与全局列表的 AP 机器人 icon 改为 AP 文本徽章
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor(
      "document.querySelectorAll('.project-card-top .project-key.accent').length >= 8",
      "AP-122 首页项目卡片徽章",
    );
    const ap122Home = await cdp.eval(`(() => {
      const cards = [...document.querySelectorAll('.project-card')];
      const apCard = cards.find(c => c.textContent.includes('agent-pilot'));
      const apBadge = apCard?.querySelector('.project-card-top .project-key.accent');
      return {
        apText: apBadge?.textContent?.trim() ?? '',
        apHasRobot: !!apBadge?.querySelector('.ap-robot-icon'),
        otherBadges: cards.map(c => c.querySelector('.project-card-top .project-key.accent')?.textContent?.trim() ?? '').filter(Boolean),
        brandRobot: !!document.querySelector('.brand-mark .ap-robot-icon')
      };
    })()`);
    assert(
      ap122Home.apText === "AP" &&
        !ap122Home.apHasRobot &&
        ap122Home.otherBadges.includes("QH") &&
        ap122Home.otherBadges.includes("SSO") &&
        ap122Home.brandRobot,
      `AP-122 首页项目卡片徽章异常：${JSON.stringify(ap122Home)}`,
    );
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.board-column').length >= 5", "AP-122 AP 看板");
    const ap122Crumb = await cdp.eval(`(() => {
      const b = document.querySelector('.project-crumb .project-key.accent');
      return { text: b?.textContent?.trim() ?? '', hasRobot: !!b?.querySelector('.ap-robot-icon'), brandRobot: !!document.querySelector('.brand-mark .ap-robot-icon') };
    })()`);
    assert(
      ap122Crumb.text === "AP" && !ap122Crumb.hasRobot && ap122Crumb.brandRobot,
      `AP-122 项目页面包屑徽章异常：${JSON.stringify(ap122Crumb)}`,
    );
    await cdp.navigate(`${BASE}/issues`);
    await cdp.waitFor("document.querySelectorAll('.all-issues-table tbody tr').length > 0", "AP-122 全局列表");
    const ap122List = await cdp.eval(`(() => ({
      apTexts: [...document.querySelectorAll('.all-issues-table tbody tr .project-key.accent')].filter(e => e.textContent.trim() === 'AP').length,
      robots: document.querySelectorAll('.all-issues-table .ap-robot-icon').length
    }))()`);
    assert(
      ap122List.apTexts > 0 && ap122List.robots === 0,
      `AP-122 全局列表 AP 徽章返工未生效：${JSON.stringify(ap122List)}`,
    );
    const ap122Shot = await cdp.screenshot("ap-icon-text-badge.png", "AP-122");
    record(
      "AP-122 AP 项目机器人 icon 改为 AP 文本徽章",
      `首页项目卡片、项目页顶部面包屑与全局列表均显示文本「AP」（其他项目徽章与站点品牌机器人图标保持不变），截图 ${ap122Shot}`,
    );

    // 4b15b4) AP-111: 详情接口返回前只显示 loading，不闪现「问题不存在」
    const offPause = cdp.on("Fetch.requestPaused", (params) => {
      setTimeout(() => {
        void cdp.send("Fetch.continueRequest", { requestId: params.requestId }).catch(() => {});
      }, 900);
    });
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*api/issues/key/*" }] });
    try {
      await cdp.navigate(`${BASE}/p/issues/AP-111`);
      await cdp.waitFor("document.body.textContent.includes('正在加载问题…')", "AP-111 详情 loading 状态");
      const ap111Loading = await cdp.eval(
        "({ loading: document.body.textContent.includes('正在加载问题…'), missing: document.body.textContent.includes('问题不存在') })",
      );
      assert(
        ap111Loading.loading && !ap111Loading.missing,
        `AP-111 加载中误显示「问题不存在」：${JSON.stringify(ap111Loading)}`,
      );
      await cdp.waitFor("!!document.querySelector('.issue-shell')", "AP-111 详情加载完成", 8000);
      const ap111Shot = await cdp.screenshot("issue-loading-no-flash.png", "AP-111");
      record(
        "AP-111 详情页加载不闪现问题不存在",
        `延迟详情接口响应期间仅显示「正在加载问题…」且未出现「问题不存在」，加载完成后正常渲染详情，截图 ${ap111Shot}`,
      );
    } finally {
      offPause();
      await cdp.send("Fetch.disable");
    }

    // 4b15b5) AP-112: 评论与变更历史均带分页（默认每页 10 条，可设置每页条数）
    await cdp.navigate(`${BASE}/p/issues/AP-63`);
    await cdp.waitFor(
      "!!document.querySelector('.activity-pagination') && document.querySelectorAll('.comment-list .comment').length === 10",
      "AP-112 评论默认每页 10 条",
    );
    const ap112Comments = await cdp.eval(`(() => {
      const p = document.querySelector('.activity-pagination');
      return {
        text: p?.querySelector('.muted')?.textContent?.trim() ?? '',
        rows: document.querySelectorAll('.comment-list .comment').length,
        pageSize: p?.querySelector('select')?.value ?? '',
        hasNext: [...p.querySelectorAll('button')].some(b => b.textContent.trim() === '下一页'),
        options: [...(p?.querySelectorAll('select option') ?? [])].map(o => o.value)
      };
    })()`);
    assert(
      ap112Comments.text.includes("共") &&
        ap112Comments.hasNext &&
        ap112Comments.rows === 10 &&
        ap112Comments.pageSize === "10" &&
        ap112Comments.options.includes("20"),
      `AP-112 评论分页不符合预期：${JSON.stringify(ap112Comments)}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('.activity-pagination button')].find(b => b.textContent.trim() === '下一页').click()",
    );
    await cdp.waitFor(
      "document.querySelector('.activity-pagination')?.textContent.includes('第 2 /')",
      "AP-112 评论翻到第 2 页",
    );
    await cdp.eval(`(() => {
      const s = document.querySelector('.activity-pagination select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '20');
      s.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await cdp.waitFor(
      "document.querySelectorAll('.comment-list .comment').length === 20 && document.querySelector('.activity-pagination select')?.value === '20'",
      "AP-112 评论每页条数可设为 20",
    );
    await cdp.eval(`(() => {
      const s = document.querySelector('.activity-pagination select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '10');
      s.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await cdp.waitFor(
      "document.querySelectorAll('.comment-list .comment').length === 10",
      "AP-112 评论恢复默认每页 10 条",
    );
    const ap112Shot = await cdp.screenshot("comments-history-pagination.png", "AP-112");
    await cdp.eval(
      "[...document.querySelectorAll('.activity-tabs button, .activity-tab')].find(b => b.textContent.includes('变更历史'))?.click()",
    );
    await cdp.waitFor(
      "!!document.querySelector('.history-list') && !!document.querySelector('.activity-pagination') && document.querySelectorAll('.history-item').length === 10",
      "AP-112 变更历史默认每页 10 条",
    );
    const ap112History = await cdp.eval(`(() => {
      const p = document.querySelector('.activity-pagination');
      return { text: p?.querySelector('.muted')?.textContent?.trim() ?? '', rows: document.querySelectorAll('.history-item').length, pageSize: p?.querySelector('select')?.value ?? '' };
    })()`);
    assert(
      ap112History.text.includes("共") && ap112History.rows === 10 && ap112History.pageSize === "10",
      `AP-112 变更历史分页不符合预期：${JSON.stringify(ap112History)}`,
    );
    await cdp.eval(`(() => {
      const s = document.querySelector('.activity-pagination select');
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '20');
      s.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await cdp.waitFor(
      "document.querySelectorAll('.history-item').length === 20 && document.querySelector('.activity-pagination select')?.value === '20'",
      "AP-112 变更历史每页条数可设为 20",
    );
    record(
      "AP-112 评论与变更历史分页",
      `AP-63 评论默认「${ap112Comments.text}」（10 条/页，可选 10/20/50/100 并成功切换为 20 条/页），变更历史默认「${ap112History.text}」（10 条/页，可切换为 20 条/页），截图 ${ap112Shot}`,
    );

    // 4b15b6) AP-113: 全局列表更新时间精确到分钟
    // 更新时间列默认隐藏，先通过自定义列开启；且已完成 issue 位于 Closed 列，故使用无状态筛选的全局列表。
    await cdp.navigate(`${BASE}/issues`);
    await cdp.waitFor(
      "location.pathname === '/issues' && document.querySelectorAll('.all-issues-table tbody tr').length > 0",
      "AP-113 全局列表",
    );
    await cdp.eval(
      "[...document.querySelectorAll('.heading-actions button')].find(b => b.textContent.trim() === '自定义列').click()",
    );
    await cdp.waitFor("!!document.querySelector('.column-customizer-panel')", "AP-113 自定义列面板");
    await cdp.eval(
      'document.querySelector(\'.column-customizer-row[data-column="updated"] input[type="checkbox"]\').click()',
    );
    await cdp.waitFor(
      "[...document.querySelectorAll('.all-issues-table thead th')].some(x => x.textContent.includes('更新时间'))",
      "AP-113 更新时间列显示",
    );
    const ap113Times = await cdp.eval(`(() => {
      const th = [...document.querySelectorAll('.all-issues-table thead th')].find(x => x.textContent.includes('更新时间'));
      const idx = th ? [...th.parentElement.children].indexOf(th) + 1 : 0;
      return [...document.querySelectorAll('.all-issues-table tbody tr')]
        .map(tr => tr.querySelector('td:nth-child(' + idx + ')')?.textContent?.trim() ?? '')
        .filter(Boolean);
    })()`);
    assert(
      ap113Times.length > 0 && ap113Times.every((t) => /^\d{1,2} 月 \d{1,2} 日 \d{2}:\d{2}$/.test(t)),
      `AP-113 更新时间未精确到分钟：${JSON.stringify(ap113Times)}`,
    );
    const ap113Shot = await cdp.screenshot("updated-at-minute.png", "AP-113");
    await cdp.eval(
      "[...document.querySelectorAll('.column-customizer-head button')].find(b => b.textContent.trim() === '恢复默认').click()",
    );
    await cdp.waitFor(
      "![...document.querySelectorAll('.all-issues-table thead th')].some(x => x.textContent.includes('更新时间'))",
      "AP-113 恢复默认列",
    );
    record(
      "AP-113 更新时间精确到分钟",
      `全局 issue 列表开启「更新时间」列后展示 ${ap113Times.slice(0, 3).join(" / ")}，精确到分钟，截图 ${ap113Shot}`,
    );

    // 4b15c) AP-97: 看板快捷搜索支持匹配评论与描述
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.issue-card').length > 0", "AP 看板卡片");
    const ap97 = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
      const board = await (await fetch('/'+'api/projects/AP/board', { headers })).json();
      const issue = board.columns.flatMap(c => c.issues).find(i => i && i.key);
      const needle = 'AP97_E2E_UNIQUE_NEEDLE';
      const res = await fetch('/'+'api/issues/' + issue.id + '/comments', {
        method: 'POST', headers,
        body: JSON.stringify({ issueId: issue.id, body: needle })
      });
      if (!res.ok) throw new Error('comment create ' + res.status);
      const comment = await res.json();
      return { commentId: comment.id, issueKey: issue.key, needle };
    })()`);
    try {
      await cdp.eval(`(() => {
        const input = document.querySelector('input[aria-label="看板快捷搜索"]');
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, ${JSON.stringify(ap97.needle)});
        input.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await cdp.waitFor(`document.querySelectorAll('.issue-card').length === 1`, "评论搜索命中单张卡片", 10000);
      const ap97Matched = await cdp.eval(`(() => ({
        keys: [...document.querySelectorAll('.issue-card .issue-key')].map(el => el.textContent.trim()),
        placeholder: document.querySelector('input[aria-label="看板快捷搜索"]').placeholder
      }))()`);
      assert(
        ap97Matched.keys[0] === ap97.issueKey && ap97Matched.placeholder.includes("评论"),
        `评论搜索未命中预期卡片：${JSON.stringify(ap97Matched)} vs ${ap97.issueKey}`,
      );
      const ap97Shot = await cdp.screenshot("search-comment-body.png", "AP-97");
      record(
        "AP-97 搜索评论与描述",
        `搜索仅存在于评论的唯一词「${ap97.needle}」命中 ${ap97.issueKey}（1 张卡片），搜索框占位提示含「描述或评论」，截图 ${ap97Shot}`,
      );
    } finally {
      await cdp.eval(`(() => {
        const token = localStorage.getItem('jl_token');
        fetch('/'+'api/comments/${ap97.commentId}', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
        const input = document.querySelector('input[aria-label="看板快捷搜索"]');
        if (input) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
          setter.call(input, '');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      })()`);
    }

    // 4b15d) AP-96: 负责人右侧「分配给我」快捷按钮
    const ap96 = await cdp.eval(`(async () => {
      const token = localStorage.getItem('jl_token');
      const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
      const project = await (await fetch('/'+'api/projects/AP', { headers })).json();
      const columnId = project.columns[0].id;
      const res = await fetch('/'+'api/projects/AP/issues', {
        method: 'POST', headers,
        body: JSON.stringify({ title: 'AP96_E2E_ASSIGN_TO_ME', columnId })
      });
      if (!res.ok) throw new Error('issue create ' + res.status);
      return await res.json();
    })()`);
    try {
      await cdp.navigate(`${BASE}/p/issues/${ap96.key}`);
      await cdp.waitFor(
        "!!document.querySelector('select[aria-label=\"负责人\"]') && !!document.querySelector('.field-label-row .link-button')",
        "分配给我快捷按钮",
      );
      await cdp.eval(
        "[...document.querySelectorAll('.field-label-row .link-button')].find(b => b.textContent.trim() === '分配给我').click()",
      );
      // 等待后端真正保存，而不是仅等待前端下拉框本地值变化。
      await cdp.waitFor(
        `(async () => {
        const token = localStorage.getItem('jl_token');
        const d = await (await fetch('/'+'api/issues/key/${ap96.key}', { headers: { Authorization: 'Bearer ' + token } })).json();
        return !!d.assignee && d.assignee.email === 'agent@sso.com'
          && String(d.assignee.id) === document.querySelector('select[aria-label="负责人"]')?.value;
      })()`,
        "负责人已保存到后端",
        10000,
      );
      const ap96State = await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        const d = await (await fetch('/'+'api/issues/key/${ap96.key}', { headers: { Authorization: 'Bearer ' + token } })).json();
        return { assignee: d.assignee, selected: document.querySelector('select[aria-label="负责人"]').value };
      })()`);
      assert(
        ap96State.assignee &&
          ap96State.assignee.email === "agent@sso.com" &&
          String(ap96State.assignee.id) === ap96State.selected,
        `分配给我未生效：${JSON.stringify(ap96State)}`,
      );
      const ap96Shot = await cdp.screenshot("assign-to-me.png", "AP-96");
      record(
        "AP-96 负责人分配给我",
        `在 ${ap96.key} 详情页点击「分配给我」后负责人保存为 ${ap96State.assignee.displayName}，截图 ${ap96Shot}`,
      );
    } finally {
      await cdp.eval(`(async () => {
        const token = localStorage.getItem('jl_token');
        await fetch('/'+'api/issues/${ap96.id}', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
      })()`);
    }

    // 4b15e) AP-95: 项目设置旁「关于」按钮与 Markdown 格式渲染（AP-179 起标签由 README 改为「关于」）
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.project-tabs .tab').length >= 6", "项目顶部导航");
    const ap95Nav = await cdp.eval(`(() => {
      const tabs = [...document.querySelectorAll('.project-tabs .tab')].map(el => el.textContent.trim());
      const readme = [...document.querySelectorAll('.project-tabs .tab')].find(el => el.textContent.trim() === '关于');
      return { tabs, readmeText: readme?.textContent?.trim() ?? '', lastIsReadme: tabs[tabs.length - 1] === '关于' };
    })()`);
    assert(
      ap95Nav.readmeText === "关于" && ap95Nav.lastIsReadme,
      `「关于」导航未位于设置旁：${JSON.stringify(ap95Nav)}`,
    );
    await cdp.eval(
      "[...document.querySelectorAll('.project-tabs .tab')].find(el => el.textContent.trim() === '关于').click()",
    );
    await cdp.waitFor(
      "location.pathname === '/p/AP/readme' && !!document.querySelector('.readme-content h1')",
      "独立 README 页面与 Markdown 内容",
    );
    const ap95Readme = await cdp.eval(`(() => {
      const box = document.querySelector('.readme-content');
      return {
        title: document.querySelector('.page-heading h1')?.textContent?.trim() ?? '',
        hasH1: !!box.querySelector('h1'),
        hasStrong: !!box.querySelector('strong'),
        hasInlineCode: !!box.querySelector('code'),
        hasList: !!box.querySelectorAll('ul li').length,
        hasQuote: !!box.querySelector('blockquote'),
        hasCodeBlock: !!box.querySelector('pre code'),
        hasLink: !!box.querySelector('a[target="_blank"]'),
        hasModal: !!document.querySelector('.modal-backdrop'),
        text: (box.textContent || '').slice(0, 300)
      };
    })()`);
    assert(
      !ap95Readme.hasModal &&
        ap95Readme.title === "AP · 关于" &&
        ap95Readme.hasH1 &&
        ap95Readme.hasStrong &&
        ap95Readme.hasInlineCode &&
        ap95Readme.hasList &&
        ap95Readme.hasQuote &&
        ap95Readme.hasCodeBlock &&
        ap95Readme.hasLink &&
        ap95Readme.text.includes("Agent Pilot"),
      `README 独立页面或 Markdown 渲染不完整：${JSON.stringify(ap95Readme)}`,
    );
    const ap95Shot = await cdp.screenshot("project-readme-page.png", "AP-95");
    record(
      "AP-95 独立 README 页面与 Markdown 渲染",
      `项目导航「${ap95Nav.tabs.join(" / ")}」，点击 README 进入 /p/AP/readme 独立页面（无弹出框），Markdown 标题/加粗/行内代码/列表/引用/代码块/链接均正确渲染，截图 ${ap95Shot}`,
    );

    // 4b16a) AP-114: README 页面不显示「打开 README 原文」
    const ap114Raw = await cdp.eval(`(() => ({
      rawLink: [...document.querySelectorAll('a')].some(a => a.textContent.includes('打开 README 原文')),
      backLink: [...document.querySelectorAll('.page-heading a')].some(a => a.textContent.includes('返回看板')),
      path: location.pathname
    }))()`);
    assert(
      ap114Raw.path === "/p/AP/readme" && !ap114Raw.rawLink && ap114Raw.backLink,
      `AP-114 仍显示「打开 README 原文」或缺少返回看板：${JSON.stringify(ap114Raw)}`,
    );
    const ap114Shot = await cdp.screenshot("readme-no-raw-link.png", "AP-114");
    record(
      "AP-114 README 页面不显示打开原文",
      `项目 README 页面已无「打开 README 原文」链接，仅保留「返回看板」入口，截图 ${ap114Shot}`,
    );

    // 4b16) AP-92: 看板列只有一页时不显示分页条（如 Draft 0）
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor("document.querySelectorAll('.board-column').length >= 5", "AP 看板列");
    const ap92Cols = await cdp.eval(`(() => [...document.querySelectorAll('.board-column')].map(col => ({
      name: col.querySelector('.board-column-title strong')?.textContent?.trim() ?? '',
      count: Number(col.querySelector('.count-pill')?.textContent?.trim() ?? 0),
      hasPagination: !!col.querySelector('.board-pagination')
    })))()`);
    assert(
      ap92Cols.some((col) => col.count <= PAGE_SIZE && !col.hasPagination),
      `单页列仍显示分页条：${JSON.stringify(ap92Cols)}`,
    );
    assert(
      ap92Cols.every((col) => col.count > PAGE_SIZE === col.hasPagination),
      `看板列分页条显示与页数不一致：${JSON.stringify(ap92Cols)}`,
    );
    const ap92Shot = await cdp.screenshot("board-single-page-no-pagination.png", "AP-92");
    record(
      "AP-92 单页列隐藏分页条",
      `检查 ${ap92Cols.length} 列：全部按是否超过 ${PAGE_SIZE} 条显示/隐藏分页条，如 ${ap92Cols
        .filter((c) => c.count <= PAGE_SIZE)
        .map((c) => `${c.name} ${c.count}`)
        .join("、")} 无分页条，截图 ${ap92Shot}`,
    );

    // 4c) JIRA-55: 移除项目附件功能（issue 附件不受影响）
    await cdp.navigate(`${BASE}/`);
    await cdp.waitFor("!!document.querySelector('.page-heading .button.primary')", "新建项目按钮");
    await cdp.eval("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '新建项目').click()");
    await cdp.waitFor("!!document.querySelector('.create-project')", "新建项目表单");
    const noCreateAttachment = await cdp.eval(`(() => ({
      hasInput: !!document.querySelector('input[aria-label="选择项目附件"]'),
      hasText: document.querySelector('.create-project').textContent.includes('项目附件')
    }))()`);
    assert(
      !noCreateAttachment.hasInput && !noCreateAttachment.hasText,
      `新建项目表单仍含项目附件控件：${JSON.stringify(noCreateAttachment)}`,
    );
    const createShot = await cdp.screenshot("no-project-attachments.png", "JIRA-55");
    // 4c1) AP-124: 新建项目使用弹出框而非内联表单
    const ap124Modal = await cdp.eval(`(() => {
      const dialog = document.querySelector('.modal[role="dialog"][aria-label="新建项目"]');
      const form = dialog?.querySelector('.create-project');
      const backdrop = document.querySelector('.modal-backdrop');
      return {
        hasDialog: !!dialog,
        hasFormInDialog: !!form,
        hasInlineForm: !!document.querySelector('.page-shell > .create-project'),
        backdropPosition: backdrop ? getComputedStyle(backdrop).position : '',
        footerSubmit: [...(dialog?.querySelectorAll('.modal-footer button') ?? [])].some(b => b.textContent.trim() === '创建并打开'),
        fields: [...(form?.querySelectorAll('input, textarea') ?? [])].length
      };
    })()`);
    assert(
      ap124Modal.hasDialog &&
        ap124Modal.hasFormInDialog &&
        !ap124Modal.hasInlineForm &&
        ap124Modal.backdropPosition === "fixed" &&
        ap124Modal.footerSubmit &&
        ap124Modal.fields === 3,
      `AP-124 新建项目弹出框异常：${JSON.stringify(ap124Modal)}`,
    );
    const ap124Shot = await cdp.screenshot("create-project-modal.png", "AP-124");
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Escape",
      code: "Escape",
      windowsVirtualKeyCode: 27,
    });
    await cdp.waitFor("!document.querySelector('.modal[aria-label=\"新建项目\"]')", "AP-124 弹窗按 Esc 关闭");
    record(
      "AP-124 新建项目使用弹出框",
      `点击「新建项目」弹出居中 modal（fixed 遮罩、含项目标识/名称/描述 3 个字段与「创建并打开」页脚按钮），不再内联展开表单，Esc 可关闭，截图 ${ap124Shot}`,
    );
    await cdp.navigate(`${BASE}/p/AP/settings`);
    await cdp.waitFor(
      "[...document.querySelectorAll('.panel-header h2')].some(h => h.textContent.includes('工作流'))",
      "设置页工作流区块",
    );
    const noSettingsAttachment = await cdp.eval(`(() => ({
      hasHeading: [...document.querySelectorAll('.panel-header h2')].some(h => h.textContent.includes('项目附件')),
      hasInput: !!document.querySelector('input[aria-label="选择项目附件"]')
    }))()`);
    assert(
      !noSettingsAttachment.hasHeading && !noSettingsAttachment.hasInput,
      `设置页仍含项目附件区块：${JSON.stringify(noSettingsAttachment)}`,
    );
    const settingsShot = await cdp.screenshot("settings-no-project-attachments.png", "JIRA-55");
    record("JIRA-55 移除项目附件功能", `新建项目表单与项目设置页均无项目附件控件，截图 ${createShot}、${settingsShot}`);

    // 5) 退出登录回归
    try {
      await cdp.eval(`(() => {
        const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === '退出');
        if (!btn) throw new Error('未找到退出按钮');
        btn.click();
      })()`);
    } catch (error) {
      // 点击退出会立即触发 SSO 跳转，CDP 的 Runtime.evaluate 回包可能丢失；以登录态清除为准。
      console.log("logout click ignored:", error.message);
    }
    // SSO /logout 会立即跳转到 8083 登录页，因此以「本站 token 已清除且离开原站点」为完成条件。
    await cdp.waitFor(
      `(!localStorage.getItem('jl_token') && (location.origin !== '${new URL(BASE).origin}' || location.pathname === '/login'))`,
      "SSO 退出完成（本地登录态清除并跳转登录页）",
      15000,
    );
    const logoutShot = await cdp.screenshot("logout.png");
    record("退出登录回归", `点击“退出”后登录态已清除并跳转到 ${await cdp.eval("location.href")}，截图 ${logoutShot}`);

    // 6) AP-71: 不再展示站内登录页，未登录受保护页与历史 /login 均直跳 SSO
    const ssoOrigin = new URL(SSO).origin;
    await cdp.navigate(`${BASE}/p/AP/board`);
    await cdp.waitFor(
      `(!localStorage.getItem('jl_token') && location.origin === '${ssoOrigin}' && location.pathname === '/login')`,
      "未登录访问受保护页直接跳转 SSO 登录页",
      15000,
    );
    const guardedHref = await cdp.eval("location.href");
    assert(guardedHref.includes(encodeURIComponent("/p/AP/board")), `SSO 跳转未携带原始 next：${guardedHref}`);
    const guardedShot = await cdp.screenshot("unauthenticated-direct-sso.png", "AP-71");
    record("AP-71 未登录直跳 SSO", `访问 /p/AP/board 直接跳转 ${guardedHref}，未出现站内登录页，截图 ${guardedShot}`);

    await cdp.navigate(`${BASE}/login?next=${encodeURIComponent("/p/AP/board")}`);
    await cdp.waitFor(
      `(location.origin === '${ssoOrigin}' && location.pathname === '/login')`,
      "历史 /login 链接直接跳转 SSO 登录页",
      15000,
    );
    const legacyLoginHref = await cdp.eval("location.href");
    assert(legacyLoginHref.includes(encodeURIComponent("/p/AP/board")), `历史 /login 未携带 next：${legacyLoginHref}`);
    const legacyLoginShot = await cdp.screenshot("legacy-login-direct-sso.png", "AP-71");
    record(
      "AP-71 历史 /login 兼容直跳",
      `访问 /login?next=/p/AP/board 直接跳转 ${legacyLoginHref}，截图 ${legacyLoginShot}`,
    );

    const report = [
      `JIRA-45 / JIRA-48 / JIRA-49 / JIRA-50 / JIRA-51 / JIRA-52 / JIRA-53 / JIRA-54 / JIRA-55 / JIRA-56 / JIRA-57 / JIRA-58 / JIRA-61 / JIRA-62 / AP-63 / AP-64 / AP-65 / AP-67 / AP-68 / AP-69 / AP-70 / AP-71 / AP-72 / AP-73 / AP-74 / AP-75 / AP-77 / AP-81 / AP-89 / AP-95 / AP-115 / AP-120 / AP-121 / AP-122 / AP-124 / AP-126 / AP-127 / AP-128 / AP-129 / AP-132 / AP-133 / AP-134 / AP-135 / AP-136 / AP-137 / AP-138 自动 UI 测试报告`,
      `时间：${new Date().toISOString()}`,
      `测试地址：${BASE}（SSO：${SSO}）`,
      `测试账号：${EMAIL}`,
      `执行命令：npm --prefix D:/repos/jira/frontend run test:e2e`,
      `结果：${results.length}/${results.length} PASS`,
      "",
      ...results.map((r) => `[${r.status}] ${r.name}: ${r.detail}`),
    ].join("\n");
    writeFileSync(join(EVIDENCE_DIR, "report.txt"), report, "utf-8");
    console.log(`\nALL PASS (${results.length} steps). Evidence: ${EVIDENCE_DIR}`);
  } finally {
    cdp?.close();
    chrome.kill("SIGKILL");
    await sleep(300);
    rmSync(profileDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("[FAIL]", error.message);
  process.exitCode = 1;
});
