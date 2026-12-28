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
const CHROME = [process.env.E2E_CHROME, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"].filter(Boolean).find(existsSync);
if (!CHROME) throw new Error("未找到 Chrome，请设置 E2E_CHROME");
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const results = [];
const assert = (ok, message) => { if (!ok) throw new Error(message); };
const record = (name, detail) => { results.push({ name, detail }); console.log(`[PASS] ${name}: ${detail}`); };
async function getJson(url) { const response = await fetch(url); assert(response.ok, `${url} 返回 ${response.status}`); return response.json(); }

class Cdp {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map();
    ws.addEventListener("message", (event) => { const message = JSON.parse(event.data); if (message.id && this.pending.has(message.id)) { this.pending.get(message.id)(message); this.pending.delete(message.id); } });
  }
  static async connect(port) {
    const page = (await getJson(`http://127.0.0.1:${port}/json`)).find((item) => item.type === "page");
    assert(page, "未找到 Chrome page target");
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ready, reject) => { ws.addEventListener("open", ready, { once: true }); ws.addEventListener("error", reject, { once: true }); });
    const cdp = new Cdp(ws); await cdp.send("Page.enable"); await cdp.send("Runtime.enable"); return cdp;
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((ready, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} 超时`)); }, 20000);
      this.pending.set(id, (message) => { clearTimeout(timer); message.error ? reject(new Error(`${method}: ${JSON.stringify(message.error)}`)) : ready(message); });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const response = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (response.result?.exceptionDetails) throw new Error(`页面异常：${JSON.stringify(response.result.exceptionDetails)}`);
    return response.result?.result?.value;
  }
  async waitFor(expression, label, timeout = 20000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) { try { if (await this.eval(expression)) return; } catch {} await sleep(200); }
    throw new Error(`等待超时：${label}`);
  }
  async navigate(url) { await this.send("Page.navigate", { url }); await sleep(700); }
  async screenshot(name) {
    mkdirSync(EVIDENCE, { recursive: true });
    const shot = await this.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const path = join(EVIDENCE, name); writeFileSync(path, Buffer.from(shot.result.data, "base64")); return path;
  }
  close() { this.ws.close(); }
}

// 读取「Agent 指令记录」区块的当前状态：总条数、分页文案、行数、首行、列头排序状态。
const readCommands = `(() => {
  const section = document.querySelector('#settings-agent-command-logs');
  if (!section) return null;
  const table = section.querySelector('table[aria-label="Agent 指令列表"]');
  if (!table) return null;
  const rows = Array.from(table.querySelectorAll('tbody tr'));
  const pagination = section.querySelector('.api-performance-pagination');
  const headers = Array.from(table.querySelectorAll('thead th')).map((th) => ({
    label: (th.querySelector('button')?.textContent || th.textContent || '').replace(/[↕↑↓]/g, '').trim(),
    sort: th.getAttribute('aria-sort'),
    sortable: !!th.querySelector('button.th-sort')
  }));
  return {
    totalText: section.querySelector('.api-performance-table-heading .muted')?.textContent.trim() || '',
    pageText: pagination?.querySelector('span')?.textContent.trim() || '',
    rows: rows.length,
    firstRow: rows[0]?.textContent.replace(/\\s+/g, ' ').trim() || '',
    lastRow: rows[rows.length - 1]?.textContent.replace(/\\s+/g, ' ').trim() || '',
    allText: rows.map((tr) => tr.textContent.replace(/\\s+/g, ' ').trim()),
    headers,
    hasSearch: !!section.querySelector('input[aria-label="搜索 Agent 指令记录"]'),
    hasRefresh: !!section.querySelector('.api-performance-toolbar button:not([type=submit])'),
    pageSize: section.querySelector('select[aria-label="每页 Agent 指令记录数"]')?.value || '',
    prevDisabled: section.querySelector('.api-performance-pagination button') ? Array.from(section.querySelectorAll('.api-performance-pagination button')).map((b) => b.disabled) : []
  };
})()`;

async function main() {
  mkdirSync(EVIDENCE, { recursive: true });
  const port = 9900 + Math.floor(Math.random() * 100);
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--window-size=1440,900", `--remote-debugging-port=${port}`, `--user-data-dir=${join(tmpdir(), `ap279-${Date.now()}`)}`, "about:blank"], { stdio: "ignore" });
  let cdp;
  try {
    for (let i = 0; i < 50; i += 1) { try { await getJson(`http://127.0.0.1:${port}/json/version`); break; } catch { await sleep(200); } }
    cdp = await Cdp.connect(port);
    const login = await fetch(`${SSO}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASSWORD, clientId: "agentpilot", redirectUri: `${BASE}/api/auth/sso/callback`, state: "e2e-ap279", next: "/" }) }).then((response) => response.json());
    assert(login.redirectUrl, "SSO 登录未返回 redirectUrl");
    const ticket = new URL(login.redirectUrl).searchParams.get("ticket");
    await cdp.navigate(`${BASE}/api/auth/sso/callback?ticket=${encodeURIComponent(ticket)}&state=e2e-ap279&next=/`);
    await cdp.waitFor("!!localStorage.getItem('jl_token')", "SSO 登录态");
    record("SSO 登录", `${EMAIL} 建立真实登录态`);

    await cdp.navigate(`${BASE}/settings?tab=agentManage`);
    await cdp.waitFor("!!document.querySelector('#settings-agent-command-logs table[aria-label=\"Agent 指令列表\"] tbody tr')", "Agent 指令记录表格");
    await sleep(400);
    const initial = await cdp.eval(readCommands);
    assert(initial.hasSearch && initial.hasRefresh, "缺少搜索框或刷新按钮");
    const total = Number((initial.totalText.match(/共\s*(\d+)\s*条/) || [])[1] || 0);
    assert(total > 0, `指令记录总条数异常：${initial.totalText}`);
    assert(initial.rows === Math.min(20, total) && initial.pageSize === "20", `默认分页异常：rows=${initial.rows} total=${total} pageSize=${initial.pageSize}`);
    assert(initial.pageText === `第 1 / ${Math.max(1, Math.ceil(total / 20))} 页`, `默认分页文案异常：${initial.pageText}`);
    const sortableLabels = initial.headers.filter((item) => item.sortable).map((item) => item.label);
    assert(sortableLabels.join(",") === "时间,Agent,指令类型,状态", `可排序列不符合预期：${sortableLabels.join(",")}`);
    assert(initial.headers[0].sort === "descending", `默认应按时间倒序：${JSON.stringify(initial.headers[0])}`);
    record("默认列表", `共 ${total} 条，默认每页 20 条、第 1 页显示 ${initial.rows} 行，分页文案「${initial.pageText}」，可排序列为 ${sortableLabels.join(" / ")}，默认按时间倒序`);
    await cdp.eval("document.querySelector('#settings-agent-command-logs').scrollIntoView({ block: 'start' }); true");
    await sleep(300);
    await cdp.screenshot("01-command-logs-default.png");

    // 每页条数切换为 10 → 出现第 2 页；翻到第 2 页后行数 = total - 10（若 total>10）
    await cdp.eval(`(() => { const select = document.querySelector('#settings-agent-command-logs select[aria-label="每页 Agent 指令记录数"]'); const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; setter.call(select, '10'); select.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await cdp.waitFor("document.querySelector('#settings-agent-command-logs .api-performance-pagination span')?.textContent.includes('/ ' + Math.ceil(" + total + " / 10) + ' 页')", "每页 10 条分页");
    const paged = await cdp.eval(readCommands);
    const totalPages10 = Math.ceil(total / 10);
    assert(paged.pageSize === "10" && paged.pageText === `第 1 / ${totalPages10} 页`, `切换每页 10 条异常：${JSON.stringify(paged)}`);
    assert(paged.rows === Math.min(10, total), `每页 10 条行数异常：${paged.rows}`);
    if (totalPages10 > 1) {
      await cdp.eval(`Array.from(document.querySelectorAll('#settings-agent-command-logs .api-performance-pagination button')).find((b) => b.textContent.trim() === '下一页').click()`);
      await cdp.waitFor("document.querySelector('#settings-agent-command-logs .api-performance-pagination span')?.textContent.trim() === '第 2 / " + totalPages10 + " 页'", "翻到第 2 页");
      const page2 = await cdp.eval(readCommands);
      assert(page2.rows === total - 10, `第 2 页行数异常：${page2.rows}（total=${total}）`);
      record("分页", `每页切到 10 条 → 「${paged.pageText}」${paged.rows} 行；点「下一页」→ 「${page2.pageText}」${page2.rows} 行，与总数 ${total} 一致`);
      await cdp.eval("document.querySelector('#settings-agent-command-logs').scrollIntoView({ block: 'start' }); true");
      await sleep(300);
      await cdp.screenshot("02-command-logs-page2.png");
      await cdp.eval(`Array.from(document.querySelectorAll('#settings-agent-command-logs .api-performance-pagination button')).find((b) => b.textContent.trim() === '上一页').click()`);
      await cdp.waitFor("document.querySelector('#settings-agent-command-logs .api-performance-pagination span')?.textContent.trim().startsWith('第 1 /')", "回到第 1 页");
    }

    // 表头排序：点「时间」从倒序切为升序 → 记录顺序翻转；再点回倒序
    const before = await cdp.eval(readCommands);
    await cdp.eval(`document.querySelector('#settings-agent-command-logs button[aria-label="按时间排序"]').click()`);
    await cdp.waitFor("document.querySelector('#settings-agent-command-logs thead th[aria-sort]')?.getAttribute('aria-sort') === 'ascending'", "时间升序");
    await sleep(500);
    const asc = await cdp.eval(readCommands);
    assert(asc.headers[0].sort === "ascending" && asc.firstRow !== before.firstRow, `时间升序未生效：${JSON.stringify({ before: before.firstRow, after: asc.firstRow })}`);
    await cdp.eval("document.querySelector('#settings-agent-command-logs').scrollIntoView({ block: 'start' }); true");
    await sleep(300);
    await cdp.screenshot("03-command-logs-time-asc.png");
    await cdp.eval(`document.querySelector('#settings-agent-command-logs button[aria-label="按状态排序"]').click()`);
    await cdp.waitFor("document.querySelector('#settings-agent-command-logs thead th:nth-child(5)')?.getAttribute('aria-sort') === 'ascending'", "状态升序");
    await sleep(500);
    const byStatus = await cdp.eval(readCommands);
    assert(byStatus.headers[4].sort === "ascending" && byStatus.headers[0].sort === "none", `切换排序列未生效：${JSON.stringify(byStatus.headers)}`);
    record("表头排序", `按时间排序：倒序首行「${before.firstRow.slice(0, 40)}…」→ 升序首行「${asc.firstRow.slice(0, 40)}…」，aria-sort=ascending；改按状态排序后状态列 aria-sort=ascending、时间列回到 none`);

    // 关键词搜索：AP-279 → 只剩包含该关键词的指令记录
    await cdp.eval(`(() => { const input = document.querySelector('#settings-agent-command-logs input[aria-label="搜索 Agent 指令记录"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; setter.call(input, 'AP-279'); input.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await sleep(300);
    await cdp.eval(`document.querySelector('#settings-agent-command-logs .api-performance-search button[type=submit]').click()`);
    await cdp.waitFor("(() => { const s = document.querySelector('#settings-agent-command-logs .api-performance-table-heading .muted')?.textContent || ''; const m = s.match(/共\\s*(\\d+)\\s*条/); const t = document.querySelectorAll('#settings-agent-command-logs tbody tr').length; return m && Number(m[1]) >= 1 && Number(m[1]) <= " + total + " && Number(m[1]) !== " + total + " && t === Number(m[1]); })()", "搜索 AP-279 过滤结果");
    const searched = await cdp.eval(readCommands);
    assert(searched.allText.length > 0 && searched.allText.every((row) => row.includes("AP-279")), `搜索结果未全部命中 AP-279：${JSON.stringify(searched.allText)}`);
    record("关键词搜索", `搜索「AP-279」→ 「${searched.totalText}」，${searched.rows} 行全部命中关键词`);
    await cdp.eval("document.querySelector('#settings-agent-command-logs').scrollIntoView({ block: 'start' }); true");
    await sleep(300);
    await cdp.screenshot("04-command-logs-search.png");

    // 接口层校验：分页参数钳制与排序白名单（直接用登录令牌调后端）
    const token = await cdp.eval("localStorage.getItem('jl_token')");
    const api = async (path) => {
      const response = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${token}` } });
      assert(response.ok, `${path} 返回 ${response.status}`);
      return response.json();
    };
    const clamped = await api("/api/agents/commands/paged?page=-5&pageSize=999&sortBy=agent&sortDir=asc");
    assert(clamped.page === 1 && clamped.pageSize === 100 && clamped.total === total, `接口钳制异常：${JSON.stringify({ page: clamped.page, pageSize: clamped.pageSize, total: clamped.total })}`);
    const firstPage = await api("/api/agents/commands/paged?page=1&pageSize=5");
    const secondPage = await api("/api/agents/commands/paged?page=2&pageSize=5");
    assert(firstPage.items.length === 5 && secondPage.items.length === 5, "接口分页条数异常");
    const overlap = firstPage.items.filter((item) => secondPage.items.some((other) => other.id === item.id));
    assert(overlap.length === 0, `接口分页存在重复记录：${overlap.length}`);
    record("接口校验", `page=-5&pageSize=999 归一化为 page=1 / pageSize=100（total=${clamped.total}）；pageSize=5 时第 1、2 页各 5 条且无重复`);

    writeFileSync(join(EVIDENCE, "results.json"), JSON.stringify(results, null, 2));
    console.log(`AP-279 E2E 全部通过：${results.length} 项；证据目录 ${EVIDENCE}`);
  } finally {
    cdp?.close(); chrome.kill();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
