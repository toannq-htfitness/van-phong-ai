"use strict";
// Báo cáo hiệu quả content hằng tuần qua Telegram (Sếp chốt 24/12/2026): sáng thứ 6, trước buổi họp MKT,
// cho HFA, HFP, TLG; KHÔNG tạo việc trên bảng Toon's Office.
// Claude chỉ ĐỌC số bài đăng (Meta Business Suite, TikTok Studio qua Chrome) và ghi so-lieu-tuan.json.
// Worker tự tính lượt xem, engagement rate theo công thức KPI, so với mục tiêu trong tư liệu "KPI content tuần"
// của Thư viện (Supabase, chỉ chủ xem). Kho này công khai nên KHÔNG ghi mục tiêu hay số thật ở đây.

const VN = 7 * 3600e3, D = 864e5;
const BRANDS = ["HFA", "HFP", "TLG"];
const NEN_TANG = { facebook: "FB", tiktok: "TikTok", instagram: "IG", youtube: "YouTube" };
// Công thức chấm T11 (khớp số chấm, kênh ht-fitness 18/12/2026): (thích + 2 × bình luận + 4 × chia sẻ) ÷ lượt xem.
// Tư liệu "KPI content tuần" ghi đè được ("cong_thuc_er").
const ER_MAC_DINH = { thich: 1, binh_luan: 2, chia_se: 4, luu: 0 };

const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").trim();
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ymd = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const num = (x) => (typeof x === "number" && isFinite(x) ? x : typeof x === "string" && /^[\d.,\s]+$/.test(x) ? +x.replace(/[.,\s]/g, "") : null);
const so = (n) => (n == null ? "chưa có" : Math.round(n).toLocaleString("de-DE")); // 21.300
const pct = (x, d = 2) => (x == null ? "chưa có" : `${x.toFixed(d).replace(".", ",")}%`);

// Kỳ báo cáo: 7 ngày kết thúc hôm qua (giờ VN). Chạy thứ 6 → thứ 6 tuần trước tới hết thứ 5.
function period(nowMs) {
  const d = new Date(nowMs + VN);
  const today0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - VN;
  const from = today0 - 7 * D, to = today0 - 1;
  return { from, to, tu: ymd(from), den: ymd(to), key: ymd(today0) };
}

// Tư liệu "KPI content tuần": nội dung là một khối JSON (xem docs/BAO-CAO-TUAN.md).
function readKpi(docs) {
  const d = (docs || []).filter((x) => /^kpi content tuan/.test(fold(x.title)))
    .sort((a, b) => (Date.parse(b.updated_at || "") || 0) - (Date.parse(a.updated_at || "") || 0))[0];
  if (!d) return null;
  const m = String(d.content || "").match(/\{[\s\S]*\}/);
  try { return m ? JSON.parse(m[0]) : { _loi: true }; } catch { return { _loi: true }; }
}

// Page thuộc nhóm KPI: tên Page (bỏ dấu) chứa một từ trong "trang" và không chứa từ nào trong "tru".
function khopTrang(ten, nhom) {
  const t = fold(ten);
  if ((nhom.tru || []).some((x) => t.includes(fold(x)))) return false;
  return (nhom.trang || []).some((x) => t.includes(fold(x)));
}
const cungNenTang = (bai, nhom) => !nhom.nen_tang || fold(bai.nen_tang) === fold(nhom.nen_tang);

function heSo(kpi) { return { ...ER_MAC_DINH, ...((kpi && kpi.cong_thuc_er) || {}) }; }
function moTaCongThuc(h) {
  const p = [["thich", "thích"], ["binh_luan", "bình luận"], ["chia_se", "chia sẻ"], ["luu", "lưu"]]
    .filter(([k]) => +h[k] > 0).map(([k, ten]) => (+h[k] === 1 ? ten : `${String(h[k]).replace(".", ",")}×${ten}`));
  return `(${p.join(" + ")}) ÷ lượt xem`;
}

// Cộng dồn một nhóm bài: lượt xem, tương tác có trọng số, ER (%). Thiếu lượt xem → không tính ER cho bài đó.
function tong(bai, h) {
  let xem = 0, tt = 0, n = 0, coXem = 0;
  for (const b of bai) {
    n++;
    const v = num(b.luot_xem);
    if (v == null) continue;
    coXem++; xem += v;
    for (const k of Object.keys(ER_MAC_DINH)) tt += (+h[k] || 0) * (num(b[k]) || 0);
  }
  return { bai: n, luot_xem: coXem ? xem : null, tuong_tac: tt, er: coXem && xem > 0 ? (tt / xem) * 100 : null, thieu_xem: n - coXem };
}
function erBai(b, h) {
  const v = num(b.luot_xem);
  if (!v) return null;
  let tt = 0;
  for (const k of Object.keys(ER_MAC_DINH)) tt += (+h[k] || 0) * (num(b[k]) || 0);
  return (tt / v) * 100;
}

