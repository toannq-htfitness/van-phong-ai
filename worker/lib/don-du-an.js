"use strict";
// Dọn dung lượng PC khi việc xong (Sếp 19/12/2026): "các task tôi tự hoàn thành chưa chủ động xóa dữ liệu ở project,
// video xuất ra để giải phóng dung lượng trên PC".
//   - Chỉ xóa khi CẢ NHÓM việc đã Xong: việc dựng video (việc mẹ) và mọi việc bàn giao tách từ nó (cùng dùng file của
//     việc mẹ). Nhóm còn việc dở hoặc có việc bị Hủy thì không xóa gì (Sếp tự quyết file của video bị hủy).
//   - Chỉ xóa trong đúng thư mục của việc: thư mục làm việc ket-qua/<ngày>_<BRAND>_<tên>_<mã>/ và thư mục thành phẩm
//     của việc trong "Video xuất ra" / "Ảnh final".
//   - Footage (Sếp chốt 19/12/2026): bản đã TẢI VỀ máy (nằm trong thư mục làm việc của việc, vd. _tam/raw/) xóa cùng việc;
//     bản dùng thẳng từ ổ Drive đồng bộ (G:, H:, I:) thì giữ, vì xóa ở đó là xóa trên Drive. Code phân biệt bằng vị trí
//     thật của file: chỉ xóa file có đường dẫn thật (realpath) nằm trong thư mục của việc; liên kết / junction trỏ ra ngoài,
//     và mọi đường dẫn thuộc ổ Drive (driveRoot + donDuAnGiuO, mặc định G:/ H:/ I:/) không bao giờ bị xóa.
//   - Trước khi xóa ghi một sự kiện (task_events, kind "don-dep") liệt kê đường dẫn + dung lượng. Thành phẩm (video / ảnh)
//     chưa thấy bản trên Drive (so tên + dung lượng trong các thư mục Drive cấu hình) thì GIỮ LẠI trên máy (22/12/2026).
//   - Chỉ xét việc kết thúc SAU lần đầu chạy bản này (sổ .don-du-an.json): không quét dọn hàng loạt dự án cũ.
const fs = require("fs");
const path = require("path");

const FOOTAGE_DIR = /^(raw|footage|source|src|nguon)$/i; // chỉ để báo dung lượng footage tải về đã xóa
const MEDIA = /\.(mp4|mov|png|jpe?g|webp|tiff?|pdf)$/i;
const gb = (n) => (n >= 1073741824 ? `${(n / 1073741824).toFixed(2)} GB` : `${(n / 1048576).toFixed(1)} MB`);

// Đường dẫn p nằm hẳn bên trong root (không phải chính root, không thoát ra ngoài bằng ..).
function inside(root, p) {
  if (!root || !p) return false;
  const rel = path.relative(path.resolve(root), path.resolve(p));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// p bằng hoặc nằm trong root (so không phân biệt hoa thường, dấu / và \\, như Windows).
const norm = (p) => path.resolve(String(p)).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const under = (root, p) => { const r = norm(root), x = norm(p); return x === r || x.startsWith(r + "/"); };
const real = (p) => { try { return fs.realpathSync.native ? fs.realpathSync.native(p) : fs.realpathSync(p); } catch { return null; } };

// Liệt kê file sẽ xóa trong một thư mục. Chỉ nhận file có vị trí thật nằm trong thư mục đó và không thuộc ổ được bảo vệ;
// liên kết / junction (vd. trỏ sang ổ Drive) ghi vào kept, không đi theo. Trả { files: [{p,size,footage}], kept: [p] }.
function scan(dir, guard = [], out = { files: [], kept: [] }, depth = 0, base = real(dir) || dir, foot = false) {
  let list = [];
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of list) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) { out.kept.push(p); continue; }
    if (e.isDirectory()) { if (depth < 12) scan(p, guard, out, depth + 1, base, foot || FOOTAGE_DIR.test(e.name)); continue; }
    if (!e.isFile()) continue;
    const rp = real(p);
    if (!rp || !under(base, rp) || guard.some((g) => under(g, rp))) { out.kept.push(p); continue; }
    try { out.files.push({ p, size: fs.statSync(p).size, footage: foot }); } catch { /* vừa mất */ }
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

