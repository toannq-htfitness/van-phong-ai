"use strict";
// Đếm lưu lượng worker tải từ Supabase (egress) theo chu kỳ tính phí, để không vượt 5,5 GB gói Free lần nữa
// (22/12/2026: vượt 12,76 GB vì bảng việc Telegram kéo toàn bộ việc mỗi phút).
//   - Chỉ đếm phần worker tải về (thân trả về + ~400 byte header ước). App trên điện thoại không đếm ở đây,
//     nên ngưỡng mặc định 3,5 GB chừa ~2 GB cho app.
//   - Chạm ngưỡng: báo Telegram MỘT lần mỗi chu kỳ và bật chế độ tiết kiệm (saving() = true): worker quét thưa hơn.
//     Sang chu kỳ mới (ngayChuKy hằng tháng, giờ VN) thì số đếm về 0, tự về chạy thường.
//   - Trần cứng (dungGb, mặc định 4,8 GB, 25/12/2026): ngưỡng cảnh báo chỉ làm quét thưa hơn, không dừng hẳn, nên thêm
//     mức tối thiểu: chạm trần thì báo Telegram MỘT lần và level() = 2, worker chỉ quét vài phút một lần tới hết chu kỳ.
//   - Lưu sổ .luu-luong.json trong outputRoot (ghi tối đa 1 lần/phút) để bật lại worker không mất số.
const fs = require("fs");

const GB = 1073741824;
const fmt = (n) => (n >= GB ? `${(n / GB).toFixed(2)} GB` : `${(n / 1048576).toFixed(0)} MB`);

// Ngày bắt đầu chu kỳ chứa thời điểm t (chuỗi YYYY-MM-DD, giờ VN), chu kỳ bắt đầu ngày `day` hằng tháng.
function cycleStart(t, day = 1) {
  const [y, m, d] = new Date(t).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" }).split("-").map(Number);
  const dd = Math.min(Math.max(1, day | 0), 28);
  let yy = y, mm = m;
  if (d < dd) { mm -= 1; if (mm < 1) { mm = 12; yy -= 1; } }
  return `${yy}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
}

function createMeter({ file, cycleDay = 1, warnGb = 3.5, stopGb = 4.8, now = () => Date.now(), onWarn = () => {}, onStop = () => {}, saveEveryMs = 60000 } = {}) {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* chưa có sổ */ }
  const fresh = () => ({ chu_ky: cycleStart(now(), cycleDay), bytes: 0, ngay: {}, da_bao: false, da_dung: false });
  if (!st || typeof st.bytes !== "number") st = fresh();
  let lastSave = 0, dirty = false;
  function roll() { const c = cycleStart(now(), cycleDay); if (st.chu_ky !== c) { st = { ...fresh(), chu_ky: c }; dirty = true; } }
  function save(force = false) {
    if (!file || (!force && (!dirty || now() - lastSave < saveEveryMs))) return;
    try { fs.writeFileSync(file, JSON.stringify(st)); lastSave = now(); dirty = false; } catch { /* ổ đầy: thử lần sau */ }
  }
  const limit = () => warnGb * GB;
  const stop = () => Math.max(stopGb, warnGb) * GB;
  function add(n) {
    if (!(n > 0)) return;
    roll();
    st.bytes += n;
    const day = new Date(now()).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
    st.ngay[day] = (st.ngay[day] || 0) + n;
    const days = Object.keys(st.ngay).sort(); for (const k of days.slice(0, Math.max(0, days.length - 40))) delete st.ngay[k];
    dirty = true;
    if (!st.da_bao && st.bytes >= limit()) { st.da_bao = true; save(true); try { onWarn(state()); } catch { /* báo lỗi không chặn */ } }
    if (!st.da_dung && st.bytes >= stop()) { st.da_dung = true; save(true); try { onStop(state()); } catch { /* báo lỗi không chặn */ } }
    save();
  }
  function state() {
    roll();
    const day = new Date(now()).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
    return { chu_ky: st.chu_ky, bytes: st.bytes, homNay: st.ngay[day] || 0, nguong: limit(), tran: stop(), tietKiem: st.bytes >= limit(), toiThieu: st.bytes >= stop(), text: `${fmt(st.bytes)} / ngưỡng ${fmt(limit())}, trần ${fmt(stop())} từ ${st.chu_ky}` };
  }
  const level = () => { roll(); return st.bytes >= stop() ? 2 : st.bytes >= limit() ? 1 : 0; };
  return { add, saving: () => level() > 0, level, state, save: () => save(true) };
}

module.exports = { createMeter, cycleStart, fmt };
