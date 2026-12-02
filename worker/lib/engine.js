"use strict";
// Bộ điều phối: lấy việc khẩn nhất → giao đúng phòng (Claude chạy skill) → chuyển khâu tiếp theo →
// dừng ở Nhà Sếp chờ duyệt / trả lời → nhắc qua Telegram.
const fs = require("fs");
const path = require("path");
const { buildPrompt, ROOM_TASK } = require("./prompts");
const { esc } = require("./telegram");
const { syncLibrary } = require("./library");
const { parsePlan } = require("./plan");
const LapLich = require("../../app/lap-lich.js");
const ThuKy = require("../../app/thu-ky.js");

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
const DATA_ROOMS = new Set(["bao-cao", "lap-ke-hoach", "ke-hoach-thang", "xu-huong", "nghien-cuu-thang", "hoc-kien-thuc"]);
// Phòng nhận thêm sổ tay SEO website (ngoài sổ tay của brand). Phòng Săn xu hướng nhận sổ tay mọi brand.
const WEB_DOC_ROOMS = new Set(["viet-web", "lap-ke-hoach", "ke-hoach-thang", "nghien-cuu-thang", "bao-cao"]);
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
      const row = await store.insert(items[i]);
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

function createEngine({ store, tg, runner, cfg, meta, log = console.log, now = () => Date.now() }) {
  const { rooms, brands, urgency } = meta;
  const running = new Map(); // id -> { room, job }
  let lastLoginWarn = 0;
  let pausedUntil = 0; // hết hạn mức Claude: cả văn phòng nghỉ tới lúc reset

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

  async function tick() {
    if (now() < pausedUntil) return false;
    if (running.size >= cfg.maxParallel) return false;
    const busy = new Set([...running.values()].map((r) => r.room));
    // Chỉ một phòng dùng Chrome chạy một lúc (cùng một trình duyệt của Sếp).
    const chromeBusy = [...busy].some(isChrome);
    const free = workerRooms().filter((r) => !busy.has(r) && !(chromeBusy && isChrome(r)));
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
    try { fs.unlinkSync(ask); } catch { /* chưa có */ }
    if (fs.existsSync(res)) fs.renameSync(res, path.join(dir, "ket-qua.lan-truoc.md")); // bản cũ vẫn nằm trong prompt
    const started = now();
    log(`→ ${roomName(room)} nhận việc #${t.id} "${t.title}"`);
    await store.event(t.id, "bat-dau", room, `${roomName(room)} nhận việc`);
    if (INTERNAL[room]) return internal(t, room, dir);
    if (DATA_ROOMS.has(room)) {
      try { await officeData(dir, t); } catch (e) { log(`  không lấy được dữ liệu văn phòng: ${e.message}`); }
    }

    let library = [];
    if (cfg.libraryRoot && store.listDocs) {
      try { library = await syncLibrary({ store, root: cfg.libraryRoot, brand: t.brand, meta, log }); }
      catch (e) { log(`  [thư viện] lỗi đồng bộ: ${e.message}`); }
    }
    const agentDocs = soTayFor(t, room);
    const prompt = buildPrompt({ task: t, room, roomName: roomName(room), dir: dir.split(path.sep).join("/"), rooms, brands, urgency, library, meta: { ...meta, planFolder: cfg.planDriveFolderId || "" }, agentDocs });
    const def = ROOM_TASK[room];
    // Phòng đọc được: thư mục cả việc (kết quả các phòng trước), Thư viện, sổ tay agent, và thư mục riêng của phòng (vd. kho kết quả, ổ Drive).
    const extraDirs = [path.dirname(dir), ...library.map((l) => l.dir), ...(agentDocs.length ? [cfg.agentDocsRoot] : []), ...(def.dirs || []).filter((d) => fs.existsSync(d))];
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
    let r;
    try { r = await runner({ prompt, cwd: dir, timeoutMin: def.timeoutMin, model: cfg.model, extraDirs, chrome: !!def.chrome, tools: def.tools || [], signal: ctl.signal }); }
    finally { clearInterval(watch); }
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
      const outputs = { ...(t.outputs || {}), [room]: { text, summary: r.summary, files, at: new Date(now()).toISOString(), secs: r.secs, costUsd: r.costUsd, ...(exported ? { export: exported } : {}) } };
      const done = await store.patch(t.id, { step: t.step + 1, status: "cho", outputs, boss_note: null, attempts: 0, last_error: null }, { status: "dang-lam" });
      if (!done) return log(`  việc #${t.id} đã bị Sếp đổi trong lúc làm, bỏ kết quả`);
      log(`✓ ${roomName(room)} xong việc #${t.id} (${r.secs}s) → ${roomName(done.room)}`);
      await store.event(t.id, "xong", room, r.summary);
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
      await tg.send(`Lỗi ${label(t)} ở ${esc(roomName(room))}:\n${esc(error)}\nMở app để giao lại.`, appBtn()).catch(() => {});
    }
  }

  // Sổ tay agent Sếp viết cho brand (và sổ tay SEO website) mà phòng cần đọc. Chỉ đưa file có thật trên máy.
  function soTayFor(t, room) {
    const st = meta.soTay || {}, root = cfg.agentDocsRoot;
    if (!root || !fs.existsSync(root)) return [];
    const keys = room === "xu-huong" ? Object.keys(st)
      : [t.brand, ...(WEB_DOC_ROOMS.has(room) || (t.pipeline || []).includes("viet-web") ? ["WEB"] : [])];
    return [...new Set(keys)].filter((k) => st[k] && fs.existsSync(path.join(root, st[k])))
      .map((k) => ({ key: k, file: path.join(root, st[k]) }));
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
      await tg.send(`Lỗi ${label(t)} ở ${esc(roomName(room))}:\n${esc(error)}\nMở app để xem.`, appBtn()).catch(() => {});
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
  async function officeData(dir, t) {
    const since = iso(now() - 35 * 864e5);
    const list = (await store.list({ updated_at: `gt.${since}` }, "created_at.asc")).filter((x) => x.id !== t.id);
    const clipT = (s, n) => (s && s.length > n ? s.slice(0, n) + "…" : s || "");
    const viec = list.map((x) => ({
      id: x.id, ten: x.title, brand: x.brand, muc_khan: urgency[x.urgency] || x.urgency, trang_thai: x.status, phong_hien_tai: roomName(x.room),
      quy_trinh: (x.pipeline || []).map(roomName).join(" › "), giao_luc: x.created_at, cap_nhat: x.updated_at, han: x.due_at || null,
      lich_dang: x.lich_dang || null, loi: x.last_error || null,
      phong: Object.fromEntries(Object.entries(x.outputs || {}).map(([k, o]) => [roomName(k), {
        xong_luc: o.at, phut: o.secs ? Math.round(o.secs / 60) : null, chi_phi_usd: o.costUsd ?? null, tom_tat: o.summary || null,
        ...(["dang-bai", "dang-bai-lich", "phieu-base-xong", "lap-ke-hoach"].includes(k) ? { ket_qua: clipT(o.text, 2500) } : {}),
        ...(["bao-cao", "xu-huong", "ke-hoach-thang", "nghien-cuu-thang", "hoc-kien-thuc", "cap-nhat-skill"].includes(k) ? { ket_qua: clipT(o.text, 6000) } : {}),
      }])),
    }));
    const dinhKy = store.listRecurring ? await store.listRecurring().catch(() => []) : [];
    const data = {
      tao_luc: vnDate(now()), khoang: "35 ngày gần nhất (theo giờ cập nhật)", viec,
      viec_dinh_ky: dinhKy.map((r) => ({ ten: r.title, brand: r.brand, quy_trinh: (r.pipeline || []).map(roomName).join(" › "), lich: LapLich.describe(r.lap), lan_toi: r.lan_toi })),
    };
    fs.writeFileSync(path.join(dir, "du-lieu-van-phong.json"), JSON.stringify(data, null, 1), "utf8");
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
        : nx === "luu-thu-vien" ? `\nDuyệt xong, bản này được lưu vào Thư viện (loại ${saveLabel(prev)}) để các phòng tham khảo.` : "";
      await tg.send(`Cần duyệt ${label(t)}\nPhòng ${esc(roomName(prev))} đã làm xong:${warn}\n\n${esc(body)}${o.text && o.text.length > 2800 ? "\n…" : ""}`,
        [[{ text: nx === "dang-bai-lich" ? "Duyệt & cho đăng" : nx === "tach-viec" ? "Duyệt & tạo việc" : "Duyệt", callback_data: `ok:${t.id}` }, { text: "Yêu cầu sửa", callback_data: `sua:${t.id}` }], ...appBtn()], opts);
    } else if (k === "hoi") {
      await tg.send(`Cần anh trả lời ${label(t)}\nPhòng ${esc(roomName(t.room))} hỏi:\n\n${esc(t.ask)}`,
        [[{ text: "Trả lời", callback_data: `tl:${t.id}` }], ...appBtn()], opts);
    } else {
      await tg.send(`Cần anh gửi dữ liệu ${label(t)}\n\n${esc(t.brief || "")}`.trim(),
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
      await tg.send(`🗂 <b>Thư ký nhắc</b>: ${again.length} việc vẫn chờ anh, xếp theo mức cần làm trước:\n${lines.join("\n")}${again.length > 8 ? `\n… và ${again.length - 8} việc nữa` : ""}`, [...rows, ...appBtn()]);
      for (const t of again) await store.patch(t.id, { last_reminded_at: iso(now()) }, { status: "cho-sep" });
    }
  }

  // ---- Thư ký: bản tin sáng / chiều, đốc thúc việc sắp tới hạn, nhắc nhịp làm việc ----
  const tk = () => ({ gio: ["08:00", "17:30"], brands: ["HFA", "HFP", "TLG"], trendBrand: "HFP", ...(cfg.thuKy || {}) });
  const tkMeta = () => ({ rooms, thuKy: { brands: tk().brands, trendBrand: tk().trendBrand, pipelines: meta.pipelines } });
  const tkFile = () => path.join(cfg.outputRoot, ".thu-ky.json");
  async function officeTasks() {
    const live = await store.list({ status: "in.(cho,dang-lam,cho-sep,loi)" });
    const recent = await store.list({ status: "in.(xong,huy)", updated_at: `gt.${iso(now() - 15 * 864e5)}` });
    return [...live, ...recent];
  }
  async function digestNow(slot = "") {
    const d = ThuKy.digest({ tasks: await officeTasks(), now: now(), meta: tkMeta(), slot });
    await tg.send(d.text, [...d.buttons, ...appBtn()]);
    return d;
  }
  async function secretary() {
    const n = now(), tasks = await officeTasks();
    // Đốc thúc các phòng: việc còn xếp hàng mà sắp tới hạn (24 giờ) hoặc sắp tới giờ đăng (48 giờ) → lên mức Cao để làm trước.
    for (const t of tasks) {
      if (t.status !== "cho" || t.room === "nha-sep" || t.urgency <= 2) continue;
      const due = Date.parse(t.due_at || ""), post = Date.parse((t.lich_dang && t.lich_dang.gio) || "");
      const why = due - n < 24 * 3600e3 ? "sắp tới hạn" : post - n < 48 * 3600e3 && !(t.outputs && t.outputs["dang-bai-lich"]) ? "sắp tới giờ đăng" : "";
      if (!why) continue;
      if (await store.patch(t.id, { urgency: 2 }, { status: "cho" })) {
        await store.event(t.id, "thu-ky", t.room, `Thư ký đẩy lên mức Cao: ${why}`);
        log(`🗂 Thư ký đẩy việc #${t.id} lên mức Cao (${why})`);
      }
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
    await store.event(t.id, "thu-ky", t.room, "Thư ký tạo theo nhịp làm việc");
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
        if (u) await store.event(id, "giao-lai", u.room, "Sếp giao lại (qua Thư ký)");
        return tg.send(u ? `Đã giao lại việc #${id} cho ${esc(roomName(u.room))}.` : `Việc #${id} không còn ở trạng thái lỗi.`);
      }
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
      if (m[1] === "Ghi chú sửa") { await boss.revise(id, ev.text); return tg.send(`Đã gửi yêu cầu sửa việc #${id}.`); }
      await boss.answer(id, ev.text); return tg.send(`Đã nhận trả lời việc #${id}, phòng làm tiếp.`);
    }
    if (/^\/(thuky|tk)/.test(ev.text)) { await digestNow(); return; }
    if (/^\/(ds|start)/.test(ev.text)) {
      const waiting = await store.list({ status: "eq.cho-sep" });
      const doing = await store.list({ status: "in.(cho,dang-lam)" });
      const lines = waiting.map((t) => `• ${label(t)} — ${kindOf(t) === "duyet" ? "chờ duyệt" : kindOf(t) === "hoi" ? "chờ trả lời" : "chờ dữ liệu"}`);
      return tg.send(`Chờ anh: ${waiting.length} · Đang chạy/xếp hàng: ${doing.length}\n${lines.join("\n")}`, appBtn());
    }
    return tg.send("Bấm nút dưới tin nhắc việc, hoặc trả lời (reply) đúng tin \"Ghi chú sửa / Trả lời cho việc #…\". Gõ /ds để xem việc đang chờ anh, /thuky để Thư ký tổng hợp ngay.");
  }

  async function idle() { await Promise.all([...running.values()].map((r) => r.job)); }

  return { tick, work, remind, recoverStale, onTelegram, boss, idle, notifyBoss, running, kindOf, cleanPreviews, recurring, secretary, digestNow, createFromCadence, pausedUntil: () => pausedUntil };
}

module.exports = { createEngine, taskDir, slug, exportVideo, exportOutput, INTERNAL, SAVE_DOC, PLAN_ROOMS };
