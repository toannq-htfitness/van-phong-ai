"use strict";
// Dọn dung lượng PC khi việc xong (Sếp 19/12/2026): "các task tôi tự hoàn thành chưa chủ động xóa dữ liệu ở project,
// video xuất ra để giải phóng dung lượng trên PC".
//   - Chỉ xóa khi CẢ NHÓM việc đã Xong: việc dựng video (việc mẹ) và mọi việc bàn giao tách từ nó (cùng dùng file của
//     việc mẹ). Nhóm còn việc dở hoặc có việc bị Hủy thì không xóa gì (Sếp tự quyết file của video bị hủy).
//   - Chỉ xóa trong đúng thư mục của việc: thư mục làm việc ket-qua/<ngày>_<BRAND>_<tên>_<mã>/ và thư mục thành phẩm
//     của việc trong "Video xuất ra" / "Ảnh final". Thư mục con tên raw / footage / source / src / nguon (footage gốc tải về)
//     được giữ nguyên. Footage gốc trên ổ Drive không bao giờ đụng tới.
//   - Trước khi xóa ghi một sự kiện (task_events, kind "don-dep") liệt kê đường dẫn + dung lượng, và file thành phẩm nào
//     chưa thấy bản trên Drive (so tên + dung lượng trong các thư mục Drive cấu hình). Không tự tải lên Drive.
//   - Chỉ xét việc kết thúc SAU lần đầu chạy bản này (sổ .don-du-an.json): không quét dọn hàng loạt dự án cũ.
const fs = require("fs");
const path = require("path");

const KEEP_DIR = /^(raw|footage|source|src|nguon)$/i;
const MEDIA = /\.(mp4|mov|png|jpe?g|webp|tiff?|pdf)$/i;
const gb = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : `${(n / 1048576).toFixed(1)} MB`);

// Đường dẫn p nằm hẳn bên trong root (không phải chính root, không thoát ra ngoài bằng ..).
function inside(root, p) {
  if (!root || !p) return false;
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// Liệt kê file sẽ xóa trong một thư mục (bỏ qua thư mục con cần giữ). Trả { files: [{p,size}], kept: [dir] }.
function scan(dir, out = { files: [], kept: [] }, depth = 0) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue; // không đi theo liên kết ra ngoài thư mục việc
    if (e.isDirectory()) { if (KEEP_DIR.test(e.name)) out.kept.push(p); else if (depth < 12) scan(p, out, depth + 1); continue; }
    if (e.isFile()) { try { out.files.push({ p, size: fs.statSync(p).size }); } catch { /* vừa mất */ } }
  }
  return out;
}

// Xóa file đã liệt kê rồi xóa các thư mục rỗng còn lại (không xóa thư mục còn file giữ lại).
function removeAll(root, files) {
  let freed = 0; const failed = [];
  for (const f of files) { try { fs.unlinkSync(f.p); freed += f.size; } catch (e) { failed.push(`${f.p}: ${e.code || e.message}`); } }
  (function prune(d) {
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) if (e.isDirectory() && !e.isSymbolicLink()) prune(path.join(d, e.name));
    try { if (!fs.readdirSync(d).length) fs.rmdirSync(d); } catch { /* còn file giữ */ }
  })(root);
  return { freed, failed };
}

// Chỉ mục tên + dung lượng file trên các thư mục Drive (đồng bộ ổ G:), giới hạn độ sâu và số mục để không treo máy.
function driveIndex(dirs, { maxDepth = 6, maxEntries = 60000 } = {}) {
  const idx = new Set(); let n = 0;
  function walk(d, depth) {
    if (n > maxEntries || depth > maxDepth) return;
    let list = []; try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (++n > maxEntries) return;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (MEDIA.test(e.name)) { try { idx.add(`${e.name.toLowerCase()}|${fs.statSync(p).size}`); } catch { /* bỏ */ } }
    }
  }
  for (const d of dirs) if (d && fs.existsSync(d)) walk(d, 0);
  return { has: (name, size) => idx.has(`${String(name).toLowerCase()}|${size}`), partial: n > maxEntries };
}

// Nhóm việc dùng chung file: việc mẹ (dựng video) + các việc tách từ nó (outputs._parent).
async function family(store, t) {
  const rootId = t.outputs && t.outputs._parent ? t.outputs._parent : t.id;
  const root = String(rootId) === String(t.id) ? t : await store.get(rootId);
  let kids = [];
  try { kids = (await store.list({ "outputs->>_parent": `eq.${rootId}` })).filter((x) => String(x.outputs && x.outputs._parent) === String(rootId)); }
  catch { return null; } // không chắc đủ nhóm thì không xóa
  const all = new Map([...(root ? [root] : []), ...kids, t].map((x) => [x.id, x]));
  return { rootId, members: [...all.values()] };
}

