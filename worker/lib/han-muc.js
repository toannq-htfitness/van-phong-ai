"use strict";
// Hạn mức 5 giờ của gói Claude Pro (Sếp chốt 15/12/2026): MỘT bể chung cho Claude Code trên máy văn phòng,
// Claude Duet (khi hết tín dụng tặng) và chat claude.ai. Trước mỗi bước có gọi Claude, văn phòng hỏi: còn đủ
// làm TRỌN bước này không? Không đủ thì giữ phần còn lại, không bắt đầu (bỏ dở giữa chừng là phí phần đã dùng).
//   • Đo được: % đã dùng + giờ reset của cửa sổ 5 giờ, lấy từ lệnh /usage của Claude Code (lệnh nội bộ, không
//     gọi model nên không tốn hạn mức) hoặc tin rate_limit_event trong lượt chạy. Số này là của cả TÀI KHOẢN,
//     nên đã gồm phần Duet và chat dùng.
//   • Không đo được (Claude Code cũ, mất mạng): ước từ sổ hạn mức của máy này. Bản ước KHÔNG thấy phần Duet / chat.
// Việc đăng bài, phiếu base: khi hạn mức còn ít thì để Sếp tự làm (Sếp nhận phần này khi gần hết hạn mức).
const H = 3600e3, D = 24 * H, WIN = 5 * H;

const PRODUCE = new Set(["edit-video", "design-anh", "viet-content", "viet-web", "brief-thang", "kich-ban"]);
const LIGHT = new Set(["dang-bai", "dang-bai-lich", "phieu-base", "phieu-base-xong"]);
const DEFAULTS = {
  probeMinutes: 10,        // đo lại /usage tối đa mỗi 10 phút (và sau mỗi lượt chạy)
  freshMinutes: 30,        // số đo cũ hơn thế thì không dùng nữa
  reservePct: 5,           // luôn chừa lại ~5% (Sếp hỏi Tony, Duet nhắn tin...)
  lightBelowPct: 25,       // còn dưới 25% thì đăng bài / phiếu base để Sếp tự làm
  safety: 1.2,             // việc cần ~X% thì phải còn ≥ 1,2X% mới bắt đầu
  defaultCostPct: { produce: 30, light: 8, other: 12 }, // chưa có lịch sử thì tạm tính thế này
};
const classOf = (room) => (PRODUCE.has(room) ? "produce" : LIGHT.has(room) ? "light" : "other");
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
const clampPct = (x) => Math.max(0, Math.min(100, x));
const toMs = (v) => { if (v == null) return null; if (typeof v === "number") return v < 1e12 ? v * 1000 : v; const n = Date.parse(v); return Number.isFinite(n) ? n : null; };

// usage_report của lệnh /usage (Claude Code mới): hàng "session" = cửa sổ 5 giờ.
function fromUsageReport(rep) {
  const rows = rep && rep.rate_limits && Array.isArray(rep.rate_limits.limits) ? rep.rate_limits.limits : null;
  if (!rows) return null;
  const row = rows.find((r) => r && r.kind === "session") || rows.find((r) => r && r.group === "session");
  if (!row || num(row.percent) === null) return null;
  return { pct: clampPct(row.percent), resetAt: toMs(row.resets_at) };
}
// Dạng chữ của /usage (bản cũ hơn): "Current session ... 37% used ... Resets 8:20pm". Chỉ lấy %; giờ reset ghi dạng chữ thì bỏ.
function fromUsageText(text) {
  const s = String(text || "");
  const m = /(?:current\s+)?session[^%]{0,160}?(\d{1,3}(?:\.\d+)?)\s*%\s*used/i.exec(s) || /5[- ]?hour[^%]{0,160}?(\d{1,3}(?:\.\d+)?)\s*%/i.exec(s);
  return m ? { pct: clampPct(Number(m[1])), resetAt: null } : null;
}
// rate_limit_event trong lượt chạy: utilization (0–1 hoặc 0–100) chỉ có khi vượt ngưỡng; resetsAt (giây).
function fromRateInfo(info) {
  if (!info || typeof info !== "object") return null;
  if (info.rateLimitType && info.rateLimitType !== "five_hour") return null;
  let u = num(info.utilization);
  if (u !== null && u <= 1) u *= 100;
  if (info.status === "rejected") u = 100;
  return { pct: u === null ? null : clampPct(u), resetAt: toMs(info.resetsAt), status: info.status || null };
}

// Tổng token của một lượt: không tính cache đọc (giống sổ hạn mức của Tony).
const tokOf = (r) => { const t = r && r.tokens; if (!t) return null; const v = [t.in, t.out, t.cacheWrite].filter((x) => typeof x === "number"); return v.length ? v.reduce((a, b) => a + b, 0) : null; };

// Chia các lượt của máy này thành cửa sổ 5 giờ: cửa sổ mở ở lượt đầu tiên sau khi cửa sổ trước hết hạn / reset.
function windowsOf(rows) {
  const list = rows.filter((r) => r && num(r.at) !== null).sort((a, b) => a.at - b.at);
  const out = [];
  let w = null;
  for (const r of list) {
    if (!w || r.at >= w.end) { w = { start: r.at, end: r.at + WIN, tok: 0, limited: false }; out.push(w); }
    const t = tokOf(r);
    if (t !== null) w.tok += t;
    if (r.limited || r.result === "het-han-muc") { w.limited = true; const re = toMs(r.resetAt); if (re && re > r.at) w.end = re; }
  }
  return out;
}

