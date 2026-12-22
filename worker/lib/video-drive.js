"use strict";
// Thư mục video bản chính trên Drive theo brand (Sếp chốt 22/12/2026). Đọc cfg.videoDriveBrands:
//   { BRAND: { o?: "<ổ Drive>", thuMuc: "a/b/EDITED", con: "{nam}/THÁNG {thang}" } }
//   hoặc chia theo loại video (Step Up): { o, con, loai: { tre: { thuMuc }, vj: { thuMuc }, "kien-thuc": { thuMuc } } }.
//   o trống = cfg.driveRoot. {nam}, {thang} theo ngày tạo việc (giờ VN, tháng không có số 0 đầu); {bo_source} = bo-source.txt.
// Tên thư mục trên Drive có thể lệch khi đồng bộ về Windows (dấu cách cuối, hoa / thường, dạng dấu Unicode), nên tìm từng
// cấp theo tên đã chuẩn hóa. Thư mục gốc của brand chưa có trên máy thì trả null (worker dùng thư mục chung).
const fs = require("fs");
const path = require("path");

const norm = (s) => String(s || "").normalize("NFC").trim().toLowerCase();
const clean = (x) => String(x || "").replace(/[\\/:*?"<>|\r\n\t]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 80);

// Đường dẫn thật của thư mục rel (các cấp nối bằng "/") dưới root, hoặc null nếu một cấp chưa có.
function resolveDir(root, rel) {
  if (!root || !fs.existsSync(root)) return null;
  let cur = root;
  for (const part of String(rel || "").split("/").filter((x) => x.trim())) {
    const exact = path.join(cur, part);
    if (fs.existsSync(exact)) { cur = exact; continue; }
    let hit = null;
    try { hit = fs.readdirSync(cur, { withFileTypes: true }).find((e) => e.isDirectory() && norm(e.name) === norm(part)); } catch { /* không đọc được */ }
    if (!hit) return null;
    cur = path.join(cur, hit.name);
  }
  return cur;
}

// Loại video Step Up: phòng Edit video ghi loai-video.txt (tre | vj | kien-thuc); không có thì đoán theo tên / yêu cầu.
function videoKind(t, dir) {
  try {
    const raw = norm(fs.readFileSync(path.join(dir, "loai-video.txt"), "utf8").split(/\r?\n/).find((l) => l.trim()) || "");
    const k = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "");
    if (/^(tre|video-tre|thanh-qua)$/.test(k)) return "tre";
    if (/^(vj|branding|branding-vj)$/.test(k)) return "vj";
    if (/^(kien-thuc|video-kien-thuc)$/.test(k)) return "kien-thuc";
  } catch { /* phòng không ghi */ }
  // Đoán theo tên việc trước, rồi tới yêu cầu (brief). Bỏ các câu phủ định ("KHÔNG dùng skill kid-showcase-edit"…) vì chữ
  // trong đó không nói video là loại gì (#122 22/12/2026: video VJ chỉ đường bị xếp vào THÀNH QUẢ). VJ / chỉ đường /
  // branding xét trước video trẻ.
  const flat = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
  const NEG = /(không|đừng|chớ|cấm|chưa)/i;
  const positive = (x) => String(x || "").split(/[\n.;!?]+/).filter((c) => !NEG.test(c)).join(" ");
  const guess = (x) => {
    const f = flat(x);
    if (/\bvj\b|chi duong|branding/.test(f)) return "vj";
    if (/goc cua con|goccuacon|kid-showcase|thanh qua|showcase/.test(f)) return "tre";
    if (/kien thuc/.test(f)) return "kien-thuc";
    return null;
  };
  return guess(positive(t.title)) || guess(positive(t.brief));
}

// Thư mục đích cho một việc dựng video, hoặc { dir: null, why } khi phải dùng thư mục chung.
function brandTarget(cfg, t, dir, slug) {
  const b = (cfg.videoDriveBrands || {})[String(t.brand || "").toUpperCase()];
  if (!b) return { dir: null, why: "brand chưa có thư mục riêng" };
  const root = b.o || cfg.driveRoot;
  let rel = b.thuMuc;
  if (b.loai) {
    const k = videoKind(t, dir);
    if (!k || !b.loai[k]) return { dir: null, why: "chưa rõ loại video" };
    rel = b.loai[k].thuMuc;
  }
  const base = resolveDir(root, rel);
  if (!base) return { dir: null, why: `chưa thấy thư mục ${rel} trên ổ ${root}` };
  const day = new Date(t.created_at || Date.now()).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const [nam, thang] = day.split("-");
  let bo = "";
  try { bo = clean(fs.readFileSync(path.join(dir, "bo-source.txt"), "utf8").split(/\r?\n/).find((l) => l.trim()) || ""); } catch { /* phòng không ghi */ }
  const con = String(b.con || "").replace(/\{nam\}/g, nam).replace(/\{thang\}/g, String(+thang)).replace(/\{bo_source\}/g, bo || "Khác");
  // Cấp con đã có (khác hoa / thường) thì dùng đúng thư mục đó, chưa có thì tạo theo tên chuẩn.
  let out = base;
  for (const part of con.split("/").map(clean).filter(Boolean)) out = resolveDir(out, part) || path.join(out, part);
  return { dir: path.join(out, `${day}_${slug}`) };
}

// Mọi thư mục gốc video theo brand đang có trên máy (để dọn PC dò bản sao trên Drive).
function brandBases(cfg) {
  const out = [];
  for (const b of Object.values(cfg.videoDriveBrands || {})) {
    const root = b.o || cfg.driveRoot;
    for (const rel of b.loai ? Object.values(b.loai).map((x) => x.thuMuc) : [b.thuMuc]) { const d = resolveDir(root, rel); if (d) out.push(d); }
  }
  return out;
}

module.exports = { resolveDir, videoKind, brandTarget, brandBases };
