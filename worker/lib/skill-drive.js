"use strict";
// Đẩy skill vừa cập nhật lên MỘT thư mục Drive thống nhất (Sếp chốt 14/12/2026):
// mỗi skill là một file <tên>.skill (zip, gốc là thư mục <tên>/), bản mới GHI ĐÈ bản cũ cùng tên, không tạo bản trùng.
// Thư mục: "skillDriveDir" trong config.json nếu đặt; không thì tự tìm "Skill Claude (đầy đủ)" trên các ổ Google Drive
// for desktop (tài khoản toannq đăng nhập thêm, ổ riêng cạnh G:) (14/12/2026).
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const DEFAULT_SUB = "Skill Claude (đầy đủ)";
// Skill tự xây (repo edit-video-skill) và skill mẫu designer: worker khởi động thì đẩy skill nào CHƯA có trên thư mục Drive (bản đầu tiên).
const DEFAULT_SYNC = ["brand-architecture", "brand-audit", "brand-context", "competitor-branding", "image-design",
  "kid-showcase-edit", "long-to-shorts", "post-scheduler",
  // Skill dựng video (22/12/2026): 4 mẫu designer gánh mọi dạng HT; talking-head-edit, vlog-review-edit, hybrid-explainer đã gộp vào và bỏ.
  "edit-feedback", "edit-video-vlog-review", "edit-voice-off-giai-thich", "edit-talking-head-motion"];
// Skill đã bỏ: lần đẩy sau xóa gói cũ cùng tên trên thư mục Drive (bản mới thay bản cũ, không để sót bản cũ).
const RETIRED = ["talking-head-edit", "vlog-review-edit", "hybrid-explainer"];
// Ổ Drive for desktop: <chữ>:/Drive của tôi hoặc <chữ>:/My Drive. roots dùng cho test.
function findDriveDir(roots) {
  const list = roots || (process.platform === "win32" ? "DEFGHIJKLMNOPQRSTUVWXYZ".split("").flatMap((l) => [`${l}:/Drive của tôi`, `${l}:/My Drive`]) : []);
  for (const r of list) { const d = path.join(r, DEFAULT_SUB); try { if (fs.statSync(d).isDirectory()) return d; } catch { /* không có */ } }
  return "";
}
// Không tìm thấy thì để trống (không đẩy), để bản đầy đủ có Step Up không rơi vào Drive vp.htfitness (G:).
const skillDriveDir = (cfg, roots) => cfg.skillDriveDir || findDriveDir(roots);

const CRC = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; } return t; })();
const crc32 = (b) => { let c = -1; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; };

// Zip tối giản (deflate), đủ cho claude.ai đọc file .skill. Không dùng thư viện ngoài.
function zip(entries) {
  const parts = [], central = []; let off = 0;
  for (const { name, data } of entries) {
    const n = Buffer.from(name, "utf8"), z = zlib.deflateRawSync(data), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8);
    h.writeUInt32LE(0, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(z.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(z.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, n, z); central.push(c, n); off += 30 + n.length + z.length;
  }
  const cd = Buffer.concat(central), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entries.length, 8); e.writeUInt16LE(entries.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}

const SKIP_DIRS = new Set([".git", "node_modules", ".trash", "__pycache__"]);
const skipFile = (n) => n.endsWith(".pyc") || n.includes(".bak");
function files(dir, base, skipExt) {
  const out = [];
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(d.name)) continue;
    const p = path.join(dir, d.name), rel = `${base}/${d.name}`;
    if (d.isDirectory()) out.push(...files(p, rel, skipExt));
    else if (d.isFile() && !skipFile(d.name) && !(skipExt && skipExt.test(d.name))) out.push({ name: rel, data: fs.readFileSync(p) });
  }
  return out;
}

// Brand kit nằm ở image-design/brands (chuyển từ talking-head-edit 22/12/2026). Gói image-design bỏ video outro/popup cho nhẹ.
function entries(skillsRoot, ten) {
  const src = path.join(skillsRoot, ten);
  return ten === "image-design" ? files(src, ten, /\.(mp4|mov)$/i) : files(src, ten);
}
// Xóa gói .skill của skill đã bỏ (nếu còn) trong thư mục Drive, gồm thư mục con (bản lọc trên Drive vp chia thư mục con).
// Trên ổ Drive for desktop, xóa = vào Thùng rác Drive 30 ngày. Trả danh sách file đã xóa.
function pruneRetired(dir, names = RETIRED) {
  const gone = [], want = new Set(names.map((n) => `${n}.skill`));
  if (!dir || !fs.existsSync(dir)) return gone;
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && want.has(e.name)) { try { fs.unlinkSync(p); gone.push(p.split(path.sep).join("/")); } catch { /* bỏ qua */ } } } };
  walk(dir);
  return gone;
}

// names: tên skill (thư mục trong skillsRoot). Bỏ tên lạ, skill đồng bộ (synced) và skill không có SKILL.md.
function pushSkills({ skillsRoot, dest, names }) {
  const done = [], skipped = [];
  if (!dest) return { done, skipped: names.map((n) => ({ ten: n, ly_do: "chưa đặt thư mục Drive" })) };
  for (const ten of [...new Set(names)]) {
    const src = path.join(skillsRoot, String(ten));
    if (!/^[\w.-]+$/.test(String(ten)) || ten === "synced") { skipped.push({ ten, ly_do: "tên không hợp lệ" }); continue; }
    if (!fs.existsSync(path.join(src, "SKILL.md"))) { skipped.push({ ten, ly_do: "không có SKILL.md" }); continue; }
    fs.mkdirSync(dest, { recursive: true });
    const file = path.join(dest, `${ten}.skill`), tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, zip(entries(skillsRoot, String(ten))));
    fs.renameSync(tmp, file); // ghi đè bản cũ cùng tên
    done.push({ ten, file: file.split(path.sep).join("/") });
  }
  return { done, skipped };
}

// Đẩy những skill trong danh sách mà thư mục Drive chưa có file <tên>.skill (không ghi đè bản đã có).
function pushMissing({ skillsRoot, dest, names = DEFAULT_SYNC }) {
  if (!dest || !fs.existsSync(dest)) return { done: [], skipped: [] };
  const have = new Set(fs.readdirSync(dest));
  return pushSkills({ skillsRoot, dest, names: names.filter((n) => !have.has(`${n}.skill`)) });
}

// Dọn bản trùng: trong thư mục (gồm thư mục con) có nhiều file <tên>.skill cùng tên thì giữ bản sửa gần nhất,
// xóa các bản cũ (trên ổ Drive for desktop, xóa = vào Thùng rác Drive 30 ngày). Chỉ đụng file .skill.
function dedupe(dir) {
  const removed = [];
  if (!dir || !fs.existsSync(dir)) return removed;
  const all = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.isFile() && e.name.endsWith(".skill")) { const st = fs.statSync(p); all.push({ p, ten: e.name, t: Math.max(st.mtimeMs, st.birthtimeMs || 0) }); }; } };
  walk(dir);
  const groups = new Map();
  for (const f of all) groups.set(f.ten, [...(groups.get(f.ten) || []), f]);
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => b.t - a.t);
    for (const old of list.slice(1)) { try { fs.unlinkSync(old.p); removed.push(old.p.split(path.sep).join("/")); } catch { /* bỏ qua */ } }
  }
  return removed;
}

module.exports = { pushSkills, pushMissing, dedupe, pruneRetired, RETIRED, skillDriveDir, findDriveDir, zip, DEFAULT_SUB, DEFAULT_SYNC };
