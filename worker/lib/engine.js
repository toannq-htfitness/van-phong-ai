"use strict";
// Bộ điều phối: lấy việc khẩn nhất → giao đúng phòng (Claude chạy skill) → chuyển khâu tiếp theo →
// dừng ở Nhà Sếp chờ duyệt / trả lời → nhắc qua Telegram.
const fs = require("fs");
const { AsyncLocalStorage } = require("async_hooks");
const path = require("path");
const { buildPrompt, ROOM_TASK, phieuVersion, pinnedFor, G_READ } = require("./prompts");
const { esc } = require("./telegram");
const { syncLibrary } = require("./library");
const { parsePlan } = require("./plan");
const LapLich = require("../../app/lap-lich.js");
const ThuKy = require("../../app/thu-ky.js");
const Tony = require("./tony");
const { buildTicket } = require("./phieu");
const { excerpt } = require("./sotay");
const { planFlows } = require("./plan");

const IMG = /\.(png|jpe?g|webp|gif)$/i;
const VID = /\.(mp4|mov)$/i;
const KEEP = /\.(png|jpe?g|webp|gif|pdf|mp4|mov|srt|txt|md|html|tiff?|json|csv|xlsx)$/i;
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif" };

const slug = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
  .replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 40) || "viec";

function taskDir(root, t) {
  const day = new Date(t.created_at || Date.now()).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  return path.join(root, `${day}_${t.brand}_${slug(t.title)}_${t.id}`);
}

// Thành phẩm vào thư mục chuẩn của Sếp, mỗi bộ một thư mục con; làm lại thì ghi đè trong cùng thư mục;
// Sếp duyệt xong thì xóa bản preview.
//   Video → "Video xuất ra/<YYYY-MM-DD>_<BRAND>_<chủ-đề>/": video, preview, .srt, ảnh bìa, phiếu duyệt.
//   Ảnh   → "CLAUDE DESIGN/Ảnh final/<YYMMDD>-<BRAND>-<chủ-đề>/": ảnh, PDF/TIFF in, preview_*.
const EXPORTS = {
  "edit-video": { rootKey: "videoExportRoot", file: /\.(mp4|mov|srt|jpe?g|png)$/i, preview: /_preview\.(mp4|mov)$/i,
    folder: (day, t) => `${day}_${t.brand}_${slug(t.title)}` },
  "design-anh": { rootKey: "imageExportRoot", file: /\.(png|jpe?g|webp|gif|pdf|tiff?)$/i, preview: /^preview_/i,
    folder: (day, t) => `${day.slice(2).replace(/-/g, "")}-${t.brand}-${slug(t.title)}` },
};
const EXPORT_ROOMS = new Set(Object.keys(EXPORTS));
function exportOutput(room, root, t, dir, prev) {
  const spec = EXPORTS[room];
  const day = new Date(t.created_at || Date.now()).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const out = path.join(root, spec.folder(day, t));
  fs.mkdirSync(out, { recursive: true });
  for (const f of (prev && prev.files) || []) { try { fs.unlinkSync(path.join(out, f)); } catch { /* đã xóa */ } }
  const files = [];
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    if (!spec.file.test(name) || name.startsWith("_") || !fs.statSync(p).isFile()) continue;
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
};
// Phòng tạo ke-hoach.json (tach-viec đọc file của phòng gần nhất trước nó trong quy trình).
const PLAN_ROOMS = new Set(["lap-ke-hoach", "xu-huong", "ke-hoach-thang"]);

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
      break;
    }
    if (!file || !fs.existsSync(file)) throw new Error("Phòng lập kế hoạch chưa tạo ke-hoach.json. Yêu cầu phòng làm lại.");
    const { items, notes } = parsePlan(fs.readFileSync(file, "utf8"), { meta, task: t, now: now() });
    const prog = path.join(dir, "tien-do.json");
    const made = fs.existsSync(prog) ? JSON.parse(fs.readFileSync(prog, "utf8")) : {};
    for (let i = 0; i < items.length; i++) {
      if (made[i]) continue;
      // Khóa theo việc kế hoạch + thứ tự: worker dừng sau khi Supabase đã tạo mà chưa kịp ghi tien-do.json → lần sau tìm lại, không tạo trùng.
      const row = store.insertOnce ? (await store.insertOnce(items[i], `tach:${t.id}:${i}`)).row : await store.insert(items[i]);
      made[i] = { id: row.id, title: row.title, room: row.room };
      fs.writeFileSync(prog, JSON.stringify(made));
      await store.event(row.id, "tu-ke-hoach", row.room, `Tạo từ kế hoạch #${t.id}`);
    }
    const ids = Object.values(made);
    const text = [`# Đã tạo ${ids.length} việc từ kế hoạch`, "", ...ids.map((x) => `- #${x.id} ${x.title} → ${meta.rooms[x.room] ? meta.rooms[x.room].name : x.room}`),
      ...(notes.length ? ["", "## Điều chỉnh", ...notes.map((n) => `- ${n}`)] : [])].join("\n");
    return { text, summary: `Tạo ${ids.length} việc từ kế hoạch${notes.length ? `, ${notes.length} điều chỉnh` : ""}`, extra: { created: ids.map((x) => x.id) } };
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

