"use strict";
// Gọi Claude Code ở chế độ tự chạy (claude -p) cho một phòng. Lời dặn đưa qua stdin.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn, spawnSync } = require("child_process");

// Tìm lệnh claude: config → PATH → bản đi kèm app Claude desktop (mới nhất).
function findClaude(cfgBin) {
  if (cfgBin) return cfgBin;
  const which = spawnSync(process.platform === "win32" ? "where" : "which", ["claude"], { encoding: "utf8", windowsHide: true });
  if (which.status === 0) {
    const lines = which.stdout.split(/\r?\n/).filter(Boolean);
    const exe = lines.find((l) => /\.exe$/i.test(l)) || lines.find((l) => /\.cmd$/i.test(l)) || lines[0];
    if (exe) return /\.cmd$/i.test(exe) ? unwrapCmd(exe) : exe;
  }
  const root = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Claude-Data");
  const found = [];
  try {
    for (const a of fs.readdirSync(root)) {
      const cc = path.join(root, a, "claude-code");
      for (const v of safeList(cc)) for (const h of safeList(path.join(cc, v))) {
        const exe = path.join(cc, v, h, "claude.exe");
        if (fs.existsSync(exe)) found.push({ exe, t: fs.statSync(exe).mtimeMs });
      }
    }
  } catch { /* không có */ }
  found.sort((x, y) => y.t - x.t);
  return found[0] ? found[0].exe : null;
}
// claude.cmd của npm chỉ gọi lại bin\claude.exe; gọi thẳng exe để đường dẫn có dấu cách không bị tách.
function unwrapCmd(cmd) {
  try {
    const m = /"%dp0%\\([^"]+\.exe)"/i.exec(fs.readFileSync(cmd, "utf8"));
    const exe = m && path.join(path.dirname(cmd), m[1]);
    if (exe && fs.existsSync(exe)) return exe;
  } catch { /* giữ nguyên */ }
  return cmd;
}
const safeList = (d) => { try { return fs.readdirSync(d); } catch { return []; } };

// "You've hit your 5-hour limit · resets 8:20pm (Asia/Ho_Chi_Minh)" → thời điểm reset (ms), hoặc null.
function parseLimit(text, now = Date.now()) {
  if (!/hit your .*limit|usage limit|limit reached|rate limit/i.test(text)) return null;
  const m = /resets?\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i.exec(text);
  if (!m) return { resetAt: now + 30 * 60000 };
  let h = +m[1] % 12; const min = +(m[2] || 0);
  if ((m[3] || "").toLowerCase() === "pm") h += 12; else if (!m[3]) h = +m[1];
  const [y, mo, d] = new Date(now).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).split("-").map(Number);
  let at = Date.UTC(y, mo - 1, d, h - 7, min); // giờ Việt Nam = UTC+7
  if (at <= now) at += 864e5;
  return { resetAt: at + 60000 }; // thêm 1 phút cho chắc
}

// PowerShell: máy Windows, skill (vd. vlog-review-edit) chạy lệnh PowerShell song song Bash (07/12/2026 phòng Edit video bị chặn).
const ALLOWED = ["Read", "Write", "Edit", "Glob", "Grep", "Bash", "PowerShell", "Skill", "WebSearch", "WebFetch", "TodoWrite", "Task", "Agent", "ToolSearch"];

