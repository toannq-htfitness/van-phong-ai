"use strict";
// Đồng bộ tiến trình về ghi chú ô Trạng thái trên Google Sheets; không gọi Claude.
const fs = require("node:fs");
const crypto = require("node:crypto");
const WF = require("../../app/workflow");
const DAY = 86400000;
const endpoint = "https://oauth2.googleapis.com/token";
const api = "https://sheets.googleapis.com/v4/spreadsheets/";
const start = "[Toon's Office]";
const end = "[/Toon's Office]";
const clean = (x) => String(x ?? "").trim();
const header = (x) => clean(x).toLowerCase();
function refOf(x) {
  if (!x || typeof x !== "object") return null;
  const { spreadsheetId, sheet, key } = x;
  if (![spreadsheetId, sheet, key].every((s) => typeof s === "string")) return null;
  if (!/^[\w-]{20,100}$/.test(spreadsheetId) || !clean(sheet) || sheet.length > 100 || !clean(key) || key.length > 120 || /\d+\s*[…–]\s*-?\d+/.test(key)) return null;
  return { spreadsheetId, sheet: clean(sheet), key: clean(key) };
}
function statusFor(t, rooms) {
  const phase = (r) => rooms[r]?.name || r;
  if (t.status === "huy") return "Đã hủy việc";
  const posts = t.outputs?.["dang-bai-lich"]?.posts;
  const proved = Array.isArray(posts) && posts.length && posts.every((p) => p.link && /^https:\/\//.test(p.link));
  if (t.status === "xong") {
    if (t.outputs?._sep_hoan_thien) return `Sếp tự hoàn thiện từ bước ${phase(t.outputs._sep_hoan_thien.buoc)}`;
    if (t.outputs?._ban_giao?.da_dang_at) return `Sếp tự đăng (xác nhận ${WF.stamp(t.outputs._ban_giao.da_dang_at)})${t.outputs._ban_giao.link ? "" : "; chưa có link bài"}`;
    if (proved && posts.every((p) => p.trang_thai === "da-dang")) return "Đã đăng (theo kết quả đăng bài)";
    if (proved && posts.every((p) => ["da-hen", "da-dang"].includes(p.trang_thai))) return "Đã lên lịch; chưa xác nhận tất cả đã đăng";
    return (t.pipeline || []).includes("dang-bai-lich") ? "Đã xong quy trình; chưa xác nhận trạng thái đăng" : "Hoàn thành";
  }
  const pipeline = t.pipeline || [];
  const completed = pipeline.slice(0, t.step).reverse().find((r) => !rooms[r]?.human && r !== "nha-sep");
  const kind = WF.kind(t);
  const route = t.status === "cho-sep" ? (WF.words[kind] || "Chờ duyệt") : t.status === "loi" ? "Cần kiểm tra bước " + phase(t.room) : "Bước tiếp theo: " + phase(t.room);
  return completed ? "Xong " + phase(completed) + " · " + route : null;
}
function noteFor(before, line) {
  const old = String(before ?? "");
  const a = old.indexOf(start), b = old.indexOf(end);
  if ((a < 0) !== (b < 0) || (b >= 0 && (b < a || old.indexOf(start, a + start.length) >= 0 || old.indexOf(end, b + end.length) >= 0))) return null;
  const block = start + "\n" + line + "\n" + end;
  return a < 0 ? old + (old ? "\n\n" : "") + block : old.slice(0, a) + block + old.slice(b + end.length);
}
function cellMap(data, sheet, maxRows) {
  if (!data || data.properties?.title !== sheet || !Number.isInteger(data.properties?.sheetId)) throw new Error("Không xác minh được tab Calendar");
  const rows = data.data?.[0]?.rowData || [];
  const val = (c) => clean(c?.formattedValue);
  const wanted = Math.min(rows.length, maxRows);
  const heads = rows.slice(0, 15).map((r, i) => ({
    i, ids: (r.values || []).map(val).map(header).reduce((a, s, c) => s === "id" ? [...a, c] : a, []),
    st: (r.values || []).map(val).map(header).reduce((a, s, c) => s === "trạng thái" ? [...a, c] : a, []),
  })).filter(({ ids, st }) => ids.length && st.length);
  if (heads.length !== 1 || heads[0].ids.length !== 1 || heads[0].st.length !== 1) throw new Error("Không xác định duy nhất cột ID và Trạng thái");
  const { i, ids: [keyCol], st: [statusCol] } = heads[0];
  const map = new Map();
  for (let j = i + 1; j < wanted; j++) {
    const cells = rows[j].values || [];
    const key = val(cells[keyCol]);
    if (!key) continue;
    map.set(key, map.has(key) ? null : { row: j, col: statusCol, note: cells[statusCol]?.note || "" });
  }
  return { id: data.properties.sheetId, map };
}
function clientFor(readCredentials, fetcher = fetch, clock = Date.now, scope = "https://www.googleapis.com/auth/spreadsheets", wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  let token, until = 0;
  const req = (url, opts, ms = 12000) => fetcher(url, { ...opts, signal: AbortSignal.timeout(ms), redirect: "error" });
  async function auth() {
    if (token && clock() < until) return token;
    const c = readCredentials();
    if (c.type !== "service_account" || !c.client_email || !c.private_key) throw new Error("Cần tệp service account Google hợp lệ");
    const b64 = (x) => Buffer.from(JSON.stringify(x)).toString("base64url");
    const iat = Math.floor(clock() / 1000);
    const data = b64({ alg: "RS256", typ: "JWT" }) + "." + b64({ iss: c.client_email, scope, aud: endpoint, iat, exp: iat + 3600 });
    const assertion = data + "." + crypto.sign("RSA-SHA256", Buffer.from(data), c.private_key).toString("base64url");
    const res = await req(endpoint, { method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
    if (!res.ok) throw new Error("Google từ chối cấp quyền (" + res.status + ")");
    const out = await res.json();
    if (!out.access_token) throw new Error("Google không trả quyền truy cập");
    token = out.access_token;
    until = clock() + Math.max(0, (Number(out.expires_in) || 3600) - 60) * 1000;
    return token;
  }
  // Hạn mức đọc Sheets ~60 yêu cầu/phút: gặp 429/503 thì chờ rồi thử lại (tối đa 3 lần).
  async function sheet(path, body) {
    for (let tries = 0; ; tries++) {
      const res = await req(api + path, {
        method: body ? "POST" : "GET",
        headers: { Authorization: "Bearer " + await auth(), "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }, body ? 12000 : 90000);
      if ((res.status === 429 || res.status === 503) && tries < 3) { await wait(20000 * (tries + 1)); continue; }
      if (!res.ok) throw new Error("Google Sheets HTTP " + res.status);
      return res.json();
    }
  }
  return {
    async values(id, ranges) {
      const params = new URLSearchParams({ valueRenderOption: "FORMATTED_VALUE" });
      for (const range of ranges) params.append("ranges", range);
      const data = await sheet(id + "/values:batchGet?" + params);
      if (!Array.isArray(data.valueRanges) || data.valueRanges.length !== ranges.length) throw new Error("Google Sheets trả thiếu vùng dữ liệu");
      return data.valueRanges.map((r) => r.values || []);
    },
    async tab(ref, maxRows) {
      const range = "'" + ref.sheet.replace(/'/g, "''") + "'!A1:AZ" + maxRows;
      const fields = "sheets(properties(sheetId,title),data(rowData(values(formattedValue,note))))";
      const out = await sheet(ref.spreadsheetId + "?" + new URLSearchParams({ ranges: range, fields }));
      return cellMap(out.sheets?.[0], ref.sheet, maxRows);
    },
    async notes(ref, sheetId, edits) {
      return sheet(ref.spreadsheetId + ":batchUpdate", { requests: edits.map(({ row, col, note }) => ({ updateCells: {
        start: { sheetId, rowIndex: row, columnIndex: col }, rows: [{ values: [{ note }] }], fields: "note",
      } })) });
    },
  };
}
function createCalendarSync({ cfg, store, meta, log = console.log, now = Date.now, client }) {
  const opt = cfg.calendarSync;
  if (!opt?.enabled) return null;
  const changed = new Map(), warned = new Map();
  const warn = (key, msg) => { if (!warned.has(key) || now() - warned.get(key) >= 3600000) { log(msg); warned.set(key, now()); } };
  const maxRows = Math.min(3000, Math.max(50, Number(opt.maxRows) || 300));
  const google = client || clientFor(() => JSON.parse(fs.readFileSync(opt.credentialsFile, "utf8").replace(/^\uFEFF/, "")));
  let busy = false;
  return async function sync() {
    if (busy) return;
    busy = true;
    try {
      const tasks = await store.calendarTasks(new Date(now() - 30 * DAY).toISOString(), Object.keys(opt.links || {}).filter((id) => /^\d{1,12}$/.test(id)));
      const dest = new Map();
      for (const t of tasks) {
        const ref = refOf(opt.links?.[t.id] || t.outputs?._calendar);
        if (!ref || !Array.isArray(opt.workbooks?.[t.brand]) || !opt.workbooks[t.brand].includes(ref.spreadsheetId)) continue;
        const status = statusFor(t, meta.rooms);
        if (!status) continue;
        const key = JSON.stringify([ref.spreadsheetId, ref.sheet, ref.key]);
        const own = dest.get(key) || [];
        own.push({ t, ref, status });
        dest.set(key, own);
      }
      const groups = new Map();
      for (const [key, items] of dest) {
        if (items.length !== 1) { warn(key, "[calendar] Bỏ qua dòng đang gắn với nhiều việc: " + items.map((x) => "#" + x.t.id).join(", ")); continue; }
        const x = items[0];
        x.line = "#" + x.t.id + " · " + x.status;
        x.sig = JSON.stringify([key, x.line]);
        if (changed.get(x.t.id) === x.sig) continue;
        const tabKey = JSON.stringify([x.ref.spreadsheetId, x.ref.sheet]);
        const list = groups.get(tabKey) || [];
        list.push(x); groups.set(tabKey, list);
      }
      for (const [tabKey, list] of groups) {
        const { ref } = list[0];
        try {
          const tab = await google.tab(ref, maxRows);
          const edits = [], confirmed = [];
          for (const x of list) {
            const cell = tab.map.get(x.ref.key);
            if (!cell) { warn(x.t.id, "[calendar] #" + x.t.id + ": ID không có hoặc bị trùng; không ghi"); continue; }
            if (cell.note.includes(start) && !cell.note.includes("\n#" + x.t.id + " · ")) {
              warn(x.t.id, "[calendar] #" + x.t.id + ": dòng đã gắn với việc khác; không ghi"); continue;
            }
            const note = noteFor(cell.note, x.line);
            if (note === null) { warn(x.t.id, "[calendar] #" + x.t.id + ": ghi chú có định dạng xung đột; không ghi"); continue; }
            if (note !== cell.note) edits.push({ ...cell, note });
            confirmed.push(x);
          }
          if (edits.length) await google.notes(ref, tab.id, edits);
          for (const x of confirmed) changed.set(x.t.id, x.sig);
          if (edits.length) log("[calendar] Đã cập nhật " + edits.length + " dòng " + ref.sheet);
        } catch (e) { warn(tabKey, "[calendar] Chưa ghi được " + ref.sheet + ": " + e.message); }
      }
      const ids = new Set(tasks.map((t) => t.id));
      for (const id of changed.keys()) if (!ids.has(id)) changed.delete(id);
    } finally { busy = false; }
  };
}
module.exports = { refOf, noteFor, statusFor, cellMap, clientFor, createCalendarSync };