function createDonDuAn({ store, cfg, log = console.log, now = () => Date.now(), dirsOf }) {
  if (cfg.donDuAn === false || !cfg.outputRoot || !store.list || !dirsOf) return null;
  const file = path.join(cfg.outputRoot, ".don-du-an.json");
  const roots = [cfg.outputRoot, cfg.videoExportRoot, cfg.imageExportRoot].filter(Boolean);
  const driveDirs = () => cfg.donDuAnDrive || [cfg.driveRoot && path.join(cfg.driveRoot, "[HT Fitness] Marketing")].filter(Boolean);
  let drive = null, driveAt = 0;
  return async function donDuAn() {
    let st = null;
    try { st = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* lần đầu */ }
    if (!st || !st.since) { st = { since: new Date(now()).toISOString(), done: {} }; fs.mkdirSync(cfg.outputRoot, { recursive: true }); fs.writeFileSync(file, JSON.stringify(st)); }
    const save = () => fs.writeFileSync(file, JSON.stringify(st));
    const ended = await store.list({ status: "eq.xong", updated_at: `gt.${st.since}` });
    const seen = new Set();
    let total = 0;
    for (const t of ended) {
      if (t.status !== "xong" || st.done[t.id] || seen.has(t.id) || !(Date.parse(t.updated_at || 0) > Date.parse(st.since))) continue;
      const fam = await family(store, t);
      if (!fam) continue;
      fam.members.forEach((m) => seen.add(m.id));
      if (fam.members.some((m) => m.status !== "xong")) continue; // còn việc dở hoặc có việc bị hủy: không xóa gì
      // Thư mục của từng việc trong nhóm, chỉ nhận thư mục nằm hẳn trong các thư mục gốc đã cấu hình.
      const dirs = [...new Set(fam.members.flatMap((m) => dirsOf(m)).filter((d) => d && fs.existsSync(d) && roots.some((r) => inside(r, d))))];
      const plan = dirs.map((d) => ({ d, ...scan(d) }));
      const files = plan.flatMap((x) => x.files), size = files.reduce((a, f) => a + f.size, 0);
      const ids = fam.members.map((m) => "#" + m.id).join(", ");
      if (!files.length) { fam.members.forEach((m) => { st.done[m.id] = new Date(now()).toISOString(); }); save(); continue; }
      // Thành phẩm (video / ảnh trong Video xuất ra / Ảnh final) chưa có bản trên Drive: ghi rõ trước khi xóa.
      const finals = files.filter((f) => MEDIA.test(f.p) && !/_preview\./i.test(f.p) && [cfg.videoExportRoot, cfg.imageExportRoot].some((r) => inside(r, f.p)));
      if (finals.length && (!drive || now() - driveAt > 6 * 3600e3)) { drive = driveIndex(driveDirs()); driveAt = now(); }
      const missing = finals.filter((f) => !drive.has(path.basename(f.p), f.size)).map((f) => path.basename(f.p));
      const lines = plan.filter((x) => x.files.length).map((x) => `${x.d.split(path.sep).join("/")} (${gb(x.files.reduce((a, f) => a + f.size, 0))}, ${x.files.length} file)`);
      const msg = [`Dọn dung lượng PC: nhóm việc ${ids} đã xong, xóa ${files.length} file (${gb(size)}):`, ...lines,
        plan.some((x) => x.kept.length) ? `Giữ nguyên footage: ${plan.flatMap((x) => x.kept).map((p) => p.split(path.sep).join("/")).join("; ")}` : "",
        missing.length ? `⚠ Chưa thấy bản trên Drive (không tự tải lên): ${missing.join(", ")}${drive.partial ? " (Drive quá lớn, chỉ dò được một phần)" : ""}` : finals.length ? "Thành phẩm đã có bản trên Drive." : ""].filter(Boolean).join("\n");
      await store.event(fam.rootId, "don-dep", null, msg);
      let freed = 0; const failed = [];
      for (const x of plan) { const r = removeAll(x.d, x.files); freed += r.freed; failed.push(...r.failed); }
      if (failed.length) await store.event(fam.rootId, "don-dep", null, `Không xóa được ${failed.length} file (đang mở?): ${failed.slice(0, 5).join("; ")}`);
      fam.members.forEach((m) => { st.done[m.id] = new Date(now()).toISOString(); });
      save();
      total += freed;
      log(`🧹 Dọn PC: nhóm ${ids} giải phóng ${gb(freed)}${missing.length ? ` (${missing.length} thành phẩm chưa thấy trên Drive)` : ""}`);
    }
    // Sổ chỉ giữ 2.000 mục gần nhất.
    const keys = Object.keys(st.done);
    if (keys.length > 2000) { for (const k of keys.sort((a, b) => st.done[a].localeCompare(st.done[b])).slice(0, keys.length - 2000)) delete st.done[k]; save(); }
    return { freed: total };
  };
}

module.exports = { createDonDuAn, scan, inside, driveIndex, family };