function runClaude({ bin, prompt, cwd, timeoutMin = 30, model, extraDirs = [], chrome = false, tools = [], signal }) {
  return new Promise((resolve) => {
    // stream-json: mỗi bước một dòng JSON → biết Claude thật sự mở file nào (chỉ ghi tên file, không ghi nội dung); dòng cuối là kết quả như json.
    const args = ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence",
      "--permission-mode", "acceptEdits", "--allowedTools", [...ALLOWED, ...(chrome ? ["mcp__claude-in-chrome"] : []), ...tools].join(","), "--add-dir", cwd];
    if (chrome) args.push("--chrome");
    for (const d of extraDirs) args.push("--add-dir", d);
    if (model) args.push("--model", model);
    const env = { ...process.env };
    for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT",
      "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
      "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) delete env[k];
    const started = Date.now();
    let child;
    try {
      child = spawn(bin, args, { cwd, env, windowsHide: true, shell: /\.cmd$/i.test(bin) });
    } catch (e) {
      return resolve({ ok: false, error: `Không chạy được Claude: ${e.message}` });
    }
    let out = "", err = "", timedOut = false, cancelled = false;
    const killTree = () => {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
      else child.kill("SIGKILL");
    };
    if (signal) signal.addEventListener("abort", () => { cancelled = true; killTree(); }, { once: true });
    // Đọc từng dòng, chỉ giữ dòng kết quả + tên file đã mở (không giữ cả luồng để đỡ tốn bộ nhớ).
    let buf = "", lastJson = null, resultJson = null, rateInfo = null, subagents = 0; const opened = new Set();
    const onLine = (line) => {
      if (!line.trim()) return;
      let j; try { j = JSON.parse(line); } catch { out = (out + line + "\n").slice(-4000); return; }
      lastJson = j;
      if (j.type === "result") resultJson = j;
      // Tin hạn mức của tài khoản (Claude Code mới): giữ tin cuối của cửa sổ 5 giờ (han-muc.js đọc).
      if (j.type === "rate_limit_event" && j.rate_limit_info && (!j.rate_limit_info.rateLimitType || j.rate_limit_info.rateLimitType === "five_hour")) rateInfo = j.rate_limit_info;
      if (j.type === "assistant" && j.message && Array.isArray(j.message.content)) for (const c of j.message.content) {
        if (c.type === "tool_use" && /^(Read|NotebookRead)$/.test(c.name) && c.input && (c.input.file_path || c.input.path)) opened.add(String(c.input.file_path || c.input.path));
        // Phiên chính mở trợ lý con (Task / Agent): đếm để biết phần chi phí nằm ngoài token phiên chính.
        if (c.type === "tool_use" && /^(Task|Agent)$/.test(c.name) && !j.parent_tool_use_id) subagents++;
      }
    };
    child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    child.stderr.on("data", (d) => { err += d; if (err.length > 20000) err = err.slice(-20000); });
    const timer = setTimeout(() => {
      timedOut = true;
      killTree();
    }, timeoutMin * 60000);
    child.on("error", (e) => { clearTimeout(timer); resolve({ ok: false, error: `Không chạy được Claude: ${e.message}` }); });
    child.on("close", (code) => {
      clearTimeout(timer);
      const secs = Math.round((Date.now() - started) / 1000);
      if (cancelled) return resolve({ ok: false, cancelled: true, error: "Dừng vì Sếp hủy hoặc sửa yêu cầu", secs });
      if (timedOut) return resolve({ ok: false, error: `Quá thời gian ${timeoutMin} phút`, secs });
      let j = null;
      if (buf.trim()) onLine(buf);
      j = resultJson || lastJson;
      if (!j) return resolve({ ok: false, error: `Claude thoát mã ${code}: ${(err || out).trim().slice(-400)}`, secs });
      const text = String(j.result || "");
      // Số token: chỉ ghi khi CLI có trả usage (cả lượt lỗi / chạm hạn mức); không có thì null = "không đo được", không ghi thành 0.
      const u = j.usage;
      const tokens = u ? { in: u.input_tokens ?? null, out: u.output_tokens ?? null, cacheRead: u.cache_read_input_tokens ?? null, cacheWrite: u.cache_creation_input_tokens ?? null } : null;
      const models = modelsFrom(j.modelUsage);
      const meter = { tokens, costUsd: j.total_cost_usd ?? null, model: mainModel(models) || Object.keys(j.modelUsage || {})[0] || model || "", opened: [...opened],
        ...(models ? { models } : {}), subagents, ...(rateInfo ? { rateLimit: rateInfo } : {}) };
      if (j.is_error || /hit your .*limit/i.test(text)) {
        const lim = parseLimit(text);
        if (lim) return resolve({ ok: false, limited: true, resetAt: lim.resetAt, error: `Hết hạn mức Claude: ${text.slice(0, 200)}`, secs, ...meter });
        const login = /not logged in|\/login|invalid api key|authentication/i.test(text);
        return resolve({ ok: false, error: login ? "Claude Code chưa đăng nhập trên máy này (mở terminal, gõ: claude  rồi /login)" : `Claude báo lỗi: ${text.slice(0, 400)}`, needLogin: login, secs, ...meter });
      }
      // Công cụ bị chặn vì chưa nằm trong --allowedTools của phòng (vd. ghi Google Sheets) → báo để sửa cấu hình, không im lặng.
      const denied = [...new Set((j.permission_denials || []).map((d) => d.tool_name).filter(Boolean))];
      resolve({ ok: true, denied, summary: text.trim().slice(0, 1500), text, turns: j.num_turns || 0, secs, ...meter });
    });
    child.stdin.end(prompt, "utf8");
  });
}