// Mục tiêu lượt xem tháng → nhịp của đúng 7 ngày trong kỳ (chia theo số ngày từng tháng).
function nhipTuan(mucTieuThang, ky) {
  let s = 0;
  for (let ms = ky.from; ms <= ky.to; ms += D) {
    const d = new Date(ms + VN), days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    s += mucTieuThang / days;
  }
  return s;
}

function tinh(data, kpi, ky, truoc = null) {
  const h = heSo(kpi);
  const bai = (Array.isArray(data && data.bai) ? data.bai : []).filter((b) => !/story|tin\b/i.test(String(b.dinh_dang || "")));
  const brands = {};
  for (const br of BRANDS) {
    const cua = bai.filter((b) => String(b.brand || "").toUpperCase() === br);
    const kenh = {};
    for (const nt of [...new Set(cua.map((b) => fold(b.nen_tang) || "facebook"))]) {
      const list = cua.filter((b) => (fold(b.nen_tang) || "facebook") === nt);
      const t = tong(list, h);
      const cu = truoc && truoc.brands && truoc.brands[br] && truoc.brands[br].kenh[nt];
      t.doi = cu && cu.luot_xem && t.luot_xem != null ? ((t.luot_xem - cu.luot_xem) / cu.luot_xem) * 100 : null;
      kenh[nt] = t;
    }
    // Nổi bật: nhiều lượt xem nhất. Kém: ER thấp nhất trong các bài đủ lượt xem (≥ 100), khác bài nổi bật.
    const coSo = cua.map((b) => ({ ...b, _xem: num(b.luot_xem), _er: erBai(b, h) })).filter((b) => b._xem != null);
    const noiBat = [...coSo].sort((a, b) => b._xem - a._xem)[0] || null;
    const kem = coSo.length >= 3 ? [...coSo].filter((b) => b !== noiBat && b._xem >= 100 && b._er != null).sort((a, b) => a._er - b._er)[0] || null : null;
    brands[br] = { kenh, noi_bat: noiBat, kem };
  }
  const er = ((kpi && kpi.er) || []).map((g) => {
    const t = tong(bai.filter((b) => cungNenTang(b, g) && khopTrang(b.trang, g)), h);
    const mt = num(g.muc_tieu);
    return { ten: g.ten, muc_tieu: mt, ...t, dat: mt && t.er != null ? (t.er / mt) * 100 : null };
  });
  const xem = ((kpi && kpi.luot_xem) || []).map((g) => {
    const t = tong(bai.filter((b) => cungNenTang(b, g) && khopTrang(b.trang, g)), h);
    const mt = num(g.muc_tieu_thang), nhip = mt ? nhipTuan(mt, ky) : null;
    return { ten: g.ten, nhip, luot_xem: t.luot_xem, dat: nhip && t.luot_xem != null ? (t.luot_xem / nhip) * 100 : null };
  });
  const khong = [...(Array.isArray(data && data.khong_doc_duoc) ? data.khong_doc_duoc : [])].map(String);
  return { ky: { tu: ky.tu, den: ky.den }, doc_luc: (data && data.doc_luc) || null, cong_thuc: moTaCongThuc(h), brands, er, xem, khong_doc_duoc: khong, so_bai: bai.length };
}