function createEngine({ store, tg: tgRaw, runner, cfg, meta, log = console.log, now = () => Date.now(), driveExists, launchDrive }) {
  // Tin Tony gửi đi theo kênh Sếp đang nhắn: Telegram, hoặc khung chat Tony trong app (bảng tony_chat).
  const channel = new AsyncLocalStorage();
  const tg = new Proxy(tgRaw, { get(o, k) { if (k === "send") { const c = channel.getStore(); if (c) return c.send; } const v = o[k]; return typeof v === "function" ? v.bind(o) : v; } });
  const { rooms, brands, urgency } = meta;
  const running = new Map(); // id -> { room, job }
  let lastLoginWarn = 0;
  let pausedUntil = 0; // hết hạn mức Claude: cả văn phòng nghỉ tới lúc reset
  const ledger = Tony.ledger(cfg.outputRoot); // sổ hạn mức của Tony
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
      ...(t ? { brand: t.brand } : {}), ...extra, ...(opened ? { da_mo: opened } : {}) }); }
    catch (e) { log(`[tony] không ghi được sổ hạn mức: ${e.message}`); }
  };

  const workerRooms = () => Object.keys(rooms).filter((k) => rooms[k].enabled && !rooms[k].human && (ROOM_TASK[k] || INTERNAL[k]));
  const isChrome = (r) => !!(ROOM_TASK[r] && ROOM_TASK[r].chrome);
  const iso = (ms) => new Date(ms).toISOString();
  const vnDate = (ms, o) => new Date(ms).toLocaleString("vi-VN", { timeZone: cfg.timezone || "Asia/Ho_Chi_Minh", ...o });
  const roomName = (k) => (rooms[k] ? rooms[k].name : k);
  const saveLabel = (r) => { const k = SAVE_DOC[r] ? SAVE_DOC[r].loai : "ghi-chu"; return ((meta.docTypes || []).find((x) => x.ma === k) || {}).ten || k; };
  const label = (t) => `#${t.id} <b>${esc(t.title)}</b> · ${esc(t.brand)} · ${esc(urgency[t.urgency] || "")}`;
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
  const openDrive = launchDrive || (() => {
    const bat = cfg.driveLauncher;
    if (!bat || !fs.existsSync(bat)) return false;
    require("child_process").spawn("cmd.exe", ["/c", "start", "", bat], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return true;
  });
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

  async function tick() {
    if (now() < pausedUntil) return false;
    if (running.size >= cfg.maxParallel) return false;
    const busy = new Set([...running.values()].map((r) => r.room));
    // Chỉ một phòng dùng Chrome chạy một lúc (cùng một trình duyệt của Sếp).
    const chromeBusy = [...busy].some(isChrome);
    const free = await driveGate(workerRooms().filter((r) => !busy.has(r) && !(chromeBusy && isChrome(r))));
    const t = await store.nextTask(free);
    if (!t) return false;
    const claimed = await store.claim(t.id);
    if (!claimed) return false;
    const job = work(claimed).catch((e) => log(`Việc #${t.id} lỗi ngoài dự kiến: ${e.stack || e}`)).finally(() => running.delete(t.id));
    running.set(t.id, { room: claimed.room, job });
    return true;
  }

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
    try { fs.unlinkSync(ask); } catch { /* chưa có */ }
    if (fs.existsSync(res)) fs.renameSync(res, path.join(dir, "ket-qua.lan-truoc.md")); // bản cũ vẫn nằm trong prompt
    const started = now();
    log(`→ ${roomName(room)} nhận việc #${t.id} "${t.title}"`);
    await store.event(t.id, "bat-dau", room, `${roomName(room)} nhận việc`);
    if (INTERNAL[room]) return internal(t, room, dir);
    // Lên lịch: Page / giờ đổi SAU khi Sếp duyệt phiếu → không đăng theo phiếu cũ, quay lại lập phiếu để Sếp duyệt lại.
    if (room === "dang-bai-lich") {
      const ph = (t.outputs || {})["dang-bai"], from = t.pipeline.indexOf("dang-bai");
      if (ph && "lich" in ph && from >= 0 && JSON.stringify(ph.lich || null) !== JSON.stringify(t.lich_dang || null)) {
        const note = "Lịch đăng (Page / giờ) đã đổi sau khi Sếp duyệt phiếu. Lập lại phiếu theo lịch mới để Sếp duyệt lại trước khi lên lịch.";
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
      try { library = await syncLibrary({ store, root: cfg.libraryRoot, brand: t.brand, meta, log }); }
      catch (e) { log(`  [thư viện] lỗi đồng bộ: ${e.message}`); }
    }
    const agentDocs = soTayFor(t, room);
    // Toàn văn kết quả các phòng trước nằm sẵn ở _dau-vao/ (lời dặn chỉ đưa nguyên văn phần phòng này cần, còn lại tóm tắt + đường dẫn).
    try {
      const inDir = path.join(dir, "_dau-vao");
      for (const [r, o] of Object.entries(t.outputs || {})) {
        if (r === room || r[0] === "_" || !o || !o.text) continue;
        fs.mkdirSync(inDir, { recursive: true });
        fs.writeFileSync(path.join(inDir, `${r}.md`), o.text, "utf8");
      }
    } catch (e) { log(`  không ghi được _dau-vao: ${e.message}`); }
    const prompt = buildPrompt({ task: t, room, roomName: roomName(room), dir: dir.split(path.sep).join("/"), rooms, brands, urgency, library, meta: { ...meta, planFolder: cfg.planDriveFolderId || "", briefFolders: cfg.briefFolders || {}, driveRoot: cfg.driveRoot }, agentDocs }) + progress;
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
    let changed = false;
    const watch = setInterval(async () => {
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
    try { if (!r) r = await runner({ prompt, cwd: dir, timeoutMin: def.timeoutMin, model: (cfg.roomModels || {})[room] || cfg.model, extraDirs, chrome: !!def.chrome, tools: roomTools, signal: ctl.signal }); }
    finally { clearInterval(watch); }
    record(r, t.id, room, t, {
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
      } else log(`■ Dừng việc #${t.id}: Sếp đã hủy`);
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
      for (const name of fs.readdirSync(dir)) {
        const p = path.join(dir, name);
        if (!KEEP.test(name) || /^(ket-qua|can-sep|tien-do|du-lieu-van-phong)|^_/.test(name) || !fs.statSync(p).isFile()) continue;
        const f = { name, local: p };
        if (IMG.test(name) && fs.statSync(p).size < 8 * 1024 * 1024) {
          try { f.storage = await store.upload(`${t.id}/${room}/${name}`, fs.readFileSync(p), MIME[name.split(".").pop().toLowerCase()]); }
          catch (e) { log(`  không tải được ảnh ${name}: ${e.message}`); }
        }
        files.push(f);
      }
      let exported = null;
      const exRoot = EXPORTS[room] && cfg[EXPORTS[room].rootKey];
      if (exRoot) {
        try { exported = exportOutput(room, exRoot, t, dir, t.outputs && t.outputs[room] && t.outputs[room].export); log(`  thành phẩm → ${exported.dir}`); }
        catch (e) { log(`  không chép được thành phẩm vào ${exRoot}: ${e.message}`); }
      }
      let posts = null, phieu = null;
      if (room === "dang-bai") phieu = readJ(path.join(dir, "phieu.json"), null);
      if (room === "dang-bai-lich") { const p = readJ(path.join(dir, "dang-bai.json"), null); posts = Array.isArray(p) ? p : p && Array.isArray(p.bai) ? p.bai : null; }
      const outputs = { ...(t.outputs || {}), [room]: { text, summary: r.summary, files, ...(posts ? { posts } : {}), ...(phieu ? { phieu } : {}), ...(r.code ? { lap_bang: "code" } : {}), ...(room === "dang-bai" ? { lich: t.lich_dang || null } : {}), at: new Date(now()).toISOString(), secs: r.secs, costUsd: r.costUsd, ...(r.tokens ? { tokens: r.tokens } : {}), ...(exported ? { export: exported } : {}) } };
      const done = await store.patch(t.id, { step: t.step + 1, status: "cho", outputs, boss_note: null, attempts: 0, last_error: null }, { status: "dang-lam" });
      if (!done) return log(`  việc #${t.id} đã bị Sếp đổi trong lúc làm, bỏ kết quả`);
      log(`✓ ${roomName(room)} xong việc #${t.id} (${r.secs}s) → ${roomName(done.room)}`);
      await store.event(t.id, "xong", room, r.summary);
      if (r.denied && r.denied.length) await deniedAlert(done, room, r.denied).catch(() => {});
      if (done.status === "xong" && room === "danh-gia") { await evalAlert(done, dir).catch((e) => log(`[tony] đánh giá: ${e.message}`)); return; }
      if (done.status === "xong") {
        const body = room === "bao-cao" ? `\n\n${esc(text.slice(0, 3300))}${text.length > 3300 ? "\n…(xem đủ trên app)" : ""}` : "";
        await tg.send(`Hoàn thành ${label(done)}\n${esc(r.summary)}${body}`, appBtn()).catch(() => {});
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
    const keys = optional ? Object.keys(st).filter((k) => k !== "WEB") : [t.brand, ...(web ? ["WEB"] : [])];
    const cacheDir = path.join(cfg.outputRoot, ".so-tay");
    return [...new Set(keys)].filter((k) => st[k] && fs.existsSync(path.join(root, st[k]))).map((k) => {
      const file = path.join(root, st[k]);
      if (optional) return { key: k, file, source: file, mode: "goi-y", sections: [], bytes: 0, optional: true };
      try { return excerpt({ key: k, file, room, cacheDir }); }
      catch (e) { log(`  [sổ tay] không trích được ${k}: ${e.message}`); return { key: k, file, source: file, mode: "full", sections: [], bytes: 0 }; }
    });
  }

  // ---- Phòng nội bộ: worker tự làm, không gọi Claude ----
  async function internal(t, room, dir) {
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
      viec_dinh_ky: dinhKy.map((r) => ({ ten: r.title, brand: r.brand, quy_trinh: flowCode(r.pipeline) || (r.pipeline || []).join(">"), lich: LapLich.describe(r.lap), lan_toi: r.lan_toi })),
      ghi_chu: "Đã lọc đúng brand + kỳ cho việc này. Cần toàn văn kết quả một việc thì mở thu_muc/<phòng>/ket-qua.md.",
    };
    const body = JSON.stringify(data, null, 1);
    fs.writeFileSync(path.join(dir, "du-lieu-van-phong.json"), body, "utf8");
    return { records: viec.length, bytes: Buffer.byteLength(body), brands: sc.list || ["tất cả"], ky: `${data.ky.tu}→${data.ky.den}` };
  }

  // ---- Việc định kỳ: tới giờ thì tự giao một việc mới ----
  async function recurring() {
    if (!store.listRecurring) return;
    for (const r of await store.listRecurring()) {
      const next = LapLich.nextRun(r.lap, now());
      if (!r.lan_toi) {
        await store.patchRecurring(r.id, next ? { lan_toi: iso(next) } : { bat: false }, null);
        if (!next) log(`Việc định kỳ "${r.title}": lịch sai, đã tắt`);
        continue;
      }
      if (Date.parse(r.lan_toi) > now()) continue;
      const claimed = await store.patchRecurring(r.id, { lan_toi: next ? iso(next) : null, lan_cuoi: iso(now()) }, r.lan_toi);
      if (!claimed) continue; // nơi khác vừa giao
      const off = (r.pipeline || []).find((k) => !rooms[k] || !rooms[k].enabled);
      if (off) { log(`Việc định kỳ "${r.title}": phòng ${off} chưa mở, bỏ lượt này`); continue; }
      const dv = new Date(Date.parse(r.lan_toi) + 7 * 3600e3);
      const day = `${String(dv.getUTCDate()).padStart(2, "0")}/${String(dv.getUTCMonth() + 1).padStart(2, "0")}`;
      const trang = r.lich_dang && Array.isArray(r.lich_dang.trang) ? r.lich_dang.trang : [];
      const t = await store.insert({
        title: `${r.title} · ${day}`.slice(0, 200), brand: r.brand, urgency: r.urgency || 3, pipeline: r.pipeline,
        brief: `${r.brief || ""}\n\n— Việc định kỳ (${LapLich.describe(r.lap)}), tự giao lúc ${vnDate(now(), { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" })}.`.trim(),
        lich_dang: trang.length ? { trang, gio: null } : null,
      });
      await store.patchRecurring(r.id, { viec_cuoi: t.id }, claimed.lan_toi);
      await store.event(t.id, "dinh-ky", t.room, `Tự giao từ việc định kỳ "${r.title}"`);
      log(`🔁 Tự giao việc định kỳ #${t.id} "${t.title}"`);
    }
  }

  // ---- Nhà Sếp: nhắc duyệt / trả lời ----
  function kindOf(t) {
    if (t.ask) return "hoi";
    const prev = t.pipeline[t.step - 1];
    return t.room === "nha-sep" && prev && t.outputs && t.outputs[prev] ? "duyet" : "nhap";
  }

  async function notifyBoss(t, silent) {
    const k = kindOf(t), opts = silent ? { disable_notification: true } : {};
    if (k === "duyet") {
      const prev = t.pipeline[t.step - 1], o = t.outputs[prev];
      const imgs = (o.files || []).filter((f) => IMG.test(f.name) && f.local).map((f) => f.local);
      if (imgs.length) await tg.sendPhotos(imgs, opts).catch((e) => log(`[telegram] ảnh: ${e.message}`));
      const vids = (o.files || []).filter((f) => VID.test(f.name) && f.local);
      const preview = vids.find((f) => /_preview\./i.test(f.name)) || vids[0];
      if (preview && tg.sendVideo) {
        const sent = await tg.sendVideo(preview.local, `#${t.id} ${t.title} — bản xem trước`, opts).catch(() => false);
        if (!sent) log(`[telegram] video ${preview.name} lớn quá 50 MB, xem trên PC`);
      }
      const body = (o.text || "").slice(0, 2800);
      const nx = t.pipeline[t.step + 1];
      const warn = nx === "dang-bai-lich" ? "\n⚠️ Đây là PHIẾU ĐĂNG: bấm Duyệt nghĩa là cho phòng Đăng bài tự đăng / hẹn giờ đúng như phiếu."
        : nx === "tach-viec" ? "\n⚠️ Đây là KẾ HOẠCH: bấm Duyệt nghĩa là văn phòng tự tạo các việc trong kế hoạch và giao cho các phòng."
        : nx === "luu-thu-vien" ? `\nDuyệt xong, bản này được lưu vào Thư viện (loại ${saveLabel(prev)}) để các phòng tham khảo.`
        : prev === "edit-video" ? "\n🎬 Duyệt = duyệt cả video và caption bên dưới (phòng Đăng bài dùng nguyên văn caption này)." : "";
      await tg.send(`Cần duyệt ${label(t)}\nPhòng ${esc(roomName(prev))} đã làm xong:${warn}\n\n${esc(body)}${o.text && o.text.length > 2800 ? "\n…" : ""}`,
        [[{ text: nx === "dang-bai-lich" ? "Duyệt & cho đăng" : nx === "tach-viec" ? "Duyệt & tạo việc" : "Duyệt", callback_data: `ok:${t.id}` }, { text: "Yêu cầu sửa", callback_data: `sua:${t.id}` }], ...appBtn()], opts);
    } else if (k === "hoi") {
      await tg.send(`Cần anh trả lời ${label(t)}\nPhòng ${esc(roomName(t.room))} hỏi:\n\n${esc(t.ask)}`,
        [[{ text: "Trả lời", callback_data: `tl:${t.id}` }], ...appBtn()], opts);
    } else {
      const footage = t.pipeline[t.step + 1] === "edit-video" && t.pipeline.includes("kich-ban");
      await tg.send(footage
        ? `🎬 Chờ footage ${label(t)}\nKịch bản đã duyệt. Quay xong anh bấm "Gửi dữ liệu", dán link thư mục footage trên Drive để phòng Edit dựng.`
        : `Cần anh gửi dữ liệu ${label(t)}\n\n${esc(t.brief || "")}`.trim(),
        [[{ text: "Gửi dữ liệu", callback_data: `tl:${t.id}` }], ...appBtn()], opts);
    }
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
        const outputs = { ...t.outputs, [room]: { ...o, export: { ...ex, files: keep, cleaned: true } } };
        await store.patch(t.id, { outputs });
        log(`  đã duyệt #${t.id}: xóa bản preview trong ${ex.dir}`);
      }
    }
  }

  async function remind() {
    try { await cleanPreviews(); } catch (e) { log(`[dọn preview] ${e.message}`); }
    if (!tg.enabled) return;
    const list = await store.list({ status: "eq.cho-sep" });
    const again = []; // nhắc lại: Thư ký gom thành một tin thay vì gửi lại từng việc (trừ việc Gấp)
    for (const t of list) {
      const every = (cfg.remindMinutes[String(t.urgency)] || 360) * 60000;
      const first = !t.last_reminded_at;
      if (!first && (now() - Date.parse(t.last_reminded_at) < every || quiet())) continue;
      if (!first && t.urgency !== 1) { again.push(t); continue; }
      await notifyBoss(t, quiet());
      await store.patch(t.id, { last_reminded_at: iso(now()) }, { status: "cho-sep" });
    }
    if (again.length) {
      const ranked = ThuKy.rank(again, now());
      const lines = ranked.slice(0, 8).map((x, i) => `${i + 1}. #${x.t.id} ${esc(x.t.title)} · ${esc(x.t.brand)} — ${{ duyet: "chờ duyệt", hoi: "chờ trả lời", nhap: "chờ dữ liệu" }[kindOf(x.t)]}${x.reasons.length ? ` <i>(${esc(x.reasons.join(", "))})</i>` : ""}`);
      const btn = ranked.slice(0, 6).map((x) => ({ text: `Xem #${x.t.id}`, callback_data: `xem:${x.t.id}` }));
      const rows = []; for (let i = 0; i < btn.length; i += 3) rows.push(btn.slice(i, i + 3));
      await tg.send(`🗂 <b>Tony nhắc</b>: ${again.length} việc vẫn chờ anh, xếp theo mức cần làm trước:\n${lines.join("\n")}${again.length > 8 ? `\n… và ${again.length - 8} việc nữa` : ""}`, [...rows, ...appBtn()]);
      for (const t of again) await store.patch(t.id, { last_reminded_at: iso(now()) }, { status: "cho-sep" });
    }
  }

  // ---- Thư ký: bản tin sáng / chiều, đốc thúc việc sắp tới hạn, nhắc nhịp làm việc ----
  const tk = () => ({ gio: ["08:00", "17:30"], brands: ["HFA", "HFP", "TLG"], trendBrand: "HFP", danhGia: "10:00", danhGiaThu: 6, danhGiaTuDong: true, model: "sonnet", ...(cfg.thuKy || {}) });
  const tkMeta = () => ({ rooms, thuKy: { brands: tk().brands, trendBrand: tk().trendBrand, pipelines: meta.pipelines } });
  const tkFile = () => path.join(cfg.outputRoot, ".thu-ky.json");
  async function officeTasks() {
    const live = await store.list({ status: "in.(cho,dang-lam,cho-sep,loi)" });
    const recent = await store.list({ status: "in.(xong,huy)", updated_at: `gt.${iso(now() - 15 * 864e5)}` });
    return [...live, ...recent];
  }
  async function digestNow(slot = "") {
    const d = ThuKy.digest({ tasks: await officeTasks(), now: now(), meta: tkMeta(), slot });
    const rep = Tony.usageReport(ledger.read(now() - 7 * 864e5), now(), roomName, cfg);
    const tok = `\n\n💠 Hạn mức hôm nay: ${rep.today.runs} lượt · ${rep.today.tokRuns ? `${Tony.fmtK(rep.today.tok)} token` : "token không đo được"}${rep.limits ? ` · tuần này chạm giới hạn ${rep.limits} lần` : ""}${rep.tips.length ? " · /token xem đề xuất" : ""}`;
    await tg.send(d.text + tok, [...d.buttons, ...appBtn()]);
    return d;
  }
  async function usageNow() {
    const rep = Tony.usageReport(ledger.read(now() - 7 * 864e5), now(), roomName, cfg);
    await tg.send(Tony.usageText(rep, roomName), appBtn());
    return rep;
  }
  async function listWaiting() {
    const waiting = await store.list({ status: "eq.cho-sep" });
    const ranked = ThuKy.rank(waiting, now());
    const lines = ranked.map((x) => `• ${label(x.t)} — ${{ duyet: "chờ duyệt", hoi: "chờ trả lời", nhap: "chờ dữ liệu" }[kindOf(x.t)]}${x.reasons.length ? ` <i>(${esc(x.reasons.join(", "))})</i>` : ""}`);
    const btn = ranked.slice(0, 9).map((x) => ({ text: `Xem #${x.t.id}`, callback_data: `xem:${x.t.id}` }));
    const rows = []; for (let i = 0; i < btn.length; i += 3) rows.push(btn.slice(i, i + 3));
    return tg.send(`Chờ anh: ${waiting.length}\n${lines.join("\n")}`, [...rows, ...appBtn()]);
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
    const row = {
      title: manual ? title : `${title} (tự động)`, brand: brand || tk().trendBrand, urgency: 3, pipeline: ["danh-gia"],
      brief: manual ? "tất cả — quét toàn bộ: mọi brand có bài đăng 14 ngày qua, đánh giá lại cả bài đã đánh giá. Báo WIN / FLOP và đề xuất dừng / tiếp tục test / đẩy thêm."
        : "tự động — chỉ đánh giá các bài trong bai-can-danh-gia.json (vừa đủ 48 giờ, chưa đánh giá). Báo WIN / FLOP và đề xuất dừng / tiếp tục test / đẩy thêm.",
      outputs: posts ? { _bai: posts } : {},
    };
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
    const flow = (meta.pipelines.find((f) => f.ma === (video ? "quay-dung-dang" : "bai-viet-anh-dang")) || {}).buoc;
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
    const r = await runner({ prompt, cwd: dir, timeoutMin: 4, model: tk().model || cfg.model, extraDirs: [], chrome: false, tools: G_READ });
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
    if (/^(bản tin|tình hình|tình hình (chung|hôm nay))$/.test(q)) { await digestNow(); return true; }
    const m = /^(?:việc\s*)?#?(\d{1,6})(?:\s+(?:sao rồi|tới đâu( rồi)?|đến đâu( rồi)?|thế nào( rồi)?|ra sao|đang ở đâu|tình hình|xong chưa))?$/.exec(q);
    if (!m) return false;
    const t = await store.get(+m[1]).catch(() => null);
    if (!t) { await tg.send(`🤖 Không thấy việc #${m[1]}.`); return true; }
    const k = t.status === "cho-sep" ? { duyet: "chờ anh duyệt", hoi: "phòng đang hỏi anh", nhap: "chờ anh gửi dữ liệu" }[kindOf(t)] : ST[t.status] || t.status;
    const L = [`🤖 ${label(t)}`, `- Đang: ${esc(k)} · ${esc(roomName(t.room))}`, `- Quy trình: ${esc(flowName(t.pipeline || []))} (bước ${Math.min(t.step + 1, t.pipeline.length)}/${t.pipeline.length})`];
    if (t.ask) L.push(`- Phòng hỏi: ${esc(String(t.ask).slice(0, 300))}`);
    if (t.last_error) L.push(`- Lỗi: ${esc(String(t.last_error).slice(0, 200))}`, `💡 ${esc(Tony.explainError(t.last_error))}`);
    const btn = t.status === "loi" ? [[{ text: `Giao lại #${t.id}`, callback_data: `lai:${t.id}` }]] : t.status === "cho-sep" ? [[{ text: "Xem để duyệt / trả lời", callback_data: `xem:${t.id}` }]] : [];
    await tg.send(L.join("\n"), [...btn, ...appBtn()]);
    return true;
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
    let out;
    try { out = Tony.parseJson(await tonyLLM(Tony.orderPrompt({ text, now: now(), meta: { ...meta, brands, pages }, open: rel, flows: planFlows(meta, true), history, samples, errors, focus, stats }))); }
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
      const k = kindOf(t), loai = k === "duyet" ? "sua" : "tra_loi";
      acts.push({ id: t.id, title: t.title, room: roomName(k === "duyet" ? t.pipeline[t.step - 1] : t.room), loai, noi_dung: String(a.noi_dung) });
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
    const L = [`🤖 ${esc(out.tra_loi || "Anh xác nhận nhé:")}`];
    if (items.length) L.push("", `<b>Giao ${items.length} việc</b>`, ...items.map((it, i) => {
      const where = it.lich_dang ? [(it.lich_dang.trang || []).join(", "), it.lich_dang.gio ? ThuKy.when(Date.parse(it.lich_dang.gio), now()) : ""].filter(Boolean).join(" · ") : "";
      return `${i + 1}. ${esc(it.title)}\n    ${[it.brand, flowName(it.pipeline), where, urgency[it.urgency]].filter(Boolean).map(esc).join(" · ")}`;
    }));
    if (acts.length) L.push("", "<b>Gửi phòng</b>", ...acts.map((a) => `- #${a.id} ${esc(a.title)} → ${esc(a.room)} (${a.loai === "sua" ? "sửa" : "trả lời"})\n${esc(a.noi_dung)}`));
    if (retry.length) L.push("", "<b>Giao lại</b>", ...retry.map((id) => { const t = live.find((x) => x.id === id); return `- #${id} ${esc(t.title)} → ${esc(roomName(t.room))}`; }));
    if (notes.length) L.push("", `<i>${esc(notes.join("; "))}</i>`);
    return tg.send(L.join("\n"), [[{ text: items.length ? "✅ Giao việc" : retry.length && !acts.length ? "✅ Giao lại" : "✅ Gửi", callback_data: `tg:${key}` }, { text: "Bỏ", callback_data: `tb:${key}` }]]);
  }
  const flowName = (buoc) => { const f = meta.pipelines.find((x) => JSON.stringify(x.buoc) === JSON.stringify(buoc)); return f ? f.ten : buoc.map(roomName).join(" › "); };
  async function confirmOrder(key) {
    const f = orderFile(key);
    if (!fs.existsSync(f)) return tg.send("Đề xuất này đã xử lý hoặc hết hạn.");
    const o = JSON.parse(fs.readFileSync(f, "utf8"));
    fs.unlinkSync(f); // xóa trước để bấm hai lần không giao trùng
    const made = [], sent = [];
    for (const it of o.items) {
      const row = await store.insert(it);
      await store.event(row.id, "tony", row.room, "Sếp order qua Tony");
      made.push(`#${row.id} ${esc(row.title)} → ${esc(roomName(row.room))}`);
    }
    for (const a of o.acts) {
      const msg = `${a.noi_dung}\n\n(Nguyên văn Sếp: ${o.text})`;
      try { if (a.loai === "sua") await boss.revise(a.id, msg); else await boss.answer(a.id, msg); sent.push(`#${a.id} → ${esc(a.room)}`); }
      catch (e) { sent.push(`#${a.id}: ${esc(e.message)}`); }
    }
    for (const id of o.retry || []) {
      const u = await store.patch(id, { status: "cho", attempts: 0, last_error: null }, { status: "loi" });
      if (u) { await store.event(id, "giao-lai", u.room, "Sếp giao lại (qua Tony)"); sent.push(`#${id} giao lại → ${esc(roomName(u.room))}`); }
      else sent.push(`#${id} không còn lỗi`);
    }
    return tg.send(`✅ Xong.${made.length ? `\nĐã giao:\n${made.map((x) => `- ${x}`).join("\n")}` : ""}${sent.length ? `\nĐã gửi phòng:\n${sent.map((x) => `- ${x}`).join("\n")}` : ""}`, appBtn());
  }
  // Yêu cầu sửa qua Telegram: Tony viết lại cho rõ rồi mới chuyển phòng (kèm nguyên văn Sếp).
  // Nút "Yêu cầu sửa" của một việc xác định: chuyển NGUYÊN VĂN cho phòng phụ trách, không gọi Claude diễn giải lại
  // (giữ đúng số liệu, link, dấu tiếng Việt, các yêu cầu kiểu "giữ nguyên mặt và body"; bớt một lượt Claude mỗi lần sửa).
  async function tonyRevise(id, note) {
    remember("Sếp", note);
    const t = await mustWait(id);
    const prev = t.pipeline[t.step - 1];
    await boss.revise(id, note);
    return tg.send(`🤖 Đã chuyển nguyên văn yêu cầu sửa #${id} cho phòng ${esc(roomName(prev))}.`);
  }
  // Không cho hai lượt kiểm tra của Tony chạy chồng nhau trong cùng worker (lượt trước chậm hơn 5 phút): chặn tạo trùng trước cả khi có chỉ mục unique.
  let secBusy = null;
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
  const boss = {
    async approve(id) {
      const t = await mustWait(id);
      if (t.ask) throw new Error(`Việc #${id} đang chờ anh trả lời câu hỏi, không phải duyệt`);
      const u = await store.patch(id, { step: t.step + 1, status: "cho", boss_note: null }, { status: "cho-sep", step: t.step });
      if (u) await store.event(id, "sep-duyet", t.room, "Sếp duyệt");
      return u;
    },
    async revise(id, note) {
      const t = await mustWait(id);
      const prev = t.pipeline[t.step - 1];
      if (t.ask || t.room !== "nha-sep" || !prev || prev === "nha-sep") throw new Error(`Việc #${id} không có bản nào để sửa`);
      const u = await store.patch(id, { step: t.step - 1, status: "cho", boss_note: note }, { status: "cho-sep", step: t.step });
      if (u) await store.event(id, "sep-sua", t.room, note);
      return u;
    },
    async answer(id, text) {
      const t = await mustWait(id);
      const fields = t.ask ? { status: "cho", ask: null, boss_note: text } : { step: t.step + 1, status: "cho", boss_note: text };
      const u = await store.patch(id, fields, { status: "cho-sep", step: t.step });
      if (u) await store.event(id, "sep-tra-loi", t.room, text);
      return u;
    },
  };

  async function onTelegram(ev) {
    if (ev.kind === "callback") {
      const [act, idS] = ev.data.split(":"); const id = +idS;
      if (act === "ok") { await boss.approve(id); return tg.send(`Đã duyệt việc #${id}. Chuyển khâu tiếp theo.`); }
      if (act === "sua") return tg.send(`Ghi chú sửa cho việc #${id}`, null, { reply_markup: { force_reply: true, input_field_placeholder: "Cần sửa gì?" } });
      if (act === "tl") return tg.send(`Trả lời cho việc #${id}`, null, { reply_markup: { force_reply: true, input_field_placeholder: "Câu trả lời / link source…" } });
      if (act === "xem") {
        const t = await store.get(id);
        if (!t || t.status !== "cho-sep") return tg.send(`Việc #${id} không còn chờ anh${t ? ` (đang: ${t.status})` : ""}.`);
        await notifyBoss(t); return store.patch(id, { last_reminded_at: iso(now()) }, { status: "cho-sep" });
      }
      if (act === "lai") {
        const t = await store.get(id);
        const u = t && t.status === "loi" ? await store.patch(id, { status: "cho", attempts: 0, last_error: null }, { status: "loi" }) : null;
        if (u) await store.event(id, "giao-lai", u.room, "Sếp giao lại (qua Tony)");
        return tg.send(u ? `Đã giao lại việc #${id} cho ${esc(roomName(u.room))}.` : `Việc #${id} không còn ở trạng thái lỗi.`);
      }
      if (act === "tg") return confirmOrder(ev.data.split(":")[1]);
      if (act === "tb") { try { fs.unlinkSync(orderFile(ev.data.split(":")[1])); } catch { /* đã xử lý */ } return tg.send("Đã bỏ đề xuất của Tony."); }
      if (act === "bt") { const [, tid, i] = ev.data.split(":"); const row = await variant(+tid, +i); return tg.send(`Đã giao làm biến thể: #${row.id} ${esc(row.title)} (mức Cao).`, appBtn()); }
      if (act === "tao") {
        const [, flow, brand] = ev.data.split(":");
        const t = await createFromCadence(flow, brand);
        return tg.send(t ? `Đã tạo việc #${t.id} ${esc(t.title)} (mức Cao).` : "Việc này đã có rồi, không tạo thêm.", appBtn());
      }
      return;
    }
    const m = /(Ghi chú sửa|Trả lời) cho việc #(\d+)/.exec(ev.replyTo || "");
    if (m) {
      const id = +m[2];
      if (m[1] === "Ghi chú sửa") { await mustWait(id); bg(tonyRevise(id, ev.text)); return; }
      await boss.answer(id, ev.text); return tg.send(`Đã nhận trả lời việc #${id}, phòng làm tiếp.`);
    }
    if (/^\/(tony|thuky|tk)\b/.test(ev.text)) { await digestNow(); return; }
    if (/^\/token/.test(ev.text)) { await usageNow(); return; }
    if (/^\/danhgia/.test(ev.text)) { const t = await createEvaluation(null, { manual: true }); return tg.send(t ? `Đã giao đánh giá nội dung (việc #${t.id}), xong Tony báo win / flop.` : "Hôm nay đã có việc đánh giá nội dung."); }
    if (/^\/ds/.test(ev.text)) return listWaiting();
    if (/^\/(start|help|giup)/.test(ev.text)) return tg.send("🤖 Em là Tony, thư ký của anh. Anh cứ nhắn tự nhiên: giao việc, sửa bài, hỏi tình hình, token, nội dung nào win / flop. Lệnh nhanh: /tony bản tin, /ds việc chờ anh, /token hạn mức, /danhgia đánh giá nội dung.");
    bg(viaTelegram(ev.text, () => tonyChat(ev.text)));
  }

  // ---- Khung chat Tony trong app: Sếp nhắn (hoặc bấm nút) → Tony trả lời vào bảng tony_chat ----
  const BTN = /^(tg|tb|lai|bt|tao):/;
  const toApp = (kenh) => async (text, buttons) => {
    const nut = (buttons || []).flat().filter((b) => b && b.callback_data && BTN.test(b.callback_data)).map((b) => ({ text: b.text, lenh: b.callback_data }));
    if (store.chatInsert) await store.chatInsert({ ai: "tony", noi_dung: String(text || ""), nut: nut.length ? nut : null, kenh, xu_ly: true }).catch((e) => log(`[tony] không ghi được tin chat: ${e.message}`));
  };
  async function appChat() {
    if (!store.chatPending) return;
    for (const row of await store.chatPending()) {
      if (!(await store.chatClaim(row.id))) continue;
      const send = toApp("app");
      const job = channel.run({ send }, async () => {
        try {
          if (row.lenh && BTN.test(row.lenh)) return await onTelegram({ kind: "callback", data: row.lenh });
          const text = String(row.noi_dung || "").trim(); if (!text) return;
          if (/^\/(tony|thuky|tk)\b/.test(text)) return await digestNow();
          if (/^\/token/.test(text)) return await usageNow();
          if (/^\/ds/.test(text)) return await listWaiting();
          await tonyChat(text);
        } catch (e) { await send(`🤖 ${esc(e.message || "Có lỗi, anh nhắn lại giúp em.")}`); }
      });
      bg(job);
    }
  }
  // Tin Telegram Sếp nhắn Tony: vẫn trả lời qua Telegram, đồng thời ghi vào khung chat app để xem lại.
  function viaTelegram(text, fn) {
    if (store.chatInsert) store.chatInsert({ ai: "sep", noi_dung: text, kenh: "telegram", xu_ly: true }).catch(() => {});
    const mirror = toApp("telegram");
    return channel.run({ send: async (t, b, o) => { await mirror(t, b); return tgRaw.send(t, b, o); } }, fn);
  }

  async function idle() { await Promise.all([...running.values()].map((r) => r.job)); await Promise.all([...jobs]); }

  return { appChat, tick, work, remind, recoverStale, onTelegram, boss, idle, notifyBoss, running, kindOf, cleanPreviews, recurring, secretary, digestNow, createFromCadence, usageNow, createEvaluation, tonyChat, ledger, pausedUntil: () => pausedUntil };
}

module.exports = { createEngine, taskDir, slug, exportVideo, exportOutput, INTERNAL, SAVE_DOC, PLAN_ROOMS };
