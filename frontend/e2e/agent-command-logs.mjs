/** AP-279：Agent 管理页的「Agent 指令记录」支持关键词搜索、表头排序（时间 / Agent / 指令类型 / 状态）与服务端分页。 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const BASE = (process.env.E2E_BASE ?? "https://117.62.207.234:8482").replace(/\/$/, "");
const SSO = (process.env.E2E_SSO ?? "https://117.62.207.234:8483").replace(/\/$/, "");
const EMAIL = process.env.E2E_EMAIL ?? "agent@sso.com";
const PASSWORD = process.env.E2E_PASSWORD ?? "123";
const EVIDENCE = process.env.E2E_EVIDENCE_DIR ?? join(ROOT, "artifacts/ui-evidence/AP-279");
const CHROME = [
  process.env.E2E_CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
]
  .filter(Boolean)
  .find(existsSync);
if (!CHROME) throw new Error("未找到 Chrome，请设置 E2E_CHROME");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const assert = (ok, message) => {
  if (!ok) throw new Error(message);
};
const record = (name, detail) => {
  results.push({ name, detail });
  console.log(`[PASS] ${name}: ${detail}`);
};
async function getJson(url) {
  const response = await fetch(url);
  assert(response.ok, `${url} 返回 ${response.status}`);
  return response.json();
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        this.pending.get(message.id)(message);
        this.pending.delete(message.id);
      }
    });
  }
  static async connect(port) {
    const page = (await getJson(`http://127.0.0.1:${port}/json`)).find((item) => item.type === "page");
    assert(page, "未找到 Chrome page target");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ready, reject) => {
      ws.addEventListener("open", ready, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    const cdp = new Cdp(ws);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    return cdp;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((ready, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 超时`));
      }, 20000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        message.error ? reject(new Error(`${method}: ${JSON.stringify(message.error)}`)) : ready(message);
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const response = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (response.result?.exceptionDetails)
      throw new Error(`页面异常：${JSON.stringify(response.result.exceptionDetails)}`);
    return response.result?.result?.value;
  }
  async waitFor(expression, label, timeout = 20000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      try {
        if (await this.eval(expression)) return;
      } catch {}
      await sleep(200);
    }
    throw new Error(`等待超时：${label}`);
  }
  async navigate(url) {
    await this.send("Page.navigate", { url });
    await sleep(700);
  }
  async screenshot(name) {
    mkdirSync(EVIDENCE, { recursive: true });
    const shot = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const path = join(EVIDENCE, name);
    writeFileSync(path, Buffer.from(shot.result.data, "base64"));
    return path;
  }
  close() {
    this.ws.close();
  }
}

// 读取「Agent 指令记录」区块的当前状态：总条数、分页文案、行数、首行、列头排序状态。
const readCommands = `(() => {
  const section = document.querySelector('#settings-agent-command-logs');
  if (!section) return null;
  const table = section.querySelector('table[aria-label="Agent 指令列表"]');
  if (!table) return null;
  const rows = Array.from(table.querySelectorAll('tbody tr'));
  const pagination = section.querySelector('.api-performance-pagination');
  const totalText = section.querySelector('.api-performance-table-heading .muted')?.textContent.trim() || '';
  const pageText = pagination?.querySelector('span')?.textContent.trim() || '';
  const total = Number((totalText.match(/共\\s*(\\d+)\\s*条/) || [])[1] || 0);
  const pageMatch = pageText.match(/第\\s*(\\d+)\\s*\\/\\s*(\\d+)\\s*页/);
  const headers = Array.from(table.querySelectorAll('thead th')).map((th) => ({
    label: (th.querySelector('button')?.textContent || th.textContent || '').replace(/[↕↑↓]/g, '').trim(),
    sort: th.getAttribute('aria-sort'),
    sortable: !!th.querySelector('button.th-sort')
  }));
  return {
    totalText,
    pageText,
    total,
    pageNo: Number(pageMatch ? pageMatch[1] : 0),
    pageCount: Number(pageMatch ? pageMatch[2] : 0),
    rows: rows.length,
    firstRow: rows[0]?.textContent.replace(/\\s+/g, ' ').trim() || '',
    allText: rows.map((tr) => tr.textContent.replace(/\\s+/g, ' ').trim()),
    headers,
    hasSearch: !!section.querySelector('input[aria-label="搜索 Agent 指令记录"]'),
    hasRefresh: !!section.querySelector('.api-performance-toolbar button:not([type=submit])'),
    pageSize: section.querySelector('select[aria-label="每页 Agent 指令记录数"]')?.value || '',
    pageSizeOptions: Array.from(section.querySelectorAll('select[aria-label="每页 Agent 指令记录数"] option')).map((o) => o.value)
  };
})()`;

/** 轮询直到 readCommands() 满足条件（指令记录会随本机 worker 轮询持续增长，断言一律按实时状态计算）。 */
async function waitCommands(cdp, predicate, label, timeout = 20000) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await cdp.eval(readCommands);
      if (last && predicate(last)) return last;
    } catch {}
    await sleep(250);
  }
  throw new Error(`等待超时：${label}；最后一帧 ${JSON.stringify(last)}`);
}

