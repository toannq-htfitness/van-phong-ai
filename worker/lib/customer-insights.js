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
// Lý do mất deal (từ "Ghi chú lost"): chỉ cụm từ rõ nghĩa; không có nhãn sức khỏe.
const LOST = {
  gia_ngan_sach: /\b(gia cao|qua dat|dat qua|gia dat|vuot ngan sach|khong du tien|khong du ngan sach|chi phi cao)\b/,
  khong_lien_lac_duoc: /\b(khong nghe may|thue bao|khong lien lac duoc|khong phan hoi|khong tra loi|sai so|chan so|khong bat may)\b/,
  xa_dia_diem: /\b(xa qua|qua xa|o xa|chuyen nha|khong tien duong|o tinh|khong gan)\b/,
  ban_thoi_gian: /\b(ban qua|khong co thoi gian|lich lam|cong tac|khong sap xep)\b/,
  chon_noi_khac: /\b(phong khac|cho khac|ben khac|noi khac|tap gan nha|da co phong|doi thu)\b/,
  chi_tham_khao: /\b(tham khao|hoi cho biet|chua co nhu cau|chua can|de sau|hoi gia thoi)\b/,
  lead_rac_trung: /\b(trung deal|trung lead|da co deal|spam|lead ao|nham so|test)\b/,
};
const tagLost = (s) => Object.entries(LOST).filter(([, re]) => re.test(strip(s))).map(([k]) => k);
const SERVICES = ["member", "coach", "course", "renew", "other"];
// Nhãn danh mục (Nguồn, Giai đoạn, Độ tuổi…): giữ giá trị ngắn của danh mục; giá trị giống dữ liệu cá nhân → "khac".
const label = (v) => { const s = text(v).replace(/\s+/g, " "); if (!s) return ""; return s.length <= 40 && !/\d{5,}|https?:|www\.|@/i.test(s) ? s : "khac"; };
const tag = (s) => Object.entries(TAXONOMY).filter(([, re]) => re.test(strip(s))).map(([k]) => k);
const eStatus = (value) => ({ won: "won", lost: "lost", active: "active" }[strip(value)] || "unknown");
const keyOf = (salt, s) => crypto.createHmac("sha256", salt).update(String(s)).digest("hex");
const normalizeAliases = (map) => Object.fromEntries(Object.entries(map || {}).map(([k, v]) => [strip(k), v]));
function classify(d, settings, salt) {
  const aliases = normalizeAliases(settings.branches), services = normalizeAliases(settings.services), brandsByPage = normalizeAliases(settings.pages);
  const branch = aliases[strip(d.branch)], pipelines = normalizeAliases(settings.pipelines);
  // Pipeline Base (Tư vấn Thẻ tập / Huấn luyện viên / Khoá học, Tái ký…) chắc hơn ô "Dịch vụ quan tâm" do người nhập.
  const pageBrand = brandsByPage[strip(d.page)], service = pipelines[strip(d.pipeline)] || services[strip(d.service)] || "unknown";
  const brand = service === "course" && settings.courseBrand ? settings.courseBrand : pageBrand || (typeof branch === "object" ? branch.brand : null);
  if (!/^[A-Z0-9-]{1,20}$/.test(brand || "") || !d.id) return null;
  const branchKey = typeof branch === "object" && /^[\w-]{1,35}$/.test(branch.key || "") ? branch.key : "unknown";
  const note = [d.note, d.goal].map(text).filter(Boolean).join(" ");
  return { key: keyOf(salt, "deal:" + d.id), brand, branch: branchKey, service: SERVICES.includes(service) ? service : "unknown", status: eStatus(d.status), created: vnDate(d.created), updated: vnDate(d.updated), closed: vnDate(d.closed), hasNote: Boolean(note), themes: tag(note),
    stage: label(d.stage), source: label(d.source), lostId: /^\d{1,10}$/.test(text(d.lostId)) ? text(d.lostId) : "", lostThemes: tagLost(d.lostNote),
    age: label(d.age), gender: label(d.gender), interest: label(d.interest), audience: label(d.audience), budget: label(d.budget), exp: label(d.exp) };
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
    // Phân bố một trường danh mục: chỉ nhóm ≥ 5, tối đa 8 nhóm. Bản ghi cũ (trước khi có trường) không tính.
    const dist = (xs, f) => { const m = new Map(); for (const d of xs) for (const v of [].concat(f(d) || [])) if (v) m.set(v, (m.get(v) || 0) + 1); return [...m].filter(([, n]) => n >= 5).sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 8); };
    const lost = closed.filter((d) => d.status === "lost");
    // Chất lượng lead: mỗi nguồn / cơ sở → số deal tạo, tới hẹn (Meeting/FC trở đi hoặc won), won, rơi sớm (lost khi còn
    // Chờ/Đã liên hệ), không liên lạc được, lead rác. Mẫu số = deal TẠO trong kỳ; trạng thái là trạng thái hiện tại.
    const EARLY = /^(cho lien he|da lien he)$/, REACHED = /(meeting|fc|coc|thanh toan|bao gia|qualify|xu ly tu choi|follow)/;
    const quality = (keyFn, name) => { const m = new Map(); for (const d of created) { const k = keyFn(d); if (!k) continue; const pool = m.get(k) || []; pool.push(d); m.set(k, pool); }
      return [...m].filter(([, xs]) => xs.length >= 5).sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0])).slice(0, 8).map(([k, xs]) => ({ [name]: k, n: xs.length,
        // Nhóm đã ≥ 5 deal: số bên trong để chính xác (kể cả 0–4) — cần cho kiểm soát chất lượng lead; chỉ đếm, không thuộc tính cá nhân.
        toi_hen: xs.filter((d) => d.status === "won" || REACHED.test(strip(d.stage))).length, won: xs.filter((d) => d.status === "won").length,
        lost_som: xs.filter((d) => d.status === "lost" && EARLY.test(strip(d.stage))).length, dang_mo: xs.filter((d) => d.status === "active").length,
        khong_lien_lac: xs.filter((d) => (d.lostThemes || []).includes("khong_lien_lac_duoc")).length, lead_rac: xs.filter((d) => (d.lostThemes || []).includes("lead_rac_trung")).length })); };
    const funnel = SERVICES.concat("unknown").map((s) => { const xs = created.filter((d) => d.service === s); return { dich_vu: s, n: suppress(xs.length), won: suppress(xs.filter((d) => d.status === "won").length), lost: suppress(xs.filter((d) => d.status === "lost").length), active: suppress(xs.filter((d) => d.status === "active").length), lost_dung_o_giai_doan: dist(xs.filter((d) => d.status === "lost"), (d) => d.stage), dang_o_giai_doan: dist(xs.filter((d) => d.status === "active"), (d) => d.stage) }; }).filter((x) => x.n !== null);
    return { tao_trong_ky: suppress(created.length), dong_trong_ky: suppress(closed.length), tao_theo_nhom_va_trang_thai_hien_tai: shape(created), dong_theo_nhom: shape(closed),
      pheu_theo_dich_vu: funnel,
      chat_luong_lead: { theo_nguon: quality((d) => d.source, "nguon"), theo_co_so: quality((d) => d.branch !== "unknown" ? d.branch : "", "co_so") },
      chan_dung_deal_tao: { nguon: dist(created, (d) => d.source), do_tuoi: dist(created, (d) => d.age), gioi_tinh: dist(created, (d) => d.gender), muc_do_quan_tam: dist(created, (d) => d.interest), doi_tuong: dist(created, (d) => d.audience), ngan_sach: dist(created, (d) => d.budget), kinh_nghiem_tap: dist(created, (d) => d.exp), nhu_cau: dist(created, (d) => d.themes) },
      ly_do_lost_trong_ky: { n_lost: suppress(lost.length), theo_ma_base: dist(lost, (d) => d.lostId), theo_ghi_chu: dist(lost, (d) => d.lostThemes), nguon_cua_deal_lost: dist(lost, (d) => d.source) } };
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
  const segments = (a) => (Array.isArray(a) ? a : []).filter((x) => x && /^[\w-]{1,35}\|(?:member|coach|course|renew|other|unknown)\|(?:won|lost|active|unknown)$/.test(x.segment) && n(x.n) !== null).slice(0, 10).map(x=>({segment:x.segment,n:x.n,n_co_ghi_chu:n(x.n_co_ghi_chu),chu_de:themes(x.chu_de)}));
  const dist = (a) => (Array.isArray(a) ? a : []).filter((x) => Array.isArray(x) && typeof x[0] === "string" && x[0] === label(x[0]) && x[0] !== "" && n(x[1]) !== null).slice(0, 8).map(([k, c]) => [k, c]);
  const obj = (o, keys) => Object.fromEntries(keys.map((k) => [k, dist(o?.[k])]));
  const funnel = (a) => (Array.isArray(a) ? a : []).filter((x) => x && SERVICES.concat("unknown").includes(x.dich_vu) && n(x.n) !== null).map((x) => ({ dich_vu: x.dich_vu, n: x.n, won: n(x.won), lost: n(x.lost), active: n(x.active), lost_dung_o_giai_doan: dist(x.lost_dung_o_giai_doan), dang_o_giai_doan: dist(x.dang_o_giai_doan) }));
  const qual = (a, name, re) => (Array.isArray(a) ? a : []).filter((x) => x && typeof x[name] === "string" && re.test(x[name]) && n(x.n) !== null).slice(0, 8).map((x) => { const c = (v) => count(v) !== null && v <= x.n ? v : null; return { [name]: x[name], n: x.n, toi_hen: c(x.toi_hen), won: c(x.won), lost_som: c(x.lost_som), dang_mo: c(x.dang_mo), khong_lien_lac: c(x.khong_lien_lac), lead_rac: c(x.lead_rac) }; });
  const crm = (s = {}) => ({tao_trong_ky:n(s?.tao_trong_ky),dong_trong_ky:n(s?.dong_trong_ky),tao_theo_nhom_va_trang_thai_hien_tai:segments(s?.tao_theo_nhom_va_trang_thai_hien_tai),dong_theo_nhom:segments(s?.dong_theo_nhom),
    pheu_theo_dich_vu:funnel(s?.pheu_theo_dich_vu), chat_luong_lead:{ theo_nguon:qual(s?.chat_luong_lead?.theo_nguon,"nguon",{ test:(v)=>v!==""&&v===label(v) }), theo_co_so:qual(s?.chat_luong_lead?.theo_co_so,"co_so",/^[\w-]{1,35}$/) }, chan_dung_deal_tao:obj(s?.chan_dung_deal_tao,["nguon","do_tuoi","gioi_tinh","muc_do_quan_tam","doi_tuong","ngan_sach","kinh_nghiem_tap","nhu_cau"]),
    ly_do_lost_trong_ky:{ n_lost:n(s?.ly_do_lost_trong_ky?.n_lost), ...obj(s?.ly_do_lost_trong_ky,["theo_ma_base","theo_ghi_chu","nguon_cua_deal_lost"]) }});
  const pc = (s) => Array.isArray(s) ? s.filter(x=>x && /^[\w-]{1,35}$/.test(x.page) && n(x.n)!==null).slice(0,8).map(x=>({page:x.page,n:x.n,co_phan_hoi:n(x.co_phan_hoi),n_co_thoi_gian:n(x.n_co_thoi_gian),phut_p50:n(x.n_co_thoi_gian)!==null && Number.isFinite(x.phut_p50) && x.phut_p50>=0 ?x.phut_p50:null,chu_de:themes(x.chu_de)})) : null;
  const iso = (s) => Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null;
  const count = (v)=>Number.isInteger(v)&&v>=0&&v<=10000?v:null;
  const cover=bundle.pancake_coverage;
  const safe = {schema:1,brand,timezone:"Asia/Ho_Chi_Minh",chot_den:new Date(t).toISOString(),bat_dau_ky:iso(bundle.bat_dau_ky),doi_chieu_tu:iso(bundle.doi_chieu_tu),doi_chieu_den:iso(bundle.doi_chieu_den),crm_chot_den:iso(bundle.crm_chot_den),crm_n_dong_lan_doc:n(bundle.crm_n_dong_lan_doc),crm_n_khong_ro_brand_lan_doc:n(bundle.crm_n_khong_ro_brand_lan_doc),pancake_chot_den:iso(bundle.pancake_chot_den),pancake_coverage:cover?{pages_configured:count(cover.pages_configured),pages_fresh:count(cover.pages_fresh),pages_catching_up:count(cover.pages_catching_up),from:iso(cover.from)}:null,crm_ky_nay:bundle.crm_ky_nay ? crm(bundle.crm_ky_nay) : null,crm_ky_truoc_cung_so_ngay:bundle.crm_ky_truoc_cung_so_ngay ? crm(bundle.crm_ky_truoc_cung_so_ngay) : null,pancake_ky_nay:pc(bundle.pancake_ky_nay),pancake_ky_truoc_cung_so_ngay:pc(bundle.pancake_ky_truoc_cung_so_ngay)};
  // Bảo toàn các mẫu số khi giảm kích thước: giảm số nhóm hiển thị, không cắt JSON giữa chừng.
  for (let limit = 10; limit > 0; limit--) {
    if (Buffer.byteLength(JSON.stringify(safe)) <= 14000) return safe;
    for (const x of [safe.crm_ky_nay, safe.crm_ky_truoc_cung_so_ngay]) if (x) for (const o of [x.chan_dung_deal_tao, x.ly_do_lost_trong_ky, x.chat_luong_lead, ...x.pheu_theo_dich_vu]) for (const [k, v] of Object.entries(o)) if (Array.isArray(v)) o[k] = v.slice(0, Math.max(3, limit - 3));
    for (const x of [safe.crm_ky_nay, safe.crm_ky_truoc_cung_so_ngay]) if(x) for (const k of ["tao_theo_nhom_va_trang_thai_hien_tai","dong_theo_nhom"]) x[k] = x[k].slice(0,limit-1);
    for (const k of ["pancake_ky_nay","pancake_ky_truoc_cung_so_ngay"]) if (safe[k]) safe[k] = safe[k].slice(0,limit-1);
  }
  return safe;
}
// Gói số → vài dòng chữ gọn (Tony + lệnh /insight). Không có số = chưa đủ mẫu, không phải 0.
const SVC = { member: "thẻ tập", coach: "HLV", course: "khóa học", renew: "tái ký", other: "khác", unknown: "chưa rõ" };
const LOST_TXT = { gia_ngan_sach: "giá/ngân sách", khong_lien_lac_duoc: "không liên lạc được", xa_dia_diem: "xa/địa điểm", ban_thoi_gian: "bận/thời gian", chon_noi_khac: "chọn nơi khác", chi_tham_khao: "chỉ tham khảo", lead_rac_trung: "lead rác/trùng" };
const THEME_TXT = { gia_chi_phi: "giá", goi_ngan_tap_thu: "gói ngắn/tập thử", gio_tap: "giờ tập", dia_diem: "địa điểm", tap_tu_chu: "tự tập", huong_dan: "cần HLV hướng dẫn", giam_mo_giam_can: "giảm mỡ", tang_co_hinh_the: "tăng cơ/hình thể", hoc_nghe: "học nghề HLV" };
function insightText(b) {
  if (!b) return "";
  const d = (s) => s ? new Date(Date.parse(s) + TZ).toISOString().slice(0, 10).split("-").reverse().join("/") : "?";
  const v = (x) => x === null || x === undefined ? "<5" : x;
  const ls = (a, map = {}) => (a || []).map(([k, c]) => `${map[k] || k} ${c}`).join(", ");
  const L = [`${b.brand} · kỳ ${d(b.bat_dau_ky)}→${d(b.chot_den)} (so cùng số ngày kỳ trước). CRM chốt ${d(b.crm_chot_den)}; Pancake chốt ${b.pancake_chot_den ? d(b.pancake_chot_den) : "chưa có"}.`];
  const c = b.crm_ky_nay, p = b.crm_ky_truoc_cung_so_ngay;
  if (c) {
    L.push(`- Deal tạo ${v(c.tao_trong_ky)} (kỳ trước ${v(p?.tao_trong_ky)}); đóng ${v(c.dong_trong_ky)} (kỳ trước ${v(p?.dong_trong_ky)}).`);
    for (const f of c.pheu_theo_dich_vu || []) L.push(`- Phễu ${SVC[f.dich_vu] || f.dich_vu}: ${f.n} deal tạo → won ${v(f.won)}, lost ${v(f.lost)}, đang mở ${v(f.active)}${f.lost_dung_o_giai_doan.length ? `; lost dừng ở: ${ls(f.lost_dung_o_giai_doan)}` : ""}${f.dang_o_giai_doan.length ? `; đang mở ở: ${ls(f.dang_o_giai_doan)}` : ""}.`);
    const pct = (a, b) => a === null || a === undefined || !b ? "<5" : `${a} (${Math.round(100 * a / b)}%)`;
    const q = (x, k) => `${x[k]}: ${x.n} deal → tới hẹn ${pct(x.toi_hen, x.n)}, won ${pct(x.won, x.n)}, rơi sớm ${pct(x.lost_som, x.n)}, không liên lạc ${pct(x.khong_lien_lac, x.n)}, lead rác ${pct(x.lead_rac, x.n)}`;
    const ql = c.chat_luong_lead || {};
    if (ql.theo_nguon?.length) L.push(`- Chất lượng lead theo nguồn: ${ql.theo_nguon.map((x) => q(x, "nguon")).join(" | ")}.`);
    if (ql.theo_co_so?.length) L.push(`- Chất lượng lead theo cơ sở: ${ql.theo_co_so.map((x) => q(x, "co_so")).join(" | ")}.`);
    const cd = c.chan_dung_deal_tao || {};
    const parts = [["Nguồn", cd.nguon], ["Tuổi", cd.do_tuoi], ["Giới", cd.gioi_tinh], ["Mức quan tâm", cd.muc_do_quan_tam], ["Đối tượng", cd.doi_tuong], ["Ngân sách", cd.ngan_sach], ["Kinh nghiệm tập", cd.kinh_nghiem_tap]].filter(([, a]) => a && a.length);
    if (parts.length) L.push(`- Chân dung deal tạo: ${parts.map(([k, a]) => `${k}: ${ls(a)}`).join(" | ")}.`);
    if (cd.nhu_cau?.length) L.push(`- Nhu cầu (từ khóa ghi chú MKT/mục tiêu): ${ls(cd.nhu_cau, THEME_TXT)}.`);
    const lo = c.ly_do_lost_trong_ky || {};
    if (lo.n_lost !== null && lo.n_lost !== undefined) L.push(`- Lost đóng trong kỳ ${lo.n_lost}: ghi chú lost → ${ls(lo.theo_ghi_chu, LOST_TXT) || "chưa đủ mẫu"}; mã lý do Base → ${ls(lo.theo_ma_base) || "chưa đủ mẫu"}; nguồn → ${ls(lo.nguon_cua_deal_lost) || "chưa đủ mẫu"}.`);
  } else L.push("- CRM: chưa có số (chưa cấu hình hoặc quá hạn).");
  const pc = b.pancake_ky_nay;
  if (pc?.length) for (const x of pc) L.push(`- Inbox ${x.page}: ${x.n} hội thoại, ${v(x.co_phan_hoi)} có nhân viên trả lời, phản hồi trung vị ${x.phut_p50 === null ? "chưa đủ mẫu" : Math.round(x.phut_p50) + " phút"}${x.chu_de.length ? `; hỏi về: ${ls(x.chu_de, THEME_TXT)}` : ""}.`);
  else L.push("- Pancake: chưa có số.");
  const cov = b.pancake_coverage;
  if (cov && cov.pages_fresh !== null && cov.pages_configured !== null && cov.pages_fresh < cov.pages_configured) L.push(`- Lưu ý: mới đồng bộ ${cov.pages_fresh}/${cov.pages_configured} Page → số inbox là mẫu một phần.`);
  return L.join("\n");
}
module.exports = { insightText, vnDate, tag, tagLost, label, classify, summarize, inboxRecords, readBundle };