function createMeter({ ledger, probe = null, now = Date.now, cfg = {}, log = () => {} } = {}) {
  const o = { ...DEFAULTS, ...(cfg || {}), defaultCostPct: { ...DEFAULTS.defaultCostPct, ...((cfg || {}).defaultCostPct || {}) } };
  let last = null; // { pct, resetAt, at, src }
  let probing = null, lastProbe = 0;
  let cache = { at: 0, rows: [] };
  const rows = () => {
    if (!ledger) return [];
    if (now() - cache.at > 60e3) { try { cache = { at: now(), rows: ledger.read(now() - 8 * D) }; } catch { cache = { at: now(), rows: [] }; } }
    return cache.rows;
  };
  function observe(m, src = "do") {
    if (!m) return;
    if (num(m.pct) !== null) last = { pct: m.pct, resetAt: m.resetAt || (last && last.resetAt) || null, at: now(), src };
    else if (m.resetAt && last) last = { ...last, resetAt: m.resetAt };
  }
  async function refresh(force = false) {
    if (!probe) return measured();
    if (!force && now() - lastProbe < o.probeMinutes * 60e3) return measured();
    if (!probing) probing = (async () => {
      lastProbe = now();
      try { const m = await probe(); if (m) observe(m, "usage"); } catch (e) { log(`[hạn mức] không đo được: ${e.message}`); }
    })().finally(() => { probing = null; });
    await probing;
    return measured();
  }
  // Số đo còn dùng được: chưa quá cũ; đã qua giờ reset thì cửa sổ mới bắt đầu từ 0%.
  function measured() {
    if (!last) return null;
    if (last.resetAt && now() >= last.resetAt) return { pct: 0, resetAt: null, at: last.resetAt, src: last.src, afterReset: true };
    if (now() - last.at > o.freshMinutes * 60e3) return null;
    return last;
  }
  // Ước từ sổ hạn mức: token cửa sổ hiện tại / "sức chứa" học từ các cửa sổ từng chạm hạn mức (trung vị).
  function estimate() {
    const ws = windowsOf(rows());
    const cur = ws.length && now() < ws[ws.length - 1].end ? ws[ws.length - 1] : null;
    const full = ws.filter((w) => w.limited && w.tok > 0).slice(-6).map((w) => w.tok);
    const budget = num(o.budgetTokens) || median(full);
    const used = cur ? cur.tok : 0;
    return { pct: budget ? clampPct((used / budget) * 100) : null, resetAt: cur ? cur.end : null, tokens: used, budget: budget || null };
  }
  function state() {
    const m = measured();
    if (m) return { pct: m.pct, resetAt: m.resetAt, src: "do", at: m.at };
    return { ...estimate(), src: "uoc" };
  }
  // Một bước cần bao nhiêu %: ưu tiên chênh lệch % đo trước / sau các lượt xong của phòng; không có thì đổi từ token.
  function costOf(room) {
    const rs = rows().filter((r) => r.room === room && r.ok && !r.code);
    const deltas = rs.filter((r) => num(r.pct_truoc) !== null && num(r.pct_sau) !== null && r.pct_sau >= r.pct_truoc).slice(-10).map((r) => r.pct_sau - r.pct_truoc);
    if (deltas.length >= 2) return { pct: median(deltas), from: "do" };
    const est = estimate();
    const toks = rs.map(tokOf).filter((x) => x !== null).slice(-10);
    if (est.budget && toks.length >= 2) return { pct: clampPct((median(toks) / est.budget) * 100), from: "token" };
    return { pct: o.defaultCostPct[classOf(room)], from: "mac-dinh" };
  }
  // go: bắt đầu; hold: chưa đủ, giữ tới reset; handoff: đăng bài / phiếu base để Sếp tự làm.
  // rush (Sếp bấm Chạy ngay, chốt 15/12/2026): bỏ khoản dư phòng và phần chừa lại, còn ≥ chi phí ước là chạy,
  // không chuyển Sếp tự làm. Rủi ro: ước thấp hơn thực tế thì bước có thể chạm hạn mức giữa chừng.
  function decide(room, { rush = false } = {}) {
    const cls = classOf(room), s = state();
    if (s.pct === null) return { go: true, cls, state: s, unknown: true };
    const left = 100 - s.pct, cost = costOf(room);
    if (rush) return left >= cost.pct ? { go: true, cls, state: s, left, cost, need: cost.pct, rush: true } : { go: false, hold: true, cls, state: s, left, cost, need: cost.pct, rush: true };
    const need = cost.pct * o.safety + o.reservePct;
    if (cls === "light" && left < o.lightBelowPct) return { go: false, handoff: true, cls, state: s, left, cost, need };
    if (left < need) return { go: false, hold: true, cls, state: s, left, cost, need };
    return { go: true, cls, state: s, left, cost, need };
  }
  return { observe, refresh, measured, estimate, state, costOf, decide, opts: o };
}

module.exports = { createMeter, fromUsageReport, fromUsageText, fromRateInfo, windowsOf, classOf, tokOf, WIN };
