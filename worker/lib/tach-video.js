"use strict";
const WF = require("../../app/workflow.js");
// Edit video xong và Sếp duyệt → mỗi video thành MỘT việc riêng đi tiếp tới đăng bài + phiếu Base (08/12/2026).
//   Video đã có caption (mục "## Caption" của phòng Edit) → Đăng bài · lập phiếu → Sếp duyệt phiếu → Lên lịch → Phiếu base.
//   Chưa có caption → Viết content (viết caption) → Sếp duyệt → rồi như trên.
const path = require("path");

const VID = /\.(mp4|mov)$/i;
const PREVIEW = /_preview\.(mp4|mov)$/i;
const TAIL_CAPTION = ["dang-bai", "nha-sep", "dang-bai-lich", "phieu-base-xong"];
const TAIL_NO_CAPTION = ["viet-content", "nha-sep", ...TAIL_CAPTION];

const squash = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");
// "HFP_RomanianDeadlift_20261207" → "romaniandeadlift" (bỏ mã brand đầu và ngày cuối).
const topicOf = (base) => squash(base.replace(/^[A-Z]{2,6}_/, "").replace(/_?\d{6,8}$/, ""));

// Tách văn bản thành các mục "## " (giữ phần trước mục đầu tiên là "head").
function sections(text) {
  const out = []; let cur = { title: "", body: [] };
  for (const line of String(text || "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (/^##\s(?!#)/.test(line)) { out.push(cur); cur = { title: line.replace(/^##\s+/, "").trim(), body: [] }; }
    else cur.body.push(line);
  }
  out.push(cur);
  return out.map((s) => ({ title: s.title, body: s.body.join("\n").trim() }));
}
function subsections(body) {
  const parts = String(body || "").split(/^(?=###\s)/m);
  return { intro: /^###\s/.test(parts[0] || "") ? "" : (parts.shift() || "").trim(), subs: parts.map((p) => p.trim()).filter(Boolean) };
}

// Danh sách video thành phẩm (không tính preview), xếp theo thứ tự xuất hiện trong ket-qua.md (thứ tự Sếp đọc), rồi theo tên.
function videosOf(output) {
  const files = (output && output.files) || [];
  const text = (output && output.text) || "";
  const vids = files.filter((f) => VID.test(f.name) && !PREVIEW.test(f.name));
  const pos = (f) => { const i = text.indexOf(f.name.replace(VID, "")); return i < 0 ? Infinity : i; };
  return vids.sort((a, b) => pos(a) - pos(b) || a.name.localeCompare(b.name)).map((f) => {
    const base = f.name.replace(VID, "");
    // Cùng bộ: <base>.mp4, <base>.srt, <base>_cover.jpg, <base>_preview.mp4 (không lấy <base>2.mp4 của video khác).
    return { base, video: f, files: files.filter((x) => x.name.startsWith(base) && /^[._]/.test(x.name.slice(base.length)) && (x.name === f.name || !VID.test(x.name) || PREVIEW.test(x.name))) };
  });
}

// Caption của một video trong mục "## Caption": mục con "###" khớp tên bài; không khớp tên thì theo thứ tự khi số mục con = số video.
function captionFor(text, base, index, count) {
  const cap = sections(text).find((s) => /^caption/i.test(s.title));
  if (!cap || !cap.body) return null;
  const { intro, subs } = subsections(cap.body);
  const t = topicOf(base);
  let hit = subs.find((s) => { const head = squash(s.split(/\r?\n/)[0]); return t && (head.includes(t) || squash(s).includes(squash(base))); });
  if (!hit && subs.length === count) hit = subs[index];
  if (!hit && !subs.length && count === 1) hit = cap.body;
  if (!hit || hit.replace(/^###[^\n]*\n?/, "").trim().length < 20) return null;
  return { intro, text: hit };
}

// ket-qua của phòng Edit cho riêng một video: Tóm tắt chỉ dòng của video đó, Caption chỉ caption của video đó, các mục khác giữ (ghi chú dựng, giả định, cảnh báo).
function textFor(text, v, index, count) {
  const cap = captionFor(text, v.base, index, count);
  const out = [];
  for (const s of sections(text)) {
    if (!s.title) { out.push(s.body.replace(/^#\s.*$/m, (h) => `${h} · video ${index + 1}/${count}: ${v.video.name}`)); continue; }
    if (/^t[oó]m t[aắ]t/i.test(s.title)) {
      const lines = s.body.split(/\r?\n/);
      const mine = lines.filter((l) => !/^\s*[-*]\s/.test(l) || l.includes(v.base));
      out.push(`## ${s.title}\n${mine.join("\n").trim()}`); continue;
    }
    if (/^caption/i.test(s.title)) { if (cap) out.push(`## ${s.title}\n${[cap.intro, cap.text].filter(Boolean).join("\n\n")}`); continue; }
    out.push(`## ${s.title}\n${s.body}`);
  }
  return { text: out.join("\n\n").trim() + "\n", hasCaption: !!cap };
}

// Các việc con cần tạo. stepAt = vị trí bước tach-video trong quy trình việc mẹ.
function plan(t, stepAt, editRoom = "edit-video") {
  const o = t.outputs && t.outputs[editRoom];
  if (!o) throw new Error("Không có kết quả phòng Edit video để tách");
  const vids = videosOf(o);
  if (!vids.length) throw new Error("Phòng Edit video chưa có file video thành phẩm (.mp4) để tách");
  const prefix = (t.pipeline || []).slice(0, stepAt);
  const DAY = 864e5, gio = t.lich_dang && Date.parse(t.lich_dang.gio);
  const keep = Object.fromEntries(Object.entries(t.outputs || {}).filter(([k]) => !k.startsWith("_") || ["_prep", "_sources", "_kpi"].includes(k)));
  return vids.map((v, i) => {
    const { text, hasCaption } = textFor(o.text, v, i, vids.length);
    const tail = hasCaption ? TAIL_CAPTION : TAIL_NO_CAPTION;
    const name = v.video.name, srt = v.files.find((f) => /\.srt$/i.test(f.name));
    const topic = v.base.replace(/^[A-Z]{2,6}_/, "").replace(/_?\d{6,8}$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
    const brief = [
      `${WF.FULL_PREFIX} ${topic} (${i + 1}/${vids.length}) · ${WF.fullTitle(t)}`,
      `Video ${i + 1}/${vids.length} của việc #${t.id} (${t.title}): ${name} — Sếp đã duyệt video.`,
      `File: ${v.video.local}${srt ? `\nPhụ đề: ${srt.local}` : ""}`,
      hasCaption ? "Caption đã có trong kết quả phòng Edit video (Sếp duyệt cùng video): dùng nguyên văn khi lập phiếu đăng."
        : "Chưa có caption: phòng Viết content viết CAPTION đăng kèm video này (không phải bài dài) — bám đúng lời thoại / chữ trên hình (đọc file .srt), hook caption khớp hook video, footer theo Thư viện / sổ tay.",
      "Sau khi đăng: tạo / cập nhật phiếu Base cho riêng video này.",
      t.brief ? `\nYêu cầu gốc của Sếp:\n${t.brief}` : "",
    ].filter(Boolean).join("\n");
    const lich = t.lich_dang ? { ...t.lich_dang, ...(Number.isFinite(gio) ? { gio: new Date(gio + i * DAY).toISOString() } : {}) } : null;
    return {
      key: `tach-video:${t.id}:${v.base}`,
      hasCaption,
      row: {
        // Tên ngắn (quy chuẩn 19/12/2026): "Video: <chủ đề> (1/4)"; tên đầy đủ "<chủ đề> (1/4) · <việc gốc>" ở dòng đầu brief.
        title: WF.shortName(`Video: ${topic} (${i + 1}/${vids.length})`, t.brand).title,
        brand: t.brand, urgency: t.urgency, brief, due_at: t.due_at || null, lich_dang: lich,
        pipeline: [...prefix, ...tail], step: prefix.length, status: "cho",
        outputs: { ...keep, [editRoom]: { ...o, text, files: v.files, summary: `${name}${hasCaption ? " · có caption" : " · chưa có caption"}` }, _parent: t.id },
      },
    };
  });
}

module.exports = { plan, videosOf, captionFor, textFor, topicOf, TAIL_CAPTION, TAIL_NO_CAPTION };