// Token + $ của TỪNG mô hình trong lượt (gồm trợ lý con, mô hình phụ). Số "usage" của CLI chỉ là phiên chính,
// còn total_cost_usd gồm cả phần này — sổ 02–16/12: ~40% chi phí phòng Edit video nằm ngoài token phiên chính.
// Trả { "claude-…": { in, out, cacheRead, cacheWrite, costUsd } } hoặc null khi CLI không trả modelUsage.
function modelsFrom(mu) {
  if (!mu || typeof mu !== "object") return null;
  const num = (v) => (typeof v === "number" ? v : null);
  const out = {};
  for (const [name, u] of Object.entries(mu)) {
    if (!u || typeof u !== "object") continue;
    out[name] = { in: num(u.inputTokens), out: num(u.outputTokens), cacheRead: num(u.cacheReadInputTokens),
      cacheWrite: num(u.cacheCreationInputTokens), costUsd: num(u.costUSD) };
  }
  return Object.keys(out).length ? out : null;
}
// Mô hình chính của lượt = mô hình tốn nhiều $ nhất (trước đây lấy mô hình đầu danh sách, có thể là mô hình phụ).
function mainModel(models) {
  if (!models) return "";
  return Object.entries(models).sort((a, b) => (b[1].costUsd || 0) - (a[1].costUsd || 0))[0][0];
}

// Đo hạn mức 5 giờ còn lại: lệnh /usage chạy trong Claude Code, KHÔNG gọi model (0 token, không tốn hạn mức).
// Claude Code mới trả usage_report (hàng "session" = cửa sổ 5 giờ, % đã dùng + giờ reset); bản cũ chỉ có chữ.
// Trả { pct, resetAt } hoặc null khi bản Claude Code này không cho biết (khi đó han-muc.js ước từ sổ).
function probeUsage(bin, timeoutSec = 60) {
  const { fromUsageReport, fromUsageText, fromRateInfo } = require("./han-muc");
  return new Promise((resolve) => {
    const env = { ...process.env };
    for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT",
      "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
      "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) delete env[k];
    let child, buf = "", found = null, text = "";
    try { child = spawn(bin, ["-p", "/usage", "--output-format", "stream-json", "--verbose", "--no-session-persistence"], { env, windowsHide: true, shell: /\.cmd$/i.test(bin), cwd: os.tmpdir() }); }
    catch { return resolve(null); }
    const onLine = (line) => {
      let j; try { j = JSON.parse(line); } catch { return; }
      if (j.type === "assistant" && j.usage_report) found = fromUsageReport(j.usage_report) || found;
      if (j.type === "rate_limit_event") { const r = fromRateInfo(j.rate_limit_info); if (r && r.pct !== null && !found) found = r; }
      if (j.type === "result" && typeof j.result === "string") text = j.result;
    };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* đã thoát */ } }, timeoutSec * 1000);
    child.stdout.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    child.stderr.on("data", () => {});
    child.on("error", () => { clearTimeout(timer); resolve(null); });
    child.on("close", () => { clearTimeout(timer); if (buf.trim()) onLine(buf); resolve(found || fromUsageText(text)); });
    child.stdin.end();
  });
}

// Kiểm tra kết nối Google (claude.ai connectors) mà các phòng dùng: `claude mcp list`, không tốn hạn mức.
// Trả { ok, bad: ["Google Drive: …"], checked: ["Google Drive", …] }; không chạy được lệnh → ok: null (không kết luận).
const GOOGLE = ["Google Drive", "Google Docs", "Google Sheets"];
function parseMcpList(text) {
  const checked = [], bad = [];
  for (const name of GOOGLE) {
    const line = String(text).split(/\r?\n/).find((l) => l.includes(`claude.ai ${name}:`));
    if (!line) { bad.push(`${name}: chưa kết nối trong claude.ai`); continue; }
    checked.push(name);
    if (!/Connected/i.test(line) || /fail|error|auth/i.test(line.replace(/^.*? - /, ""))) bad.push(`${name}: ${line.replace(/^.*? - /, "").replace(/[^\x20-\x7EÀ-ỹ]/g, "").trim()}`);
  }
  return { ok: bad.length === 0, bad, checked };
}
function checkConnectors(bin) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    for (const k of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT",
      "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
      "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"]) delete env[k];
    let out = "", child;
    try { child = spawn(bin, ["mcp", "list"], { env, windowsHide: true, shell: /\.cmd$/i.test(bin), cwd: os.tmpdir() }); }
    catch { return resolve({ ok: null, bad: [], checked: [] }); }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* đã thoát */ } }, 90000);
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    child.on("error", () => { clearTimeout(timer); resolve({ ok: null, bad: [], checked: [] }); });
    child.on("close", () => { clearTimeout(timer); resolve(/claude\.ai /.test(out) || /No MCP servers/i.test(out) ? parseMcpList(out) : { ok: null, bad: [], checked: [] }); });
  });
}

module.exports = { findClaude, runClaude, parseLimit, checkConnectors, parseMcpList, probeUsage, modelsFrom, mainModel };
