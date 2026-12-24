"use strict";
// Bộ điều phối: lấy việc khẩn nhất → giao đúng phòng (Claude chạy skill) → chuyển khâu tiếp theo →
// dừng ở Nhà Sếp chờ duyệt / trả lời → nhắc qua Telegram.
const fs = require("fs");
const { AsyncLocalStorage } = require("async_hooks");
const path = require("path");
const { buildPrompt, ROOM_TASK, phieuVersion, pinnedFor, handoffs, inputKey, G_READ } = require("./prompts");
const { esc } = require("./telegram");
const { syncLibrary } = require("./library");
const { parsePlan } = require("./plan");
const TachVideo = require("./tach-video");
const { readBundle, insightText } = require("./customer-insights");
const LapLich = require("../../app/lap-lich.js");
const ThuKy = require("../../app/thu-ky.js");
const WF = require("../../app/workflow.js");
const Tony = require("./tony");
const { buildTicket, approvedCaption } = require("./phieu");
const HanMuc = require("./han-muc");
const { excerpt, KPI_SECTIONS } = require("./sotay");
const { planFlows } = require("./plan");
const SkillDrive = require("./skill-drive");
const { createDonDuAn } = require("./don-du-an");
const VideoDrive = require("./video-drive");
const BaoCaoTuan = require("./bao-cao-tuan");

const IMG = /\.(png|jpe?g|webp|gif)$/i;
const VID = /\.(mp4|mov)$/i;
const isPreviewVid = (name) => /_preview\.(mp4|mov)$/i.test(name);
// Link xem video trên Drive: có mã file thì mở thẳng file, chưa có thì mở ô tìm kiếm Drive theo tên file.
const driveUrl = (f) => (f.id ? `https://drive.google.com/file/d/${encodeURIComponent(f.id)}/view` : `https://drive.google.com/drive/search?q=${encodeURIComponent(`"${f.name}"`)}`);
// File phòng vừa làm ra ở lượt này: sửa sau lúc nhận việc (trừ 1 phút lệch giờ). Lượt không ghi file mới nào
// (dùng lại kết quả) thì coi tất cả là của lượt này như trước.
function newOfRun(list, started) {
  const fresh = list.filter((x) => x.mtime >= started - 60000);
  const set = new Set((fresh.length ? fresh : list).map((x) => x.name));
  set.all = !fresh.length;
  return set;
}
// Preview nào tải lên app: các preview của lượt này; lượt không có file mới thì chỉ preview mới nhất.
function previewsToUpload(list, isNew) {
  const prev = list.filter((x) => isPreviewVid(x.name) && isNew.has(x.name)).sort((a, b) => b.mtime - a.mtime);
  return new Set((isNew.all ? prev.slice(0, 1) : prev).map((x) => x.name));
}
const KEEP = /\.(png|jpe?g|webp|gif|pdf|mp4|mov|srt|txt|md|html|tiff?|json|csv|xlsx)$/i;
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

const slug = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
  .replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40) || "viec";

// Thư mục theo tên đầy đủ (dòng "Tên đầy đủ" trong brief), không theo tên ngắn: việc đổi sang tên ngắn
// (19/12/2026) vẫn dùng đúng thư mục cũ. Không khớp tên thì tìm thư mục đã có cùng ngày, brand và mã việc.
function taskDir(root, t) {
  const day = new Date(t.created_at || Date.now()).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const want = path.join(root, `${day}_${t.brand}_${slug(WF.fullTitle(t))}_${t.id}`);
  if (fs.existsSync(want)) return want;
  try {
    const had = fs.readdirSync(root).find((n) => n.startsWith(`${day}_${t.brand}_`) && n.endsWith(`_${t.id}`));
    if (had) return path.join(root, had);
  } catch { /* chưa có thư mục gốc */ }
  return want;
}

// Thành phẩm vào thư mục chuẩn của Sếp, mỗi bộ một thư mục con; làm lại thì ghi đè trong cùng thư mục;
// Sếp duyệt xong thì xóa bản preview.
//   Video → "Video xuất ra/<YYYY-MM-DD>_<BRAND>_<chủ-đề>/": video, preview, .srt, ảnh bìa, phiếu duyệt.
//   Ảnh   → "CLAUDE DESIGN/Ảnh final/<YYMMDD>-<BRAND>-<chủ-đề>/": ảnh, PDF/TIFF in, preview_*.
const EXPORTS = {
  "edit-video": { rootKey: "videoExportRoot", file: /\.(mp4|mov|srt|jpe?g|png)$/i, preview: /_preview\.(mp4|mov)$/i,
    folder: (day, t) => `${day}_${t.brand}_${slug(WF.fullTitle(t))}` },
  "design-anh": { rootKey: "imageExportRoot", file: /\.(png|jpe?g|webp|gif|pdf|tiff?)$/i, preview: /^preview_/i,
    folder: (day, t) => `${day.slice(2).replace(/-/g, "")}-${t.brand}-${slug(WF.fullTitle(t))}` },
};
const EXPORT_ROOMS = new Set(Object.keys(EXPORTS));
let upSeq = 0; // số thứ tự lượt tải lên trong phiên worker (hai lượt cùng mili-giây vẫn khác thư mục)
function exportOutput(room, root, t, dir, prev, outDir = null) {
  const spec = EXPORTS[room];
  const day = new Date(t.created_at || Date.now()).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const out = outDir || path.join(root, spec.folder(day, t));
  fs.mkdirSync(out, { recursive: true });
  // Bản của lượt trước: xóa đúng nơi nó nằm (thư mục cũ có thể khác, vd. TLG đổi tên bộ source khi dựng lại).
  for (const f of (prev && prev.files) || []) { try { fs.unlinkSync(path.join(prev.dir || out, f)); } catch { /* đã xóa */ } }
  const files = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (!spec.file.test(name) || name.startsWith("_") || !fs.statSync(p).isFile()) continue;
    // Video: chỉ một bản chính (22/12/2026), bản _preview cũ (nếu skill vẫn xuất) không chép sang thư mục thành phẩm / Drive.
    if (room === "edit-video" && spec.preview.test(name)) continue;
    fs.copyFileSync(p, path.join(out, name)); files.push(name);
  }
  const res = path.join(dir, "ket-qua.md");
  if (fs.existsSync(res)) { fs.copyFileSync(res, path.join(out, "PHIEU-DUYET.md")); files.push("PHIEU-DUYET.md"); }
  return { dir: out, files, cleaned: false };
}
const exportVideo = (root, t, dir, prev) => exportOutput("edit-video", root, t, dir, prev);

// Phòng nhận dữ liệu văn phòng (du-lieu-van-phong.json) trước khi làm.
const DATA_ROOMS = new Set(["brief-thang", "bao-cao", "lap-ke-hoach", "ke-hoach-thang", "xu-huong", "nghien-cuu-thang", "hoc-kien-thuc", "danh-gia"]);
// Phòng nhận thêm sổ tay SEO website (ngoài sổ tay của brand). Phòng Săn xu hướng nhận sổ tay mọi brand.
const WEB_DOC_ROOMS = new Set(["viet-web", "ke-hoach-thang"]); // + Đăng bài khi việc có bài web
// Kết quả được lưu vào Thư viện sau khi Sếp duyệt: phòng nguồn → loại tư liệu + tiền tố tên.
const SAVE_DOC = {
  "quet-doi-thu": { loai: "doi-thu", ten: "Quét đối thủ" },
  "nghien-cuu-thang": { loai: "nghien-cuu", ten: "Nghiên cứu tháng" },
  "ke-hoach-thang": { loai: "ke-hoach", ten: "Kế hoạch tháng" },
  "xu-huong": { loai: "nghien-cuu", ten: "Xu hướng tuần" },
  "hoc-kien-thuc": { loai: "kien-thuc", ten: "Bài học nghề content" },
  "ghi-hop": { loai: "quyet-dinh", ten: "Biên bản họp" },
};
// Phòng tạo ke-hoach.json (tach-viec đọc file của phòng gần nhất trước nó trong quy trình).
const PLAN_ROOMS = new Set(["lap-ke-hoach", "xu-huong", "ke-hoach-thang", "ghi-hop"]);

function isEmptyPlan(raw) {
  try {
    const d = JSON.parse(String(raw).replace(/^﻿/, "").trim() || "[]");
    const list = Array.isArray(d) ? d : d && Array.isArray(d.viec) ? d.viec : null;
    return !!list && list.length === 0;
  } catch { return false; }
}

// Phòng có kết quả cần lưu: phòng gần nhất trước bước hiện tại nằm trong SAVE_DOC.
function saveSource(t) {
  return (t.pipeline || []).slice(0, t.step).reverse().find((r) => SAVE_DOC[r]) || null;
}

// Phòng nội bộ: worker tự làm. Mỗi phòng ghi tien-do.json để chạy lại (sau khi tắt worker giữa chừng) không làm trùng.
const INTERNAL = {
  // Kế hoạch đã duyệt → tạo từng việc.
  async "tach-viec"({ t, dir, store, meta, now }) {
    let file = null;
    for (const r of (t.pipeline || []).slice(0, t.step).reverse()) {
      if (!PLAN_ROOMS.has(r)) continue;
      const f = ((t.outputs && t.outputs[r] && t.outputs[r].files) || []).find((x) => x.name === "ke-hoach.json");
      file = f && f.local && fs.existsSync(f.local) ? f.local : path.join(path.dirname(dir), r, "ke-hoach.json");
      // Kết quả do Claude Duet ghi thẳng vào Supabase không có file trên máy: kế hoạch nằm ở outputs[phòng].ke_hoach.
      const inline = t.outputs && t.outputs[r] && t.outputs[r].ke_hoach;
      if (!fs.existsSync(file) && inline != null) { file = path.join(dir, "ke-hoach.json"); fs.writeFileSync(file, typeof inline === "string" ? inline : JSON.stringify(inline)); }
      break;
    }
    if (!file || !fs.existsSync(file)) throw new Error("Phòng lập kế hoạch chưa tạo ke-hoach.json. Yêu cầu phòng làm lại.");
    const raw = fs.readFileSync(file, "utf8");
    // Kế hoạch chỉ cập nhật plan (việc đã giao riêng) → ke-hoach.json rỗng là hợp lệ: xong, không tạo việc.
    if (isEmptyPlan(raw)) return { text: "# Không tạo việc mới\n\nKế hoạch chỉ cập nhật plan, không có việc mới cần giao.", summary: "Không tạo việc mới (kế hoạch chỉ cập nhật plan)", extra: { created: [] } };
    const { items, notes } = parsePlan(raw, { meta, task: t, now: now() });
    const prog = path.join(dir, "tien-do.json");
    const made = fs.existsSync(prog) ? JSON.parse(fs.readFileSync(prog, "utf8")) : {};
    for (let i = 0; i < items.length; i++) {
      if (made[i]) continue;
      // Khóa theo việc kế hoạch + thứ tự: worker dừng sau khi Supabase đã tạo mà chưa kịp ghi tien-do.json → lần sau tìm lại, không tạo trùng.
      const row = store.insertOnce ? (await store.insertOnce(WF.hold(items[i]), `tach:${t.id}:${i}`)).row : await store.insert(WF.hold(items[i]));
      made[i] = { id: row.id, title: row.title, room: row.room };
      fs.writeFileSync(prog, JSON.stringify(made));
      await store.event(row.id, "tu-ke-hoach", row.room, `Tạo từ kế hoạch #${t.id}`);
    }
    const ids = Object.values(made);
    const text = [`# Đã tạo ${ids.length} việc từ kế hoạch`, "", ...ids.map((x) => `- #${x.id} ${x.title} → ${meta.rooms[x.room] ? meta.rooms[x.room].name : x.room}`),
      ...(notes.length ? ["", "## Điều chỉnh", ...notes.map((n) => `- ${n}`)] : [])].join("\n");
    return { text, summary: `Tạo ${ids.length} việc từ kế hoạch${notes.length ? `, ${notes.length} điều chỉnh` : ""}`, extra: { created: ids.map((x) => x.id) } };
  },
  // Video Sếp đã duyệt → mỗi video một việc: có caption → bàn giao Sếp tự đăng → phiếu Base; chưa có → Viết content trước.
  async "tach-video"({ t, dir, store, meta }) {
    const editRoom = (t.pipeline || []).slice(0, t.step).reverse().find((r) => r === "edit-video");
    const items = TachVideo.plan(t, t.step, editRoom || "edit-video");
    const prog = path.join(dir, "tien-do.json");
    const made = fs.existsSync(prog) ? JSON.parse(fs.readFileSync(prog, "utf8")) : {};
    for (const it of items) {
      if (made[it.key]) continue;
      const row = store.insertOnce ? (await store.insertOnce(it.row, it.key)).row : await store.insert(it.row);
      made[it.key] = { id: row.id, title: row.title, room: row.room, caption: it.hasCaption };
      fs.writeFileSync(prog, JSON.stringify(made));
      await store.event(row.id, "tu-video", row.room, `Tách từ việc dựng video #${t.id}`);
    }
    const ids = Object.values(made);
    const rn = (k) => (meta.rooms[k] ? meta.rooms[k].name : k);
    const text = [`# Đã tách ${ids.length} video thành ${ids.length} việc`, "",
      ...ids.map((x) => `- #${x.id} ${x.title} → ${x.caption ? "bàn giao anh tự đăng (đã có caption)" : rn(x.room) + " (viết caption trước, rồi bàn giao)"}`)].join("\n");
    return { text, summary: `Tách ${ids.length} video → ${ids.length} việc bàn giao anh tự đăng`, extra: { created: ids.map((x) => x.id) } };
  },
  // Báo cáo quét đối thủ đã duyệt → lưu vào Thư viện cho các phòng viết bài.
  // Lưu kết quả phòng đứng ngay trước bước duyệt (quét đối thủ, nghiên cứu tháng, kế hoạch tháng…).
  async "luu-thu-vien"({ t, dir, store, meta }) {
    const k = saveSource(t);
    const src = k && t.outputs && t.outputs[k];
    if (!src || !src.text) throw new Error("Không có kết quả nào để lưu vào Thư viện");
    const kind = SAVE_DOC[k];
    // Mỗi phòng nguồn một file tiến độ (quy trình tháng lưu hai lần). Việc cũ của phòng Quét đối thủ dùng tien-do.json.
    const prog = path.join(dir, `tien-do-${k}.json`), old = path.join(dir, "tien-do.json");
    let saved = fs.existsSync(prog) ? JSON.parse(fs.readFileSync(prog, "utf8")) : k === "quet-doi-thu" && fs.existsSync(old) ? JSON.parse(fs.readFileSync(old, "utf8")) : null;
    if (!saved) {
      const day = new Date(t.created_at || Date.now()).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
      saved = await store.insertDoc({ brand: t.brand, loai: kind.loai, title: `${kind.ten} ${day}: ${t.title}`.slice(0, 200), content: src.text, ghim: false });
      fs.writeFileSync(prog, JSON.stringify({ id: saved.id, title: saved.title }));
    }
    const loai = ((meta.docTypes || []).find((x) => x.ma === kind.loai) || {}).ten || kind.loai;
    return { text: `# Đã lưu vào Thư viện\n\n- ${saved.title} (Thư viện · ${t.brand} · ${loai})`, summary: `Lưu ${kind.ten.toLowerCase()} vào Thư viện` };
  },
};

