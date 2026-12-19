"use strict";
// Kế hoạch Sếp đã duyệt (ke-hoach.json của phòng Lập kế hoạch) → danh sách việc hợp lệ để giao cho các phòng.
// Bỏ / sửa những gì sai (brand lạ, quy trình không có, giờ đăng ngoài giới hạn Facebook) và ghi lại lý do.

const { refOf } = require("./calendar");
const WF = require("../../app/workflow.js");
const MAX_ITEMS = 40;

function planFlows(meta, all = false) {
  return (meta.pipelines || []).filter((p) => (all || p.ke_hoach !== false) && p.buoc.every((r) => meta.rooms[r] && meta.rooms[r].enabled));
}

function parsePlan(raw, { meta, task, now = Date.now(), allFlows = false, suffix = null }) {
  let data;
  try { data = JSON.parse(String(raw).replace(/^﻿/, "")); }
  catch (e) { throw new Error(`ke-hoach.json không đọc được (JSON sai): ${e.message}`); }
  const list = Array.isArray(data) ? data : Array.isArray(data && data.viec) ? data.viec : null;
  if (!list) throw new Error('ke-hoach.json phải là danh sách việc, hoặc { "viec": [...] }');
  if (!list.length) throw new Error("Kế hoạch không có việc nào");

  const flows = planFlows(meta, allFlows);
  const items = [], notes = [];
  list.slice(0, MAX_ITEMS).forEach((x, i) => {
    const n = `Việc ${i + 1}`;
    const title = String((x && (x.title || x.tieu_de)) || "").trim().slice(0, 200);
    if (!title) { notes.push(`${n}: thiếu tên, bỏ qua`); return; }
    const brand = meta.brands[x.brand] ? x.brand : task.brand;
    if (x.brand && brand !== x.brand) notes.push(`${n} "${title}": brand "${x.brand}" không có, dùng ${brand}`);
    const flow = flows.find((f) => f.ma === (x.quy_trinh || x.flow));
    if (!flow) { notes.push(`${n} "${title}": quy trình "${x.quy_trinh || ""}" không có hoặc chưa mở, bỏ qua`); return; }
    const urgency = [1, 2, 3, 4].includes(+x.urgency || +x.muc_khan) ? +x.urgency || +x.muc_khan : 4;

    let lich_dang = null;
    if (flow.buoc.some((r) => r === "dang-bai" || r === "tach-video")) {
      const known = new Set((meta.pages || []).map((p) => p.ten));
      const trang = (Array.isArray(x.trang) ? x.trang : x.trang ? [x.trang] : []).map(String).filter((p) => known.has(p));
      let gio = x.gio_dang || x.gio || null;
      const g = gio ? Date.parse(gio) : NaN;
      if (gio && (isNaN(g) || g < now + 20 * 60000 || g > now + 29 * 864e5)) {
        notes.push(`${n} "${title}": giờ đăng ${gio} ngoài khoảng Facebook cho hẹn (20 phút – 29 ngày tới), để phòng Đăng bài đề xuất lại`);
        gio = null;
      }
      if (trang.length || gio) lich_dang = { trang, gio: gio ? new Date(g).toISOString() : null };
    }
    const due = x.han || x.due_at;
    const due_at = due && !isNaN(Date.parse(due)) ? new Date(due).toISOString() : null;
    // Tên đầy đủ (nếu có, khác tên ngắn) lên dòng đầu brief: phòng dùng làm tiêu đề đầu ra (quy chuẩn tên 19/12/2026).
    const full = String((x && x.ten_day_du) || "").trim().slice(0, 300);
    const head = full && full !== title ? `${WF.FULL_PREFIX} ${full}\n\n` : "";
    const brief = `${head}${String(x.brief || x.yeu_cau || "").trim()}\n\n${suffix || `— Thuộc kế hoạch #${task.id} "${task.title}" (Sếp đã duyệt).`}`.trim();
    const iso = (v) => typeof v === "string" && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : null;
    const rawPrep = x.chuan_bi && typeof x.chuan_bi === "object" ? x.chuan_bi : {};
    const prep = {
      quay_at: iso(rawPrep.quay_at || x.gio_quay),
      source_at: iso(rawPrep.source_at || x.han_source),
      source: String(rawPrep.source || x.thieu_source || "").slice(0, 200),
      source_owner: String(rawPrep.source_owner || x.nguoi_gui_source || "").slice(0, 120),
      han_buoc: Object.fromEntries(Object.entries(rawPrep.han_buoc || {}).filter(([k, v]) => /^\d+$/.test(k) && +k < flow.buoc.length && iso(v)).map(([k, v]) => [k, iso(v)])),
    };
    const havePrep = prep.quay_at || prep.source_at || prep.source || prep.source_owner || Object.keys(prep.han_buoc).length;
    const calendar = refOf(x.calendar);
    if (x.calendar && !calendar) notes.push(`${n}: liên kết Calendar không hợp lệ, không tự ghi bảng tính`);
    const outputs = { ...(havePrep ? { _prep: prep } : {}), ...(calendar ? { _calendar: calendar } : {}) };
    items.push({ title, brand, urgency, pipeline: flow.buoc, brief, due_at, lich_dang, ...(havePrep || calendar ? { outputs } : {}) });
  });
  if (list.length > MAX_ITEMS) notes.push(`Kế hoạch có ${list.length} việc, chỉ tạo ${MAX_ITEMS} việc đầu`);
  if (!items.length) throw new Error(`Không có việc hợp lệ nào trong kế hoạch. ${notes.join("; ")}`);
  return { items, notes };
}

module.exports = { parsePlan, planFlows, MAX_ITEMS };