const dau = (dat) => (dat == null ? "▫️" : dat >= 100 ? "✅" : dat >= 90 ? "🟡" : "⚠️");
const ngan = (s, n = 42) => { const t = String(s || "").replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t || "(không tên)"; };
const linkBai = (b) => (b.link && /^https:\/\//.test(b.link) ? `<a href="${esc(b.link)}">${esc(ngan(b.ten))}</a>` : esc(ngan(b.ten)));

// Tin Telegram: ngắn, theo nhóm (KPI trước, rồi từng brand, cuối cùng phần chưa đọc được).
function tinNhan(res) {
  const L = [`📊 <b>Hiệu quả content tuần ${dm(res.ky.tu)}–${dm(res.ky.den)}</b>`];
  const doc = res.doc_luc && !isNaN(Date.parse(res.doc_luc)) ? new Date(Date.parse(res.doc_luc) + VN).toISOString().slice(11, 16) : null;
  L.push(`<i>Số đọc từ Business Suite, TikTok Studio${doc ? ` lúc ${doc}` : ""}. ER = ${esc(res.cong_thuc)}.</i>`);
  if (res.er.length) {
    L.push("", "<b>KPI engagement</b>");
    for (const g of res.er) L.push(`${dau(g.dat)} ${esc(g.ten)}: ${pct(g.er)} / ≥${pct(g.muc_tieu)}`);
  }
  if (res.xem.length) {
    L.push("", "<b>KPI lượt xem (nhịp 7 ngày)</b>");
    for (const g of res.xem) L.push(`${dau(g.dat)} ${esc(g.ten)}: ${so(g.luot_xem)} / ${so(g.nhip)}${g.dat != null ? ` (${Math.round(g.dat)}%)` : ""}`);
  }
  if (!res.er.length && !res.xem.length) L.push("", "<i>Chưa có tư liệu “KPI content tuần” trong Thư viện nên chưa so với mục tiêu.</i>");
  for (const br of BRANDS) {
    const b = res.brands[br];
    const kenh = Object.entries(b.kenh);
    L.push("", `<b>${br}</b>`);
    if (!kenh.length) { L.push("• Không có bài đăng đọc được trong tuần."); continue; }
    for (const [nt, t] of kenh) {
      const doi = t.doi == null ? "" : ` (${t.doi >= 0 ? "▲" : "▼"}${Math.abs(Math.round(t.doi))}%)`;
      const xem = t.luot_xem == null ? "chưa có lượt xem" : `${so(t.luot_xem)} xem${doi}${t.thieu_xem ? ` (${t.thieu_xem} bài thiếu số)` : ""}`;
      L.push(`• ${NEN_TANG[nt] || esc(nt)}: ${t.bai} bài · ${xem} · ER ${pct(t.er)}`);
    }
    if (b.noi_bat) L.push(`• Nổi bật: ${linkBai(b.noi_bat)} (${so(b.noi_bat._xem)} xem · ER ${pct(b.noi_bat._er)})`);
    if (b.kem) L.push(`• Kém: ${linkBai(b.kem)} (${so(b.kem._xem)} xem · ER ${pct(b.kem._er)})`);
  }
  if (res.khong_doc_duoc.length) {
    L.push("", "<b>Chưa đọc được</b>");
    for (const x of res.khong_doc_duoc.slice(0, 6)) L.push(`• ${esc(ngan(x, 90))}`);
  }
  return L.join("\n").slice(0, 3990);
}

// Lời dặn cho Claude: chỉ đọc số, ghi so-lieu-tuan.json. Không nhận xét, không tính ER (worker tính).
function loiDan({ ky, dir, kpi, danhBa = "", baiVanPhong = 0 }) {
  const nhom = [...((kpi && kpi.er) || []), ...((kpi && kpi.luot_xem) || [])]
    .map((g) => `- ${g.ten}: ${g.nen_tang || "mọi nền tảng"} · Page có tên chứa: ${(g.trang || []).join(", ")}${(g.tru || []).length ? ` (trừ: ${g.tru.join(", ")})` : ""}`);
  return `Bạn là phòng Báo cáo của Toon's Office, đang chạy TỰ ĐỘNG (không ai để hỏi). Việc: ĐỌC số liệu bài đăng tuần ${dm(ky.tu)}–${dm(ky.den)}/${ky.den.slice(0, 4)} (giờ Việt Nam, tính theo giờ đăng) của HFA, HFP, TLG để văn phòng gửi Sếp báo cáo hiệu quả content qua Telegram.

## Đọc ở đâu
- Meta Business Suite (Nội dung → Bài viết & thước phim, hoặc Thông tin chi tiết → Nội dung) cho từng Page Facebook của cụm HFA, HFP, TLG. TikTok Studio (Phân tích → Nội dung) cho kênh TikTok của các brand này nếu có.
- Danh sách Page: theo tư liệu Danh bạ bên dưới. Đọc TRƯỚC các Page trong nhóm KPI, sau đó Page cơ sở còn lại nếu còn thời gian.
${nhom.length ? `- Nhóm KPI (Page bắt buộc đọc):\n${nhom.join("\n")}` : "- Thư viện chưa có tư liệu “KPI content tuần”: đọc Page chính của HFA, HFP, TLG và TikTok @thelegendgym."}
${baiVanPhong ? `- bai-van-phong.json trong thư mục làm việc: ${baiVanPhong} bài văn phòng đã lên lịch / đăng trong kỳ (có link) — đối chiếu để không sót bài.` : ""}
${danhBa ? `\n## Danh bạ Page (Thư viện)\n${danhBa}\n` : ""}
## Lấy gì (chỉ số hiển thị trên nền tảng, không ước tính)
- MỌI bài đăng (bài viết, ảnh, album, thước phim / video) có giờ đăng trong kỳ, mỗi Page / kênh. BỎ story.
- Mỗi bài: lượt xem (Facebook: "Lượt xem" — tổng, gồm cả quảng cáo nếu Business Suite gộp; TikTok: lượt xem video), lượt thích / cảm xúc, bình luận, chia sẻ, lưu (nếu có). Không thấy số nào → ghi null, không đoán.
- Cùng một video đăng nhiều Page: mỗi Page một dòng.

## Ghi file so-lieu-tuan.json (UTF-8) trong thư mục làm việc ${dir}
{ "doc_luc": "ISO 8601 lúc đọc xong",
  "trang": [ { "ten": "tên Page / kênh đúng như trên nền tảng", "brand": "HFA|HFP|TLG", "nen_tang": "facebook|tiktok", "doc_duoc": true, "so_bai": số } ],
  "bai": [ { "brand": "HFA|HFP|TLG", "trang": "tên Page / kênh", "nen_tang": "facebook|tiktok", "ten": "dòng đầu caption, tối đa 80 ký tự", "link": "https://…", "dang_luc": "ISO 8601", "dinh_dang": "anh|album|video|reel|bai-viet", "luot_xem": số|null, "thich": số|null, "binh_luan": số|null, "chia_se": số|null, "luu": số|null } ],
  "khong_doc_duoc": [ "Page / kênh: lý do ngắn (chưa đăng nhập, không có quyền, hết giờ…)" ] }
- Brand của Page theo Danh bạ (Page HFP x The Legend Gym tính HFP; HFA cơ sở Phú Nhuận tính HFA).
- Không viết nhận xét, không tính engagement: văn phòng tự tính. Ghi thêm ket-qua.md một dòng: đã đọc bao nhiêu Page, bao nhiêu bài, Page nào chưa đọc được.
${chromeRules()}

## Quy tắc bắt buộc
1. Chỉ tạo và sửa file trong ${dir}.
2. Trên web chỉ ĐỌC: không thích, bình luận, nhắn tin, đăng, chia sẻ, không bấm quảng bá hay sửa quảng cáo, không điền form. Không cài phần mềm.
3. Page nào không vào được thì ghi vào khong_doc_duoc và đọc tiếp Page khác; không dừng cả việc.`;
}
function chromeRules() {
  return `- Dùng Claude in Chrome (trình duyệt thật của Sếp, đã đăng nhập sẵn). Mở TAB MỚI, không đụng tab Sếp đang dùng; xong đóng tab mình mở.
- Chưa đăng nhập, cần mã xác minh, CAPTCHA, hộp thoại lạ → bỏ qua Page đó, ghi vào khong_doc_duoc. Không nhập mật khẩu hay mã.`;
}

// Bản ngắn để phòng Lập kế hoạch / Kế hoạch tháng đọc lại (du-lieu-van-phong.json).
function tomTat(res) {
  const L = [`Kỳ ${res.ky.tu} → ${res.ky.den}. ER = ${res.cong_thuc}.`];
  for (const g of res.er) L.push(`KPI ${g.ten}: ER ${pct(g.er)} / mục tiêu ${pct(g.muc_tieu)}`);
  for (const g of res.xem) L.push(`KPI ${g.ten}: ${so(g.luot_xem)} xem / nhịp tuần ${so(g.nhip)}`);
  for (const br of BRANDS) {
    const b = res.brands[br];
    for (const [nt, t] of Object.entries(b.kenh)) L.push(`${br} ${NEN_TANG[nt] || nt}: ${t.bai} bài, ${so(t.luot_xem)} xem, ER ${pct(t.er)}`);
    if (b.noi_bat) L.push(`${br} nổi bật: ${ngan(b.noi_bat.ten, 80)} (${so(b.noi_bat._xem)} xem, ER ${pct(b.noi_bat._er)}) ${b.noi_bat.link || ""}`.trim());
    if (b.kem) L.push(`${br} kém: ${ngan(b.kem.ten, 80)} (${so(b.kem._xem)} xem, ER ${pct(b.kem._er)}) ${b.kem.link || ""}`.trim());
  }
  if (res.khong_doc_duoc.length) L.push(`Chưa đọc được: ${res.khong_doc_duoc.join("; ")}`);
  return L.join("\n");
}

module.exports = { fold, period, readKpi, tinh, tinNhan, loiDan, tomTat, khopTrang, nhipTuan, BRANDS, ER_MAC_DINH };
