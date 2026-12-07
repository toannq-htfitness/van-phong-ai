"use strict";
// Dữ liệu khách hàng chỉ ở worker. Claude nhận thống kê, không nhận dòng CRM/hội thoại.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const DAY = 86400000, TZ = 7 * 3600000;
const strip = (s) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").trim();
const text = (v) => String(v ?? "").trim();
function vnDate(v) {
  const s = text(v);
  const d = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})(?:\s+(\d\d?):(\d\d)(?::(\d\d))?)?$/.exec(s);
  if (d) {
    const stamp = Date.UTC(+d[3], +d[2] - 1, +d[1], +d[4] || 0, +d[5] || 0, +d[6] || 0) - TZ;
    return new Date(stamp + TZ).getUTCDate() === +d[1] ? stamp : NaN;
  }
  if (!/^\d{4}-\d\d-\d\d(?:[ T]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?$/.test(s)) return NaN;
  return Date.parse(s.length === 10 ? s + "T00:00:00+07:00" : /(?:Z|[+-]\d\d:?\d\d)$/.test(s) ? s : s.replace(" ", "T") + "+07:00");
}
const TAXONOMY = {
  gia_chi_phi: /\b(gia|chi phi|hoc phi|bao nhieu tien|ngan sach|dat qua|re hon)\b/,
  goi_ngan_tap_thu: /\b(1 thang|mot thang|goi ngan|tap thu|trai nghiem|the ngay|tap le)\b/,
  gio_tap: /\b(khung gio|gio tap|sau gio lam|tan lam|cuoi tuan|lich tap|khong co thoi gian)\b/,
  dia_diem: /\b(gan nha|gan cong ty|xa qua|gan hon|cho gui xe|dia chi o dau)\b/,
  tap_tu_chu: /\b(tu tap|khong can pt|khong can hlv|khong upsell|khong ep mua)\b/,
  huong_dan: /\b(can hlv|can pt|kem rieng|1\s*[:\-]\s*1|chinh form|chua biet tap|hlv ho tro)\b/,
  giam_mo_giam_can: /\b(giam mo|giam can|thon gon|giam beo)\b/,
  tang_co_hinh_the: /\b(tang co|len co|tang can|hinh the|voc dang|tang mong)\b/,
  hoc_nghe: /\b(hoc hlv|hoc pt|chuyen nghe|khoa hoc|khai giang|hoc thu|chung chi)\b/,
};
const tag = (s) => Object.entries(TAXONOMY).filter(([, re]) => re.test(strip(s))).map(([k]) => k);
const eStatus = (value) => ({ won: "won", lost: "lost", active: "active" }[strip(value)] || "unknown");
const keyOf = (salt, s) => crypto.createHmac("sha256", salt).update(String(s)).digest("hex");
const normalizeAliases = (map) => Object.fromEntries(Object.entries(map || {}).map(([k, v]) => [strip(k), v]));
function classify(d, settings, salt) {
  const aliases = normalizeAliases(settings.branches), services = normalizeAliases(settings.services), brandsByPage = normalizeAliases(settings.pages);
  const branch = aliases[strip(d.branch)];
  const pageBrand = brandsByPage[strip(d.page)], service = services[strip(d.service)] || "unknown";
  const brand = service === "course" && settings.courseBrand ? settings.courseBrand : pageBrand || (typeof branch === "object" ? branch.brand : null);
  if (!/^[A-Z0-9-]{1,20}$/.test(brand || "") || !d.id) return null;
  const branchKey = typeof branch === "object" && /^[\w-]{1,35}$/.test(branch.key || "") ? branch.key : "unknown";
  const note = [d.note, d.goal].map(text).filter(Boolean).join(" ");
  return { key: keyOf(salt, "deal:" + d.id), brand, branch: branchKey, service: ["member","coach","course","other"].includes(service) ? service : "unknown", status: eStatus(d.status), created: vnDate(d.created), updated: vnDate(d.updated), closed: vnDate(d.closed), hasNote: Boolean(note), themes: tag(note) };
}
// Ưu tiên Page đã map; cơ sở dùng chung không nên đặt brand mặc định nếu chưa xác minh.
function summarize(deals, inbox, brand, now, pancakeThrough = now) {
  const local = new Date(now + TZ), year = local.getUTCFullYear(), month = local.getUTCMonth();
  const from = Date.UTC(year, month, 1) - TZ;
  const prevFrom = Date.UTC(year, month - 1, 1) - TZ;
  const prevTo = Math.min(from, prevFrom + now - from);
  const isIn = (t, a, b) => Number.isFinite(t) && t >= a && t < b;
  const suppress = (n) => n >= 5 ? n : null;
  function crm(a, b) {
    const rows = deals.filter((d) => d.brand === brand);
    const created = rows.filter((d) => isIn(d.created, a, b));
    const closed = rows.filter((d) => /^(won|lost)$/.test(d.status) && isIn(d.closed, a, b));
    const shape = (xs) => {
      const groups = new Map();
      for (const d of xs) {
        const key = [d.branch, d.service, d.status].join("|");
        const pool = groups.get(key) || [];
        pool.push(d); groups.set(key, pool);
      }
      return [...groups.entries()].filter(([, pool]) => pool.length >= 5).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0])).slice(0, 10).map(([key, pool]) => ({
        segment: key, n: pool.length, n_co_ghi_chu: suppress(pool.filter((d) => d.hasNote).length),
        chu_de: Object.keys(TAXONOMY).map((k) => [k, pool.filter((d) => d.themes.includes(k)).length]).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]).slice(0, 5),
      }));
    };
    return { tao_trong_ky: suppress(created.length), dong_trong_ky: suppress(closed.length), tao_theo_nhom_va_trang_thai_hien_tai: shape(created), dong_theo_nhom: shape(closed) };
  }
  function pancake(a, b) {
    if (!Array.isArray(inbox)) return null;
    const subset = inbox.filter((r) => r.brand === brand && isIn(r.at, a, b));
    const out = [];
    for (const page of [...new Set(subset.map((r) => r.page))]) {
      const xs = subset.filter((r) => r.page === page);
      if (xs.length < 5) continue;
      const matched = xs.filter((r) => r.replied === true);
      const times = matched.map((r) => r.minutes).filter((v) => Number.isFinite(v) && v >= 0).sort((u, v) => u - v);
      const m = Math.floor(times.length / 2);
      out.push({ page, n: xs.length, co_phan_hoi: suppress(matched.length), n_co_thoi_gian: suppress(times.length), phut_p50: times.length < 5 ? null : (times[m] + times[Math.floor((times.length - 1) / 2)]) / 2, chu_de: Object.keys(TAXONOMY).map((k) => [k, xs.filter((r) => r.themes.includes(k)).length]).filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]).slice(0, 5) });
    }
    return out.sort((a, b) => b.n - a.n).slice(0, 8);
  }
  return { schema: 1, brand, timezone: "Asia/Ho_Chi_Minh", bat_dau_ky: new Date(from).toISOString(), chot_den: new Date(now).toISOString(), doi_chieu_tu: new Date(prevFrom).toISOString(), doi_chieu_den: new Date(prevTo).toISOString(), bo_qua_nhom_duoi: 5, ghi_chu: "null = chưa đủ mẫu/không có dữ liệu; không coi là 0; số nhóm đếm đa nhãn và không cộng giữa hai nguồn.", crm_ky_nay: crm(from, now), crm_ky_truoc_cung_so_ngay: crm(prevFrom, prevTo), pancake_ky_nay: pancake(from, Math.min(now,pancakeThrough)), pancake_ky_truoc_cung_so_ngay: pancake(prevFrom,Math.max(prevFrom,Math.min(prevTo,prevFrom+pancakeThrough-from))) };
}
// Chỉ nhận export local/đã chuẩn hóa từ kênh được phép, không dùng cookie web hay gửi tin.
function inboxRecords(list, mapping, salt) {
  const eligible = new Map();
  const allowed = normalizeAliases(mapping);
  for (const r of list) {
    const p = allowed[strip(r.page_id)], at = vnDate(r.first_customer_at), updated = vnDate(r.updated_at);
    if (!r.conversation_id || !p || !Number.isFinite(at) || !Number.isFinite(updated) || !/^[A-Z0-9-]{1,20}$/.test(p.brand) || !/^[\w-]{1,35}$/.test(p.key)) continue;
    const key = keyOf(salt, "pancake:" + r.page_id + ":" + r.conversation_id);
    const received = vnDate(r.first_human_reply_at);
    const confirmed = Number.isFinite(received) && received >= at;
    const row = { key, at, updated, brand: p.brand, page: p.key, replied: confirmed, ...(confirmed ? { minutes: (received - at) / 60000 } : {}), themes: tag(r.customer_text) };
    if (!eligible.has(key) || row.updated >= eligible.get(key).updated) eligible.set(key, row);
  }
  return [...eligible.values()];
}
function readBundle(cfg, brand, now = Date.now()) {
  const file = cfg.customerInsights?.bundleFile;
  if (!file) return null;
  const content = fs.readFileSync(path.resolve(file), "utf8");
  const bundle = JSON.parse(content)[brand];
  if (!bundle || bundle.schema !== 1 || bundle.brand !== brand || bundle.mode !== "aggregated-only") return null;
  const t = Date.parse(bundle.chot_den);
  if (!Number.isFinite(t) || t > now + 60000 || now - t > 7 * DAY) return null;
  const n = (v) => Number.isInteger(v) && v >= 5 ? v : null;
  const themes = (a) => (Array.isArray(a) ? a : []).filter((x) => Array.isArray(x) && Object.hasOwn(TAXONOMY, x[0]) && n(x[1]) !== null).slice(0, 5).map(([k,c]) => [k,c]);
  const segments = (a) => (Array.isArray(a) ? a : []).filter((x) => x && /^[\w-]{1,35}\|(?:member|coach|course|other|unknown)\|(?:won|lost|active|unknown)$/.test(x.segment) && n(x.n) !== null).slice(0, 10).map(x=>({segment:x.segment,n:x.n,n_co_ghi_chu:n(x.n_co_ghi_chu),chu_de:themes(x.chu_de)}));
  const crm = (s = {}) => ({tao_trong_ky:n(s?.tao_trong_ky),dong_trong_ky:n(s?.dong_trong_ky),tao_theo_nhom_va_trang_thai_hien_tai:segments(s?.tao_theo_nhom_va_trang_thai_hien_tai),dong_theo_nhom:segments(s?.dong_theo_nhom)});
  const pc = (s) => Array.isArray(s) ? s.filter(x=>x && /^[\w-]{1,35}$/.test(x.page) && n(x.n)!==null).slice(0,8).map(x=>({page:x.page,n:x.n,co_phan_hoi:n(x.co_phan_hoi),n_co_thoi_gian:n(x.n_co_thoi_gian),phut_p50:n(x.n_co_thoi_gian)!==null && Number.isFinite(x.phut_p50) && x.phut_p50>=0 ?x.phut_p50:null,chu_de:themes(x.chu_de)})) : null;
  const iso = (s) => Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null;
  const count = (v)=>Number.isInteger(v)&&v>=0&&v<=10000?v:null;
  const cover=bundle.pancake_coverage;
  const safe = {schema:1,brand,timezone:"Asia/Ho_Chi_Minh",chot_den:new Date(t).toISOString(),bat_dau_ky:iso(bundle.bat_dau_ky),doi_chieu_tu:iso(bundle.doi_chieu_tu),doi_chieu_den:iso(bundle.doi_chieu_den),crm_chot_den:iso(bundle.crm_chot_den),crm_n_dong_lan_doc:n(bundle.crm_n_dong_lan_doc),crm_n_khong_ro_brand_lan_doc:n(bundle.crm_n_khong_ro_brand_lan_doc),pancake_chot_den:iso(bundle.pancake_chot_den),pancake_coverage:cover?{pages_configured:count(cover.pages_configured),pages_fresh:count(cover.pages_fresh),pages_catching_up:count(cover.pages_catching_up),from:iso(cover.from)}:null,crm_ky_nay:bundle.crm_ky_nay ? crm(bundle.crm_ky_nay) : null,crm_ky_truoc_cung_so_ngay:bundle.crm_ky_truoc_cung_so_ngay ? crm(bundle.crm_ky_truoc_cung_so_ngay) : null,pancake_ky_nay:pc(bundle.pancake_ky_nay),pancake_ky_truoc_cung_so_ngay:pc(bundle.pancake_ky_truoc_cung_so_ngay)};
  // Bảo toàn các mẫu số khi giảm kích thước: giảm số nhóm hiển thị, không cắt JSON giữa chừng.
  for (let limit = 10; limit > 0; limit--) {
    if (Buffer.byteLength(JSON.stringify(safe)) <= 11000) return safe;
    for (const x of [safe.crm_ky_nay, safe.crm_ky_truoc_cung_so_ngay]) if(x) for (const k of ["tao_theo_nhom_va_trang_thai_hien_tai","dong_theo_nhom"]) x[k] = x[k].slice(0,limit-1);
    for (const k of ["pancake_ky_nay","pancake_ky_truoc_cung_so_ngay"]) if (safe[k]) safe[k] = safe[k].slice(0,limit-1);
  }
  return safe;
}
module.exports = { vnDate, tag, classify, summarize, inboxRecords, readBundle };