// Mọi đường dẫn mà việc CÒN MỞ đang dùng (22/12/2026: #143 chờ anh đăng mà file bàn giao báo không tồn tại).
// Lấy từ thư mục của việc (dirsOf), file kết quả các phòng (files[].local), thư mục thành phẩm (export / drive) và nguyên
// liệu bàn giao (_ban_giao.video / thumb / srt). Trả [{ p, id }].
function inUseOf(openTasks, dirsOf) {
  const out = [];
  const add = (p, id) => { if (typeof p === "string" && p.trim()) out.push({ p, id }); };
  for (const t of openTasks || []) {
    for (const d of dirsOf(t) || []) add(d, t.id);
    for (const [k, o] of Object.entries(t.outputs || {})) {
      if (!o || typeof o !== "object") continue;
      if (k === "_ban_giao") { add(o.video, t.id); add(o.thumb, t.id); add(o.srt, t.id); continue; }
      for (const f of Array.isArray(o.files) ? o.files : []) add(f && f.local, t.id);
      if (o.export) add(o.export.dir, t.id);
      if (o.drive) add(o.drive.dir, t.id);
    }
  }
  return out;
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
  // Ổ Drive đồng bộ: không bao giờ xóa gì ở đây (xóa là mất trên Drive).
  const guard = [cfg.driveRoot, ...(cfg.donDuAnGiuO || ["G:/", "H:/", "I:/"])].filter(Boolean);
  const driveDirs = () => [...(cfg.donDuAnDrive || [cfg.driveRoot && path.join(cfg.driveRoot, "[HT Fitness] Marketing")]), cfg.videoDriveRoot, ...require("./video-drive").brandBases(cfg)].filter(Boolean);
  let drive = null, driveAt = 0;
  return async function donDuAn() {
    let st = null;
    try { st = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* lần đầu */ }
    if (!st || !st.since) { st = { since: new Date(now()).toISOString(), done: {}, quet_cu: "lan-dau" }; /* máy mới: không quét dọn hàng loạt */ fs.mkdirSync(cfg.outputRoot, { recursive: true }); fs.writeFileSync(file, JSON.stringify(st)); }
    const save = () => fs.writeFileSync(file, JSON.stringify(st));
    // Quét một lần các việc xong TRƯỚC mốc since (Sếp chọn "Dọn sau khi gộp" 22/12/2026), cùng mọi quy tắc an toàn:
    // nhóm có việc dở / bị hủy không đụng, footage trên Drive giữ, video thành phẩm chưa có bản trên Drive giữ.
    const sweepOld = cfg.donDuAnQuetCu !== false && !st.quet_cu;
    const ended = await store.list(sweepOld ? { status: "eq.xong" } : { status: "eq.xong", updated_at: `gt.${st.since}` });
    const seen = new Set();
    let total = 0;
    // Chốt an toàn thứ hai, độc lập với cách nhóm việc: thư mục nào chứa (hoặc nằm trong) đường dẫn của một việc còn mở
    // thì không xóa gì trong thư mục đó. Không đọc được danh sách việc mở thì bỏ lượt dọn này.
    let inUse;
    try { inUse = inUseOf(await store.list({ status: "in.(cho,dang-lam,cho-sep,loi)" }), dirsOf); } catch (e) { log(`[dọn PC] không đọc được việc đang mở, bỏ lượt: ${e.message}`); return { freed: 0 }; }
    const usersOf = (d) => [...new Set(inUse.filter((u) => under(d, u.p) || under(u.p, d)).map((u) => u.id))];
    for (const t of ended) {
      if (t.status !== "xong" || st.done[t.id] || seen.has(t.id) || (!sweepOld && !(Date.parse(t.updated_at || 0) > Date.parse(st.since)))) continue;
      const fam = await family(store, t);
      if (!fam) continue;
      fam.members.forEach((m) => seen.add(m.id));
      if (fam.members.some((m) => m.status !== "xong")) continue; // còn việc dở hoặc có việc bị hủy: không xóa gì
      // Thư mục của từng việc trong nhóm, chỉ nhận thư mục nằm hẳn trong các thư mục gốc đã cấu hình.
      const cand = [...new Set(fam.members.flatMap((m) => dirsOf(m)).filter((d) => d && fs.existsSync(d) && roots.some((r) => inside(r, d)) && !guard.some((g) => under(g, real(d) || d))))];
      const busy = cand.map((d) => ({ d, ids: usersOf(d) })).filter((x) => x.ids.length);
      const dirs = cand.filter((d) => !busy.some((x) => x.d === d));
      if (busy.length) {
        const key = busy.map((x) => `${x.d}:${x.ids.join(",")}`).join("|");
        if (st.busy?.[fam.rootId] !== key) { // ghi một lần mỗi khi danh sách việc đang dùng đổi
          st.busy = { ...(st.busy || {}), [fam.rootId]: key }; save();
          await store.event(fam.rootId, "don-dep", null, `Giữ, chưa dọn: ${busy.map((x) => `${x.d.split(path.sep).join("/")} (việc ${x.ids.map((i) => "#" + i).join(", ")} còn mở đang dùng)`).join("; ")}`);
        }
        if (!dirs.length) continue; // chưa đánh dấu xong: khi các việc kia kết thúc sẽ dọn lại
      }
      const plan = dirs.map((d) => ({ d, ...scan(d, guard) }));
      // Thành phẩm (video / ảnh, không phải footage, bản _preview hay file tạm trong thư mục "_…") chưa thấy bản trên Drive
      // thì GIỮ LẠI, không xóa (22/12/2026: 5 video đã duyệt bị xóa khỏi máy khi chưa có bản trên Drive).
      // Chỉ áp cho video (ảnh vẫn dọn như trước). Cùng một video có bản trong thư mục làm việc và bản thành phẩm thì chỉ giữ
      // MỘT bản (ưu tiên bản thành phẩm), bản trùng tên + dung lượng còn lại vẫn xóa.
      const isFinal = (f) => /\.(mp4|mov)$/i.test(f.p) && !f.footage && !/_preview\./i.test(f.p) && !/[\\/]_[^\\/]*[\\/]/.test(f.p);
      if (plan.some((x) => x.files.some(isFinal)) && (!drive || now() - driveAt > 6 * 3600e3)) { drive = driveIndex(driveDirs()); driveAt = now(); }
      const held = [], heldKey = new Set(), keyOf = (f) => `${path.basename(f.p).toLowerCase()}|${f.size}`;
      const exportFirst = [...plan].sort((a, b) => Number([cfg.videoExportRoot, cfg.imageExportRoot].some((r) => inside(r, b.d))) - Number([cfg.videoExportRoot, cfg.imageExportRoot].some((r) => inside(r, a.d))));
      for (const x of exportFirst) x.files = x.files.filter((f) => {
        if (!isFinal(f) || drive.has(path.basename(f.p), f.size) || heldKey.has(keyOf(f))) return true;
        heldKey.add(keyOf(f)); held.push(f); return false;
      });
      const files = plan.flatMap((x) => x.files), size = files.reduce((a, f) => a + f.size, 0);
      const ids = fam.members.map((m) => "#" + m.id).join(", ");
      if (!files.length) {
        if (held.length) await store.event(fam.rootId, "don-dep", null, `Giữ lại ${held.length} thành phẩm chưa thấy bản trên Drive: ${held.map((f) => path.basename(f.p)).join(", ")}`);
        if (!busy.length) fam.members.forEach((m) => { st.done[m.id] = new Date(now()).toISOString(); });
        save(); continue;
      }
      const finals = files.filter(isFinal);
      const missing = held.map((f) => path.basename(f.p));
      const lines = plan.filter((x) => x.files.length).map((x) => `${x.d.split(path.sep).join("/")} (${gb(x.files.reduce((a, f) => a + f.size, 0))}, ${x.files.length} file)`);
      const msg = [`Dọn dung lượng PC: nhóm việc ${ids} đã xong, xóa ${files.length} file (${gb(size)}):`, ...lines,
        files.some((f) => f.footage) ? `Gồm footage đã tải về máy: ${gb(files.filter((f) => f.footage).reduce((a, f) => a + f.size, 0))} (bản gốc trên Drive giữ nguyên).` : "",
        plan.some((x) => x.kept.length) ? `Giữ (liên kết / file thuộc ổ Drive): ${plan.flatMap((x) => x.kept).slice(0, 10).map((p) => p.split(path.sep).join("/")).join("; ")}` : "",
        missing.length ? `Giữ lại trên máy (chưa thấy bản trên Drive, không xóa): ${missing.join(", ")}${drive.partial ? " (Drive quá lớn, chỉ dò được một phần)" : ""}` : finals.length ? "Thành phẩm đã có bản trên Drive." : ""].filter(Boolean).join("\n");
      await store.event(fam.rootId, "don-dep", null, msg);
      let freed = 0; const failed = [];
      for (const x of plan) { const r = removeAll(x.d, x.files); freed += r.freed; failed.push(...r.failed); }
      if (failed.length) await store.event(fam.rootId, "don-dep", null, `Không xóa được ${failed.length} file (đang mở?): ${failed.slice(0, 5).join("; ")}`);
      if (!busy.length) fam.members.forEach((m) => { st.done[m.id] = new Date(now()).toISOString(); }); // còn thư mục bị giữ: lượt sau xét lại
      save();
      total += freed;
      log(`🧹 Dọn PC: nhóm ${ids} giải phóng ${gb(freed)}${missing.length ? ` (giữ ${missing.length} thành phẩm chưa thấy trên Drive)` : ""}`);
    }
    if (sweepOld) { st.quet_cu = new Date(now()).toISOString(); save(); log(`🧹 Dọn PC (quét một lần việc xong trước ${st.since.slice(0, 10)}): giải phóng ${gb(total)}`); }
    // Sổ chỉ giữ 2.000 mục gần nhất.
    const keys = Object.keys(st.done);
    if (keys.length > 2000) { for (const k of keys.sort((a, b) => st.done[a].localeCompare(st.done[b])).slice(0, keys.length - 2000)) delete st.done[k]; save(); }
    return { freed: total };
  };
}

module.exports = { createDonDuAn, scan, inside, under, driveIndex, family, inUseOf };