function createEngine({ store, tg: tgRaw, runner, cfg, meta, log = console.log, now = () => Date.now(), driveExists, launchDrive, probeUsage }) {
  // Tin Tony gửi đi theo kênh Sếp đang nhắn: Telegram, hoặc khung chat Tony trong app (bảng tony_chat).
  const channel = new AsyncLocalStorage();
  const tg = new Proxy(tgRaw, { get(o, k) { if (k === "send") { const c = channel.getStore(); if (c) return c.send; } const v = o[k]; return typeof v === "function" ? v.bind(o) : v; } });
  const { rooms, brands, urgency } = meta;
  const running = new Map(); // id -> { room, job }
  let lastLoginWarn = 0;
  let pausedUntil = 0;
  // Hai làn gọi Claude: các phòng dùng chung MỘT làn (tiết kiệm hạn mức), Tony (app/Telegram) có làn riêng
  // để Sếp hỏi / giao việc vẫn được trả lời ngay cả khi một phòng đang làm việc dài. Tin của Tony vẫn lần lượt.
  const tails = { phong: Promise.resolve(), tony: Promise.resolve() };
  function runOne(options) {
    const lane = options.tony ? "tony" : "phong";
    const turn = tails[lane].then(async () => {
      if (options.signal?.aborted) return { ok: false, cancelled: true };
      if (now() < pausedUntil) return { ok: false, limited: true, resetAt: pausedUntil };
      const result = await runner(options);
      if (result.limited && options.tony) pausedUntil = Math.max(pausedUntil, result.resetAt || now() + 30 * 60000);
      return result;
    });
    tails[lane] = turn.catch(() => {});
    return turn;
  } // hết hạn mức Claude: cả văn phòng nghỉ tới lúc reset
  const ledger = Tony.ledger(cfg.outputRoot); // sổ hạn mức của Tony
  // Hạn mức 5 giờ dùng chung (máy văn phòng + Duet + chat): đo bằng /usage nếu Claude Code cho biết, không thì ước từ sổ.
  const quota = HanMuc.createMeter({ ledger, probe: probeUsage || null, now, cfg: cfg.hanMuc || {}, log });
  const jobs = new Set(); // việc Tony đang xử lý tin nhắn (chạy nền, không chặn Telegram)
  const bg = (p) => { const j = p.catch((e) => log(`[tony] ${e.message}`)).finally(() => jobs.delete(j)); jobs.add(j); return j; };
  // Sổ hạn mức: mỗi lượt một dòng — phòng, việc, quy trình, lần thử, kết quả, thời gian, token đo được (null = không đo được), ước tính $.
  const flowCode = (buoc) => { const f = (meta.pipelines || []).find((x) => JSON.stringify(x.buoc) === JSON.stringify(buoc || [])); return f ? f.ma : null; };
  const record = (r, task, room, t, extra = {}) => {
    const result = r.code ? "code" : r.ok ? "ok" : r.limited ? "het-han-muc" : r.cancelled ? "huy" : /Quá thời gian/.test(r.error || "") ? "timeout" : "loi";
    const tokens = r.tokens && typeof r.tokens === "object" ? r.tokens : null;
    // Đo đầu vào (không ghi nội dung tài liệu): brand, kỳ dữ liệu, số bản ghi, độ dài lời dặn, nhóm tài liệu GỢI Ý và tài liệu Claude THẬT SỰ mở (nếu runner thấy).
    const opened = Array.isArray(r.opened) ? [...new Set(r.opened.map((p) => String(p).split(/[\\/]/).slice(-2).join("/")))].slice(0, 40) : null;
    try { ledger.add({ at: now(), task, room, flow: t ? flowCode(t.pipeline) : null, attempt: t ? (t.attempts || 0) + 1 : null, result, ok: !!r.ok, limited: !!r.limited, cancelled: !!r.cancelled, secs: r.secs || 0, costUsd: r.costUsd ?? null, tokens, model: r.model || "",
      ...(t ? { brand: t.brand } : {}), ...extra, ...(opened ? { da_mo: opened } : {}),
      ...(r.models ? { models: r.models } : {}), ...(r.subagents ? { tro_ly_con: r.subagents } : {}) }); }
    catch (e) { log(`[tony] không ghi được sổ hạn mức: ${e.message}`); }
  };

  // Phòng "ngoai" (vd. "duet"): việc vẫn nằm trên bảng chính, nhưng Claude Duet làm và ghi kết quả vào Supabase
  // (docs/NOI-DUET.md). Worker không nhận việc ở phòng này; phòng vẫn tính là mở cho kế hoạch và việc định kỳ.
  const workerRooms = () => Object.keys(rooms).filter((k) => rooms[k].enabled && !rooms[k].human && !rooms[k].external && (ROOM_TASK[k] || INTERNAL[k]));
  const isChrome = (r) => !!(ROOM_TASK[r] && ROOM_TASK[r].chrome);
  const iso = (ms) => new Date(ms).toISOString();
  const vnDate = (ms, o) => new Date(ms).toLocaleString("vi-VN", { timeZone: cfg.timezone || "Asia/Ho_Chi_Minh", ...o });
  const roomName = (k) => (rooms[k] ? rooms[k].name : k);
  const saveLabel = (r) => { const k = SAVE_DOC[r] ? SAVE_DOC[r].loai : "ghi-chu"; return ((meta.docTypes || []).find((x) => x.ma === k) || {}).ten || k; };
  const label = (t) => `<b>${esc(WF.label(t))}</b> · ${esc(urgency[t.urgency] || "")}`;
  const appBtn = () => (/^https:\/\//.test(cfg.appUrl || "") ? [[{ text: "Mở văn phòng", url: cfg.appUrl }]] : []);

  // minutes = 0 lúc worker vừa bật: mọi việc "đang làm" đều do worker cũ bỏ dở (chỉ một worker trên máy) → nhận lại ngay.
  async function recoverStale(minutes = cfg.staleMinutes) {
    for (const t of await store.listStale(minutes)) {
      if (running.has(t.id)) continue;
      await store.patch(t.id, { status: "cho" }, { status: "dang-lam" });
      log(minutes ? `Trả việc #${t.id} về hàng chờ (đang làm dở quá ${minutes} phút)` : `Nhận lại việc #${t.id} bị dừng giữa chừng lần chạy trước`);
    }
  }

  // ---- Ổ Google Drive (G:): phòng cần footage / file trên Drive chỉ nhận việc khi ổ có ----
  // Sáng 04/12/2026 Google Drive chưa chạy → phòng Edit chạy 3 lượt không có footage, hỏi Sếp 3 lần. Giờ: ổ chưa có thì
  // giữ việc trong hàng chờ, tự mở Google Drive, báo Sếp MỘT lần; ổ có lại thì làm tiếp và báo.
  const DRIVE = cfg.driveRoot || "G:/Drive của tôi";
  const DRIVE_ROOMS = new Set(Object.entries(ROOM_TASK).filter(([, d]) => (d.dirs || []).some((x) => /^G:/i.test(String(x)))).map(([k]) => k));
  const hasDrive = driveExists || (() => fs.existsSync(DRIVE));
  // Chỉ worker.js thật truyền launchDrive (mở Google Drive). Mặc định không mở gì: test / công cụ khác không được bật chương trình
  // thật (08/12/2026: mỗi lần chạy test mở một cửa sổ cmd launch.bat, tràn màn hình).
  const openDrive = launchDrive || (() => false);
  const drv = { ok: true, checked: 0, launched: 0, warned: false };
  async function driveGate(free) {
    const need = free.filter((r) => DRIVE_ROOMS.has(r));
    if (!need.length) return free;
    if (now() - drv.checked > 30000) { drv.ok = !!hasDrive(); drv.checked = now(); }
    if (drv.ok) {
      if (drv.warned) { drv.warned = false; log("✓ Ổ Google Drive đã có lại"); await tg.send(`✅ Ổ Google Drive (${esc(DRIVE)}) đã có lại. Các phòng video / đăng bài làm tiếp việc đang chờ.`).catch(() => {}); }
      return free;
    }
    const waiting = await store.nextTask(need);
    if (waiting) {
      if (now() - drv.launched > 10 * 60000) { drv.launched = now(); const ok = (() => { try { return openDrive(); } catch { return false; } })(); log(`⚠ Chưa có ổ ${DRIVE}: ${ok ? "đã thử mở Google Drive" : "không tìm thấy Google Drive để mở"}, giữ việc video / đăng bài trong hàng chờ`); }
      if (!drv.warned) {
        drv.warned = true;
        await tg.send(`⚠️ Máy văn phòng chưa có ổ Google Drive (${esc(DRIVE)}), nên phòng ${esc([...new Set(need.map(roomName))].join(", "))} chưa lấy được footage / file.
- Em đã tự mở Google Drive for desktop. Nếu Drive hỏi đăng nhập, anh đăng nhập giúp trên máy.
- Việc #${waiting.id} và các việc cần Drive vẫn giữ trong hàng chờ, KHÔNG chạy thử rồi hỏi lại anh. Ổ có lại là tự làm tiếp, em báo.`).catch(() => {});
      }
    }
    return free.filter((r) => !DRIVE_ROOMS.has(r));
  }

  let claiming = false;
  async function tick() {
    if (claiming) return false;
    claiming = true;
    try {
      await holdUnapproved();
      if (now() < pausedUntil || running.size >= 1) return false;
      return await claimReady();
    } finally { claiming = false; }
  }
  // Việc mới vào hàng chờ mà Sếp chưa duyệt (giao trên app, Tony, định kỳ, Thư ký…) → chuyển sang "chờ duyệt để làm"
  // và nhắn Sếp kèm nút. Không phòng nào nhận việc chưa duyệt (claimReady lọc lần nữa).
  async function holdUnapproved() {
    if (typeof store.list !== "function") return;
    const fresh = (await store.list({ status: "eq.cho", step: "eq.0" })).filter(WF.needsApproval);
    let held = 0;
    for (const t of fresh) {
      const h = WF.hold(t);
      if (await store.patch(t.id, { status: h.status, outputs: h.outputs }, { status: "cho", step: 0 })) {
        held++;
        await store.event(t.id, "cho-duyet", t.room, "Vào hàng chờ, đợi Sếp duyệt để làm");
        log(`⏸ Việc #${t.id} chờ Sếp duyệt để làm`);
      }
    }
    if (held) await announceNew();
  }
  // ---- Hạn mức 5 giờ (Sếp 15/12/2026) ----
  // Bước không gọi Claude (phòng nội bộ, phiếu đăng lập bằng code) luôn chạy. Bước có Claude: chỉ bắt đầu khi còn
  // đủ làm trọn; đăng bài / phiếu base khi hạn mức còn ít thì để Sếp tự làm (task chờ Sếp, nút Hoàn thiện).
  const usesClaude = (t) => {
    if (INTERNAL[t.room]) return false;
    if (t.room === "dang-bai" && !t.boss_note) { try { if (buildTicket(t, meta, now())) return false; } catch { /* để phòng làm */ } }
    return true;
  };
  const pctTxt = (s) => `${s.src === "uoc" ? "khoảng " : ""}${Math.round(100 - s.pct)}%`;
  const resetTxt = (ms) => (ms ? new Date(ms).toLocaleTimeString("vi-VN", { timeZone: cfg.timezone, hour: "2-digit", minute: "2-digit" }) : "lúc reset");
  async function quotaGate(t) {
    if (!usesClaude(t)) return { go: true };
    await quota.refresh();
    const d = quota.decide(t.room, { rush: WF.rush(t) });
    if (d.hold) await holdEvent(t, d);
    if (d.handoff) {
      const fields = { status: "cho-sep", outputs: { ...(t.outputs || {}), _tu_lam: { room: t.room, at: iso(now()), con: Math.round(d.left), reset: d.state.resetAt ? iso(d.state.resetAt) : null, nguon: d.state.src } } };
      if (await store.patch(t.id, fields, { status: "cho" })) {
        await store.event(t.id, "tu-lam", t.room, `Hạn mức còn ${pctTxt(d.state)}: để Sếp tự làm bước ${roomName(t.room)}`);
        log(`✋ Việc #${t.id}: hạn mức còn ${pctTxt(d.state)}, để Sếp tự làm ${roomName(t.room)}`);
        await tg.send(`✋ ${label(t)}\nHạn mức Claude còn ${pctTxt(d.state)} (reset ${resetTxt(d.state.resetAt)}). Em để bước <b>${esc(roomName(t.room))}</b> cho anh tự làm, giữ hạn mức cho việc sản xuất. Làm xong anh bấm <b>Hoàn thiện</b> trên app; muốn máy làm sau reset thì bấm <b>Để máy làm</b>.`, appBtn()).catch(() => {});
      }
    }
    return d;
  }
  // Mỗi việc bị giữ ghi một dòng nhật ký lý do (một lần cho mỗi cửa sổ hạn mức), để app thấy vì sao việc đứng (#89 15/12/2026).
  const heldLogged = new Map();
  async function holdEvent(t, d) {
    const key = `${d.state.resetAt || ""}`;
    if (heldLogged.get(t.id) === key) return;
    heldLogged.set(t.id, key);
    const extra = d.rush ? "" : ` (gồm dư phòng ước sai và ${quota.opts.reservePct}% chừa lại)`;
    await store.event(t.id, "giu-han-muc", t.room, `Giữ vì hạn mức: còn ${pctTxt(d.state)}, bước ${roomName(t.room)} cần ${d.cost.from === "mac-dinh" ? "tạm tính " : "khoảng "}${Math.round(d.cost.pct)}%, phải còn ${Math.round(d.need)}%${extra}. Tự chạy sau reset ${resetTxt(d.state.resetAt)}${d.rush ? "" : "; bấm Chạy ngay để chỉ cần đủ chi phí ước"}.`).catch(() => {});
    // Ghi mốc giữ lên việc (một lần mỗi cửa sổ hạn mức) để sơ đồ văn phòng hiện phòng "giữ hạn mức" thay vì cho vào căng tin.
    // Việc trong hàng chờ chỉ có outputs rút gọn: đọc đủ rồi mới ghi, kèm điều kiện updated_at để không đè thay đổi của Sếp.
    if (d.state.resetAt && store.get) try {
      const full = await store.get(t.id);
      if (full && full.status === "cho") await store.patch(t.id, { outputs: { ...(full.outputs || {}), _giu_han_muc: { reset: iso(d.state.resetAt), at: iso(now()) } } }, { status: "cho", ...(full.updated_at ? { updated_at: full.updated_at } : {}) });
    } catch (e) { log(`  không ghi được mốc giữ hạn mức #${t.id}: ${e.message}`); }
  }
  let lastHoldKey = "";
  async function noticeHold(held) {
    const s = held[0].d.state;
    const key = `${s.resetAt || ""}:${held.map((h) => h.t.id).join(",")}`;
    if (key === lastHoldKey) return;
    lastHoldKey = key;
    const lines = held.slice(0, 5).map((h) => `• #${h.t.id} ${esc(roomName(h.t.room))}: cần ${h.d.cost.from === "mac-dinh" ? "tạm tính " : "khoảng "}${Math.round(h.d.cost.pct)}%`).join("\n");
    log(`⏳ Hạn mức còn ${pctTxt(s)}: giữ ${held.map((h) => "#" + h.t.id).join(", ")} tới ${resetTxt(s.resetAt)}`);
    await tg.send(`⏳ Hạn mức Claude còn ${pctTxt(s)} (${s.src === "do" ? "đo từ tài khoản, gồm cả Duet" : "ước từ máy văn phòng, chưa tính Duet"}), reset ${resetTxt(s.resetAt)}. Em giữ lại phần còn lại, không bắt đầu việc làm không trọn:\n${lines}\nTới giờ reset em tự làm tiếp. Gấp thì anh bấm Chạy ngay (chạy khi còn đủ chi phí ước, không tính phần dư phòng) hoặc Hoàn thiện để tự xử lý.`).catch(() => {});
  }
  async function claimReady() {
    const busy = new Set([...running.values()].map((r) => r.room));
    // Chỉ một phòng dùng Chrome chạy một lúc (cùng một trình duyệt của Sếp).
    const chromeBusy = [...busy].some(isChrome);
    const free = await driveGate(workerRooms().filter((r) => !busy.has(r) && !(chromeBusy && isChrome(r))));
    const options = typeof store.queueCandidates === "function" ? await store.queueCandidates(free) : null;
    let t;
    if (options) {
      // Chỉ việc Sếp đã duyệt; phòng còn giữ việc chưa xong hết các bước thì việc mới đợi (trừ việc Sếp bấm Chạy ngay).
      const holders = WF.roomHolders(typeof store.openBrief === "function" ? await store.openBrief() : options);
      const ordered = WF.queueOrder(options.filter((x) => WF.approved(x) && !WF.deferred(x, now())), now(), meta.prepHours)
        .filter((x) => !WF.waitingOn(x, null, holders).length);
      // Hạn mức: việc không đủ làm trọn thì giữ lại, xét việc kế tiếp (việc nhỏ hơn có thể vừa).
      const held = [];
      for (const x of ordered) {
        const g = await quotaGate(x);
        if (g.go) { t = x; break; }
        if (g.hold) held.push({ t: x, d: g });
      }
      if (!t && held.length) await noticeHold(held);
    } else {
      t = await store.nextTask(free);
      if (t && !WF.approved(t)) t = null;
      if (t) { const g = await quotaGate(t); if (!g.go) { if (g.hold) await noticeHold([{ t, d: g }]); t = null; } }
    }
    if (!t) return false;
    const claimed = await store.claim(t.id);
    if (!claimed) return false;
    const job = work(claimed).catch((e) => log(`Việc #${t.id} lỗi ngoài dự kiến: ${e.stack || e}`)).finally(() => running.delete(t.id));
    running.set(t.id, { room: claimed.room, job });
    return true;
  }

  const libraryCache = new Map();
  async function work(t) {
    const room = t.room;
    const dir = path.join(taskDir(cfg.outputRoot, t), room);
    fs.mkdirSync(dir, { recursive: true });
    const ask = path.join(dir, "can-sep.md"), res = path.join(dir, "ket-qua.md");
    if (room === "danh-gia") {
      if (Array.isArray((t.outputs || {})._bai)) fs.writeFileSync(path.join(dir, "bai-can-danh-gia.json"), JSON.stringify(t.outputs._bai, null, 1));
      const med = readJ(medFile(), null);
      if (med && !fs.existsSync(path.join(dir, "trung-vi.json"))) fs.writeFileSync(path.join(dir, "trung-vi.json"), JSON.stringify(med, null, 1));
    }
    // Câu hỏi lượt trước: giữ lại (đổi tên) để lượt chạy sau biết Sếp trả lời "A" là A của câu nào.
    const askPrev = path.join(dir, "can-sep.lan-truoc.md");
    try { if (fs.existsSync(ask)) fs.renameSync(ask, askPrev); } catch { try { fs.unlinkSync(ask); } catch { /* chưa có */ } }
    try { fs.unlinkSync(path.join(dir, "cho-tai-video.json")); } catch { /* chưa có */ }
    if (room === "dang-bai") try { fs.unlinkSync(path.join(dir, "phieu.json")); } catch { /* chưa có */ }
    if (fs.existsSync(res)) fs.renameSync(res, path.join(dir, "ket-qua.lan-truoc.md")); // bản cũ vẫn nằm trong prompt
    const started = now();
    log(`→ ${roomName(room)} nhận việc #${t.id} "${t.title}"`);
    await store.event(t.id, "bat-dau", room, `${roomName(room)} nhận việc`);
    if (INTERNAL[room]) return internal(t, room, dir);
    const keyIn = inputKey(t, room, rooms), past = t.outputs?.[room];
    // Reuse only deterministic dependencies for editorial stages, never browser actions, publishing or data refreshes.
    const reusable = ["viet-content", "design-anh", "kich-ban", "edit-video", "viet-web"].includes(room);
    if (reusable && t.outputs?._reuse && !t.boss_note && past?.input_key === keyIn && past.text &&
        (past.files || []).every((f) => !f.local || fs.existsSync(f.local))) {
      const done = await store.patch(t.id, { step: t.step + 1, status: "cho", attempts: 0, last_error: null }, { status: "dang-lam" });
      if (done) {
        fs.writeFileSync(res, past.text, "utf8");
        record({ ok: true, code: true }, t.id, room, t);
        await store.event(t.id, "tai-su-dung", room, "Đầu vào không đổi; giữ kết quả, không gọi Claude");
      }
      return;
    }
    // Lên lịch: Page / giờ đổi SAU khi Sếp duyệt phiếu → không đăng theo phiếu cũ, quay lại lập phiếu để Sếp duyệt lại.
    if (room === "dang-bai-lich") {
      const ph = (t.outputs || {})["dang-bai"], from = t.pipeline.indexOf("dang-bai");
      const staleMedia = (ph?.ticket_files || []).find((f) => f.sha256 && (() => {
        try { return require("crypto").createHash("sha256").update(fs.readFileSync(f.local)).digest("hex") !== f.sha256; }
        catch { return true; }
      })());
      if (staleMedia || (ph && "lich" in ph && from >= 0 && JSON.stringify(ph.lich || null) !== JSON.stringify(t.lich_dang || null))) {
        const note = staleMedia ? "File trên PC không còn khớp bản trong phiếu. Đối chiếu file, lập phiếu mới và yêu cầu Sếp duyệt lại trước khi đăng." : "Lịch đăng (Page / giờ) đã đổi sau khi Sếp duyệt phiếu. Lập lại phiếu theo lịch mới để Sếp duyệt lại trước khi lên lịch.";
        await store.patch(t.id, { step: from, status: "cho", boss_note: note }, { status: "dang-lam" });
        await store.event(t.id, "duyet-lai", room, note);
        log(`↩ Việc #${t.id}: lịch đăng đổi sau khi duyệt → quay lại lập phiếu`);
        return;
      }
    }
    // Lượt chạy lại của phòng có thao tác thật: đọc thao-tac.json bằng code, báo rõ mục nào xong / cần đối chiếu.
    let progress = "";
    if (room === "dang-bai-lich" || room === "phieu-base-xong") {
      const tt = readJ(path.join(dir, "thao-tac.json"), null), list = Array.isArray(tt) ? tt : tt && Array.isArray(tt.muc) ? tt.muc : [];
      const ver = phieuVersion(t);
      if (list.length) {
        const done = list.filter((m) => m.trang_thai === "xong" && (!m.phieu_ver || m.phieu_ver === ver));
        const check = list.filter((m) => m.trang_thai === "bat-dau" || m.trang_thai === "chua-xac-minh");
        const stale = list.filter((m) => m.trang_thai === "xong" && m.phieu_ver && m.phieu_ver !== ver);
        progress = ["\n## Tiến độ lượt trước (thao-tac.json — văn phòng đọc sẵn)",
          done.length ? `- ĐÃ XONG, KHÔNG làm lại: ${done.map((m) => `${m.muc}${m.link ? ` (${m.link})` : ""}`).join("; ")}` : "",
          check.length ? `- CẦN ĐỐI CHIẾU trên nền tảng trước, không bấm lại khi chưa xác minh: ${check.map((m) => m.muc).join("; ")}` : "",
          stale.length ? `- Đã làm theo PHIẾU CŨ (phiên bản khác): ${stale.map((m) => m.muc).join("; ")} — không tự làm lại, hỏi Sếp.` : ""].filter(Boolean).join("\n");
      }
    }
    let dataStat = null;
    if (DATA_ROOMS.has(room)) {
      try { dataStat = await officeData(dir, t, room); } catch (e) { log(`  không lấy được dữ liệu văn phòng: ${e.message}`); }
    }

    let library = [];
    if (cfg.libraryRoot && store.listDocs) {
      try {
        const cached = libraryCache.get(t.brand);
        if (cached && cached.until > now()) library = cached.library;
        else {
          library = await syncLibrary({ store, root: cfg.libraryRoot, brand: t.brand, meta, log });
          libraryCache.set(t.brand, { until: now() + 60000, library });
        }
      }
      catch (e) { log(`  [thư viện] lỗi đồng bộ: ${e.message}`); }
    }
    const agentDocs = soTayFor(t, room);
    // Toàn văn kết quả các phòng trước nằm sẵn ở _dau-vao/ (lời dặn chỉ đưa nguyên văn phần phòng này cần, còn lại tóm tắt + đường dẫn).
    try {
      const inDir = path.join(dir, "_dau-vao");
      for (const [r, o] of handoffs(t, room, rooms)) {
        fs.mkdirSync(inDir, { recursive: true });
        fs.writeFileSync(path.join(inDir, `${r}.md`), o.text, "utf8");
      }
    } catch (e) { log(`  không ghi được _dau-vao: ${e.message}`); }
    let customerFacts = null;
    if (["nghien-cuu-thang", "ke-hoach-thang"].includes(room)) {
      try { customerFacts = readBundle(cfg, t.brand, now()); }
      catch (e) { log("  [insight] không đọc được gói tổng hợp, không đọc dữ liệu gốc thay thế"); }
    }
    let askBlock = "";
    if (t.boss_note) try {
      const q = fs.readFileSync(path.join(dir, "can-sep.lan-truoc.md"), "utf8").trim();
      if (q) askBlock = `\n## Câu phòng đã hỏi Sếp ở lượt trước (câu trả lời của Sếp ở trên là trả lời cho câu này)\n${q.slice(0, 4000)}\n`;
    } catch { /* lượt trước không hỏi */ }
    const prompt = buildPrompt({ task: t, room, customerFacts, roomName: roomName(room), dir: dir.split(path.sep).join("/"), rooms, brands, urgency, library, meta: { ...meta, planFolder: cfg.planDriveFolderId || "", briefFolders: cfg.briefFolders || {}, driveRoot: cfg.driveRoot }, agentDocs }) + askBlock + progress;
    const def = ROOM_TASK[room];
    // Phòng đọc được: thư mục cả việc (kết quả các phòng trước), Thư viện, sổ tay agent, và thư mục riêng của phòng (vd. kho kết quả, ổ Drive).
    // Ổ Google Drive đồng bộ: mọi phòng đọc được (Sếp gửi link Drive cho cả phòng Design / Viết content…), nhưng chỉ phòng có
    // ổ trong def.dirs mới bị giữ việc khi ổ chưa có (driveGate) — phòng khác vẫn đọc qua connector.
    const driveDir = cfg.driveRoot && fs.existsSync(cfg.driveRoot) ? [cfg.driveRoot] : [];
    const extraDirs = [...new Set([path.dirname(dir), ...library.map((l) => l.dir), ...(agentDocs.length ? [cfg.agentDocsRoot] : []), ...(def.dirs || []).filter((d) => fs.existsSync(d)), ...driveDir])];
    // Mọi phòng được ĐỌC Google Drive / Docs / Sheets; quyền ghi vẫn chỉ phòng có trong def.tools.
    const roomTools = [...new Set([...G_READ, ...(def.tools || [])])];
    // Trong lúc phòng làm: Sếp hủy việc hoặc sửa yêu cầu → dừng ngay (không đợi làm xong mới bỏ).
    const ctl = new AbortController();
    let changed = false, videoPinged = "";
    const watch = setInterval(async () => {
      // Phòng Lên lịch đang mở sẵn trình soạn và CHỜ Sếp gắn video (≥10 MB) ngay trong lượt này → nhắn Telegram ngay.
      if (room === "dang-bai-lich") try {
        const raw = fs.readFileSync(path.join(dir, "cho-tai-video.json"), "utf8");
        if (raw !== videoPinged) {
          videoPinged = raw;
          const w = JSON.parse(raw), items = Array.isArray(w) ? w : [w];
          const lines = items.map((x) => `• ${esc(x.nen_tang || "")} · ${esc(x.trang || "")}\n  Tab: <b>${esc(x.tab || "")}</b>\n  File: <code>${esc(x.file || "")}</code>`).join("\n");
          await tg.send(`📎 ${label(t)}\nPhòng Lên lịch đã điền sẵn mọi thứ, chỉ còn video. Anh mở Chrome, vào đúng tab dưới, bấm "Thêm video" / "Chọn video", dán đường dẫn vào ô File name.\n${lines}\nKhông cần trả lời: tải xong 100% em tự lên lịch (em chờ khoảng 25 phút).`).catch(() => {});
          await store.event(t.id, "cho-tai-video", room, items.map((x) => `${x.trang || ""}: ${x.file || ""}`).join("; ")).catch(() => {});
          log(`📎 Việc #${t.id}: chờ Sếp gắn video trong Chrome`);
        }
      } catch { /* chưa cần gắn video */ }
      try {
        const now = await store.get(t.id);
        if (!now || now.status !== "dang-lam") ctl.abort();
        else if ((now.brief || "") !== (t.brief || "") || (now.boss_note || "") !== (t.boss_note || "")) { changed = true; ctl.abort(); }
      } catch { /* mất mạng: cứ làm tiếp */ }
    }, cfg.watchSeconds * 1000);
    let r = null;
    // Phiếu đăng: đủ caption đã duyệt + 1 Page + giờ hợp lệ + file có thật → văn phòng tự lập phiếu, không gọi Claude.
    // Đang sửa theo ghi chú Sếp thì vẫn để phòng (Claude) làm.
    if (room === "dang-bai" && !t.boss_note) {
      try {
        const tk = buildTicket(t, meta, now());
        if (tk) {
          fs.writeFileSync(res, tk.text, "utf8");
          fs.writeFileSync(path.join(dir, "phieu.json"), JSON.stringify(tk.json, null, 1), "utf8");
          r = { ok: true, summary: "Văn phòng tự lập phiếu đăng từ caption, Page, giờ và file đã duyệt (không gọi Claude).", text: tk.text, secs: 0, costUsd: 0, tokens: null, model: "", code: true };
          log(`  ✎ phiếu đăng #${t.id} lập bằng code (bớt một lượt Claude)`);
        }
      } catch (e) { log(`  không tự lập được phiếu, để phòng làm: ${e.message}`); }
    }
    const q0 = r ? null : quota.measured();
    try { if (!r) r = await runOne({ prompt, cwd: dir, timeoutMin: def.timeoutMin, model: (cfg.roomModels || {})[room] || cfg.model, extraDirs, chrome: !!def.chrome, tools: roomTools, signal: ctl.signal }); }
    finally { clearInterval(watch); }
    // Đo lại sau lượt có gọi Claude: % trước / sau ghi vào sổ để biết mỗi phòng tốn bao nhiêu % một lần.
    let q1 = null;
    if (!r.code) {
      quota.observe(HanMuc.fromRateInfo(r.rateLimit));
      if (r.limited) quota.observe({ pct: 100, resetAt: r.resetAt });
      else if (!r.cancelled) q1 = await quota.refresh(true);
    }
    record(r, t.id, room, t, {
      ...(q0 && q1 && !q1.afterReset ? { pct_truoc: q0.pct, pct_sau: q1.pct } : {}),
      ...(r.limited && r.resetAt ? { resetAt: r.resetAt } : {}),
      prompt_ky_tu: prompt.length,
      ...(dataStat ? { du_lieu: { ky: dataStat.ky, brand: dataStat.brands, ban_ghi: dataStat.records, byte: dataStat.bytes } } : {}),
      so_tay_goi_y: agentDocs.map((d) => `${d.key}:${d.mode}${d.bytes ? `:${d.bytes}` : ""}`),
      ghim_goi_y: pinnedFor(library, room).length,
    });
    if (r.cancelled) {
      if (changed) {
        await store.patch(t.id, { status: "cho" }, { status: "dang-lam" });
        log(`↻ Sếp sửa yêu cầu việc #${t.id}: dừng lượt cũ, làm lại theo yêu cầu mới`);
        await store.event(t.id, "lam-lai", room, "Sếp sửa yêu cầu, làm lại");
      } else log(`■ Dừng việc #${t.id}: Sếp đã tạm dừng, hoàn thiện hoặc hủy`);
      return;
    }
    const fresh = (f) => fs.existsSync(f);

    if (r.limited) {
      await store.patch(t.id, { status: "cho" }, { status: "dang-lam" });
      const until = r.resetAt || now() + 30 * 60000;
      const hhmm = new Date(until).toLocaleTimeString("vi-VN", { timeZone: cfg.timezone, hour: "2-digit", minute: "2-digit" });
      log(`⏸ Hết hạn mức Claude: việc #${t.id} về hàng chờ, văn phòng nghỉ tới ${hhmm}`);
      if (until > pausedUntil) {
        pausedUntil = until;
        await tg.send(`⏸ Hết hạn mức Claude. Các phòng tạm nghỉ tới <b>${hhmm}</b> rồi tự làm tiếp (việc #${t.id} đã về hàng chờ, không tính là lỗi).`).catch(() => {});
      }
      return;
    }

    if (r.ok && fresh(res)) {
      const text = fs.readFileSync(res, "utf8");
      const files = [];
      // Mỗi lượt tải lên một thư mục con riêng: bản sửa thường giữ NGUYÊN tên file, nếu ghi đè cùng đường dẫn thì
      // CDN của Supabase (và trình phát video đang mở trong app) vẫn trả bản cũ → Sếp không thấy bản sửa (10/12/2026).
      const upDir = `${t.id}/${room}/${new Date(now()).toISOString().replace(/[-:.]/g, "").slice(0, 18)}-${(++upSeq).toString(36)}`;
      const names = fs.readdirSync(dir).filter((name) => KEEP.test(name) && !/^(ket-qua|can-sep|tien-do|du-lieu-van-phong)|^_/.test(name) && fs.statSync(path.join(dir, name)).isFile());
      const isNew = newOfRun(names.map((name) => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs })), started);
      const upPrev = previewsToUpload(names.map((name) => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs })), isNew);
      for (const name of names) {
        const p = path.join(dir, name);
        const f = { name, local: p };
        // Bản của lượt trước (#23 15/12/2026: 3 bản dựng nằm chung thư mục) vẫn ghi vào danh sách nhưng đánh dấu cu,
        // không tải lên app, không gửi lại Telegram, để Sếp chỉ thấy bản mới nhất.
        if (!isNew.has(name)) f.cu = true;
        if (!f.cu && IMG.test(name) && fs.statSync(p).size < 8 * 1024 * 1024) {
          try { f.storage = await store.upload(`${upDir}/${name}`, fs.readFileSync(p), MIME[name.split(".").pop().toLowerCase()]); }
          catch (e) { log(`  không tải được ảnh ${name}: ${e.message}`); }
        }
        // Video preview của lượt này lên app để Sếp xem (15/12/2026). Lưu lượng chỉ tính khi Sếp bấm ▶ Xem video
        // (app tải lúc bấm, preload none). Bản quá previewUploadMaxMb (mặc định 15 MB) thì Sếp xem qua Telegram / PC.
        if (!videoToDrive() && (cfg.previewUploadMaxMb ?? 0) > 0 && upPrev.has(name) && fs.statSync(p).size <= cfg.previewUploadMaxMb * 1048576) {
          try { f.storage = await store.upload(`${upDir}/${name}`, fs.readFileSync(p), /\.mov$/i.test(name) ? "video/quicktime" : "video/mp4"); }
          catch (e) { log(`  không tải được preview ${name}: ${e.message}`); }
        }
        files.push(f);
      }
      let exported = null;
      const exRoot = EXPORTS[room] && exportRoot(room);
      if (exRoot) {
        try {
          const brandDir = room === "edit-video" && videoToDrive() ? videoBrandDir(t, dir) : null;
          exported = exportOutput(room, exRoot, t, dir, t.outputs && t.outputs[room] && t.outputs[room].export, brandDir); log(`  thành phẩm → ${exported.dir}`);
          if (room === "edit-video" && videoToDrive()) exported.drive = true;
        }
        catch (e) { log(`  không chép được thành phẩm vào ${exRoot}: ${e.message}`); }
      }
      // Cập nhật skill xong: đẩy bản mới lên MỘT thư mục Drive thống nhất, ghi đè bản cũ (skill-drive.js).
      let skillDrive = null;
      if (room === "cap-nhat-skill") {
        const list = readJ(path.join(dir, "skill-da-sua.json"), null);
        const names = Array.isArray(list) ? list : list && Array.isArray(list.skill) ? list.skill : [];
        if (names.length) {
          try { skillDrive = SkillDrive.pushSkills({ skillsRoot: cfg.skillsRoot || path.join(require("os").homedir(), ".claude", "skills"), dest: SkillDrive.skillDriveDir(cfg), names }); skillDrive.thu_muc = SkillDrive.skillDriveDir(cfg).split(path.sep).join("/"); log(`  skill → ${skillDrive.thu_muc}: ${skillDrive.done.map((x) => x.ten).join(", ") || "không có"}`); }
          catch (e) { log(`  không đẩy được skill lên Drive: ${e.message}`); skillDrive = { done: [], skipped: names.map((n) => ({ ten: n, ly_do: e.message })) }; }
        }
      }
      let posts = null, phieu = null;
      if (room === "dang-bai") phieu = readJ(path.join(dir, "phieu.json"), null);
      if (room === "dang-bai-lich") { const p = readJ(path.join(dir, "dang-bai.json"), null); posts = Array.isArray(p) ? p : p && Array.isArray(p.bai) ? p.bai : null; }
      const ticketFiles = [];
      if (Array.isArray(phieu?.bai)) {
        const refs = new Set(phieu.bai.flatMap((x) => x.files || []).filter((f) => typeof f === "string"));
        const known = new Set(Object.values(t.outputs || {}).flatMap((o) => Array.isArray(o?.files) ? o.files.map((f) => f.local) : []));
        const ver = require("crypto").createHash("sha256").update(JSON.stringify([text, phieu])).digest("hex").slice(0, 16);
        for (const file of refs) {
          if (!known.has(file) || !fs.existsSync(file) || !fs.statSync(file).isFile()) continue;
          const ext = path.extname(file).slice(1).toLowerCase();
          const mime = MIME[ext] || ({ mp4: "video/mp4", mov: "video/quicktime", pdf: "application/pdf" })[ext];
          if (!mime || fs.statSync(file).size > (cfg.ticketFileMaxMb ?? 45) * 1048576) continue;
          try {
            const data = fs.readFileSync(file), sha256 = require("crypto").createHash("sha256").update(data).digest("hex");
            const storage = await store.upload(`${t.id}/phieu/${ver}/${sha256.slice(0, 16)}.${ext}`, data, mime);
            ticketFiles.push({ local: file, storage, sha256 });
          } catch (e) { log(`[phiếu] không lưu được tệp riêng tư: ${e.message}`); }
        }
      }
      const outputs = { ...(t.outputs || {}), [room]: { text, summary: r.summary, files, ...(reusable ? { input_key: keyIn } : {}), ...(posts ? { posts } : {}), ...(phieu ? { phieu, ticket_schema: 1, ticket_files: ticketFiles } : {}), ...(r.code ? { lap_bang: "code" } : {}), ...(room === "dang-bai" ? { lich: t.lich_dang || null } : {}), at: new Date(now()).toISOString(), secs: r.secs, costUsd: r.costUsd, ...(r.tokens ? { tokens: r.tokens } : {}), ...(exported ? { export: exported } : {}), ...(exported && exported.drive ? { drive: { dir: exported.dir, files: exported.files.filter((n) => VID.test(n)).map((name) => ({ name })), tries: 0 } } : {}), ...(skillDrive ? { skill_drive: skillDrive } : {}) } };
      // Video chưa có caption: phòng Viết content viết xong → điền caption vào nguyên liệu bàn giao Sếp tự đăng.
      if (room === "viet-content" && outputs._ban_giao) {
        const c = approvedCaption({ "viet-content": { text } });
        if (c) outputs._ban_giao = { ...outputs._ban_giao, caption: c.text, dang: (outputs._ban_giao.dang || []).map((d) => ({ ...d, caption: c.text })) };
      }
      // ask: null: câu hỏi cũ của phòng đã được trả lời; để sót thì bước duyệt sau bị hiểu nhầm là "phòng hỏi anh" (#23 15/12/2026).
      const done = await store.patch(t.id, { step: t.step + 1, status: "cho", outputs, boss_note: null, ask: null, attempts: 0, last_error: null }, { status: "dang-lam" });
      if (!done) return log(`  việc #${t.id} đã bị Sếp đổi trong lúc làm, bỏ kết quả`);
      // Bản của lượt trước trên app (bucket ket-qua) không còn dùng: xóa để không đầy 1 GB gói Free.
      const kept = new Set(files.map((f) => f.storage).filter(Boolean));
      const stale = (past?.files || []).map((f) => f.storage).filter((s) => s && !kept.has(s));
      if (stale.length && store.remove) { try { await store.remove(stale); } catch (e) { log(`  không xóa được bản cũ trên app: ${e.message}`); } }
      log(`✓ ${roomName(room)} xong việc #${t.id} (${r.secs}s) → ${roomName(done.room)}`);
      await store.event(t.id, "xong", room, r.summary);
      if (r.denied && r.denied.length) await deniedAlert(done, room, r.denied).catch(() => {});
      // Video / ảnh chờ duyệt: gửi ngay bản preview + caption lên Telegram (Sếp xem được trên điện thoại rồi mới bấm duyệt).
      if (EXPORTS[room] && done.status === "cho-sep" && WF.kind(done) === "duyet") await sendForReview(done, room).catch((e) => log(`  không gửi được bản duyệt: ${e.message}`));
      if (done.status === "xong" && room === "danh-gia") { await evalAlert(done, dir).catch((e) => log(`[tony] đánh giá: ${e.message}`)); return; }
      // Việc anh đã duyệt / đã cầm trên tay (quy trình có ô Nhà Sếp): chỉ đánh ☑ trên bảng việc trong ngày.
      // Việc chạy tự động không qua anh (vd. Báo cáo): vẫn gửi kết quả ngắn vì đó là đầu ra anh chưa thấy.
      if (done.status === "xong") {
        if (!(done.pipeline || []).includes("nha-sep")) await tg.send(`Hoàn thành ${label(done)}\n${esc(WF.short(r.summary, 130))}`, [[detailBtn(summary(done))]]).catch(() => {});
        await board().catch(() => {});
      }
      return;
    }

    if (r.ok && fresh(ask)) {
      const q = fs.readFileSync(ask, "utf8").trim().slice(0, 3000);
      await store.patch(t.id, { status: "cho-sep", ask: q }, { status: "dang-lam" });
      log(`? ${roomName(room)} cần Sếp trả lời việc #${t.id}`);
      await store.event(t.id, "hoi-sep", room, q);
      return;
    }

    const error = r.ok ? "Phòng làm xong nhưng không tạo ket-qua.md" : r.error;
    const attempts = (t.attempts || 0) + 1;
    const fail = attempts >= cfg.maxAttempts || r.needLogin;
    await store.patch(t.id, { status: fail ? "loi" : "cho", attempts, last_error: error }, { status: "dang-lam" });
    await store.event(t.id, "loi", room, error);
    log(`✗ Việc #${t.id} ở ${roomName(room)}: ${error}${fail ? "" : " — sẽ thử lại"}`);
    if (r.needLogin) {
      if (now() - lastLoginWarn > 3600000) { lastLoginWarn = now(); await tg.send(`Worker không chạy được: Claude Code chưa đăng nhập trên PC.`).catch(() => {}); }
    } else if (fail) {
      await tg.send(`Lỗi ${label(t)} ở ${esc(roomName(room))}:\n${esc(error)}\n💡 Tony: ${esc(Tony.explainError(error))}`, [[{ text: `Giao lại #${t.id}`, callback_data: `lai:${t.id}` }], ...appBtn()]).catch(() => {});
    }
  }

  // Sổ tay agent Sếp viết cho brand (và sổ tay SEO website) mà phòng cần đọc. Chỉ đưa file có thật trên máy.
  // Sổ tay: đúng brand + đúng mục cho phòng (bản trích tự sinh từ file gốc); SEO chỉ ở bước cần SEO.
  // Săn xu hướng: không bắt đọc sổ tay từ đầu — chỉ nêu đường dẫn để mở sổ tay của brand hợp với topic đã chọn.
  function soTayFor(t, room) {
    const st = meta.soTay || {}, root = cfg.agentDocsRoot;
    if (!root || !fs.existsSync(root)) return [];
    const web = WEB_DOC_ROOMS.has(room) || ((room === "dang-bai" || room === "dang-bai-lich") && (t.pipeline || []).includes("viet-web"));
    const optional = room === "xu-huong";
    const keys = optional ? Object.keys(st).filter((k) => k !== "WEB" && k !== "KPI") : [t.brand, ...(web ? ["WEB"] : [])];
    if (KPI_SECTIONS[room]) keys.push("KPI"); // quy chuẩn KPI đội MKT: mọi brand, bắt buộc đọc (cả ở Săn xu hướng)
    const cacheDir = path.join(cfg.outputRoot, ".so-tay");
    return [...new Set(keys)].filter((k) => st[k] && fs.existsSync(path.join(root, st[k]))).map((k) => {
      const file = path.join(root, st[k]);
      if (optional && k !== "KPI") return { key: k, file, source: file, mode: "goi-y", sections: [], bytes: 0, optional: true };
      try { return excerpt({ key: k, file, room, cacheDir }); }
      catch (e) { log(`  [sổ tay] không trích được ${k}: ${e.message}`); return { key: k, file, source: file, mode: "full", sections: [], bytes: 0 }; }
    });
  }

  // ---- Phòng nội bộ: worker tự làm, không gọi Claude ----
  async function internal(t, room, dir) {
    // Tách video mà phòng Edit video chưa có video .mp4 (việc dừng ở điểm duyệt giữa chừng, bản cũ duyệt là đi tiếp; #147, #148
    // 23/12/2026): không báo lỗi, trả việc về phòng Edit video dựng tiếp, giữ lời Sếp đã có.
    if (room === "tach-video") {
      const at = (t.pipeline || []).slice(0, t.step).lastIndexOf("edit-video");
      if (at >= 0 && !WF.hasMainVideo(t.outputs && t.outputs["edit-video"])) {
        const note = t.boss_note || "Tách video chưa có video .mp4 để tách: điểm duyệt đã xong, dựng tiếp tới video .mp4 + .srt. Dùng lại file đã có, không chép lời lại.";
        const back = await store.patch(t.id, { step: at, status: "cho", boss_note: note, outputs: { ...(t.outputs || {}), _reuse: true }, attempts: 0, last_error: null }, { status: "dang-lam" });
        if (!back) return;
        await store.event(t.id, "tra-ve", "edit-video", "Chưa có video .mp4 để tách: trả về phòng Edit video dựng tiếp");
        log(`↩ Việc #${t.id}: chưa có video .mp4, trả về phòng Edit video`);
        return;
      }
    }
    let out;
    try { out = await INTERNAL[room]({ t, dir, store, meta, now, log }); }
    catch (e) {
      const error = e.message || String(e);
      await store.patch(t.id, { status: "loi", attempts: (t.attempts || 0) + 1, last_error: error }, { status: "dang-lam" });
      await store.event(t.id, "loi", room, error);
      log(`✗ Việc #${t.id} ở ${roomName(room)}: ${error}`);
      await tg.send(`Lỗi ${label(t)} ở ${esc(roomName(room))}:\n${esc(error)}\n💡 Tony: ${esc(Tony.explainError(error))}`, [[{ text: `Giao lại #${t.id}`, callback_data: `lai:${t.id}` }], ...appBtn()]).catch(() => {});
      return;
    }
    fs.writeFileSync(path.join(dir, "ket-qua.md"), out.text, "utf8");
    const outputs = { ...(t.outputs || {}), [room]: { text: out.text, summary: out.summary, files: [], at: iso(now()), ...(out.extra || {}) } };
    const done = await store.patch(t.id, { step: t.step + 1, status: "cho", outputs, attempts: 0, last_error: null }, { status: "dang-lam" });
    if (!done) return;
    log(`✓ ${roomName(room)} xong việc #${t.id}: ${out.summary}`);
    await store.event(t.id, "xong", room, out.summary);
    if (done.status === "xong") await tg.send(`Hoàn thành ${label(done)}\n${esc(out.summary)}`, appBtn()).catch(() => {});
  }

  // Dữ liệu văn phòng 35 ngày cho phòng Báo cáo / Lập kế hoạch (việc đã giao, kết quả, chi phí, bài đã đăng).
  // ---- Dữ liệu văn phòng cho phòng báo cáo / kế hoạch / nghiên cứu: ĐÚNG brand, ĐÚNG kỳ, chỉ trường cần ----
  // Kỳ tính theo giờ Việt Nam. Số liệu bài đăng theo GIỜ ĐĂNG (bài đã lên lịch / đã đăng), việc theo giờ giao; kết quả phòng theo giờ xong.
  // Toàn văn không xuất vào JSON: mỗi việc có "thu_muc" để mở khi cần. Nhiều brand chỉ khi quy trình cần hoặc yêu cầu ghi rõ.
  const VN_MS = 7 * 3600e3, D = 864e5;
  const vnDay0 = (ms) => { const d = new Date(ms + VN_MS); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - VN_MS; }; // 00:00 giờ VN
  const MULTI_BRAND_ROOMS = new Set(["xu-huong", "hoc-kien-thuc"]);
  // Kết quả phòng khác cần đưa kèm (mới nhất trước): phòng → [phòng nguồn, số bản, số ký tự tối đa mỗi bản].
  const DATA_NEEDS = {
    "bao-cao": [["bao-cao", 1, 3000], ["danh-gia", 1, 3000]],
    "danh-gia": [],
    "lap-ke-hoach": [["bao-cao", 1, 6000], ["xu-huong", 1, 6000], ["danh-gia", 1, 3000], ["ke-hoach-thang", 1, 6000]],
    "ke-hoach-thang": [["bao-cao", 4, 3000], ["xu-huong", 4, 2500], ["danh-gia", 2, 3000], ["nghien-cuu-thang", 1, 6000]],
    "nghien-cuu-thang": [["bao-cao", 4, 2500], ["xu-huong", 4, 2500], ["nghien-cuu-thang", 1, 4000]],
    "xu-huong": [["xu-huong", 4, 2500]],
    "brief-thang": [["kich-ban", 40, 0]], // kịch bản đã duyệt: nguyên văn (0 = không cắt)
    "hoc-kien-thuc": [["hoc-kien-thuc", 4, 2000], ["cap-nhat-skill", 4, 1500]],
  };
  // Kỳ mặc định theo quy trình; "dd/mm–dd/mm" trong yêu cầu thì theo Sếp.
  function dataPeriod(t, room) {
    const today = vnDay0(now()), m = /(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\s*[–\-—]\s*(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?/.exec(t.brief || "");
    if (m && (room === "bao-cao" || room === "danh-gia")) {
      const y = +(m[3] || m[6] || new Date(now() + VN_MS).getUTCFullYear());
      const from = Date.UTC(y, +m[2] - 1, +m[1]) - VN_MS, to = Date.UTC(+(m[6] || y), +m[5] - 1, +m[4]) - VN_MS + D - 1;
      if (to > from) return { from, to, compare: [from - (to - from + 1), from - 1], nguon: "yêu cầu của Sếp" };
    }
    const span = { "bao-cao": 7, "danh-gia": 14, "lap-ke-hoach": 14, "xu-huong": 28, "ke-hoach-thang": 35, "nghien-cuu-thang": 35, "brief-thang": 45, "hoc-kien-thuc": 60 }[room] || 35;
    const to = now(), from = today - (span - 1) * D;
    return { from, to, compare: room === "bao-cao" ? [from - span * D, from - 1] : null, ahead: room === "lap-ke-hoach" || room === "xu-huong" ? today + 15 * D : null, nguon: `mặc định ${span} ngày của phòng` };
  }
  function dataBrands(t, room) {
    const named = Object.keys(brands).filter((b) => new RegExp(`(^|[^A-Za-z])${b}([^A-Za-z]|$)`).test(t.brief || ""));
    if (MULTI_BRAND_ROOMS.has(room) || /(^|[\s,.;:—-])tất cả($|[\s,.;:—-])|mọi brand|quét toàn bộ/i.test(t.brief || "")) return { list: null, nguon: MULTI_BRAND_ROOMS.has(room) ? "quy trình cần nhiều brand" : "yêu cầu ghi tất cả" };
    if (named.length > 1) return { list: [...new Set([t.brand, ...named])], nguon: "yêu cầu nêu nhiều brand" };
    return { list: [t.brand], nguon: "brand của việc" };
  }
  const postsOf = (x) => {
    const o = (x.outputs || {})["dang-bai-lich"];
    if (o && Array.isArray(o.posts) && o.posts.length) return o.posts.map((p) => ({ trang: p.trang || "", nen_tang: p.nen_tang || "", link: p.link || null, gio_dang: p.gio_dang || null, trang_thai: p.trang_thai || null }));
    const l = x.lich_dang || {};
    return o && l.gio ? (l.trang && l.trang.length ? l.trang : [""]).map((tr) => ({ trang: tr, link: null, gio_dang: l.gio, trang_thai: "da-hen (theo lịch đã duyệt)" })) : [];
  };
  async function officeData(dir, t, room = t.room) {
    const ky = dataPeriod(t, room), sc = dataBrands(t, room);
    const earliest = Math.min(ky.from, ky.compare ? ky.compare[0] : ky.from);
    const filter = { updated_at: `gt.${iso(earliest)}` };
    if (sc.list) filter.brand = sc.list.length === 1 ? `eq.${sc.list[0]}` : `in.(${sc.list.join(",")})`;
    const inScope = (x) => x.id !== t.id && (!sc.list || sc.list.includes(x.brand));
    const all = (await store.list(filter, "created_at.asc")).filter(inScope);
    const inWin = (ms, a, b) => !isNaN(ms) && ms >= a && ms <= b;
    const roomAt = (x) => Math.max(...Object.entries(x.outputs || {}).filter(([k, o]) => k[0] !== "_" && o && o.at).map(([, o]) => Date.parse(o.at)), Date.parse(x.created_at || 0));
    const viec = [];
    for (const x of all) {
      const posts = postsOf(x);
      const postIn = posts.filter((p) => inWin(Date.parse(p.gio_dang), ky.from, ky.ahead || ky.to) || (ky.compare && inWin(Date.parse(p.gio_dang), ky.compare[0], ky.compare[1])));
      const active = inWin(Date.parse(x.created_at), ky.from, ky.to) || inWin(roomAt(x), ky.from, ky.to) || ["cho", "dang-lam", "cho-sep", "loi"].includes(x.status);
      if (!postIn.length && !active) continue;
      viec.push({
        id: x.id, ten: x.title, brand: x.brand, trang_thai: x.status, phong_hien_tai: roomName(x.room), quy_trinh: flowCode(x.pipeline) || (x.pipeline || []).join(">"),
        giao_luc: x.created_at, ...(x.due_at ? { han: x.due_at } : {}), ...(postIn.length ? { bai_dang: postIn } : {}), ...(x.last_error ? { loi: String(x.last_error).slice(0, 200) } : {}),
        tom_tat: Object.fromEntries(Object.entries(x.outputs || {}).filter(([k, o]) => k[0] !== "_" && o && typeof o === "object" && o.summary).map(([k, o]) => [k, String(o.summary).slice(0, 200)])),
        thu_muc: taskDir(cfg.outputRoot, x).split(path.sep).join("/"),
      });
    }
    // Kết quả phòng khác cần dùng: mới nhất trước, đúng phạm vi brand.
    const ket_qua = {};
    for (const [src, n, max] of DATA_NEEDS[room] || []) {
      const pool = all.filter((x) => (x.outputs || {})[src] && x.outputs[src].text && x.status !== "huy").sort((a, b) => Date.parse(b.outputs[src].at || 0) - Date.parse(a.outputs[src].at || 0)).slice(0, n);
      if (pool.length) ket_qua[src] = pool.map((x) => ({ viec: x.id, brand: x.brand, ten: x.title, xong_luc: x.outputs[src].at || null, ket_qua: max ? (x.outputs[src].text.length > max ? x.outputs[src].text.slice(0, max) + `…(đủ: ${taskDir(cfg.outputRoot, x).split(path.sep).join("/")}/${src}/ket-qua.md)` : x.outputs[src].text) : x.outputs[src].text }));
    }
    const dinhKy = store.listRecurring ? (await store.listRecurring().catch(() => [])).filter((r) => !sc.list || sc.list.includes(r.brand)) : [];
    const fmt = (ms) => new Date(ms + VN_MS).toISOString().slice(0, 10);
    const data = {
      tao_luc: vnDate(now()),
      ky: { tu: fmt(ky.from), den: fmt(ky.to), ...(ky.compare ? { doi_chieu: `${fmt(ky.compare[0])} → ${fmt(ky.compare[1])}` } : {}), ...(ky.ahead ? { lich_sap_toi_den: fmt(ky.ahead) } : {}), nguon: ky.nguon, gio: "giờ Việt Nam; bài đăng tính theo giờ đăng" },
      pham_vi: { brand: sc.list || "tất cả", nguon: sc.nguon },
      so_ban_ghi: viec.length, viec, ket_qua_phong: ket_qua,
      ...(["lap-ke-hoach", "ke-hoach-thang", "nghien-cuu-thang", "bao-cao", "xu-huong"].includes(room) ? { bao_cao_tuan: weeklyReports(earliest - 7 * D).slice(0, room === "lap-ke-hoach" || room === "bao-cao" ? 2 : 5) } : {}),
      viec_dinh_ky: dinhKy.map((r) => ({ ten: r.title, brand: r.brand, quy_trinh: flowCode(r.pipeline) || (r.pipeline || []).join(">"), lich: LapLich.describe(r.lap), lan_toi: r.lan_toi })),
      ghi_chu: "Đã lọc đúng brand + kỳ cho việc này. Cần toàn văn kết quả một việc thì mở thu_muc/<phòng>/ket-qua.md.",
    };
    const body = JSON.stringify(data, null, 1);
    fs.writeFileSync(path.join(dir, "du-lieu-van-phong.json"), body, "utf8");
    return { records: viec.length, bytes: Buffer.byteLength(body), brands: sc.list || ["tất cả"], ky: `${data.ky.tu}→${data.ky.den}` };
  }

  // ---- Việc định kỳ: tới giờ thì tự giao một việc mới ----
  let recurringBusy = false;
  async function recurring() {
    if (!store.listRecurring) return;
    if (recurringBusy) return;
    recurringBusy = true;
    try {
      for (const r of await store.listRecurring()) {
        const next = LapLich.nextRun(r.lap, now());
        if (!r.lan_toi) {
          await store.patchRecurring(r.id, next ? { lan_toi: iso(next) } : { bat: false }, null);
          if (!next) log(`Việc định kỳ "${r.title}": lịch sai, đã tắt`);
          continue;
        }
        if (Date.parse(r.lan_toi) > now()) continue;
        const off = (r.pipeline || []).find((k) => !rooms[k] || !rooms[k].enabled);
        if (off) { await store.patchRecurring(r.id, { lan_toi: next ? iso(next) : null }, r.lan_toi); log(`Việc định kỳ "${r.title}": phòng ${off} chưa mở, bỏ lượt này`); continue; }
        const dv = new Date(Date.parse(r.lan_toi) + 7 * 3600e3);
        const day = `${String(dv.getUTCDate()).padStart(2, "0")}/${String(dv.getUTCMonth() + 1).padStart(2, "0")}`;
        const trang = r.lich_dang && Array.isArray(r.lich_dang.trang) ? r.lich_dang.trang : [];
        const draft = WF.hold({
          title: `${r.title} · ${day}`.slice(0, 200), brand: r.brand, urgency: r.urgency || 3, pipeline: r.pipeline,
          brief: `${r.brief || ""}\n\n— Việc định kỳ (${LapLich.describe(r.lap)}), tự giao lúc ${vnDate(now(), { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}.`.trim(),
          lich_dang: r.lich_dang ? { ...r.lich_dang, trang, gio: null } : null,
        });
        const t = store.insertOnce ? (await store.insertOnce(draft, `dinh-ky:${r.id}:${r.lan_toi}`)).row : await store.insert(draft);
        await store.patchRecurring(r.id, { lan_toi: next ? iso(next) : null, lan_cuoi: iso(now()), viec_cuoi: t.id }, r.lan_toi);
        await store.event(t.id, "dinh-ky", t.room, `Tự giao từ việc định kỳ "${r.title}"`);
        log(`🔁 Tự giao việc định kỳ #${t.id} "${t.title}"`);
      }
    } finally { recurringBusy = false; }
  }

  // ---- Video chính lên Drive (22/12/2026) ----
  // Ổ Drive đồng bộ có thì thành phẩm video vào <videoDriveRoot>/<ngày>_<BRAND>_<chủ-đề>/ (bản gốc ở lại Drive, app phát
  // từ Drive, Supabase không tốn lưu lượng video). Ổ chưa có thì quay về "Video xuất ra" trên máy như trước.
  const videoToDrive = () => !!(cfg.videoDriveRoot && cfg.driveRoot && fs.existsSync(cfg.driveRoot));
  const exportRoot = (room) => (room === "edit-video" && videoToDrive() ? cfg.videoDriveRoot : EXPORTS[room] && cfg[EXPORTS[room].rootKey]);
  // Thư mục video theo brand trên Drive (Sếp chốt 22/12/2026, lib/video-drive.js). null = dùng thư mục chung.
  function videoBrandDir(t, dir) {
    const r = VideoDrive.brandTarget(cfg, t, dir, slug(WF.fullTitle(t)));
    if (!r.dir && cfg.videoDriveBrands && cfg.videoDriveBrands[String(t.brand || "").toUpperCase()]) log(`  việc #${t.id}: ${r.why}, video vào thư mục chung`);
    return r.dir;
  }
  const DRIVE_ID = /^[A-Za-z0-9_-]{20,80}$/;
  // Tra mã file Drive của video vừa chép (để app nhúng trình phát). Một lượt Claude rất ngắn, chỉ công cụ tìm file Drive.
  // Chạy 5 phút một lần cho việc đang chờ duyệt mà video chưa có mã; tối đa 8 lần mỗi việc (file lớn cần thời gian đồng bộ).
  async function driveIds() {
    if (cfg.driveIdLookup === false || !store.list) return;
    const list = await store.list({ status: "in.(cho,cho-sep,dang-lam)" });
    for (const t of list) {
      for (const room of Object.keys(t.outputs || {})) {
        const o = t.outputs[room], d = o && o.drive;
        if (!d || !Array.isArray(d.files) || d.files.every((f) => f.id) || (d.tries || 0) >= 8) continue;
        if (d.last && now() - Date.parse(d.last) < 5 * 60000) continue;
        const want = d.files.filter((f) => !f.id).map((f) => f.name);
        const prompt = `Chỉ dùng công cụ tìm file Google Drive (search_files). Với MỖI tên file dưới đây, tìm đúng file video có tiêu đề trùng hoàn toàn (query: title = '<tên>' and trashed = false), lấy bản sửa gần nhất nếu có nhiều bản. Không mở, không tải, không sửa file nào.
Trả lời DUY NHẤT một dòng JSON dạng {"<tên file>": "<mã file Drive>"}; tên nào chưa thấy thì bỏ ra khỏi JSON.
Tên file:
${want.map((n) => `- ${n}`).join("\n")}`;
        const r = await runOne({ prompt, tony: true, cwd: cfg.outputRoot, timeoutMin: 3, model: cfg.driveIdModel || "haiku", extraDirs: [], chrome: false, tools: ["mcp__claude_ai_Google_Drive__search_files"] });
        record(r, t.id, "tra-ma-drive", t);
        let found = {};
        try { const m = /\{[\s\S]*\}/.exec(r.text || ""); found = m ? JSON.parse(m[0]) : {}; } catch { found = {}; }
        const files = d.files.map((f) => (!f.id && typeof found[f.name] === "string" && DRIVE_ID.test(found[f.name]) ? { ...f, id: found[f.name] } : f));
        const full = await store.get(t.id);
        if (!full || !full.outputs || !full.outputs[room] || !full.outputs[room].drive) continue;
        const nd = { ...full.outputs[room].drive, files, tries: (d.tries || 0) + 1, last: new Date(now()).toISOString() };
        await store.patch(t.id, { outputs: { ...full.outputs, [room]: { ...full.outputs[room], drive: nd } } }, guard(full)).catch(() => {});
        if (files.some((f, i) => f.id && !d.files[i].id)) log(`  việc #${t.id}: đã có mã Drive cho ${files.filter((f) => f.id).map((f) => f.name).join(", ")}`);
        if (r.limited) return; // hết hạn mức: để lượt sau
      }
    }
  }

  // ---- Chép bù video lên Drive (Sếp 22/12/2026) ----
  // Video dựng trước khi có tính năng chép lên Drive (PR #9, 22/12 10:25) chỉ nằm ở "Video xuất ra" trên máy nên app không
  // phát được. Việc còn mở (chờ / chờ Sếp / đang làm, gồm việc bàn giao con mang outputs chép từ việc cha) mà thành phẩm
  // video chưa có bản trên Drive: CHÉP (không di chuyển) sang đúng thư mục Drive brand như lúc dựng, ghi outputs.drive để
  // driveIds() tra mã. Không đổi export.dir (đường dẫn bàn giao trên máy giữ nguyên). Việc sắp dựng lại thì bỏ qua (bản mới sẽ
  // tự lên Drive). Tối đa 3 bộ một lượt, chép không chặn worker; chép dở (máy tắt) thì lượt sau chép lại theo dung lượng.
  const slashP = (p) => String(p || "").replace(/\\/g, "/");
  const onDriveDisk = (p) => !!cfg.driveRoot && (path.resolve(p) + path.sep).toLowerCase().startsWith((path.resolve(cfg.driveRoot) + path.sep).toLowerCase());
  async function driveBackfill() {
    if (!videoToDrive() || !store.list) return;
    const list = await store.list({ status: "in.(cho,cho-sep,dang-lam)" });
    const done = new Map(); // export.dir → thư mục Drive (cha và con chung một bộ thành phẩm)
    let copied = 0;
    for (const t of list) {
      const o = t.outputs && t.outputs["edit-video"], ex = o && o.export;
      if (!ex || !ex.dir || ex.drive || o.drive || !Array.isArray(ex.files) || t.room === "edit-video" || onDriveDisk(ex.dir)) continue;
      const vids = ex.files.filter((n) => VID.test(n) && !isPreviewVid(n) && fs.existsSync(path.join(ex.dir, n)));
      if (!vids.length) continue;
      let target = done.get(ex.dir);
      if (!target) {
        if (copied >= 3) continue;
        // Tên thư mục cũ "<ngày>_<BRAND>_<chủ-đề>" giữ ngày + chủ-đề như lúc dựng (việc con tạo sau vẫn vào đúng tháng).
        const m = /^(\d{4}-\d{2}-\d{2})_[^_]+_(.+)$/.exec(path.basename(ex.dir));
        const parent = t.outputs._parent && store.get ? await store.get(t.outputs._parent).catch(() => null) : null;
        const base = { ...t, ...(m ? { created_at: `${m[1]}T12:00:00+07:00` } : {}) };
        const work = [t, parent].filter(Boolean).map((x) => path.join(taskDir(cfg.outputRoot, x), "edit-video")).find((d) => fs.existsSync(d)) || ex.dir;
        const r = VideoDrive.brandTarget(cfg, base, work, m ? m[2] : slug(WF.fullTitle(t)));
        if (!r.dir && cfg.videoDriveBrands && cfg.videoDriveBrands[String(t.brand || "").toUpperCase()]) log(`  việc #${t.id}: ${r.why}, chép bù video vào thư mục chung`);
        target = r.dir || path.join(cfg.videoDriveRoot, path.basename(ex.dir));
        try {
          fs.mkdirSync(target, { recursive: true });
          for (const n of ex.files) {
            const src = path.join(ex.dir, n), dst = path.join(target, n);
            if (isPreviewVid(n) || !fs.existsSync(src)) continue;
            if (fs.existsSync(dst) && fs.statSync(dst).size === fs.statSync(src).size) continue;
            await fs.promises.copyFile(src, dst);
          }
        } catch (e) { log(`  việc #${t.id}: chưa chép bù được video lên Drive (${e.message}), lượt sau thử lại`); continue; }
        copied++; done.set(ex.dir, target);
      }
      const full = await store.get(t.id);
      const fo = full && full.outputs && full.outputs["edit-video"];
      if (!fo || fo.drive || !fo.export || fo.export.dir !== ex.dir) continue;
      const drive = { dir: target, files: vids.map((name) => ({ name })), tries: 0, chep_bu: new Date(now()).toISOString() };
      // Việc bàn giao tạo trước khi chép xong: nguyên liệu trỏ sang bản trên Drive (Sếp 23/12/2026).
      const bg = full.outputs._ban_giao, from = slashP(ex.dir) + "/";
      const moved = (p) => (typeof p === "string" && slashP(p).normalize("NFC").startsWith(from.normalize("NFC")) ? WF.winPath(path.join(target, slashP(p).normalize("NFC").slice(from.normalize("NFC").length))) : p);
      const video = bg && moved(bg.video);
      const banGiao = bg ? { _ban_giao: { ...bg, video, thu_muc: WF.dirOf(video) || bg.thu_muc || null, thumb: moved(bg.thumb), srt: moved(bg.srt) } } : {};
      const ok = await store.patch(t.id, { outputs: { ...full.outputs, ...banGiao, "edit-video": { ...fo, drive } } }, guard(full)).catch(() => null);
      if (!ok) continue;
      await store.event(t.id, "chep-drive", full.room, `Chép bù video lên Drive để xem trên app: ${target}`).catch(() => {});
      log(`  việc #${t.id}: đã chép bù video lên Drive → ${target}`);
    }
  }

  // ---- Dọn dung lượng PC khi việc xong (Sếp 19/12/2026, lib/don-du-an.js) ----
  // Thư mục của một việc: thư mục làm việc (tên kết thúc bằng _<mã việc>) + thư mục thành phẩm nằm ngay dưới
  // "Video xuất ra" / "Ảnh final". Không trả đường dẫn nào khác.
  function dirsOf(t) {
    const out = [];
    try {
      const d = taskDir(cfg.outputRoot, t);
      if (fs.existsSync(d) && path.basename(d).endsWith(`_${t.id}`) && path.dirname(path.resolve(d)) === path.resolve(cfg.outputRoot)) out.push(d);
    } catch { /* chưa có thư mục */ }
    for (const room of EXPORT_ROOMS) {
      const dir = t.outputs && t.outputs[room] && t.outputs[room].export && t.outputs[room].export.dir, root = cfg[EXPORTS[room].rootKey];
      if (dir && root && path.dirname(path.resolve(dir)) === path.resolve(root)) out.push(dir);
    }
    return out;
  }
  const donDuAn = createDonDuAn({ store, cfg, log, now, dirsOf });

  // ---- Nhà Sếp: nhắc duyệt / trả lời ----
  const kindOf = WF.kind;
  const summary = (t) => WF.row(t, now(), meta.prepHours);
  function detailUrl(id) {
    if (!/^https:\/\//.test(cfg.appUrl || "")) return "";
    const u = new URL(cfg.appUrl); u.searchParams.set("viec", id); return u.toString();
  }
  const detailBtn = (r) => ({ text: "Xem chi tiết", ...(detailUrl(r.id) ? { url: detailUrl(r.id) } : { callback_data: `xem:${r.id}` }) });
  // Nút trên mỗi lời nhắc: hàng 1 = việc chính, hàng 2 = điều phối (ưu tiên / chạy ngay / tạm dừng / hủy).
  // Telegram gom 4 việc một tin nên nút đầu mỗi hàng ghi mã việc.
  const QUEUE_BTN = { top: "⬆ Ưu tiên", untop: "Bỏ ưu tiên", rush: "⚡ Chạy ngay", pause: "⏸ Tạm dừng", cancel: "✖ Hủy" };
  const controlRows = (r) => {
    const q = (a, label) => ({ text: label, callback_data: `q:${r.id}:${a}:${r.gate}` });
    if (r.status === "cho") return [[{ ...detailBtn(r), text: `#${r.id} Xem` }, q("top", r.pinned ? QUEUE_BTN.untop : QUEUE_BTN.top), ...(r.rush ? [] : [q("rush", QUEUE_BTN.rush)])], [q("pause", QUEUE_BTN.pause), q("cancel", QUEUE_BTN.cancel)]];
    const main = [
      ...(r.canApprove && r.kind !== "dang" ? [{ text: r.kind === "lam" ? (r.paused ? "▶ Chạy tiếp" : "✅ Duyệt để làm") : r.kind === "bangiao" ? "✅ Đã đăng · Hoàn thành" : r.midway ? "✅ Duyệt, dựng tiếp" : "Duyệt đầu ra", callback_data: `ok:${r.id}:${r.gate}` }] : []),
      detailBtn(r),
      ...(r.status !== "cho-sep" || r.kind === "dang" || r.deferred ? [] : [{ text: "Dời nhắc 24h", callback_data: `doi:${r.id}:${r.gate}` }]),
      ...(r.status === "cho-sep" && ["hoi", "source", "nhap", "bangiao"].includes(r.kind) ? [{ text: r.kind === "source" ? "📥 Gửi source" : r.kind === "bangiao" ? "🔗 Gửi link bài" : "Gửi dữ liệu", callback_data: `tl:${r.id}:${r.gate}` }] : []),
    ];
    const extra = r.kind === "lam" && r.canApprove ? [[q("approverush", r.paused ? "⚡ Chạy tiếp ngay" : "⚡ Duyệt, chạy ngay"), q("cancel", QUEUE_BTN.cancel)]] : [];
    return [main, ...extra].map((row, i) => i === 0 && row[0] ? [{ ...row[0], text: `#${r.id} ${row[0].text}` }, ...row.slice(1)] : row);
  };
  const controls = (r) => controlRows(r).flat();
  // Lời nhắc một việc (quy chuẩn 19/12/2026): dòng 1 tên việc (brand một lần), dòng 2 anh cần làm gì + mốc có thật.
  const line = (r) => `<b>${esc(r.name)}</b>\n${esc(r.action)}${r.next ? ` · Hạn ${esc(WF.stamp(r.next))}${r.proposed ? " (đề xuất)" : ""}` : ""}${r.post ? ` · Đăng ${esc(WF.stamp(r.post))}` : ""}${r.alert ? `\n⚠ ${esc(r.alert)}` : ""}`;
  async function notifyBoss(t, silent) {
    const r = summary(t);
    await tg.send(line(r), controlRows(r), silent ? { disable_notification: true } : {});
  }
  // Việc mới chờ duyệt để làm / chờ gửi source: không gửi tin riêng từng việc nữa (Sếp 19/12/2026), chỉ cập nhật bảng việc
  // trong ngày. Việc gấp / sắp lỡ mốc vẫn được remind() nhắc riêng theo nhịp remindMinutes.
  async function announceNew() {
    if (!tg.enabled) return;
    await board().catch((e) => log(`[bảng việc] ${e.message}`));
  }
  // Ảnh + video để Sếp xem trên điện thoại. Video: chỉ bản _preview (nhẹ); không có preview mới gửi bản đầy đủ nếu < 49 MB.
  async function sendMedia(files, opts = {}) {
    const local = files.filter((f) => f.local && !f.cu && fs.existsSync(f.local));
    const imgs = local.filter((f) => IMG.test(f.name)).map((f) => f.local);
    const previews = local.filter((f) => isPreviewVid(f.name));
    const vids = previews.length ? previews : local.filter((f) => VID.test(f.name));
    let sent = 0;
    for (const f of vids) if (tg.sendVideo && await tg.sendVideo(f.local, f.name, opts).catch(() => false)) sent++;
    if (imgs.length) await tg.sendPhotos(imgs, opts).catch(() => {});
    return { sent, vids: vids.length };
  }
  async function sendForReview(t, room) {
    if (!tg.enabled) return;
    const r = summary(t), o = (t.outputs || {})[room] || {};
    const cap = /##\s*Caption[^\n]*\n([\s\S]*?)(?=\n##\s|$)/i.exec(o.text || "");
    const head = room === "edit-video" ? "🎬 Video chờ anh duyệt" : "🖼 Ảnh chờ anh duyệt";
    await tg.send(`${head}\n${line(r)}${cap ? `\n\n<b>Caption</b>\n${esc(WF.short(cap[1].trim(), 1500))}` : ""}`);
    const m = await sendMedia(o.files || []);
    const where = o.export?.dir ? `\nBản đầy đủ trên PC: ${esc(o.export.dir)}` : "";
    const miss = m.vids > m.sent ? `\n⚠ ${m.vids - m.sent} video quá 49 MB, Telegram không nhận — xem trên PC hoặc app.` : "";
    const buttons = [[{ text: `#${r.id} Duyệt đầu ra`, callback_data: `ok:${r.id}:${r.gate}` }, { text: "Yêu cầu sửa", callback_data: `sua:${r.id}:${r.gate}` }], [detailBtn(r)]];
    const dv = o.drive && o.drive.files && o.drive.files[0];
    if (dv) buttons.push([{ text: "Xem bản chính trên Drive", url: driveUrl(dv) }]);
    await tg.send(`Xem xong bấm duyệt — duyệt thì worker xóa bản preview trong máy, giữ bản đầy đủ.${where}${miss}`, buttons);
    await store.patch(t.id, { last_reminded_at: iso(now()) }, guard(t)).catch(() => {});
  }
  async function telegramDetails(t) {
    const url = detailUrl(t.id);
    if (url) return tg.send(`Chi tiết việc #${t.id}`, [[{ text: "Mở trong Nhà Sếp", url }]]);
    const r = summary(t), o = (t.outputs || {})[t.pipeline[t.step - 1]];
    const text = [t.brief, t.ask, o?.text, ...(o?.files || []).map((f) => f.local || f.name)].filter(Boolean).join("\n\n");
    for (const chunk of text.match(/[\s\S]{1,600}/g) || []) await tg.send(esc(chunk));
    await sendMedia(o?.files || []);
    const buttons = controls(r).filter((b) => !String(b.callback_data).startsWith("xem:"));
    if (r.kind === "dang" && r.canApprove) buttons.unshift({ text: "Duyệt phiếu, cho đăng", callback_data: `ok:${r.id}:${r.gate}` });
    if (r.kind === "duyet" || r.kind === "dang") buttons.push({ text: "Yêu cầu sửa", callback_data: `sua:${r.id}:${r.gate}` });
    return tg.send(line(r), buttons.map((b) => [b]));
  }

  function quiet() {
    const h = +new Date(now()).toLocaleString("en-US", { timeZone: cfg.timezone, hour: "numeric", hour12: false }) % 24;
    const [a, b] = cfg.quietHours;
    return a > b ? h >= a || h < b : h >= a && h < b;
  }

  // Sếp đã duyệt video / ảnh (qua app hoặc Telegram) → xóa bản preview trong thư mục thành phẩm, giữ bản đầy đủ.
  async function cleanPreviews() {
    const since = new Date(now() - 3 * 864e5).toISOString();
    const list = await store.list({ status: "in.(cho,dang-lam,cho-sep,xong)", updated_at: `gt.${since}` });
    for (const t of list) {
      for (const room of EXPORT_ROOMS) {
        const o = t.outputs && t.outputs[room], ex = o && o.export;
        if (!ex || ex.cleaned) continue;
        const approved = t.status === "xong" || t.step > t.pipeline.indexOf(room) + 1;
        if (!approved) continue;
        const keep = [];
        for (const f of ex.files) {
          if (EXPORTS[room].preview.test(f)) { try { fs.unlinkSync(path.join(ex.dir, f)); } catch { /* đã xóa */ } }
          else keep.push(f);
        }
        // Bản preview đã tải lên app (bucket ket-qua) cũng xóa; bản trong thư mục làm việc ket-qua/<id> cũng xóa.
        const upPrev = (o.files || []).filter((f) => isPreviewVid(f.name) && f.storage);
        if (upPrev.length && store.remove) { try { await store.remove(upPrev.map((f) => f.storage)); } catch (e) { log(`  không xóa được preview trên app: ${e.message}`); } }
        for (const f of (o.files || [])) if (EXPORTS[room].preview.test(f.name) && f.local) { try { fs.unlinkSync(f.local); } catch { /* đã xóa */ } }
        const files = (o.files || []).filter((f) => !EXPORTS[room].preview.test(f.name));
        const outputs = { ...t.outputs, [room]: { ...o, files, export: { ...ex, files: keep, cleaned: true } } };
        await store.patch(t.id, { outputs });
        log(`  đã duyệt #${t.id}: xóa bản preview trong ${ex.dir}`);
      }
    }
    for (const t of list) await backfillPreview(t).catch((e) => log(`  không tải được preview #${t.id}: ${e.message}`));
  }

  // Dọn một lần mọi video preview cũ còn trên Supabase (Sếp chọn "Dọn sau khi gộp" 22/12/2026): từ nay video xem qua Drive.
  // Chỉ xóa file _preview của phòng Edit video đã ghi trong việc; bỏ đường dẫn app khỏi việc để app không hiện trình phát hỏng.
  async function donVideoApp() {
    const flag = path.join(cfg.outputRoot, ".don-video-app.json");
    if (fs.existsSync(flag) || !store.remove || !store.list) return null;
    const all = await store.list({});
    const paths = [], touched = [];
    for (const t of all) {
      let changed = false; const outputs = { ...(t.outputs || {}) };
      for (const [room, o] of Object.entries(outputs)) {
        if (!o || !Array.isArray(o.files) || !o.files.some((f) => f.storage && isPreviewVid(f.name))) continue;
        paths.push(...o.files.filter((f) => f.storage && isPreviewVid(f.name)).map((f) => f.storage));
        outputs[room] = { ...o, files: o.files.map((f) => (f.storage && isPreviewVid(f.name) ? (({ storage, ...rest }) => rest)(f) : f)) };
        changed = true;
      }
      if (changed) touched.push({ t, outputs });
    }
    for (let i = 0; i < paths.length; i += 100) await store.remove(paths.slice(i, i + 100));
    for (const { t, outputs } of touched) await store.patch(t.id, { outputs }, guard(t)).catch(() => {});
    fs.mkdirSync(cfg.outputRoot, { recursive: true });
    fs.writeFileSync(flag, JSON.stringify({ at: new Date(now()).toISOString(), da_xoa: paths }));
    if (paths.length) { log(`🧹 Đã xóa ${paths.length} video preview cũ trên Supabase`); await store.event(touched[0].t.id, "don-dep", null, `Xóa ${paths.length} video preview cũ trên Supabase (video xem qua Drive từ 22/12/2026): ${paths.join(", ")}`).catch(() => {}); }
    return { removed: paths.length };
  }

  // Video đang chờ duyệt mà app chưa có preview (dựng trước bản 15/12/2026, hoặc lần tải trước lỗi):
  // tải đúng một preview mới nhất lên app. Không gọi Claude, không đụng bản đầy đủ.
  async function backfillPreview(t) {
    if (videoToDrive() || !((cfg.previewUploadMaxMb ?? 0) > 0)) return; // video xem qua Drive, không tải lên Supabase
    if (t.status !== "cho-sep" || t.room !== "nha-sep" || WF.kind(t) !== "duyet") return;
    const room = t.pipeline[t.step - 1], o = t.outputs && t.outputs[room];
    if (room !== "edit-video" || !o || !Array.isArray(o.files) || o.files.some((f) => isPreviewVid(f.name) && f.storage)) return;
    const cand = o.files.filter((f) => isPreviewVid(f.name) && f.local && fs.existsSync(f.local))
      .map((f) => ({ f, st: fs.statSync(f.local) })).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)[0];
    if (!cand || cand.st.size > cfg.previewUploadMaxMb * 1048576) return;
    const upDir = `${t.id}/${room}/${new Date(now()).toISOString().replace(/[-:.]/g, "").slice(0, 18)}-${(++upSeq).toString(36)}`;
    const storage = await store.upload(`${upDir}/${cand.f.name}`, fs.readFileSync(cand.f.local), /\.mov$/i.test(cand.f.name) ? "video/quicktime" : "video/mp4");
    const files = o.files.map((f) => (f === cand.f ? { ...f, storage } : f));
    const ok = await store.patch(t.id, { outputs: { ...t.outputs, [room]: { ...o, files } } }, guard(t));
    if (!ok && store.remove) await store.remove([storage]).catch(() => {});
    else log(`  việc #${t.id}: đã tải preview ${cand.f.name} lên app`);
  }

  // Dọn preview cần tải đủ nội dung việc 3 ngày gần nhất: 15 phút một lần là đủ (trước đây mỗi phút).
  let lastClean = 0, lastBoard = 0;
  async function remind() {
    if (now() - lastClean >= 15 * 60000) { lastClean = now(); try { await cleanPreviews(); } catch (e) { log(`[dọn preview] ${e.message}`); } }
    if (!tg.enabled) return;
    const list = await store.list({ status: "eq.cho-sep" });
    // Bảng việc chỉ cập nhật MỘT lần mỗi lượt (cuối hàm); trước đây gọi hai lần mỗi phút = gấp đôi lưu lượng.
    for (const t of list) {
      const r = summary(t);
      const urgent = !r.waitingShoot && (r.alert || t.urgency === 1 || (r.next && Date.parse(r.next) - now() <= 2 * 3600e3));
      const every = (cfg.remindMinutes[String(t.urgency)] || 360) * 60000;
      if (WF.deferred(t, now())) continue;
      if (!urgent) continue; // việc không gấp: nằm trong bảng việc trong ngày, không nhắc riêng
      if (t.last_reminded_at && now() - Date.parse(t.last_reminded_at) < every) continue;
      if (r.kind === "source" && !r.waitingShoot) await tg.send(`📥 Đến hạn gửi source
${line(r)}`, controlRows(r), quiet() ? { disable_notification: true } : {});
      else await notifyBoss(t, quiet());
      await store.patch(t.id, { last_reminded_at: iso(now()) }, guard(t));
    }
    // Chế độ tiết kiệm lưu lượng (lib/luu-luong.js): bảng việc 5 phút cập nhật một lần thay vì mỗi phút.
    if (store.saving && store.saving() && now() - lastBoard < 5 * 60000) return;
    lastBoard = now();
    await board().catch((e) => log(`[bảng việc] ${e.message}`)); // tiến độ cập nhật ngay trên bảng hôm nay
  }

  // ---- Thư ký: bản tin sáng / chiều, đốc thúc việc sắp tới hạn, nhắc nhịp làm việc ----
  const tk = () => ({ gio: ["08:00", "17:30"], brands: ["HFA", "HFP", "TLG"], trendBrand: "HFP", danhGia: "10:00", danhGiaThu: 6, danhGiaTuDong: true, model: "sonnet", baoCaoTuan: { thu: 5, gio: "07:00" }, ...(cfg.thuKy || {}) });
  const tkMeta = () => ({ rooms, thuKy: { brands: tk().brands, trendBrand: tk().trendBrand, pipelines: meta.pipelines } });
  const tkFile = () => path.join(cfg.outputRoot, ".thu-ky.json");
  async function officeTasks() {
    const live = await store.list({ status: "in.(cho,dang-lam,cho-sep,loi)" });
    const recent = await store.list({ status: "in.(xong,huy)", updated_at: `gt.${iso(now() - 15 * 864e5)}` });
    return [...live, ...recent];
  }
  // Báo cáo theo quy chuẩn Sếp duyệt 19/12/2026: MỘT tin, 3 nhóm Cần anh duyệt / Đang làm / Kẹt,
  // mỗi việc 1 dòng (tên việc — anh cần làm gì / lý do kẹt), tối đa 10 dòng, còn lại ghi "còn X việc".
  // Nút: mỗi việc có nút Xem (mở đúng việc ở Nhà Sếp); việc mới chờ duyệt để làm có thêm nút Duyệt.
  // Gói tối đa 3 nút một hàng, không tách đôi nút của cùng một việc.
  const quickOk = (r) => r.canApprove && ["lam", "bangiao"].includes(r.kind);
  const quickBtns = (r) => [...(quickOk(r) ? [{ text: `#${r.id} ${r.kind === "bangiao" ? "Đã đăng" : r.paused ? "Chạy tiếp" : "Duyệt"}`, callback_data: `ok:${r.id}:${r.gate}` }] : []),
    { ...detailBtn(r), text: quickOk(r) ? "Xem" : `#${r.id} Xem` }];
  const packBtns = (groups) => groups.reduce((rows, g) => {
    const last = rows[rows.length - 1];
    if (last && last.length + g.length <= 3) last.push(...g); else rows.push([...g]);
    return rows;
  }, []);
  async function sendRows(tasks, heading, tail = [], max = 10) {
    const rep = WF.report(tasks, now(), { config: meta.prepHours, roomName, max });
    if (!rep.total) await tg.send(`${heading}\nKhông có việc mở.`, appBtn());
    else {
      const L = [heading];
      for (const g of rep.groups) if (g.lines.length) L.push("", `<b>${g.name} (${g.total})</b>`, ...g.lines.map((x) => esc(x.text)));
      if (rep.rest) L.push("", `Còn ${rep.rest} việc, mở app để xem đủ.`);
      await tg.send(L.join("\n"), [...packBtns(rep.groups.flatMap((g) => g.lines.map((x) => quickBtns(x.row)))), ...appBtn()]);
    }
    for (const item of tail) await tg.send(item.text, item.buttons);
    return rep.rows;
  }
  // ---- Bảng việc trong ngày (Sếp 19/12/2026: nhắc việc Telegram bị dàn trải) ----
  // Mỗi ngày MỘT tin checklist (WF.checklist: ☐ Cần anh duyệt / Đang làm / Kẹt, ☑ Xong hôm nay, tối đa 10 dòng).
  // Tiến độ cập nhật ngay trên tin đó (editMessageText, message_id lưu ở ket-qua/.tony/bang-viec.json), chỉ khi nội dung đổi.
  // Tin mới chỉ khi: bản tin sáng của ngày mới, hoặc Sếp gõ /ds, /tony. Sửa tin không kêu chuông.
  const boardFile = () => path.join(ledger.dir, "bang-viec.json");
  const hhmm = (ms) => new Date(ms).toLocaleTimeString("vi-VN", { timeZone: cfg.timezone, hour: "2-digit", minute: "2-digit" });
  function boardMsg(tasks) {
    const c = WF.checklist(tasks, now(), { config: meta.prepHours, roomName, max: 10 });
    const [y, m, d] = c.day.split("-");
    const L = [];
    for (const g of c.groups) {
      if (!g.total) continue;
      L.push("", `<b>${g.name} (${g.total})</b>`, ...g.lines.map((x) => esc(x.text)));
      if (g.done && c.doneRest) L.push(`☑ và ${c.doneRest} việc khác`);
    }
    if (c.rest) L.push("", `Còn ${c.rest} việc mở, mở app để xem đủ.`);
    const body = c.open || c.done ? L.join("\n") : "\nKhông có việc mở.";
    const rows = c.groups.filter((g) => !g.done).flatMap((g) => g.lines.map((x) => quickBtns(x.row)));
    return { head: `🗂 <b>Bảng việc ${d}/${m}</b>`, body, buttons: [...packBtns(rows), ...appBtn()], day: c.day };
  }
  async function board({ fresh = false, tasks = null } = {}) {
    if (!tg.enabled || channel.getStore()) return null; // khung chat app: không có tin để sửa
    const b = boardMsg(tasks || await officeTasks());
    const sig = require("crypto").createHash("sha1").update(JSON.stringify([b.body, b.buttons])).digest("hex");
    const st = readJ(boardFile(), null);
    const text = () => `${b.head} · cập nhật ${hhmm(now())}\n${b.body}`;
    const save = (id) => { fs.mkdirSync(ledger.dir, { recursive: true }); fs.writeFileSync(boardFile(), JSON.stringify({ day: b.day, id, sig })); };
    if (!fresh && st && st.day === b.day && st.id) {
      if (st.sig === sig) return st.id;
      try { await tg.edit(st.id, text(), b.buttons); save(st.id); return st.id; }
      catch (e) { if (/not modified/i.test(e.message)) { save(st.id); return st.id; } log(`[bảng việc] không sửa được tin cũ (${e.message}), gửi tin mới`); }
    } else if (!fresh) return null; // chưa có bảng hôm nay: chờ bản tin sáng hoặc /ds
    const msg = await tg.send(text(), b.buttons, quiet() ? { disable_notification: true } : {});
    if (msg && msg.message_id) save(msg.message_id);
    return msg && msg.message_id;
  }
  async function digestNow(slot = "") {
    const tasks = await officeTasks();
    // Telegram: bản tin = bảng việc trong ngày (sáng gửi tin mới, các mốc sau chỉ cập nhật tin đó). Khung chat app: như cũ.
    if (tg.enabled && !channel.getStore()) {
      const st = readJ(boardFile(), null), today = WF.checklist([], now()).day, fresh = !slot || !(st && st.day === today);
      await board({ fresh, tasks });
      if (!fresh) return tasks; // mốc trong ngày khi đã có bảng: chỉ cập nhật bảng, không gửi gì thêm
    } else await sendRows(tasks, `🗂 Tony${slot ? " " + slot : ""}`);
    // Gợi ý nhịp làm việc (tạo việc định kỳ còn thiếu): chỉ gửi kèm bảng việc đầu ngày / khi Sếp hỏi.
    const cad = ThuKy.cadence(tasks, now(), tkMeta().thuKy).filter((c) => !c.info);
    for (const c of cad) await tg.send(WF.short(c.text, 160), c.brands.map((b) => [{ text: `Tạo việc ${b}`, callback_data: `tao:${c.flow}:${b}` }]));
    return tasks;
  }
  async function usageNow() {
    const rep = Tony.usageReport(ledger.read(now() - 7 * 864e5), now(), roomName, cfg);
    await quota.refresh();
    const q = quota.state();
    const qLine = q.pct === null ? "Hạn mức 5 giờ: chưa đo được, chưa đủ lịch sử để ước." : `Hạn mức 5 giờ: đã dùng ${q.src === "uoc" ? "khoảng " : ""}${Math.round(q.pct)}% (${q.src === "do" ? "đo từ tài khoản, gồm cả Duet" : "ước từ máy văn phòng, chưa tính Duet"})${q.resetAt ? `, reset ${resetTxt(q.resetAt)}` : ""}.`;
    await tg.send(`${Tony.usageText(rep, roomName)}\n${qLine}`, appBtn());
    return rep;
  }
  async function listWaiting() {
    if (tg.enabled && !channel.getStore()) return board({ fresh: true }); // /ds trên Telegram: gửi bảng việc mới nhất, các cập nhật sau sửa trên tin này
    return sendRows(await store.list({ status: "eq.cho-sep" }), "🗂 Chờ anh");
  }

  // ---- Tony: đánh giá nội dung (win / flop) ----
  // ---- Đánh giá WIN / FLOP ----
  // Tuổi bài tính theo giờ đăng thật: dang-bai.json của phòng Lên lịch (gio_dang, trạng thái đã hẹn / đã đăng),
  // việc cũ thì giờ trong lịch đăng đã duyệt. KHÔNG dùng giờ worker chạy xong việc.
  const evalFile = () => path.join(ledger.dir, "danh-gia-bai.json"), medFile = () => path.join(ledger.dir, "trung-vi.json");
  const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
  function postedPosts(tasks) {
    const out = [];
    for (const t of tasks) {
      const o = (t.outputs || {})["dang-bai-lich"];
      if (!o) continue;
      if (Array.isArray(o.posts) && o.posts.length) {
        for (const p of o.posts) {
          const at = Date.parse(p.gio_dang || "");
          if (!isNaN(at) && /da-hen|da-dang/.test(p.trang_thai || "da-hen")) out.push({ key: p.link || `${t.id}:${p.nen_tang || ""}:${p.trang || ""}`, viec_id: t.id, brand: t.brand, trang: p.trang || "", nen_tang: p.nen_tang || "", link: p.link || "", gio_dang: new Date(at).toISOString(), nguon: "dang-bai.json" });
        }
        continue;
      }
      const l = t.lich_dang || {}, at = Date.parse(l.gio || "");
      if (isNaN(at)) continue; // việc cũ không có giờ đăng đã duyệt → không đoán tuổi bài
      for (const tr of (l.trang && l.trang.length ? l.trang : [""])) out.push({ key: `${t.id}:${tr}`, viec_id: t.id, brand: t.brand, trang: tr, nen_tang: "", link: "", gio_dang: new Date(at).toISOString(), nguon: "lich-dang" });
    }
    return out;
  }
  // Bài vừa đủ 48 giờ (≤ 14 ngày), chưa đánh giá lần nào.
  function postsDue(tasks) {
    const done = readJ(evalFile(), {});
    return postedPosts(tasks).filter((p) => { const age = now() - Date.parse(p.gio_dang); return age >= 48 * 3600e3 && age <= 14 * 864e5 && !done[p.key]; });
  }
  async function createEvaluation(brand, { manual = true, posts = null } = {}) {
    const today = ThuKy.dayKey(now());
    const title = `Tony đánh giá nội dung · ${today.slice(8)}/${today.slice(5, 7)}`;
    let row = {
      title: manual ? title : `${title} (tự động)`, brand: brand || tk().trendBrand, urgency: 3, pipeline: ["danh-gia"],
      brief: manual ? "tất cả — quét toàn bộ: mọi brand có bài đăng 14 ngày qua, đánh giá lại cả bài đã đánh giá. Báo WIN / FLOP và đề xuất dừng / tiếp tục test / đẩy thêm."
        : "tự động — chỉ đánh giá các bài trong bai-can-danh-gia.json (vừa đủ 48 giờ, chưa đánh giá). Báo WIN / FLOP và đề xuất dừng / tiếp tục test / đẩy thêm.",
      outputs: posts ? { _bai: posts } : {},
    };
    if (!manual) row = WF.hold(row);
    let t;
    if (manual) {
      // Sếp yêu cầu rõ: chạy lại được, chỉ chống bấm hai lần trong cùng một phút.
      const key = `danh-gia:tay:${new Date(now() + 7 * 3600e3).toISOString().slice(0, 16)}`;
      const r = store.insertOnce ? await store.insertOnce(row, key) : { row: await store.insert(row), created: true };
      if (!r.created) return null;
      t = r.row;
    } else {
      // Tự động: tối đa MỘT việc mỗi ngày (giờ VN), kể cả khi việc đó lỗi / bị hủy / worker khởi động lại / hai lượt kiểm tra cùng lúc.
      const key = `danh-gia:tu-dong:${today}`;
      if (store.insertOnce) { const r = await store.insertOnce(row, key); if (!r.created) return null; t = r.row; }
      else {
        const all = await store.list({ updated_at: `gt.${iso(now() - 2 * 864e5)}` });
        if (all.some((x) => (x.pipeline || [])[0] === "danh-gia" && ThuKy.dayKey(Date.parse(x.created_at || 0)) === today)) return null;
        t = await store.insert(row);
      }
    }
    await store.event(t.id, "tony", t.room, manual ? "Sếp yêu cầu đánh giá nội dung (quét toàn bộ)" : `Tony tạo việc đánh giá tự động: ${(posts || []).length} bài vừa đủ 48 giờ`);
    return t;
  }
  // Phòng bị chặn công cụ (chưa có trong danh sách quyền của phòng): báo ngay, không để phòng lặng lẽ chuyển sang "gửi file cho Sếp tự làm".
  async function deniedAlert(t, room, tools) {
    const list = tools.map((x) => x.replace(/^mcp__claude_ai_/, "").replace(/__/g, " · ")).join(", ");
    log(`⚠ ${roomName(room)} bị chặn công cụ ở việc #${t.id}: ${tools.join(", ")}`);
    await store.event(t.id, "bi-chan", room, `Bị chặn công cụ: ${tools.join(", ")}`);
    await tg.send(`⚠️ Phòng ${esc(roomName(room))} bị chặn công cụ khi làm ${label(t)}:
${esc(list)}
💡 Tony: đây là thiếu quyền trong cấu hình văn phòng (worker/lib/prompts.js, mục tools của phòng), không phải quyền Google. Anh nhờ Claude thêm quyền cho phòng này rồi Giao lại việc.`, appBtn()).catch(() => {});
  }

  async function evalAlert(t, dir) {
    let data = null;
    try { data = JSON.parse(fs.readFileSync(path.join(dir, "danh-gia.json"), "utf8").replace(/^\uFEFF/, "")); } catch { /* không có file */ }
    const bai = (data && Array.isArray(data.bai) ? data.bai : []);
    try { // nhớ bài đã đánh giá (không gọi Claude lại cho bài đó) + trung vị theo Page / định dạng để lần sau dùng lại
      fs.mkdirSync(ledger.dir, { recursive: true });
      const done = readJ(evalFile(), {}), at = iso(now());
      for (const p of (t.outputs || {})._bai || []) done[p.key] = { at, viec: t.id };
      for (const b of bai) { const k = b.khoa || b.link || (b.viec_id ? `${b.viec_id}:${b.trang || ""}` : null); if (k) done[k] = { at, viec: t.id, ket_luan: b.ket_luan || null }; }
      fs.writeFileSync(evalFile(), JSON.stringify(done));
      const med = readJ(path.join(dir, "trung-vi.json"), null);
      if (med && typeof med === "object") fs.writeFileSync(medFile(), JSON.stringify(med));
    } catch (e) { log(`[tony] không lưu được sổ đánh giá: ${e.message}`); }
    const win = bai.filter((b) => b.ket_luan === "WIN"), flop = bai.filter((b) => b.ket_luan === "FLOP"), wait = bai.filter((b) => b.ket_luan !== "WIN" && b.ket_luan !== "FLOP");
    const DX = { "day-them": "đẩy thêm (ad thủ đưa vào ads / tăng ngân sách) + làm biến thể", "tiep-tuc-test": "tiếp tục test", sua: "sửa hook / thumbnail rồi đăng lại", dung: "dừng (không chạy / tắt ads), ghi bài học" };
    const item = (b) => `• ${b.link ? `<a href="${esc(b.link)}">${esc(b.ten)}</a>` : esc(b.ten)} · ${esc(b.brand || "")} ${b.so_voi_trung_vi ? `· ${esc(b.so_voi_trung_vi)}` : ""}\n  → ${esc(DX[b.de_xuat] || b.de_xuat || "")}${b.ly_do ? ` — ${esc(b.ly_do)}` : ""}`;
    const L = [`📊 <b>Tony đánh giá nội dung</b>${data && data.ky ? ` · ${esc(data.ky)}` : ""}`];
    if (!bai.length) L.push("Chưa đọc được số liệu bài nào. Xem chi tiết trên app.", "", esc(((t.outputs || {})["danh-gia"] || {}).text || "").slice(0, 1500));
    if (win.length) L.push("", `🏆 <b>WIN (${win.length})</b>`, ...win.map(item));
    if (flop.length) L.push("", `⚠️ <b>FLOP (${flop.length})</b>`, ...flop.map(item));
    if (wait.length) L.push("", `👀 Theo dõi: ${wait.length} bài (mới đăng hoặc chưa đủ dữ liệu)`);
    if (win.length || flop.length) L.push("", "<i>Tony chỉ đề xuất. Tăng ngân sách, bật hoặc tắt ads do ad thủ làm.</i>");
    const btn = win.slice(0, 6).map((b) => ({ text: `Làm biến thể: ${String(b.ten).slice(0, 22)}`, callback_data: `bt:${t.id}:${bai.indexOf(b)}` }));
    await tg.send(L.join("\n"), [...btn.map((b) => [b]), ...appBtn()]);
  }
  async function variant(taskId, i) {
    const t = await store.get(taskId);
    const dir = path.join(taskDir(cfg.outputRoot, t), "danh-gia");
    const b = JSON.parse(fs.readFileSync(path.join(dir, "danh-gia.json"), "utf8").replace(/^\uFEFF/, "")).bai[i];
    if (!b) throw new Error("Không thấy bài này trong bản đánh giá");
    const video = /video|reel/i.test(b.dinh_dang || "");
    const flow = (meta.pipelines.find((f) => f.ma === (video ? "quay-dung-dang" : "bai-viet-anh")) || {}).buoc;
    const trang = (meta.pages || []).some((p) => p.ten === b.trang) ? [b.trang] : [];
    const brand = brands[b.brand] ? b.brand : t.brand;
    const row = await store.insert({ title: `Biến thể WIN: ${b.ten}`.slice(0, 200), brand, urgency: 2, pipeline: flow,
      brief: `Làm biến thể của nội dung đang WIN.\n- Bài gốc: ${b.ten}${b.link ? ` (${b.link})` : ""}\n- Vì sao win: ${b.ly_do || b.so_voi_trung_vi || ""}\n- Giữ yếu tố thắng (chủ đề, góc, định dạng); đổi hook, mở đầu và hình để không trùng bài gốc. Cùng nhánh: ${b.nhanh || "như bài gốc"}.\n\n— Tony tạo từ đánh giá #${t.id}.`,
      lich_dang: trang.length ? { trang, gio: null } : null });
    await store.event(row.id, "tony", row.room, `Biến thể từ đánh giá #${t.id}`);
    return row;
  }

  // ---- Tony: nghe Sếp nhắn tự do, giao việc, chuyển lời cho phòng ----
  // Trí nhớ của Tony (lưu file, bật lại worker vẫn còn): hội thoại gần đây (6 giờ) + tin mẫu của Sếp để học cách Sếp nhắn.
  const memFile = () => path.join(ledger.dir, "hoi-thoai.json");
  function mem() {
    try { const m = JSON.parse(fs.readFileSync(memFile(), "utf8")); return { history: m.history || [], samples: m.samples || [] }; }
    catch { return { history: [], samples: [] }; }
  }
  function remember(who, text) {
    const m = mem(), t = String(text || "").trim();
    if (!t) return;
    m.history = [...m.history.filter((h) => now() - h.at < 6 * 3600e3), { at: now(), who, text: t.slice(0, 400) }].slice(-10);
    if (who === "Sếp" && !t.startsWith("/") && t.length > 3) m.samples = [...m.samples.filter((x) => x !== t.slice(0, 200)), t.slice(0, 200)].slice(-30);
    fs.mkdirSync(ledger.dir, { recursive: true });
    fs.writeFileSync(memFile(), JSON.stringify(m));
  }
  async function tonyLLM(prompt) {
    if (now() < pausedUntil) throw new Error("Claude đang hết hạn mức, Tony chưa đọc được tin. Anh dùng nút / lệnh /ds, /tony trong lúc chờ.");
    const dir = path.join(ledger.dir, "chat");
    fs.mkdirSync(dir, { recursive: true });
    const r = await runOne({ prompt, tony: true, cwd: dir, timeoutMin: 4, model: tk().model || cfg.model, extraDirs: [], chrome: false, tools: G_READ });
    record(r, null, "tony");
    if (!r.ok) throw new Error(r.limited ? "Claude đang hết hạn mức, Tony chưa đọc được tin." : r.error || "Tony không trả lời được");
    return r.text || r.summary || "";
  }
  const orderFile = (key) => path.join(ledger.dir, `order-${key}.json`);
  // Tin Sếp đủ rõ để trả lời bằng code (không tốn lượt Claude): hỏi tình trạng một việc theo mã, lệnh danh sách / hạn mức / bản tin.
  const ST = { cho: "đang xếp hàng", "dang-lam": "phòng đang làm", "cho-sep": "chờ anh", xong: "đã xong", loi: "bị lỗi", huy: "đã hủy" };
  async function tonyQuick(text) {
    const q = String(text || "").trim().toLowerCase().replace(/[?.!]+$/, "").trim();
    if (/^(ds|danh sách|việc chờ( anh)?|việc nào (đang )?chờ anh)$/.test(q)) { await listWaiting(); return true; }
    if (/^(token|hạn mức|hạn mức claude)$/.test(q)) { await usageNow(); return true; }
    if (/^\/?(insight|dữ liệu khách|số khách)(\s+[a-z0-9-]{2,10})?$/.test(q)) { await insightNow(q); return true; }
    if (/^(bản tin|tình hình|tình hình (chung|hôm nay))$/.test(q)) { await digestNow(); return true; }
    const m = /^(?:việc\s*)?#?(\d{1,6})(?:\s+(?:sao rồi|tới đâu( rồi)?|đến đâu( rồi)?|thế nào( rồi)?|ra sao|đang ở đâu|tình hình|xong chưa))?$/.exec(q);
    if (!m) return false;
    const t = await store.get(+m[1]).catch(() => null);
    if (!t) { await tg.send(`🤖 Không thấy việc #${m[1]}.`); return true; }
    const k = t.status === "cho-sep" ? { duyet: "chờ anh duyệt", hoi: "phòng đang hỏi anh", nhap: "chờ anh gửi dữ liệu" }[kindOf(t)] : ST[t.status] || t.status;
    const L = [`🤖 ${label(t)}`, `- Đang: ${esc(k)} · ${esc(roomName(t.room))}`, `- Quy trình: ${esc(flowName(t.pipeline || []))} (bước ${Math.min(t.step + 1, t.pipeline.length)}/${t.pipeline.length})`];
    if (WF.liveAsk(t)) L.push(`- Phòng hỏi: ${esc(String(t.ask).slice(0, 300))}`);
    if (t.last_error) L.push(`- Lỗi: ${esc(String(t.last_error).slice(0, 200))}`, `💡 ${esc(Tony.explainError(t.last_error))}`);
    const btn = t.status === "loi" ? [[{ text: `Giao lại #${t.id}`, callback_data: `lai:${t.id}` }]] : t.status === "cho-sep" ? [[{ text: "Xem để duyệt / trả lời", callback_data: `xem:${t.id}` }]] : [];
    await tg.send(L.join("\n"), [...btn, ...appBtn()]);
    return true;
  }

  // ---- Dữ liệu khách cho Tony: gói số worker đã tổng hợp (0 token khi gom) + chân dung đã duyệt trong Thư viện ----
  const INSIGHT_Q = /\b(khach|insight|chan dung|lead|deal|inbox|pancake|crm|chot|lost|won|ty le|nguon khach|rao can|pheu|hoi thoai|tu van|sales|nhu cau|tai ky)\b/;
  const noAccent = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d");
  function portrait(brand) {
    // Mục "Khách hàng tháng này" của bản Nghiên cứu tháng mới nhất Sếp đã duyệt (Thư viện), tối đa 1500 ký tự.
    try {
      const dir = path.join(cfg.libraryRoot, brand);
      const f = fs.readdirSync(dir).filter((x) => /^nghien-cuu__nghien-cuu-thang/.test(x)).map((x) => ({ x, t: fs.statSync(path.join(dir, x)).mtimeMs })).sort((a, b) => b.t - a.t)[0];
      if (!f) return "";
      const md = fs.readFileSync(path.join(dir, f.x), "utf8");
      const sec = /##\s*Khách hàng tháng này([\s\S]*?)(?=\n##\s|$)/.exec(md);
      return sec ? `(${f.x.replace(/^nghien-cuu__|_\d+\.md$/g, "")})${sec[1].trim().slice(0, 1500)}` : "";
    } catch { return ""; }
  }
  function customerContext(brandList) {
    if (!cfg.customerInsights?.bundleFile && !cfg.libraryRoot) return "";
    const list = brandList.length ? brandList : Object.keys(brands);
    const out = [];
    for (const b of list) {
      let facts = null;
      try { facts = readBundle(cfg, b, now()); } catch { /* chưa có gói */ }
      const por = cfg.libraryRoot ? portrait(b) : "";
      if (facts || por) out.push([facts ? insightText(facts) : `${b} · chưa có gói số CRM/Pancake còn hạn.`, por ? `- Chân dung đã duyệt gần nhất ${por}` : ""].filter(Boolean).join("\n"));
    }
    return out.join("\n\n").slice(0, 7000);
  }
  async function insightNow(text) {
    const want = Object.keys(brands).filter((b) => new RegExp(`(^|[^A-Za-z])${b}([^A-Za-z]|$)`, "i").test(text || ""));
    const ctx = customerContext(want);
    return tg.send(ctx ? `📊 Dữ liệu khách (số tổng hợp, nhóm dưới 5 không hiện)\n\n${esc(ctx)}\n\nHỏi em để phân tích và đề xuất hướng xử lý.` : "📊 Chưa có dữ liệu khách: worker chưa được cấu hình đọc CRM / Pancake (xem docs/CRM-PANCAKE-PLAN-THANG.md).");
  }

  async function tonyChat(text) {
    if (await tonyQuick(text)) { remember("Sếp", text); return; }
    const live = await store.list({ status: "in.(cho,dang-lam,cho-sep,loi)" });
    const ago = (t) => { const h = (now() - Date.parse(t.updated_at || t.created_at || now())) / 3600e3; return h < 1 ? "" : h < 48 ? `${Math.round(h)} giờ` : `${Math.round(h / 24)} ngày`; };
    const open = live.slice(0, 60).map((t) => ({ id: t.id, title: t.title, brand: t.brand, status: t.status, room: roomName(t.room), kind: t.status === "cho-sep" ? kindOf(t) : "", age: ago(t) }));
    const m = mem();
    const history = m.history.filter((h) => now() - h.at < 6 * 3600e3).map((h) => `${h.who}: ${h.text}`).slice(-4);
    const samples = []; // bỏ đính kèm tin mẫu mặc định để bớt token
    const errors = live.filter((t) => t.status === "loi").slice(0, 10).map((t) => ({ id: t.id, room: roomName(t.room), error: String(t.last_error || "").slice(0, 200), hint: Tony.explainError(t.last_error) }));
    const cnt = (st) => live.filter((t) => t.status === st).length;
    const stats = `${cnt("dang-lam")} đang làm, ${cnt("cho")} xếp hàng, ${cnt("cho-sep")} chờ Sếp, ${cnt("loi")} lỗi${now() < pausedUntil ? "; Claude đang hết hạn mức, các phòng nghỉ tới lúc reset" : ""}`;
    // Việc Sếp nhắc tới (#số trong tin hoặc 6 giờ hội thoại gần đây, hoặc trùng tên việc) → kèm chi tiết.
    const ids = new Set([...`${text} ${history.slice(-4).join(" ")}`.matchAll(/#(\d+)/g)].map((x) => +x[1]));
    const low = text.toLowerCase();
    for (const t of live) if (t.title && t.title.length > 6 && low.includes(t.title.toLowerCase().slice(0, 24))) ids.add(t.id);
    const focus = [];
    for (const id of [...ids].slice(0, 3)) {
      const t = live.find((x) => x.id === id) || await store.get(id).catch(() => null);
      if (!t) continue;
      const outs = Object.entries(t.outputs || {}).filter(([k, o]) => k[0] !== "_" && o && typeof o === "object").sort((a, b) => Date.parse(b[1].at || 0) - Date.parse(a[1].at || 0));
      focus.push({ id: t.id, title: t.title, brand: t.brand, status: t.status, room: roomName(t.room), flow: flowName(t.pipeline || []), brief: String(t.brief || "").slice(0, 500),
        outRoom: outs[0] ? roomName(outs[0][0]) : "", output: outs[0] ? String(outs[0][1].text || outs[0][1].summary || "").slice(0, 900) : "", error: t.last_error ? `${String(t.last_error).slice(0, 300)} (${Tony.explainError(t.last_error)})` : "" });
    }
    // Chỉ đưa việc liên quan (mã được nhắc, đúng brand được nhắc, đang chờ Sếp / lỗi), tối đa 12 — không đính kèm toàn bộ việc mở.
    const brandsHit = Object.keys(brands).filter((b) => new RegExp(`(^|[^A-Za-z])${b}([^A-Za-z]|$)`, "i").test(text));
    const rel = open.filter((o) => ids.has(o.id) || (brandsHit.length && brandsHit.includes(o.brand)) || o.status === "cho-sep" || o.status === "loi").slice(0, 12);
    const pages = (meta.pages || []).filter((p) => !brandsHit.length || (p.brand || []).some((b) => brandsHit.includes(b)));
    // Chỉ kèm dữ liệu khách khi Sếp hỏi về khách / insight / lead (đỡ token cho tin thường).
    const khach = INSIGHT_Q.test(noAccent(`${text} ${history.slice(-2).join(" ")}`)) ? customerContext(brandsHit) : "";
    let out;
    try { out = Tony.parseJson(await tonyLLM(Tony.orderPrompt({ text, now: now(), meta: { ...meta, brands, pages }, open: rel, flows: planFlows(meta, true), history, samples, errors, focus, stats, khach }))); }
    catch (e) { return tg.send(`🤖 ${esc(e.message)}`); }
    remember("Sếp", text);
    if (!out) { remember("Tony", "Em chưa rõ ý anh."); return tg.send("🤖 Em chưa rõ ý anh. Nói lại giúp em:\n- việc gì\n- brand / cơ sở nào\n- đăng đâu, khi nào"); }
    if (out.tra_loi) remember("Tony", out.tra_loi);
    // Việc mới → kiểm tra như kế hoạch (brand, quy trình, trang, giờ đăng)
    let items = [], notes = [];
    if (Array.isArray(out.viec_moi) && out.viec_moi.length) {
      try { ({ items, notes } = parsePlan(JSON.stringify({ viec: out.viec_moi }), { meta, task: { id: 0, title: "" }, now: now(), allFlows: true, suffix: "— Sếp order qua Tony (Telegram)." })); }
      catch (e) { notes = [e.message]; }
      for (const it of items) if (!out.viec_moi.find((x) => (x.title || x.tieu_de) === it.title && x.urgency)) it.urgency = 3;
    }
    // Lời nhắn cho phòng: chỉ việc đang chờ Sếp, đúng loại
    const acts = [];
    for (const a of Array.isArray(out.gui_phong) ? out.gui_phong : []) {
      const t = live.find((x) => x.id === +a.id);
      if (!t || t.status !== "cho-sep" || !a.noi_dung) { notes.push(`Việc #${a.id} không đang chờ anh, bỏ lời nhắn`); continue; }
      const k = kindOf(t);
      if (k === "lam") { notes.push(`Việc #${t.id} cần duyệt để làm từ danh sách`); continue; }
      const loai = ["duyet", "dang"].includes(k) ? "sua" : "tra_loi";
      acts.push({ id: t.id, title: t.title, room: roomName(loai === "sua" ? t.pipeline[t.step - 1] : t.room), loai, gate: WF.gate(t), noi_dung: String(a.noi_dung) });
    }
    const retry = (Array.isArray(out.lam_lai) ? out.lam_lai : []).map(Number).filter((id) => live.some((t) => t.id === id && t.status === "loi"));
    if (out.lenh === "ban_tin") await digestNow();
    else if (out.lenh === "token") await usageNow();
    else if (out.lenh === "ds") await listWaiting();
    else if (out.lenh === "danh_gia") {
      const ev = await createEvaluation(null, { manual: true });
      if (!out.tra_loi) out.tra_loi = ev ? `Em giao phòng đánh giá nội dung (việc #${ev.id}), xong em báo win / flop.` : "Hôm nay đã có việc đánh giá nội dung, xong em báo anh.";
    }
    if (!items.length && !acts.length && !retry.length) return out.tra_loi || notes.length ? tg.send(`🤖 ${esc(out.tra_loi || "")}${notes.length ? `\n<i>${esc(notes.join("; "))}</i>` : ""}`) : null;
    const key = `${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    fs.mkdirSync(ledger.dir, { recursive: true });
    fs.writeFileSync(orderFile(key), JSON.stringify({ text, items, acts, retry }));
    const L = ["🤖 Xác nhận yêu cầu"];
    if (items.length) L.push("", `<b>Giao ${items.length} việc</b>`, ...items.map((it, i) => {
      const where = it.lich_dang ? [(it.lich_dang.trang || []).join(", "), it.lich_dang.gio ? ThuKy.when(Date.parse(it.lich_dang.gio), now()) : ""].filter(Boolean).join(" · ") : "";
      return `${i + 1}. ${esc(WF.label(it))}${where ? ` · ${esc(WF.short(where, 55))}` : ""}${it.due_at ? ` · hạn ${esc(WF.stamp(it.due_at))}` : ""}`;
    }));
    if (acts.length) L.push("", "<b>Gửi phòng</b>", ...acts.map((a) => `- ${esc(WF.label(live.find((x) => x.id === a.id) || a))} → ${esc(a.room)} (${a.loai === "sua" ? "sửa" : "trả lời"}): ${esc(WF.short(a.noi_dung, 85))}`));
    if (retry.length) L.push("", "<b>Giao lại</b>", ...retry.map((id) => { const t = live.find((x) => x.id === id); return `- ${esc(WF.label(t))} → ${esc(roomName(t.room))}`; }));
    if (notes.length) L.push("", `<i>${esc(notes.join("; "))}</i>`);
    const buttons = [[{ text: items.length ? "✅ Giao việc" : retry.length && !acts.length ? "✅ Giao lại" : "✅ Gửi", callback_data: `tg:${key}` }, { text: "Bỏ", callback_data: `tb:${key}` }], [{ text: "Xem chi tiết", callback_data: `td:${key}` }]];
    const digest = L.join("\n");
    return tg.send(digest.length < 3550 ? digest : `🤖 Xác nhận ${items.length} việc mới, ${acts.length} yêu cầu sửa/trả lời, ${retry.length} việc giao lại. Mở chi tiết để xem đủ.`, buttons);
  }
  const flowName = (buoc) => { const f = meta.pipelines.find((x) => JSON.stringify(x.buoc) === JSON.stringify(buoc)); return f ? f.ten : buoc.map(roomName).join(" › "); };
  const orderBusy = new Set();
  async function confirmOrder(key) {
    if (!/^[a-z0-9]+$/.test(key || "")) return;
    const f = orderFile(key);
    if (!fs.existsSync(f)) return tg.send("Đề xuất này đã xử lý hoặc hết hạn.");
    const o = JSON.parse(fs.readFileSync(f, "utf8"));
    if (orderBusy.has(key)) return tg.send("Đề xuất đang được xử lý.");
    orderBusy.add(key);
    try {
    const made = [], sent = [];
    for (const it of o.items) {
      const idempotency = `tony-order:${key}:${made.length}`;
      const row = store.insertOnce ? (await store.insertOnce(it, idempotency)).row : await store.insert(it);
      await store.event(row.id, "tony", row.room, "Sếp order qua Tony");
      made.push(`${esc(WF.label(row))} → ${esc(roomName(row.room))}`);
    }
    for (const a of o.acts) {
      const msg = a.loai === "sua" && o.acts.length === 1 && !o.items.length ? o.text : `${a.noi_dung}\n\n(Nguyên văn Sếp: ${o.text})`;
      try { if (a.loai === "sua") await boss.revise(a.id, msg, a.gate); else await boss.answer(a.id, msg, a.gate); sent.push(`#${a.id} → ${esc(a.room)}`); }
      catch (e) { sent.push(`#${a.id}: ${esc(e.message)}`); }
    }
    for (const id of o.retry || []) {
      const u = await store.patch(id, { status: "cho", attempts: 0, last_error: null }, { status: "loi" });
      if (u) { await store.event(id, "giao-lai", u.room, "Sếp giao lại (qua Tony)"); sent.push(`#${id} giao lại → ${esc(roomName(u.room))}`); }
      else sent.push(`#${id} không còn lỗi`);
    }
    fs.unlinkSync(f);
    return tg.send(`✅ Xong.${made.length ? `\nĐã tạo (em nhắn nút duyệt ngay, anh duyệt thì phòng mới làm):\n${made.map((x) => `- ${x}`).join("\n")}` : ""}${sent.length ? `\nĐã gửi phòng:\n${sent.map((x) => `- ${x}`).join("\n")}` : ""}`, appBtn());
    } finally { orderBusy.delete(key); }
  }
  // Yêu cầu sửa qua Telegram: Tony viết lại cho rõ rồi mới chuyển phòng (kèm nguyên văn Sếp).
  // Nút "Yêu cầu sửa" của một việc xác định: chuyển NGUYÊN VĂN cho phòng phụ trách, không gọi Claude diễn giải lại
  // (giữ đúng số liệu, link, dấu tiếng Việt, các yêu cầu kiểu "giữ nguyên mặt và body"; bớt một lượt Claude mỗi lần sửa).
  async function tonyRevise(id, note, gate) {
    remember("Sếp", note);
    const t = await mustWait(id);
    const prev = t.pipeline[t.step - 1];
    await boss.revise(id, note, gate);
    return tg.send(`🤖 Đã chuyển nguyên văn yêu cầu sửa #${id} cho phòng ${esc(roomName(prev))}.`);
  }
  // Không cho hai lượt kiểm tra của Tony chạy chồng nhau trong cùng worker (lượt trước chậm hơn 5 phút): chặn tạo trùng trước cả khi có chỉ mục unique.
  let secBusy = null;
  // ---- Báo cáo hiệu quả content tuần qua Telegram (Sếp chốt 24/12/2026: thứ 6, không tạo việc trên bảng) ----
  // Claude (làn các phòng, Chrome, chỉ đọc) ghi so-lieu-tuan.json; worker tính KPI và gửi một tin. Mỗi ngày chạy tối đa
  // một lần tự động; hết hạn mức thì thử lại sau 1 giờ (tối đa 3 lần trong ngày). /baocao chạy tay bất kỳ lúc nào.
  const bcFile = () => path.join(ledger.dir, "bao-cao-tuan.json");
  let bcBusy = null;
  function weeklyReport(opts = {}) {
    if (bcBusy) return bcBusy;
    bcBusy = weeklyReportRun(opts).finally(() => { bcBusy = null; });
    return bcBusy;
  }
  function bcDue(n) {
    const c = tk().baoCaoTuan;
    if (!c || c.tat) return false;
    const p = ThuKy.vn(n), [h, m] = String(c.gio || "07:00").split(":").map(Number);
    if (p.dow !== (+c.thu || 5) || p.h * 60 + p.mi < h * 60 + (m || 0)) return false;
    const st = readJ(bcFile(), {}), key = BaoCaoTuan.period(n).key;
    if (st.xong === key) return false;
    const lan = (st.thu && st.thu[key]) || 0;
    return lan < 3 && n >= (st.thu_lai || 0);
  }
  async function weeklyReportRun({ manual = false } = {}) {
    const ky = BaoCaoTuan.period(now());
    const dir = path.join(cfg.outputRoot, "_bao-cao-tuan", ky.key);
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(ledger.dir, { recursive: true });
    const st = readJ(bcFile(), {});
    st.thu = { ...(st.thu || {}), [ky.key]: ((st.thu || {})[ky.key] || 0) + 1 };
    fs.writeFileSync(bcFile(), JSON.stringify(st));
    try { fs.unlinkSync(path.join(dir, "so-lieu-tuan.json")); } catch { /* lần đầu */ }
    // Bài văn phòng đã lên lịch / đăng trong kỳ (có link) để Claude đối chiếu, không sót bài.
    let baiVP = [];
    try { baiVP = postedPosts(await officeTasks()).filter((p) => { const at = Date.parse(p.gio_dang); return at >= ky.from && at <= ky.to && BaoCaoTuan.BRANDS.includes(p.brand); }); }
    catch (e) { log(`[báo cáo tuần] không đọc được bảng việc: ${e.message}`); }
    fs.writeFileSync(path.join(dir, "bai-van-phong.json"), JSON.stringify(baiVP, null, 1));
    let docs = [];
    try { docs = store.listDocs ? await store.listDocs(["HT", "CHUNG"]) : []; } catch (e) { log(`[báo cáo tuần] không đọc được Thư viện: ${e.message}`); }
    const kpi = BaoCaoTuan.readKpi(docs);
    const danhBa = docs.filter((d) => /^(quy tac dang page|danh ba page)/.test(BaoCaoTuan.fold(d.title)))
      .map((d) => `### ${d.title}\n${String(d.content || "").slice(0, 3000)}`).join("\n\n");
    const prompt = BaoCaoTuan.loiDan({ ky, dir: dir.split(path.sep).join("/"), kpi: kpi && !kpi._loi ? kpi : null, danhBa, baiVanPhong: baiVP.length });
    log(`→ Báo cáo tuần ${ky.tu}→${ky.den}: Claude đọc số liệu (${manual ? "Sếp yêu cầu" : "lịch thứ 6"})`);
    const r = await runOne({ prompt, cwd: dir, timeoutMin: 60, model: (cfg.roomModels || {})["bao-cao"] || cfg.model, extraDirs: [], chrome: true, tools: G_READ });
    record(r, null, "bao-cao-tuan", null, { ky: `${ky.tu}→${ky.den}` });
    const data = readJ(path.join(dir, "so-lieu-tuan.json"), null);
    if (!r.ok || !data) {
      const st2 = readJ(bcFile(), {});
      if (r.limited) {
        st2.thu_lai = Math.max(now() + 3600e3, r.resetAt || 0);
        fs.writeFileSync(bcFile(), JSON.stringify(st2));
        if (manual) await tg.send("📊 Claude đang hết hạn mức, báo cáo tuần chưa đọc được số. Em thử lại sau khoảng 1 giờ.");
        return null;
      }
      if (!manual && (st2.thu || {})[ky.key] < 3) { st2.thu_lai = now() + 3600e3; fs.writeFileSync(bcFile(), JSON.stringify(st2)); return null; }
      await tg.send(`⚠️ Báo cáo content tuần ${esc(ky.tu.slice(8))}/${esc(ky.tu.slice(5, 7))}–${esc(ky.den.slice(8))}/${esc(ky.den.slice(5, 7))} chưa đọc được số liệu${r.error ? `: ${esc(String(r.error).slice(0, 200))}` : ""}.\nAnh gõ /baocao để em chạy lại.`);
      st2.xong = ky.key; fs.writeFileSync(bcFile(), JSON.stringify(st2));
      return null;
    }
    const st3 = readJ(bcFile(), {}), lich = st3.lich_su || {};
    const truocKey = Object.keys(lich).filter((k) => k < ky.key).sort().pop();
    const res = BaoCaoTuan.tinh(data, kpi && !kpi._loi ? kpi : null, ky, truocKey ? lich[truocKey] : null);
    fs.writeFileSync(path.join(dir, "bao-cao.json"), JSON.stringify(res, null, 1));
    const text = BaoCaoTuan.tinNhan(res) + (kpi && kpi._loi ? "\n\n<i>Tư liệu “KPI content tuần” trong Thư viện không đọc được (cần một khối JSON), báo cáo chưa so với mục tiêu.</i>" : "");
    await tg.send(text, appBtn());
    // Lưu 8 tuần gần nhất: tuần sau so lượt xem, phòng Lập kế hoạch / Kế hoạch tháng đọc lại (du-lieu-van-phong.json).
    const giu = Object.fromEntries(Object.entries({ ...lich, [ky.key]: { ky: res.ky, brands: Object.fromEntries(Object.entries(res.brands).map(([b, v]) => [b, { kenh: v.kenh }])), tom_tat: BaoCaoTuan.tomTat(res) } }).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-8));
    fs.writeFileSync(bcFile(), JSON.stringify({ ...st3, xong: ky.key, thu_lai: 0, lich_su: giu }));
    log(`✓ Báo cáo tuần ${ky.tu}→${ky.den} đã gửi Telegram (${res.so_bai} bài)`);
    return res;
  }
  function weeklyReports(sinceMs) {
    const lich = readJ(bcFile(), {}).lich_su || {};
    return Object.entries(lich).filter(([k]) => Date.parse(k) >= sinceMs).sort(([a], [b]) => (a < b ? 1 : -1)).map(([k, v]) => ({ gui_ngay: k, ky: v.ky, tom_tat: v.tom_tat }));
  }
  function secretary() {
    if (secBusy) return secBusy;
    secBusy = secretaryRun().finally(() => { secBusy = null; });
    return secBusy;
  }
  async function secretaryRun() {
    const n = now(), tasks = await officeTasks();
    // Đốc thúc các phòng: việc còn xếp hàng mà sắp tới hạn (24 giờ) hoặc sắp tới giờ đăng (48 giờ) → lên mức Cao để làm trước.
    for (const t of tasks) {
      if (t.status !== "cho" || t.room === "nha-sep" || t.urgency <= 2) continue;
      const due = Date.parse(t.due_at || ""), post = Date.parse((t.lich_dang && t.lich_dang.gio) || "");
      const why = due - n < 24 * 3600e3 ? "sắp tới hạn" : post - n < 48 * 3600e3 && !(t.outputs && t.outputs["dang-bai-lich"]) ? "sắp tới giờ đăng" : "";
      if (!why) continue;
      if (await store.patch(t.id, { urgency: 2 }, { status: "cho" })) {
        await store.event(t.id, "thu-ky", t.room, `Tony đẩy lên mức Cao: ${why}`);
        log(`🗂 Tony đẩy việc #${t.id} lên mức Cao (${why})`);
      }
    }
    // Đánh giá nội dung hằng tuần (khi có bài đã đăng đủ 48 giờ chưa đánh giá).
    const dg = tk().danhGia, p0 = ThuKy.vn(n);
    // Đánh giá WIN / FLOP tự động 1 lần / tuần (mặc định Thứ 7 từ 10:00, Sếp chốt 05/12/2026) cho đỡ tốn token; bài dồn trong tuần đánh giá một lượt.
    if (tk().danhGiaTuDong && dg && p0.dow === (+tk().danhGiaThu || 6) && p0.h * 60 + p0.mi >= dg.split(":").reduce((h, m) => +h * 60 + +m)) {
      const due = meta.rooms["danh-gia"] && meta.rooms["danh-gia"].enabled ? postsDue(tasks) : [];
      if (due.length) await createEvaluation(null, { manual: false, posts: due });
    }
    // Báo cáo hiệu quả content tuần qua Telegram (mặc định thứ 6 từ 07:00): chạy nền, không chặn thư ký.
    if (tg.enabled && bcDue(n)) bg(weeklyReport());
    if (!tg.enabled) return;
    let st = { sent: [] };
    try { st = JSON.parse(fs.readFileSync(tkFile(), "utf8")); } catch { /* lần đầu */ }
    const p = ThuKy.vn(n), cur = p.h * 60 + p.mi, today = ThuKy.dayKey(n);
    for (const g of tk().gio) {
      const [h, m] = String(g).split(":").map(Number), at = h * 60 + m, key = `${today} ${g}`;
      if (cur < at || st.sent.includes(key)) continue;
      st.sent = [...st.sent, key].slice(-30);
      fs.writeFileSync(tkFile(), JSON.stringify(st));
      if (cur - at <= 180) await digestNow(h < 12 ? "sáng" : h < 17 ? "trưa" : "cuối ngày"); // máy bật muộn quá 3 giờ thì bỏ lượt đó
    }
  }
  async function createFromCadence(flow, brand) {
    const tasks = await officeTasks();
    const c = ThuKy.cadence(tasks, now(), tkMeta().thuKy).find((x) => x.flow === flow && x.brands.includes(brand));
    if (!c) return null; // đã có người tạo
    const row = ThuKy.newTask(flow, brand, now(), meta.pipelines);
    const t = await store.insert(row);
    await store.event(t.id, "thu-ky", t.room, "Tony tạo theo nhịp làm việc");
    return t;
  }

  // ---- Hành động của Sếp (dùng cho Telegram; app làm tương tự phía trình duyệt) ----
  async function mustWait(id) {
    const t = await store.get(id);
    if (!t) throw new Error(`Không có việc #${id}`);
    if (t.status !== "cho-sep") throw new Error(`Việc #${id} không còn chờ anh (đang: ${t.status})`);
    return t;
  }
  const guard = (t) => ({ status: t.status, step: t.step, ...(t.updated_at ? { updated_at: t.updated_at } : {}) });
  const checkGate = (t, gate) => {
    if (gate && WF.gate(t) !== gate) throw new Error("Việc đã thay đổi. Mở chi tiết hoặc /ds để lấy nút mới.");
  };
  const boss = {
    async approve(id, gate) {
      const t = await mustWait(id);
      if (WF.liveAsk(t)) throw new Error(`Việc #${id} đang chờ anh trả lời câu hỏi, không phải duyệt`);
      const fields = WF.approve(t, now());
      if (!fields) throw new Error("Việc này không còn ở bước có thể duyệt.");
      checkGate(t, gate);
      const u = await store.patch(id, fields, guard(t));
      if (u) await store.event(id, "sep-duyet", t.room, "Sếp duyệt");
      return u;
    },
    // Điều phối hàng chờ: top (ưu tiên lên đầu / bỏ), rush (chạy ngay, không chờ phòng), pause (tạm dừng), cancel, approverush.
    async queue(id, action, gate) {
      const t = await store.get(id);
      if (!t) throw new Error(`Không có việc #${id}`);
      checkGate(t, gate);
      const fields = WF.queueAction(t, action, now());
      if (!fields) throw new Error(t.status === "dang-lam" ? `Việc #${id} đang làm, không đổi được lúc này.` : `Việc #${id} không còn ở hàng chờ (đang: ${t.status}).`);
      const u = await store.patch(id, fields, guard(t));
      if (u) await store.event(id, "sep-dieu-phoi", t.room, { top: WF.pinned(u) ? "Sếp đưa lên đầu hàng" : "Sếp bỏ ưu tiên", rush: "Sếp cho chạy ngay", pause: "Sếp tạm dừng", cancel: "Sếp hủy", approverush: "Sếp duyệt, chạy ngay" }[action]);
      return u;
    },
    async revise(id, note, gate) {
      const t = await mustWait(id);
      checkGate(t, gate);
      const prev = t.pipeline[t.step - 1];
      if (t.room !== "nha-sep" || !prev || prev === "nha-sep") throw new Error(`Việc #${id} không có bản nào để sửa`);
      const u = await store.patch(id, { step: t.step - 1, status: "cho", boss_note: note, outputs: { ...t.outputs, _reuse: true } }, guard(t));
      if (u) await store.event(id, "sep-sua", t.room, note);
      return u;
    },
    async answer(id, text, gate) {
      const t = await mustWait(id);
      checkGate(t, gate);
      if (!["hoi", "nhap", "source", "bangiao"].includes(kindOf(t))) throw new Error("Việc này cần duyệt, không thể bỏ bước bằng câu trả lời.");
      if (!String(text || "").trim()) throw new Error("Chưa có câu trả lời hoặc source.");
      const fields = WF.answer(t, text, now());
      const u = await store.patch(id, fields, guard(t));
      if (u) await store.event(id, "sep-tra-loi", t.room, text);
      return u;
    },
  };

  // Sau khi duyệt / điều phối: việc đứng thứ mấy, phòng có đang chờ việc trước xong không.
  async function queueNote(t) {
    if (t.status !== "cho" || typeof store.openBrief !== "function") return "";
    try {
      const open = await store.openBrief(), wait = WF.waitingOn(t, open);
      const ahead = WF.queueOrder(open.filter((x) => x.status === "cho" && WF.approved(x)), now(), meta.prepHours).findIndex((x) => x.id === t.id);
      return [wait.length ? `\nPhòng ${roomName(t.room)} đang chờ ${wait.map((x) => "#" + x).join(", ")} xong hết các bước mới nhận việc này (bấm ⚡ Chạy ngay nếu cần gấp).` : "",
        ahead > 0 ? `\nĐứng thứ ${ahead + 1} trong hàng chờ (/hang để xem, đổi thứ tự).` : ""].join("");
    } catch { return ""; }
  }
  async function listQueue() {
    const open = typeof store.openBrief === "function" ? await store.openBrief() : [];
    const ids = WF.queueOrder(open.filter((x) => x.status === "cho" && x.room !== "nha-sep"), now(), meta.prepHours).map((x) => x.id);
    if (!ids.length) return tg.send("📋 Hàng chờ trống. Việc mới sẽ nhắn anh duyệt trước khi làm.", appBtn());
    const full = await store.list({ id: `in.(${ids.join(",")})` });
    const holders = WF.roomHolders(open);
    const rs = ids.map((id) => full.find((x) => x.id === id)).filter(Boolean).map((t) => WF.row(t, now(), meta.prepHours, holders));
    for (let i = 0; i < rs.length; i += 4) {
      const g = rs.slice(i, i + 4);
      await tg.send(`📋 Hàng chờ (${rs.length}, phòng nhận theo thứ tự này)\n\n${g.map((r, j) => `${i + j + 1}. ${esc(r.name)} — ${esc(r.action)}`).join("\n")}`, [...g.flatMap(controlRows), ...appBtn()]);
    }
  }

  async function onTelegram(ev) {
    if (ev.kind === "callback") {
      const [act, idS, gate] = ev.data.split(":"); const id = +idS;
      if (act === "ok") {
        if (!gate) { const t = await mustWait(id); return telegramDetails(t); }
        const u = await boss.approve(id, gate);
        return tg.send(u ? `Đã duyệt việc #${id}.${await queueNote(u)}` : "Việc vừa đổi, mở chi tiết rồi thử lại.");
      }
      if (act === "q") {
        const [, , what, g] = ev.data.split(":");
        const u = await boss.queue(id, what, g);
        if (!u) return tg.send("Việc vừa đổi, mở chi tiết rồi thử lại.");
        const done = { top: WF.pinned(u) ? `Đã đưa #${id} lên đầu hàng chờ.` : `Đã bỏ ưu tiên #${id}.`, rush: `#${id} chạy ngay khi tới lượt, không chờ việc trước của phòng.`,
          pause: `Đã tạm dừng #${id}. Bấm Chạy tiếp khi muốn làm lại.`, cancel: `Đã hủy #${id}.`, approverush: `Đã duyệt #${id}, chạy ngay khi tới lượt.` }[what] || "Đã cập nhật.";
        return tg.send(done + (["top", "rush", "approverush"].includes(what) ? await queueNote(u) : ""));
      }
      if (act === "sua" || act === "tl") {
        const t = await mustWait(id); checkGate(t, gate);
        const prefix = act === "sua" ? "Ghi chú sửa" : "Trả lời";
        return tg.send(`${prefix} cho việc #${id} [${WF.gate(t)}]`, null, { reply_markup: { force_reply: true, input_field_placeholder: act === "sua" ? "Cần sửa gì?" : kindOf(t) === "bangiao" ? "Link bài đã đăng (mỗi trang một dòng)" : "Câu trả lời / link source…" } });
      }
      if (act === "doi") {
        const t = await mustWait(id); checkGate(t, gate);
        if (kindOf(t) === "dang") return telegramDetails(t);
        const u = await store.patch(id, { outputs: { ...t.outputs, _defer_until: iso(now() + 24 * 3600e3) } }, guard(t));
        return tg.send(u ? `Đã lùi nhắc #${id} 24 giờ. Không đổi lịch đăng/quay.` : "Việc vừa thay đổi.");
      }
      if (act === "xem") { const t = await store.get(id); return t ? telegramDetails(t) : tg.send("Không tìm thấy việc."); }
      if (act === "lai") {
        const t = await store.get(id);
        const u = t && t.status === "loi" ? await store.patch(id, { status: "cho", attempts: 0, last_error: null }, { status: "loi" }) : null;
        if (u) await store.event(id, "giao-lai", u.room, "Sếp giao lại (qua Tony)");
        return tg.send(u ? `Đã giao lại việc #${id} cho ${esc(roomName(u.room))}.` : `Việc #${id} không còn ở trạng thái lỗi.`);
      }
      if (act === "td") {
        if (!/^[a-z0-9]+$/.test(idS || "")) return;
        const order = readJ(orderFile(idS), null); if (!order) return tg.send("Đề xuất này đã xử lý hoặc hết hạn.");
        const full = [order.text, ...order.items.map((it) => [it.brand, it.title, it.brief].join(" · ")), ...order.acts.map((a) => a.noi_dung)].filter(Boolean).join("\n\n");
        for (const chunk of full.match(/[\s\S]{1,600}/g) || []) await tg.send(esc(chunk));
        return;
      }
      if (act === "tg") return confirmOrder(ev.data.split(":")[1]);
      if (act === "tb") { try { fs.unlinkSync(orderFile(ev.data.split(":")[1])); } catch { /* đã xử lý */ } return tg.send("Đã bỏ đề xuất của Tony."); }
      if (act === "bt") { const [, tid, i] = ev.data.split(":"); const row = await variant(+tid, +i); return tg.send(`Đã tạo biến thể: #${row.id} ${esc(row.title)} (mức Cao), chờ anh duyệt để làm.`, appBtn()); }
      if (act === "tao") {
        const [, flow, brand] = ev.data.split(":");
        const t = await createFromCadence(flow, brand);
        return tg.send(t ? `Đã tạo việc #${t.id} ${esc(t.title)} (mức Cao), chờ anh duyệt để làm.` : "Việc này đã có rồi, không tạo thêm.", appBtn());
      }
      return;
    }
    const m = /^(Ghi chú sửa|Trả lời) cho việc #(\d+)(?: \[([a-z0-9]+)\])?$/.exec(ev.replyTo || "");
    if (m) {
      const id = +m[2];
      if (!m[3]) return telegramDetails(await mustWait(id));
      if (m[1] === "Ghi chú sửa") { bg(tonyRevise(id, ev.text, m[3]).catch((e) => tg.send(`Lỗi: ${esc(e.message)}`))); return; } // chạy nền: không chặn tin / nút khác
      await boss.answer(id, ev.text, m[3]); return tg.send(`Đã nhận trả lời việc #${id}, phòng làm tiếp.`);
    }
    if (/^\/(tony|thuky|tk)\b/.test(ev.text)) { await digestNow(); return; }
    if (/^\/token/.test(ev.text)) { await usageNow(); return; }
    if (/^\/insight/.test(ev.text)) { await insightNow(ev.text); return; }
    if (/^\/danhgia/.test(ev.text)) { const t = await createEvaluation(null, { manual: true }); return tg.send(t ? `Đã giao đánh giá nội dung (việc #${t.id}), xong Tony báo win / flop.` : "Hôm nay đã có việc đánh giá nội dung."); }
    if (/^\/baocao/.test(ev.text)) { if (bcBusy) return tg.send("📊 Báo cáo tuần đang chạy, xong em gửi ngay."); await tg.send("📊 Em bắt đầu đọc số liệu 7 ngày qua cho HFA, HFP, TLG. Xong em gửi báo cáo ở đây."); bg(weeklyReport({ manual: true })); return; }
    if (/^\/ds/.test(ev.text)) return listWaiting();
    if (/^\/hang/.test(ev.text)) return listQueue();
    if (/^\/(start|help|giup)/.test(ev.text)) return tg.send("🤖 Em là Tony, thư ký của anh. Anh cứ nhắn tự nhiên: giao việc, sửa bài, hỏi tình hình, token, nội dung nào win / flop. Việc mới chỉ chạy khi anh bấm Duyệt để làm. Lệnh nhanh: /tony bản tin, /ds việc chờ anh, /hang hàng chờ (ưu tiên, chạy ngay, tạm dừng, hủy), /token hạn mức, /danhgia đánh giá nội dung, /baocao báo cáo content tuần, /insight [brand] số khách hàng (lead, phễu, lý do lost, inbox).");
    bg(viaTelegram(ev.text, () => tonyChat(ev.text)));
  }

  // ---- Khung chat Tony trong app: Sếp nhắn (hoặc bấm nút) → Tony trả lời vào bảng tony_chat ----
  const BTN = /^(tg|tb|td|lai|bt|tao|ok|doi|q):/;
  const toApp = (kenh) => async (text, buttons) => {
    const nut = (buttons || []).flat().flatMap((b) => {
      if (b?.callback_data && BTN.test(b.callback_data)) return [{ text: b.text, lenh: b.callback_data }];
      const match = b?.url && /[?&]viec=(\d+)(?:&|$)/.exec(b.url);
      return match ? [{ text: b.text, lenh: `detail:${match[1]}` }] : [];
    });
    if (store.chatInsert) await store.chatInsert({ ai: "tony", noi_dung: String(text || ""), nut: nut.length ? nut : null, kenh, xu_ly: true }).catch((e) => log(`[tony] không ghi được tin chat: ${e.message}`));
  };
  async function appChat() {
    if (!store.chatPending) return;
    const rows = await store.chatPending();
    for (const row of rows) {
      if (!(await store.chatClaim(row.id))) continue;
      const send = toApp("app");
      const job = channel.run({ send }, async () => {
        try {
          if (row.lenh && BTN.test(row.lenh)) return await onTelegram({ kind: "callback", data: row.lenh });
          const text = String(row.noi_dung || "").trim(); if (!text) return;
          if (/^\/(tony|thuky|tk)\b/.test(text)) return await digestNow();
          if (/^\/token/.test(text)) return await usageNow();
          if (/^\/insight/.test(text)) return await insightNow(text);
          if (/^\/ds/.test(text)) return await listWaiting();
          if (/^\/hang/.test(text)) return await listQueue();
          await tonyChat(text);
        } catch (e) { await send(`🤖 ${esc(e.message || "Có lỗi, anh nhắn lại giúp em.")}`); }
      });
      bg(job);
    }
    return rows.length;
  }
  // Tin Telegram Sếp nhắn Tony: vẫn trả lời qua Telegram, đồng thời ghi vào khung chat app để xem lại.
  function viaTelegram(text, fn) {
    if (store.chatInsert) store.chatInsert({ ai: "sep", noi_dung: text, kenh: "telegram", xu_ly: true }).catch(() => {});
    const mirror = toApp("telegram");
    return channel.run({ send: async (t, b, o) => { await mirror(t, b); return tgRaw.send(t, b, o); } }, fn);
  }

  async function idle() { await Promise.all([...running.values()].map((r) => r.job)); await Promise.all([...jobs]); }

  return { donVideoApp, driveIds, driveBackfill, donDuAn, appChat, tick, work, remind, quota, recoverStale, onTelegram, boss, idle, notifyBoss, running, kindOf, cleanPreviews, recurring, secretary, digestNow, createFromCadence, usageNow, createEvaluation, weeklyReport, tonyChat, insightNow, ledger, pausedUntil: () => pausedUntil };
}

module.exports = { createEngine, newOfRun, previewsToUpload, taskDir, slug, exportVideo, exportOutput, INTERNAL, SAVE_DOC, PLAN_ROOMS };