async function main() {
  mkdirSync(EVIDENCE, { recursive: true });
  const port = 9900 + Math.floor(Math.random() * 100);
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-sandbox",
      "--hide-scrollbars",
      "--window-size=1440,900",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${join(tmpdir(), `ap279-${Date.now()}`)}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let cdp;
  try {
    for (let i = 0; i < 50; i += 1) {
      try {
        await getJson(`http://127.0.0.1:${port}/json/version`);
        break;
      } catch {
        await sleep(200);
      }
    }
    cdp = await Cdp.connect(port);
    const login = await fetch(`${SSO}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: EMAIL,
        password: PASSWORD,
        clientId: "agentpilot",
        redirectUri: `${BASE}/api/auth/sso/callback`,
        state: "e2e-ap279",
        next: "/",
      }),
    }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap279&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    record("SSO 登录", `${EMAIL} 建立真实登录态`);

    await cdp.navigate(`${BASE}/settings?tab=agentManage`);
    await cdp.waitFor(
      "!!document.querySelector('#settings-agent-command-logs table[aria-label=\"Agent 指令列表\"] tbody tr')",
      "Agent 指令记录表格",
    );
    let state = await waitCommands(
      cdp,
      (s) => s.total > 0 && s.rows === Math.min(20, s.total) && s.pageSize === "20",
      "默认分页加载",
    );
    assert(state.hasSearch && state.hasRefresh, "缺少搜索框或刷新按钮");
    assert(
      state.pageText === `第 1 / ${Math.max(1, Math.ceil(state.total / 20))} 页`,
      `默认分页文案异常：${state.pageText}`,
    );
    const sortableLabels = state.headers.filter((item) => item.sortable).map((item) => item.label);
    assert(sortableLabels.join(",") === "时间,Agent,指令类型,状态", `可排序列不符合预期：${sortableLabels.join(",")}`);
    assert(state.headers[0].sort === "descending", `默认应按时间倒序：${JSON.stringify(state.headers[0])}`);
    assert(state.pageSizeOptions.join(",") === "10,20,50,100", `每页条数选项异常：${state.pageSizeOptions.join(",")}`);
    record(
      "默认列表",
      `共 ${state.total} 条，默认每页 20 条、第 1 页显示 ${state.rows} 行，分页文案「${state.pageText}」，可排序列 ${sortableLabels.join(" / ")}，默认按时间倒序，每页可选 ${state.pageSizeOptions.join("/")}`,
    );
    await cdp.eval("document.querySelector('#settings-agent-command-logs').scrollIntoView({ block: 'start' }); true");
    await sleep(300);
    await cdp.screenshot("01-command-logs-default.png");

    // 每页条数切换到 10 → 重新分页；翻到第 2 页行数应与实时总数一致
    await cdp.eval(
      `(() => { const select = document.querySelector('#settings-agent-command-logs select[aria-label="每页 Agent 指令记录数"]'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(select, '10'); select.dispatchEvent(new Event('change', { bubbles: true })); })()`,
    );
    state = await waitCommands(
      cdp,
      (s) =>
        s.pageSize === "10" &&
        s.pageNo === 1 &&
        s.pageCount === Math.max(1, Math.ceil(s.total / 10)) &&
        s.rows === Math.min(10, s.total),
      "每页 10 条分页",
    );
    assert(state.total > 10, `当前只有 ${state.total} 条指令，无法验证多页`);
    record(
      "每页条数切换",
      `每页切到 10 条 → 「${state.pageText}」${state.rows} 行（总 ${state.total} 条，共 ${state.pageCount} 页）`,
    );
    await cdp.eval(
      `Array.from(document.querySelectorAll('#settings-agent-command-logs .api-performance-pagination button')).find((b) => b.textContent.trim() === '下一页').click()`,
    );
    state = await waitCommands(
      cdp,
      (s) =>
        s.pageNo === 2 && s.pageCount === Math.max(1, Math.ceil(s.total / 10)) && s.rows === Math.min(10, s.total - 10),
      "翻到第 2 页",
    );
    assert(state.headers[0].sort === "descending", "翻页应保留按时间倒序");
    record(
      "分页",
      `点「下一页」→ 「${state.pageText}」${state.rows} 行（实时总 ${state.total} 条，第 2 页应为 ${Math.min(10, state.total - 10)} 行），翻页保留当前排序`,
    );
    // 截图对准分页栏：同时能看到第 2 页末尾行数、「第 2 / N 页」与上一页 / 下一页按钮。
    await cdp.eval(
      "document.querySelector('#settings-agent-command-logs .api-performance-pagination').scrollIntoView({ block: 'end' }); true",
    );
    await sleep(300);
    await cdp.screenshot("02-command-logs-page2.png");
    await cdp.eval(
      `Array.from(document.querySelectorAll('#settings-agent-command-logs .api-performance-pagination button')).find((b) => b.textContent.trim() === '上一页').click()`,
    );
    await waitCommands(cdp, (s) => s.pageNo === 1, "回到第 1 页");

    // 表头排序：点「时间」从倒序切为升序 → 首行变为最早记录；再改按状态排序
    const beforeSort = await cdp.eval(readCommands);
    await cdp.eval(`document.querySelector('#settings-agent-command-logs button[aria-label="按时间排序"]').click()`);
    const asc = await waitCommands(
      cdp,
      (s) =>
        s.headers[0].sort === "ascending" && s.firstRow !== beforeSort.firstRow && s.rows === Math.min(10, s.total),
      "时间升序",
    );
    assert(asc.firstRow < beforeSort.firstRow, `时间升序首行应早于倒序首行：${asc.firstRow} vs ${beforeSort.firstRow}`);
    await cdp.eval("document.querySelector('#settings-agent-command-logs').scrollIntoView({ block: 'start' }); true");
    await sleep(300);
    await cdp.screenshot("03-command-logs-time-asc.png");
    await cdp.eval(`document.querySelector('#settings-agent-command-logs button[aria-label="按状态排序"]').click()`);
    const byStatus = await waitCommands(
      cdp,
      (s) => s.headers[4].sort === "ascending" && s.headers[0].sort === "none",
      "状态升序",
    );
    record(
      "表头排序",
      `按时间：倒序首行「${beforeSort.firstRow.slice(0, 32)}…」→ 升序首行「${asc.firstRow.slice(0, 32)}…」（aria-sort=ascending）；改按状态排序后状态列 aria-sort=ascending、时间列回到 none，列头为 ${byStatus.headers.map((h) => `${h.label}:${h.sort}`).join(" ")}`,
    );

    // 关键词搜索：AP-279 → 只剩命中关键词的记录
    await cdp.eval(
      `(() => { const input = document.querySelector('#settings-agent-command-logs input[aria-label="搜索 Agent 指令记录"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'AP-279'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`,
    );
    await sleep(300);
    await cdp.eval(
      `document.querySelector('#settings-agent-command-logs .api-performance-search button[type=submit]').click()`,
    );
    const searched = await waitCommands(
      cdp,
      (s) =>
        s.total >= 1 &&
        s.total < 50 &&
        s.rows === Math.min(10, s.total) &&
        s.allText.length > 0 &&
        s.allText.every((row) => row.includes("AP-279")),
      "搜索 AP-279 过滤结果",
    );
    record("关键词搜索", `搜索「AP-279」→ 「${searched.totalText}」，当前页 ${searched.rows} 行全部命中关键词`);
    await cdp.eval("document.querySelector('#settings-agent-command-logs').scrollIntoView({ block: 'start' }); true");
    await sleep(300);
    await cdp.screenshot("04-command-logs-search.png");

    // 接口层校验：分页参数钳制与翻页不重复（直接用登录令牌调后端）
    const token = await cdp.eval("localStorage.getItem('jl_token')");
    const api = async (path) => {
      const response = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      assert(response.ok, `${path} 返回 ${response.status}`);
      return response.json();
    };
    const clamped = await api("/api/agents/commands/paged?page=-5&pageSize=999&sortBy=agent&sortDir=asc");
    assert(
      clamped.page === 1 && clamped.pageSize === 100,
      `接口钳制异常：${JSON.stringify({ page: clamped.page, pageSize: clamped.pageSize })}`,
    );
    const firstPage = await api("/api/agents/commands/paged?page=1&pageSize=5");
    const secondPage = await api("/api/agents/commands/paged?page=2&pageSize=5");
    assert(firstPage.items.length === 5 && secondPage.items.length === 5, "接口分页条数异常");
    const overlap = firstPage.items.filter((item) => secondPage.items.some((other) => other.id === item.id));
    assert(overlap.length === 0, `接口分页存在重复记录：${overlap.length}`);
    record(
      "接口校验",
      `page=-5&pageSize=999 归一化为 page=1 / pageSize=100；pageSize=5 时第 1、2 页各 5 条且无重复，total=${firstPage.total}`,
    );

    writeFileSync(join(EVIDENCE, "results.json"), JSON.stringify(results, null, 2));
    console.log(`AP-279 E2E 全部通过：${results.length} 项；证据目录 ${EVIDENCE}`);
  } finally {
    cdp?.close();
    chrome.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
