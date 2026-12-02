"use strict";
// Bộ điều phối: lấy việc khẩn nhất → giao đúng phòng (Claude chạy skill) → chuyển khâu tiếp theo →
// dừng ở Nhà Sếp chờ duyệt / trả lời → nhắc qua Telegram.
const fs = require("fs");
const path = require("path");
const { buildPrompt, ROOM_TASK } = require("./prompts");
const { esc } = require("./telegram");
const { syncLibrary } = require("./library");

const IMG = /\.(png|jpe?g|webp|gif)$/i;
const VID = /\.(mp4|mov)$/i;
const KEEP = /\.(png|jpe?g|webp|gif|pdf|mp4|mov|srt|txt|md|html|tiff?)$/i;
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

function createEngine({ store, tg, runner, cfg, meta, log = console.log, now = () => Date.now() }) {
  const { rooms, brands, urgency } = meta;
  const running = new Map(); // id -> { room, job }
  let lastLoginWarn = 0;
  let pausedUntil = 0; // hết hạn mức Claude: cả văn phòng nghỉ tới lúc reset

  const workerRooms = () => Object.keys(rooms).filter((k) => rooms[k].enabled && !rooms[k].human && ROOM_TASK[k]);
  const roomName = (k) => (rooms[k] ? rooms[k].name : k);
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
    const chromeBusy = [...busy].some((r) => ROOM_TASK[r] && ROOM_TASK[r].chrome);
    const free = workerRooms().filter((r) => !busy.has(r) && !(chromeBusy && ROOM_TASK[r].chrome));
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

    let library = [];
    if (cfg.libraryRoot && store.listDocs) {
      try { library = await syncLibrary({ store, root: cfg.libraryRoot, brand: t.brand, meta, log }); }
      catch (e) { log(`  [thư viện] lỗi đồng bộ: ${e.message}`); }
    }
    const prompt = buildPrompt({ task: t, room, roomName: roomName(room), dir: dir.split(path.sep).join("/"), rooms, brands, urgency, library });
    const def = ROOM_TASK[room];
    // Phòng đọc được: thư mục cả việc (kết quả các phòng trước), Thư viện, và thư mục riêng của phòng (vd. kho kết quả, ổ Drive).
    const extraDirs = [path.dirname(dir), ...library.map((l) => l.dir), ...(def.dirs || []).filter((d) => fs.existsSync(d))];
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
    try { r = await runner({ prompt, cwd: dir, timeoutMin: def.timeoutMin, model: cfg.model, extraDirs, chrome: !!def.chrome, signal: ctl.signal }); }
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
        if (!KEEP.test(name) || /^(ket-qua|can-sep)|^_/.test(name) || !fs.statSync(p).isFile()) continue;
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
      if (done.status === "xong") await tg.send(`Hoàn thành ${label(done)}\n${esc(r.summary)}`, appBtn()).catch(() => {});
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
      const warn = t.pipeline[t.step + 1] === "dang-bai-lich" ? "\n⚠️ Đây là PHIẾU ĐĂNG: bấm Duyệt nghĩa là cho phòng Đăng bài tự đăng / hẹn giờ đúng như phiếu." : "";
      await tg.send(`Cần duyệt ${label(t)}\nPhòng ${esc(roomName(prev))} đã làm xong:${warn}\n\n${esc(body)}${o.text && o.text.length > 2800 ? "\n…" : ""}`,
        [[{ text: t.pipeline[t.step + 1] === "dang-bai-lich" ? "Duyệt & cho đăng" : "Duyệt", callback_data: `ok:${t.id}` }, { text: "Yêu cầu sửa", callback_data: `sua:${t.id}` }], ...appBtn()], opts);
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
    for (const t of list) {
      const every = (cfg.remindMinutes[String(t.urgency)] || 360) * 60000;
      const first = !t.last_reminded_at;
      if (!first && (now() - Date.parse(t.last_reminded_at) < every || quiet())) continue;
      await notifyBoss(t, quiet());
      await store.patch(t.id, { last_reminded_at: new Date(now()).toISOString() }, { status: "cho-sep" });
    }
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
      return;
    }
    const m = /(Ghi chú sửa|Trả lời) cho việc #(\d+)/.exec(ev.replyTo || "");
    if (m) {
      const id = +m[2];
      if (m[1] === "Ghi chú sửa") { await boss.revise(id, ev.text); return tg.send(`Đã gửi yêu cầu sửa việc #${id}.`); }
      await boss.answer(id, ev.text); return tg.send(`Đã nhận trả lời việc #${id}, phòng làm tiếp.`);
    }
    if (/^\/(ds|start)/.test(ev.text)) {
      const waiting = await store.list({ status: "eq.cho-sep" });
      const doing = await store.list({ status: "in.(cho,dang-lam)" });
      const lines = waiting.map((t) => `• ${label(t)} — ${kindOf(t) === "duyet" ? "chờ duyệt" : kindOf(t) === "hoi" ? "chờ trả lời" : "chờ dữ liệu"}`);
      return tg.send(`Chờ anh: ${waiting.length} · Đang chạy/xếp hàng: ${doing.length}\n${lines.join("\n")}`, appBtn());
    }
    return tg.send("Bấm nút dưới tin nhắc việc, hoặc trả lời (reply) đúng tin \"Ghi chú sửa / Trả lời cho việc #…\". Gõ /ds để xem việc đang chờ anh.");
  }

  async function idle() { await Promise.all([...running.values()].map((r) => r.job)); }

  return { tick, work, remind, recoverStale, onTelegram, boss, idle, notifyBoss, running, kindOf, cleanPreviews, pausedUntil: () => pausedUntil };
}

module.exports = { createEngine, taskDir, slug, exportVideo, exportOutput };
