"use strict";
// Dựng PHIẾU ĐĂNG bằng code khi đã đủ dữ liệu rõ ràng — không tốn một lượt Claude.
// Đủ = caption đã được Sếp duyệt (phòng Viết content hoặc mục "## Caption" của phòng Edit video), đúng MỘT Page trong
// Danh bạ, giờ đăng Sếp chọn hợp lệ, file có thật trên máy. Thiếu / mơ hồ bất kỳ điểm nào → trả null để phòng Đăng bài
// (Claude) lập phiếu như cũ. Không đoán Page, file hay nội dung.
const fs = require("fs");
const path = require("path");
const WF = require("../../app/workflow.js");

const VIDEO = /\.(mp4|mov)$/i, IMAGE = /\.(png|jpe?g|webp)$/i;

function sections(text) {
  const out = {};
  for (const part of String(text || "").split(/\n(?=## )/)) {
    const m = /^## (.+)\n?([\s\S]*)$/.exec(part.trim());
    if (m) out[m[1].trim().toLowerCase()] = m[2].trim();
  }
  return out;
}
const find = (sec, ...names) => { for (const [k, v] of Object.entries(sec)) if (names.some((n) => k.startsWith(n))) return v; return null; };

// Caption đã duyệt, nguyên văn. Edit video có nhiều caption (nhiều video) → null (để Claude tách đúng từng bài).
function approvedCaption(outputs) {
  const ev = outputs["edit-video"];
  if (ev && ev.text) {
    const cap = find(sections(ev.text), "caption");
    if (cap) return /^### /m.test(cap) ? null : { text: cap, from: "Edit video (caption đã duyệt cùng video)" };
  }
  const vc = outputs["viet-content"];
  if (vc && vc.text) {
    const sec = sections(vc.text), body = find(sec, "bài viết");
    if (!body) return null;
    const tags = find(sec, "hashtag");
    return { text: tags && !body.includes(tags) ? `${body}\n\n${tags}` : body, from: "Viết content (bài đã duyệt)" };
  }
  return null;
}

function mediaFiles(outputs) {
  const files = [];
  for (const r of ["edit-video", "design-anh"]) for (const f of ((outputs[r] || {}).files || [])) {
    const p = f.local || "";
    if (!p || /preview/i.test(path.basename(p)) || !(VIDEO.test(p) || IMAGE.test(p))) continue;
    if (r === "edit-video" && IMAGE.test(p) && !/_cover\./i.test(p)) continue;
    files.push(p);
  }
  return files;
}

function buildTicket(task, meta, now = Date.now()) {
  const outputs = task.outputs || {};
  const l = task.lich_dang || {};
  const pages = (meta.pages || []).map((p) => p.ten);
  if (!Array.isArray(l.trang) || l.trang.length !== 1 || !pages.includes(l.trang[0])) return null; // nhiều Page cần caption riêng từng Page → Claude
  const page = l.trang[0];
  if (/^Web ·/i.test(page)) return null; // bài web theo checklist riêng
  const at = Date.parse(l.gio || "");
  if (isNaN(at) || at < now + 20 * 60000 || at > now + 29 * 864e5) return null;
  const cap = approvedCaption(outputs);
  if (!cap || cap.text.length < 20) return null;
  const files = mediaFiles(outputs);
  if (files.some((f) => !fs.existsSync(f))) return null;
  const videos = files.filter((f) => VIDEO.test(f) && !/_cover\./i.test(f)), images = files.filter((f) => IMAGE.test(f));
  if (videos.length > 1) return null; // nhiều video = nhiều bài → Claude lập đúng từng phiếu
  const tiktok = /^TikTok/i.test(page);
  if (tiktok && !videos.length) return null;
  const kind = tiktok ? "TikTok" : videos.length ? "Facebook Reels" : images.length > 1 ? "Facebook (album)" : images.length ? "Facebook (ảnh)" : "Facebook (bài chữ)";
  const vn = new Date(at + 7 * 3600e3).toISOString().slice(0, 16).replace("T", " ");
  const size = (f) => { try { return `${(fs.statSync(f).size / 1048576).toFixed(1)} MB`; } catch { return "?"; } };
  const big = videos.filter((f) => fs.statSync(f).size >= 10 * 1048576);
  const fileList = [...videos, ...images];
  const text = [
    `# Phiếu đăng — ${vn.slice(0, 10)} — ${WF.fullTitle(task)}`,
    "",
    `Thương hiệu: ${task.brand}   ·   Người duyệt: Sếp   ·   Trạng thái: chờ duyệt   ·   Lập bằng code (đủ dữ liệu, không gọi Claude)`,
    "",
    "| # | Nền tảng | Trang | Giờ đăng (GMT+7) | File | Trạng thái |",
    "|---|---|---|---|---|---|",
    `| 1 | ${kind} | ${page} | ${vn} | ${fileList.map((f) => path.basename(f)).join(", ") || "(không có file)"} | chờ duyệt |`,
    "",
    "---",
    "",
    `## 1. ${kind} — ${page} — ${vn}`,
    "",
    ...(fileList.length ? fileList.map((f) => `- File: \`${f.split(path.sep).join("/")}\` (${size(f)})`) : ["- File: không có (bài chữ)"]),
    ...(big.length ? ["- ⚠️ Video từ 10 MB: lúc lên lịch Sếp tự bấm \"Thêm video\" và chọn đúng file trên."] : []),
    `- Caption lấy nguyên văn từ: ${cap.from}`,
    "",
    "Caption:",
    "",
    "```",
    cap.text,
    "```",
    "",
    "## Giả định",
    "- Phiếu do văn phòng tự lập từ caption, Page và giờ Sếp đã chọn; không viết lại nội dung. Muốn đổi caption / Page / giờ thì bấm Yêu cầu sửa.",
  ].join("\n");
  const json = { bai: [{ nen_tang: kind, trang: page, gio: new Date(at).toISOString(), caption: cap.text, files: fileList }], lap_bang: "code" };
  return { text, json };
}

module.exports = { buildTicket, approvedCaption, sections };
