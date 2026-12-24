"use strict";
// Chạy thử toàn bộ quy trình không cần Supabase / Telegram / Claude: node test/engine.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createEngine } = require("../lib/engine");
const Tony = require("../lib/tony");
const WF = require("../../app/workflow");
const { loadRooms, DEFAULTS } = require("../lib/config");

// Giả lập bảng tasks + trigger tasks_normalize của schema.sql
function fakeStore() {
  const rows = new Map(); let seq = 0; const events = [];
  const norm = (n, old) => {
    const len = n.pipeline.length;
    if (n.step < 0) n.step = 0;
    if (n.step >= len) { n.room = "xong"; if (n.status !== "huy") n.status = "xong"; n.ask = null; }
    else { n.room = n.pipeline[n.step]; if (n.room === "nha-sep" && n.status === "cho") n.status = "cho-sep"; }
    if (n.status !== "dang-lam") n.locked_at = null;
    if (old && n.status === "cho-sep" && old.status !== "cho-sep") n.last_reminded_at = null;
    return n;
  };
  const match = (t, where) => Object.entries(where).every(([k, v]) => String(t[k]) === String(v));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  return {
    rows, events,
    insertOnce(t, key) { const had = [...rows.values()].find((x) => (x.outputs || {})._k === key); if (had) return { row: clone(had), created: false }; const r = this.insert({ ...t, outputs: { ...(t.outputs || {}), _k: key } }); return { row: r, created: true }; },
    // Việc test chèn thẳng coi như Sếp đã duyệt để làm (trừ khi test tự ghi _approval / __moi); luồng duyệt mới có test riêng.
    insert(t) { const outputs = t.__moi ? { ...(t.outputs || {}) } : { _approval: "approved", ...(t.outputs || {}) }; const { __moi, ...rest } = t; const r = norm({ id: ++seq, step: 0, status: "cho", urgency: 3, attempts: 0, brief: "", created_at: new Date().toISOString(), ...rest, outputs }); rows.set(r.id, r); return clone(r); },
    async nextTask(rooms) { return clone([...rows.values()].filter((t) => t.status === "cho" && rooms.includes(t.room)).sort((a, b) => a.urgency - b.urgency || a.id - b.id)[0] || null); },
    async claim(id) { const t = rows.get(id); if (!t || t.status !== "cho") return null; t.status = "dang-lam"; t.locked_at = new Date().toISOString(); return clone(t); },
    async patch(id, f, where = {}) { const t = rows.get(id); if (!t || !match(t, where)) return null; const old = clone(t); Object.assign(t, clone(f)); norm(t, old); return clone(t); },
    async get(id) { return rows.has(id) ? clone(rows.get(id)) : null; },
    async list(filter) {
      const st = (filter.status || "").replace(/^eq\./, ""), set = /^in\.\((.*)\)$/.exec(st);
      return [...rows.values()].filter((t) => !st || (set ? set[1].split(",").includes(t.status) : t.status === st)).map(clone);
    },
    async listStale(min) { const cut = Date.now() - min * 60000; return [...rows.values()].filter((t) => t.status === "dang-lam" && Date.parse(t.locked_at) <= cut).map(clone); },
    async event(id, kind, room, msg) { events.push({ id, kind, room, msg }); },
    async upload(p) { return p; },
    removed: [], async remove(ps) { this.removed.push(...ps); },
    recurringRows: new Map(), docs: [],
    async listRecurring() { return [...this.recurringRows.values()].filter((r) => r.bat).map(clone); },
    async patchRecurring(id, f, lanToi) { const r = this.recurringRows.get(id); if (!r || (r.lan_toi || null) !== (lanToi || null)) return null; Object.assign(r, clone(f)); return clone(r); },
    async insertDoc(d) { const row = { id: this.docs.length + 1, ...d }; this.docs.push(row); return row; },
    chat: [],
    async chatPending() { return this.chat.filter((m) => m.ai === "sep" && !m.xu_ly).map(clone); },
    async chatClaim(id) { const m = this.chat.find((x) => x.id === id && !x.xu_ly); if (!m) return null; m.xu_ly = true; return clone(m); },
    async chatInsert(r) { this.chat.push({ id: this.chat.length + 1, ...clone(r) }); },
  };
}

function fakeTg() { const sent = [], edits = []; return { enabled: true, sent, edits, async send(text, buttons, opts) { sent.push({ text, buttons, opts }); return { message_id: sent.length }; }, async edit(id, text, buttons) { edits.push({ id, text, buttons }); }, async sendPhotos(files) { sent.push({ photos: files }); }, async sendVideo(file) { sent.push({ video: file }); return true; } }; }

// Claude giả: viết ket-qua.md (và ảnh) theo kịch bản
function fakeRunner(script) {
  return async ({ prompt, cwd }) => {
    const room = path.basename(cwd);
    if (room === "chat") { const tx = typeof global.__tony === "function" ? global.__tony(prompt) : global.__tony || ""; return { ok: true, text: tx, summary: "", secs: 1, costUsd: 0.01, tokens: { in: 1000, out: 200 } }; } // Tony
    const act = script.shift() || "ok";
    fs.writeFileSync(path.join(cwd, "_prompt.txt"), prompt);
    if (global.__thaotac && room === global.__thaotac.room) fs.writeFileSync(path.join(cwd, "thao-tac.json"), JSON.stringify(global.__thaotac.muc));
    if (act === "hoi") { fs.writeFileSync(path.join(cwd, "can-sep.md"), "Ảnh dọc hay vuông? a) 1080x1080 b) 1080x1350"); return { ok: true, summary: "Hỏi Sếp", secs: 1 }; }
    if (act === "loi") return { ok: false, error: "Claude báo lỗi: thử", secs: 1 };
    if (act === "rong") return { ok: true, summary: "quên ghi file", secs: 1 };
    fs.writeFileSync(path.join(cwd, "ket-qua.md"), `# Kết quả ${room}\nNội dung ${room}`);
    if (room === "danh-gia" && global.__dg) fs.writeFileSync(path.join(cwd, "danh-gia.json"), JSON.stringify(global.__dg));
    if (["lap-ke-hoach", "xu-huong"].includes(room) && global.__plan) fs.writeFileSync(path.join(cwd, "ke-hoach.json"), JSON.stringify(global.__plan));
    if (room === "design-anh") { fs.writeFileSync(path.join(cwd, "anh-1.png"), Buffer.from([137, 80, 78, 71])); fs.writeFileSync(path.join(cwd, "preview_anh-1.jpg"), "x"); }
    if (room === "edit-video") { fs.writeFileSync(path.join(cwd, "clip.mp4"), "x"); fs.writeFileSync(path.join(cwd, "clip_preview.mp4"), "x"); fs.writeFileSync(path.join(cwd, "clip_cover.jpg"), "x"); }
    return { ok: true, summary: `${room} xong`, secs: 2, costUsd: 0.1, denied: global.__denied || [] };
  };
}

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-test-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, videoExportRoot: path.join(tmp, "Video xuat ra"), imageExportRoot: path.join(tmp, "Anh final"), agentDocsRoot: path.join(tmp, "so-tay"), driveRoot: tmp, appUrl: "https://vi-du.github.io/van-phong-ai/", quietHours: [0, 0], previewUploadMaxMb: 15 }; // tải preview lên app (mặc định thật cũng 15 từ 15/12/2026)
  const meta = loadRooms();
  // Các kịch bản ở đây giả lập cả phòng Claude Duet (kich-ban, ghi-hop, hoc-kien-thuc) bằng runner; phần bỏ qua phòng Duet ở noi-duet.test.js.
  for (const r of Object.values(meta.rooms)) r.external = null;
  const store = fakeStore(), tg = fakeTg();
  const script = ["ok", "hoi", "ok", "ok"];
  const eng = createEngine({ store, tg, runner: fakeRunner(script), cfg, meta, log: () => {} });
  const step = async () => { await eng.tick(); await eng.idle(); };

  // 1. Bài viết + ảnh, gấp; một việc thường xếp sau
  const a = store.insert({ title: "Bài 5 lý do tập sức mạnh sau 40", brand: "HFP", urgency: 3, pipeline: ["viet-content", "nha-sep", "design-anh", "nha-sep"] });
  const b = store.insert({ title: "Ưu đãi tháng 12", brand: "TLG", urgency: 1, pipeline: ["viet-content", "nha-sep"] });
  await step();
  assert.equal(store.rows.get(b.id).status, "cho-sep", "việc gấp phải được làm trước");
  assert.equal(store.rows.get(a.id).status, "cho");
  assert.match(store.rows.get(b.id).outputs["viet-content"].text, /Nội dung viet-content/);

  // 2. Nhắc Sếp duyệt có nút
  await eng.remind();
  const msg = tg.sent.find((m) => m.text && m.text.includes(`#${b.id}`));
  assert.ok(msg && msg.buttons[0][0].callback_data === `ok:${b.id}:${WF.gate(store.rows.get(b.id))}`, "tin nhắc có nút Duyệt");
  assert.ok(store.rows.get(b.id).last_reminded_at);
  const n = tg.sent.length; await eng.remind(); assert.equal(tg.sent.length, n, "không nhắc lại ngay");

  // 3. Sếp yêu cầu sửa qua Telegram (reply) → quay lại phòng viết, có ghi chú
  await eng.onTelegram({ kind: "callback", data: `sua:${b.id}` });
  await eng.onTelegram({ kind: "message", text: "Hook mạnh hơn, thêm giá", replyTo: `Ghi chú sửa cho việc #${b.id} [${WF.gate(store.rows.get(b.id))}]` });
  await eng.idle();
  assert.equal(store.rows.get(b.id).room, "viet-content");
  assert.equal(store.rows.get(b.id).boss_note, "Hook mạnh hơn, thêm giá");

  // 4. Lần chạy tiếp theo của việc b: phòng hỏi lại (can-sep.md)
  await step();
  const tb = store.rows.get(b.id);
  assert.equal(tb.status, "cho-sep"); assert.equal(tb.room, "viet-content"); assert.match(tb.ask, /Ảnh dọc/);
  assert.equal(eng.kindOf(tb), "hoi");
  await assert.rejects(eng.boss.approve(b.id), /trả lời/);
  await eng.boss.answer(b.id, "a");
  assert.equal(store.rows.get(b.id).status, "cho"); assert.equal(store.rows.get(b.id).ask, null);

  // 5. Chạy lại b → prompt có ghi chú + bản cũ; duyệt → xong
  await step();
  const prompt = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${b.id}`)), "viet-content", "_prompt.txt"), "utf8");
  assert.match(prompt, /Sếp vừa trả lời/); assert.match(prompt, /Bản lần trước của phòng bạn/);
  await eng.onTelegram({ kind: "callback", data: `ok:${b.id}:${WF.gate(store.rows.get(b.id))}` });
  assert.equal(store.rows.get(b.id).status, "xong");

  // 6. Việc a đi hết: viết → duyệt → design (có ảnh) → duyệt → xong
  await step(); await eng.boss.approve(a.id);
  assert.equal(store.rows.get(a.id).room, "design-anh");
  await step();
  const ta = store.rows.get(a.id);
  assert.equal(ta.room, "nha-sep"); assert.equal(ta.outputs["design-anh"].files[0].name, "anh-1.png");
  assert.match(ta.outputs["design-anh"].files[0].storage, new RegExp(`^${a.id}/design-anh/[^/]+/anh-1\\.png$`));
  const designPrompt = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${a.id}`)), "design-anh", "_prompt.txt"), "utf8");
  assert.match(designPrompt, /Kết quả các phòng trước[\s\S]*_dau-vao\/viet-content\.md/, "design nhận bài viết đã duyệt (không có mục chữ lên ảnh → tóm tắt + đường dẫn toàn văn)");
  assert.ok(fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${a.id}`)), "design-anh", "_dau-vao", "viet-content.md"), "utf8").includes("Nội dung viet-content"), "toàn văn nằm sẵn trong _dau-vao");
  assert.ok(tg.sent.some((m) => m.photos && m.photos.some((p) => p.endsWith("anh-1.png"))), "ảnh xong → gửi ngay ảnh để Sếp duyệt");
  assert.ok(tg.sent.some((m) => m.text && m.text.startsWith("🖼 Ảnh chờ anh duyệt")));
  const sentA = tg.sent.length;
  await eng.remind();
  assert.ok(!tg.sent.slice(sentA).some((m) => m.photos), "bản tin không nhúng ảnh (đã gửi lúc xong)");
  await eng.boss.approve(a.id);
  assert.equal(store.rows.get(a.id).status, "xong");

  // 7. Lỗi: thử lại 1 lần rồi báo lỗi
  const eng2 = createEngine({ store, tg, runner: fakeRunner(["loi", "rong"]), cfg, meta, log: () => {} });
  const c = store.insert({ title: "Ảnh khai trương", brand: "HFA", pipeline: ["design-anh", "nha-sep"] });
  await eng2.tick(); await eng2.idle();
  assert.equal(store.rows.get(c.id).status, "cho"); assert.equal(store.rows.get(c.id).attempts, 1);
  await eng2.tick(); await eng2.idle();
  assert.equal(store.rows.get(c.id).status, "loi"); assert.match(store.rows.get(c.id).last_error, /ket-qua.md/);
  assert.ok(tg.sent.some((m) => m.text && m.text.startsWith("Lỗi") && m.text.includes(`#${c.id}`)));

  // 8. Sếp hủy trong lúc phòng đang làm → không ghi đè
  let release;
  const slow = async (o) => { await new Promise((r) => { release = r; }); return fakeRunner(["ok"])(o); };
  const eng3 = createEngine({ store, tg, runner: slow, cfg, meta, log: () => {} });
  const d = store.insert({ title: "Bài hủy", brand: "HFP", pipeline: ["viet-content", "nha-sep"] });
  await eng3.tick();
  await store.patch(d.id, { status: "huy" });
  release(); await eng3.idle();
  assert.equal(store.rows.get(d.id).status, "huy");

  // 8b. Phòng đang làm việc dài → Sếp nhắn Tony vẫn được trả lời ngay (Tony có làn Claude riêng)
  let releaseLong;
  const longRun = async (o) => { if (path.basename(o.cwd) !== "chat") await new Promise((r) => { releaseLong = r; }); return fakeRunner(["ok"])(o); };
  const tgL = fakeTg();
  const engL = createEngine({ store, tg: tgL, runner: longRun, cfg, meta, log: () => {} });
  const dl = store.insert({ title: "Video dài", brand: "HFP", pipeline: ["viet-content", "nha-sep"] });
  await engL.tick();
  assert.equal(store.rows.get(dl.id).status, "dang-lam");
  global.__tony = JSON.stringify({ tra_loi: "Dạ anh, em nghe đây.", lenh: null, viec_moi: [], gui_phong: [] });
  const answered = await Promise.race([engL.tonyChat("Tony ơi, hôm nay có gì?").then(() => true), new Promise((r) => setTimeout(() => r(false), 2000))]);
  global.__tony = undefined;
  assert.ok(answered, "Tony phải trả lời khi phòng đang làm");
  assert.ok(tgL.sent.some((m) => m.text && m.text.includes("em nghe đây")));
  releaseLong(); await engL.idle();

  // 9. Việc bắt đầu bằng Nhà Sếp (cần anh gửi source) → "Gửi dữ liệu" → sang phòng
  const e = store.insert({ title: "Ảnh từ source quay", brand: "HFP", pipeline: ["nha-sep", "design-anh", "nha-sep"], brief: "Gửi link Drive source" });
  assert.equal(e.status, "cho-sep"); assert.equal(eng.kindOf(e), "source");
  await eng.onTelegram({ kind: "message", text: "https://drive.google.com/x", replyTo: `Trả lời cho việc #${e.id} [${WF.gate(store.rows.get(e.id))}]` });
  assert.equal(store.rows.get(e.id).room, "design-anh"); assert.equal(store.rows.get(e.id).boss_note, "https://drive.google.com/x");
  assert.equal(store.rows.get(e.id).outputs._sources[1], "https://drive.google.com/x");

  // 10. Video + đăng: dựng video → gửi bản xem trước → phiếu đăng (cảnh báo, nút "Duyệt & cho đăng") → lên lịch qua Chrome
  const calls = [];
  const rec = (o) => { calls.push({ room: path.basename(o.cwd), chrome: o.chrome, dirs: o.extraDirs }); return fakeRunner(["ok"])(o); };
  const eng4 = createEngine({ store, tg, runner: rec, cfg, meta, log: () => {} });
  const v = store.insert({ title: "Video thử", brand: "TLG", urgency: 1, pipeline: ["edit-video", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"] });
  await eng4.tick(); await eng4.idle();
  const tv = store.rows.get(v.id);
  assert.deepEqual(tv.outputs["edit-video"].files.map((f) => f.name).sort(), ["clip.mp4", "clip_cover.jpg", "clip_preview.mp4"]);
  assert.ok(tv.outputs["edit-video"].files.find((f) => f.name === "clip_cover.jpg").storage, "ảnh bìa tải lên để xem trên app");
  let pv = tv.outputs["edit-video"].files.find((f) => f.name === "clip_preview.mp4");
  assert.match(pv.storage, new RegExp(`^${v.id}/edit-video/[^/]+/clip_preview\\.mp4$`), "preview tải lên app (thư mục riêng mỗi lượt)");
  // 10b. Sếp yêu cầu sửa → phòng làm lại, file giữ NGUYÊN tên: bản mới phải tải lên đường dẫn MỚI (không bị CDN / trình phát
  // trên app giữ bản cũ), bản cũ trên app bị xóa.
  const oldUp = tv.outputs["edit-video"].files.filter((f) => f.storage).map((f) => f.storage);
  await eng4.boss.revise(v.id, "Cắt ngắn đoạn đầu", WF.gate(store.rows.get(v.id)));
  assert.equal(store.rows.get(v.id).room, "edit-video", "yêu cầu sửa → về phòng Edit video");
  await eng4.tick(); await eng4.idle();
  const tv2 = store.rows.get(v.id), pv2 = tv2.outputs["edit-video"].files.find((f) => f.name === "clip_preview.mp4");
  assert.equal(tv2.room, "nha-sep");
  assert.notEqual(pv2.storage, pv.storage, "bản sửa có đường dẫn mới trên app");
  assert.ok(oldUp.every((p) => store.removed.includes(p)), "bản cũ (preview + ảnh bìa) xóa khỏi app");
  assert.ok(tv2.outputs["edit-video"].files.filter((f) => f.storage).every((f) => !store.removed.includes(f.storage)), "không xóa bản mới");
  assert.ok(tg.sent.filter((m) => m.video).length >= 2, "bản sửa gửi lại preview lên Telegram");
  store.removed.length = 0; pv = pv2;
  assert.ok(!tv.outputs["edit-video"].files.find((f) => f.name === "clip.mp4").storage, "bản đầy đủ không tải lên");
  const vids = tg.sent.filter((m) => m.video);
  assert.deepEqual(vids.map((m) => path.basename(m.video)), ["clip_preview.mp4", "clip_preview.mp4"], "video xong (và bản sửa) → gửi ngay CHỈ bản preview lên Telegram");
  assert.ok(tg.sent.some((m) => m.text && m.text.startsWith("🎬 Video chờ anh duyệt")));
  assert.ok(tg.sent.some((m) => m.buttons && m.buttons.flat().some((b) => b.callback_data && b.callback_data.startsWith(`ok:${v.id}:`))), "có nút Duyệt ngay dưới preview");
  const sentV = tg.sent.length;
  await eng4.remind();
  assert.ok(!tg.sent.slice(sentV).some((m) => m.video), "nhắc lại không gửi video lần nữa");
  assert.equal(calls[0].chrome, false);
  const ex = tv.outputs["edit-video"].export;
  assert.ok(ex && ex.dir.startsWith(cfg.videoExportRoot) && /_TLG_video-thu$/.test(ex.dir), "thư mục thành phẩm <ngày>_<BRAND>_<chủ-đề>");
  // 22/12/2026: chỉ một bản chính, bản _preview (nếu skill vẫn xuất) không chép sang thư mục thành phẩm.
  assert.deepEqual(fs.readdirSync(ex.dir).sort(), ["PHIEU-DUYET.md", "clip.mp4", "clip_cover.jpg"]);
  await eng4.cleanPreviews();
  assert.ok(fs.existsSync(pv.local), "chưa duyệt thì giữ preview trong thư mục làm việc");
  await eng4.boss.approve(v.id);
  await eng4.cleanPreviews();
  assert.deepEqual(fs.readdirSync(ex.dir).sort(), ["PHIEU-DUYET.md", "clip.mp4", "clip_cover.jpg"], "duyệt xong: xóa preview, giữ bản đầy đủ");
  assert.ok(!fs.existsSync(pv.local), "duyệt xong: xóa cả preview trong thư mục làm việc");
  assert.deepEqual(store.removed, [pv.storage], "duyệt xong: xóa preview trên app");
  assert.ok(!store.rows.get(v.id).outputs["edit-video"].files.some((f) => /_preview/.test(f.name)));
  await eng4.tick(); await eng4.idle();
  const pPhieu = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${v.id}`)), "dang-bai", "_prompt.txt"), "utf8");
  assert.match(pPhieu, /File: .*clip\.mp4/, "phòng lập phiếu thấy đường dẫn file video");
  assert.match(pPhieu, /Không đăng bài/, "lập phiếu: vẫn cấm đăng");
  await eng4.remind();
  const phieuMsg = tg.sent.filter((m) => m.text && m.text.includes(`#${v.id}`)).pop();
  assert.match(phieuMsg.text, /Duyệt phiếu đăng/); assert.equal(phieuMsg.buttons[0][0].text, `#${v.id} Xem chi tiết`);
  await eng4.boss.approve(v.id); await eng4.tick(); await eng4.idle();
  const last = calls[calls.length - 1];
  assert.equal(last.room, "dang-bai-lich"); assert.equal(last.chrome, true, "lên lịch chạy với Chrome");
  assert.ok(last.dirs.some((d) => d.endsWith(`_${v.id}`)), "phòng lên lịch đọc được thư mục cả việc (file của phòng trước)");
  const pLich = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${v.id}`)), "dang-bai-lich", "_prompt.txt"), "utf8");
  assert.match(pLich, /được phép đăng \/ hẹn giờ ĐÚNG các bài trong phiếu/); assert.doesNotMatch(pLich, /4\. Không đăng bài/);
  assert.equal(store.rows.get(v.id).status, "xong");

  // 11. Khóa Chrome: hai việc cần Chrome không chạy cùng lúc; việc không cần Chrome vẫn chạy song song
  let rel = [];
  const hold = (o) => new Promise((r) => rel.push(() => r(fakeRunner(["ok"])(o))));
  const eng5 = createEngine({ store, tg, runner: hold, cfg: { ...cfg, maxParallel: 3 }, meta, log: () => {} });
  const k1 = store.insert({ title: "Base 1", brand: "HFP", urgency: 1, pipeline: ["phieu-base", "nha-sep"] });
  const k2 = store.insert({ title: "Base 2", brand: "HFP", urgency: 1, pipeline: ["dang-bai-lich", "nha-sep"] });
  const k3 = store.insert({ title: "Bài thường", brand: "HFP", urgency: 2, pipeline: ["viet-content", "nha-sep"] });
  while (await eng5.tick()) { /* nhận hết chỗ trống */ }
  assert.equal(store.rows.get(k1.id).status, "dang-lam");
  assert.equal(store.rows.get(k2.id).status, "cho", "Chrome đang bận thì việc Chrome thứ hai chờ");
  assert.equal(store.rows.get(k3.id).status, "cho", "việc không Chrome cũng chờ một làn Claude");
  rel.forEach((f) => f()); rel = []; await new Promise((r) => setTimeout(r, 20)); await eng5.idle();
  await eng5.tick(); assert.equal(store.rows.get(k2.id).status, "dang-lam"); rel.forEach((f) => f()); await new Promise((r) => setTimeout(r, 20)); await eng5.idle();
  rel = []; await eng5.tick(); assert.equal(store.rows.get(k3.id).status, "dang-lam"); rel.forEach((f) => f()); await eng5.idle();

  // 12. Đang làm mà Sếp sửa yêu cầu → dừng lượt cũ, về hàng chờ (không tính là lỗi); Sếp hủy → dừng hẳn
  const waitAbort = (o) => new Promise((res) => {
    if (o.signal.aborted) return res({ ok: false, cancelled: true, error: "dừng" });
    o.signal.addEventListener("abort", () => res({ ok: false, cancelled: true, error: "dừng" }));
  });
  const eng6 = createEngine({ store, tg, runner: waitAbort, cfg: { ...cfg, watchSeconds: 0.01, maxParallel: 9 }, meta, log: () => {} });
  const w = store.insert({ title: "Vlog test", brand: "HFP", urgency: 1, pipeline: ["edit-video", "nha-sep"], brief: "4 clip" });
  await eng6.tick(); assert.equal(store.rows.get(w.id).status, "dang-lam");
  store.rows.get(w.id).brief = "chỉ 1 clip";
  await eng6.idle();
  assert.equal(store.rows.get(w.id).status, "cho", "sửa yêu cầu → về hàng chờ");
  assert.equal(store.rows.get(w.id).attempts, 0, "không tính là một lần lỗi");
  await eng6.tick(); assert.equal(store.rows.get(w.id).status, "dang-lam");
  await store.patch(w.id, { status: "huy" });
  await eng6.idle();
  assert.equal(store.rows.get(w.id).status, "huy", "hủy → dừng, giữ trạng thái hủy");

  // 13. Tạo phiếu base cho bài đã đăng: chạy Chrome, được phép tạo đúng một ticket, không được đăng bài
  const pb = [];
  const eng7 = createEngine({ store, tg, runner: (o) => { pb.push(o); return fakeRunner(["ok"])(o); }, cfg, meta, log: () => {} });
  const q = store.insert({ title: "Phiếu cho bài đã đăng", brand: "TLG", urgency: 1, pipeline: ["phieu-base-xong"], brief: "https://facebook.com/thelegendgym1/posts/1" });
  await eng7.tick(); await eng7.idle();
  assert.equal(pb[0].chrome, true);
  assert.match(pb[0].prompt, /MỖI BÀI MỘT ticket/); assert.match(pb[0].prompt, /không tạo trùng/); assert.doesNotMatch(pb[0].prompt, /4\. Không đăng bài/);
  assert.equal(store.rows.get(q.id).status, "xong");

  // 14. Worker bật lại: việc "đang làm" bị bỏ dở được nhận lại ngay (giữ yêu cầu sửa của Sếp)
  const o = store.insert({ title: "Bỏ dở", brand: "HFP", pipeline: ["edit-video", "nha-sep"] });
  Object.assign(store.rows.get(o.id), { status: "dang-lam", locked_at: new Date(Date.now() - 5 * 60000).toISOString(), boss_note: "thêm nhạc" });
  const eng8 = createEngine({ store, tg, runner: fakeRunner(["ok"]), cfg, meta, log: () => {} });
  await eng8.recoverStale(); assert.equal(store.rows.get(o.id).status, "dang-lam", "chạy thường: chưa quá staleMinutes thì để yên");
  await eng8.recoverStale(0); assert.equal(store.rows.get(o.id).status, "cho"); assert.equal(store.rows.get(o.id).boss_note, "thêm nhạc");

  // 15. Hết hạn mức Claude: không tính lỗi, về hàng chờ, cả văn phòng nghỉ tới giờ reset, báo Telegram một lần
  const { parseLimit } = require("../lib/claude");
  const base = Date.UTC(2026, 11, 1, 11, 0); // 18:00 giờ VN
  assert.equal(parseLimit("You've hit your 5-hour limit · resets 8:20pm (Asia/Ho_Chi_Minh)", base).resetAt, Date.UTC(2026, 11, 1, 13, 21));
  assert.equal(parseLimit("hit your limit · resets 2am", base).resetAt, Date.UTC(2026, 11, 1, 19, 1), "giờ đã qua trong ngày → sáng hôm sau");
  assert.equal(parseLimit("lỗi khác", base), null);
  let clock = base;
  const eng9 = createEngine({ store, tg, now: () => clock, runner: async () => ({ ok: false, limited: true, resetAt: base + 3600000, error: "hết hạn mức" }), cfg, meta, log: () => {} });
  const lm = store.insert({ title: "Bị chặn hạn mức", brand: "HFP", urgency: 1, pipeline: ["viet-content", "nha-sep"] });
  const sentBefore = tg.sent.length;
  await eng9.tick(); await eng9.idle();
  assert.equal(store.rows.get(lm.id).status, "cho"); assert.equal(store.rows.get(lm.id).attempts, 0, "không tính là lỗi");
  assert.equal(tg.sent.length, sentBefore + 1); assert.match(tg.sent[tg.sent.length - 1].text, /tạm nghỉ tới/);
  assert.equal(await eng9.tick(), false, "đang nghỉ thì không nhận việc");
  clock = base + 3600000 + 1; assert.equal(await eng9.tick(), true, "hết giờ nghỉ thì làm tiếp"); await eng9.idle();
  await store.patch(lm.id, { status: "huy" });

  fs.rmSync(tmp, { recursive: true, force: true });
  // 16. Ảnh: thành phẩm vào Ảnh final/<YYMMDD>-<BRAND>-<chủ-đề>/, duyệt xong xóa preview_
  const engI = createEngine({ store, tg, runner: fakeRunner(["ok"]), cfg, meta, log: () => {} });
  const im = store.insert({ title: "Ảnh ưu đãi tháng 12", brand: "HFA", urgency: 1, pipeline: ["design-anh", "nha-sep"] });
  await engI.tick(); await engI.idle();
  const exi = store.rows.get(im.id).outputs["design-anh"].export;
  assert.ok(exi && exi.dir.startsWith(cfg.imageExportRoot) && /\d{6}-HFA-anh-uu-dai-thang-12$/.test(path.basename(exi.dir)), "thư mục <YYMMDD>-<BRAND>-<chủ-đề>");
  assert.deepEqual(fs.readdirSync(exi.dir).sort(), ["PHIEU-DUYET.md", "anh-1.png", "preview_anh-1.jpg"]);
  await engI.boss.approve(im.id); await engI.cleanPreviews();
  assert.deepEqual(fs.readdirSync(exi.dir).sort(), ["PHIEU-DUYET.md", "anh-1.png"], "duyệt ảnh xong: xóa preview_");

  // 17. Lập kế hoạch: có dữ liệu văn phòng + danh sách quy trình; Sếp duyệt → tạo việc, sửa giờ đăng sai, bỏ quy trình lạ
  const in3d = new Date(Date.now() + 3 * 864e5).toISOString(), in40d = new Date(Date.now() + 40 * 864e5).toISOString();
  global.__plan = { viec: [
    { title: "Bài USP chuyên gia", brand: "HFP", quy_trinh: "bai-viet-anh", brief: "Góc HLV", trang: ["FB · HT Fitness Private", "Trang lạ"], gio_dang: in3d, urgency: 4 },
    { title: "Video tour", brand: "HFP", quy_trinh: "video-dang", gio_dang: in40d },
    { title: "Kế hoạch lồng", brand: "HFP", quy_trinh: "ke-hoach" },
  ] };
  const engP = createEngine({ store, tg, runner: fakeRunner(["ok"]), cfg, meta, log: () => {} });
  const kp = store.insert({ title: "Kế hoạch tuần 2/12", brand: "HFP", urgency: 1, pipeline: ["lap-ke-hoach", "nha-sep", "tach-viec"] });
  await engP.tick(); await engP.idle();
  const kpDir = path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${kp.id}`)), "lap-ke-hoach");
  const pk = fs.readFileSync(path.join(kpDir, "_prompt.txt"), "utf8");
  assert.ok(pk.includes("ke-hoach.json") && pk.includes("bai-viet-anh") && !pk.includes("ke-hoach — "), "lời dặn có danh sách quy trình, không cho kế hoạch lồng kế hoạch");
  assert.ok(pk.includes('"FB · HT Fitness Private"'), "lời dặn có danh bạ trang");
  const dv = JSON.parse(fs.readFileSync(path.join(kpDir, "du-lieu-van-phong.json"), "utf8"));
  assert.ok(dv.viec.length > 3 && !dv.viec.some((x) => x.id === kp.id), "dữ liệu văn phòng có các việc khác");
  assert.ok(store.rows.get(kp.id).outputs["lap-ke-hoach"].files.some((f) => f.name === "ke-hoach.json"));
  await engP.remind();
  assert.ok(tg.sent.some((m) => m.text && m.text.includes("Kế hoạch tuần") && JSON.stringify(m.buttons).includes("Duyệt đầu ra")));
  const before = store.rows.size;
  await engP.boss.approve(kp.id);
  await engP.tick(); await engP.idle();
  const kpDone = store.rows.get(kp.id);
  assert.equal(kpDone.status, "xong");
  assert.equal(store.rows.size, before + 2, "tạo 2 việc hợp lệ, bỏ kế hoạch lồng");
  const kids = kpDone.outputs["tach-viec"].created.map((id) => store.rows.get(id));
  assert.deepEqual(kids[0].lich_dang, { trang: ["FB · HT Fitness Private"], gio: in3d });
  assert.equal(kids[0].urgency, 4); assert.match(kids[0].brief, /Thuộc kế hoạch #\d+/);
  assert.equal(kids[1].lich_dang, null, "giờ quá 29 ngày → để phòng đề xuất");
  assert.match(kpDone.outputs["tach-viec"].text, /Điều chỉnh/);
  delete global.__plan;

  // 18. Quét đối thủ: chỉ đọc trên Chrome; Sếp duyệt → lưu vào Thư viện loại Đối thủ
  const engQ = createEngine({ store, tg, runner: fakeRunner(["ok"]), cfg, meta, log: () => {} });
  const qd = store.insert({ title: "Đối thủ quận 7", brand: "HFP", urgency: 1, pipeline: ["quet-doi-thu", "nha-sep", "luu-thu-vien"] });
  await engQ.tick(); await engQ.idle();
  const pq = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${qd.id}`)), "quet-doi-thu", "_prompt.txt"), "utf8");
  assert.ok(pq.includes("competitor-branding") && pq.includes("chỉ ĐỌC"), "quét đối thủ: chỉ đọc");
  await engQ.boss.approve(qd.id); await engQ.tick(); await engQ.idle();
  assert.equal(store.rows.get(qd.id).status, "xong");
  assert.equal(store.docs.length, 1); assert.equal(store.docs[0].loai, "doi-thu"); assert.match(store.docs[0].content, /quet-doi-thu/);

  // 19. Báo cáo: có dữ liệu văn phòng, xong thì gửi nội dung báo cáo qua Telegram
  const engB = createEngine({ store, tg, runner: fakeRunner(["ok"]), cfg, meta, log: () => {} });
  const bc = store.insert({ title: "Báo cáo tuần", brand: "HFP", urgency: 1, pipeline: ["bao-cao"] });
  await engB.tick(); await engB.idle();
  assert.equal(store.rows.get(bc.id).status, "xong");
  assert.ok(fs.existsSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${bc.id}`)), "bao-cao", "du-lieu-van-phong.json")));
  assert.ok(tg.sent.some((m) => m.text && m.text.includes("Hoàn thành") && m.text.includes("bao-cao xong") && JSON.stringify(m.buttons).includes("Xem chi tiết")), "báo cáo ngắn kèm chi tiết");

  // 20. Việc định kỳ: tính lần tới; tới giờ tự giao đúng một việc; tuần / tháng tính đúng giờ Việt Nam
  const LapLich = require("../../app/lap-lich.js");
  const mon = Date.parse("2026-12-07T01:00:00Z"); // Thứ 2 07/12/2026 08:00 giờ VN
  assert.equal(LapLich.nextRun({ kieu: "tuan", thu: [1], gio: "08:00" }, mon - 60000), mon);
  assert.equal(LapLich.nextRun({ kieu: "tuan", thu: [1], gio: "08:00" }, mon), mon + 7 * 864e5);
  assert.equal(new Date(LapLich.nextRun({ kieu: "thang", ngay: [31], gio: "09:30" }, Date.parse("2027-02-01T00:00:00Z"))).toISOString(), "2027-02-28T02:30:00.000Z", "tháng 2 chạy ngày cuối tháng");
  assert.equal(LapLich.nextRun({ kieu: "tuan", thu: [], gio: "08:00" }, mon), null);
  let clockR = Date.parse("2026-12-02T10:00:00Z");
  const engR = createEngine({ store, tg, runner: fakeRunner([]), cfg, meta, log: () => {}, now: () => clockR });
  store.recurringRows.set(1, { id: 1, title: "Bài kiến thức HFP", brand: "HFP", brief: "Chủ đề longevity", urgency: 3, pipeline: ["viet-content", "nha-sep"], lap: { kieu: "tuan", thu: [1], gio: "08:00" }, bat: true, lan_toi: null, lich_dang: null });
  const n0 = store.rows.size;
  await engR.recurring();
  assert.equal(store.recurringRows.get(1).lan_toi, new Date(mon).toISOString(), "lần tới: thứ 2 08:00");
  assert.equal(store.rows.size, n0, "chưa tới giờ thì chưa giao");
  clockR = mon + 5 * 60000;
  await engR.recurring(); await engR.recurring();
  assert.equal(store.rows.size, n0 + 1, "tới giờ giao đúng một việc");
  const rv = store.rows.get(store.recurringRows.get(1).viec_cuoi);
  assert.equal(rv.status, "cho-sep"); assert.equal(WF.kind(rv), "lam");
  assert.equal(rv.title, "Bài kiến thức HFP · 07/12"); assert.match(rv.brief, /Việc định kỳ \(Hằng tuần T2 lúc 08:00\)/);
  assert.equal(store.recurringRows.get(1).lan_toi, new Date(mon + 7 * 864e5).toISOString());

  // 21. Săn xu hướng: Chrome chỉ đọc, dùng Nguồn quét; Sếp duyệt → tạo việc tuần sau từ ke-hoach.json của phòng xu hướng
  const in4d = new Date(Date.now() + 4 * 864e5).toISOString();
  global.__plan = { viec: [
    { title: "Topic 1 · bài HFA", brand: "HFA", quy_trinh: "bai-viet-anh", trang: ["FB · HT Fitness Active"], gio_dang: in4d },
    { title: "Topic 1 · video quay T3", brand: "HFA", quy_trinh: "quay-dung-dang", brief: "Source: buổi quay Thứ 3" },
    { title: "Topic 2 · bài web", brand: "HFP", quy_trinh: "bai-web", trang: ["Web · private.htfitness.vn"], gio_dang: in4d },
  ] };
  const exR = [];
  const engX = createEngine({ store, tg, runner: (o) => { exR.push(o); return fakeRunner(["ok"])(o); }, cfg, meta, log: () => {} });
  const xh = store.insert({ title: "Xu hướng tuần", brand: "HFP", urgency: 1, pipeline: ["xu-huong", "nha-sep", "tach-viec"] });
  await engX.tick(); await engX.idle();
  assert.ok(exR[0].chrome, "xu hướng dùng Chrome");
  assert.ok(exR[0].prompt.includes("Nguồn quét") && exR[0].prompt.includes("chỉ ĐỌC") && exR[0].prompt.includes("quay-dung-dang"), "lời dặn xu hướng");
  await engX.boss.approve(xh.id); await engX.tick(); await engX.idle();
  const xDone = store.rows.get(xh.id);
  assert.equal(xDone.status, "xong");
  const xk = xDone.outputs["tach-viec"].created.map((id) => store.rows.get(id));
  assert.equal(xk.length, 3); assert.equal(xk[1].pipeline[0], "kich-ban"); assert.equal(xk[2].pipeline[0], "viet-web");
  assert.deepEqual(xk[2].lich_dang, { trang: ["Web · private.htfitness.vn"], gio: in4d }, "bài web HFP đăng web có lịch");
  delete global.__plan;

  // 22. Kế hoạch tháng: nghiên cứu → duyệt → lưu Thư viện → kế hoạch tháng → duyệt → lưu Thư viện (2 tư liệu, đúng loại)
  const engM = createEngine({ store, tg, runner: fakeRunner(["ok", "ok"]), cfg, meta, log: () => {} });
  const flowM = meta.pipelines.find((f) => f.ma === "ke-hoach-thang").buoc;
  const km = store.insert({ title: "Tháng 1/2027", brand: "HFA", urgency: 1, pipeline: flowM });
  const d0 = store.docs.length;
  await engM.tick(); await engM.idle();
  await engM.remind();
  assert.ok(tg.sent.some((m) => m.text && m.text.includes("Nghiên cứu khách hàng")), "Telegram báo sẽ lưu đúng loại");
  await engM.boss.approve(km.id); await engM.tick(); await engM.idle(); // lưu nghiên cứu
  await engM.tick(); await engM.idle(); // kế hoạch tháng
  const kmDir = path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${km.id}`)));
  const pkm = fs.readFileSync(path.join(kmDir, "ke-hoach-thang", "_prompt.txt"), "utf8");
  assert.ok(pkm.includes("Nội dung nghien-cuu-thang") && pkm.includes("Thứ 3") && pkm.includes("RẢI ĐỀU"), "kế hoạch tháng có nghiên cứu, buổi quay, bài web rải");
  assert.ok(fs.existsSync(path.join(kmDir, "ke-hoach-thang", "du-lieu-van-phong.json")));
  await engM.boss.approve(km.id); await engM.tick(); await engM.idle(); // lưu kế hoạch
  assert.equal(store.rows.get(km.id).room, "brief-thang", "sau kế hoạch tháng là brief quay tháng");
  await engM.tick(); await engM.idle();
  const pbr = fs.readFileSync(path.join(kmDir, "brief-thang", "_prompt.txt"), "utf8");
  assert.ok(pbr.includes("18uvVXW1XJFO-yXIdNHVXopXw8OZwyRKH") && pbr.includes("<BRAND> | Brief quay") && pbr.includes("1PqGRAaFwXGaY89ku4cAlurUFsJORtwvjT0MG7b0s5NI") && !pbr.includes("1BtYLi9WSWyx1SI8CkK6pDBGC8EgobrWzyFBeXThOTNY") && pbr.includes("text/html"), "brief tháng: thư mục Drive, tên file, tạo Google Doc qua connector");
  assert.ok(pbr.includes("sub-agent") && pbr.includes("haiku"), "lời dặn chung: việc phụ giao model nhỏ");
  await engM.boss.approve(km.id);
  assert.equal(store.rows.get(km.id).status, "xong");
  assert.deepEqual(store.docs.slice(d0).map((d) => d.loai), ["nghien-cuu", "ke-hoach"]);
  assert.match(store.docs[d0 + 1].content, /ke-hoach-thang/);

  // 23. Sổ tay agent: phòng nhận sổ tay đúng brand (+ sổ tay SEO cho bài web); họp thứ 6: kế hoạch tuần thấy báo cáo
  fs.mkdirSync(cfg.agentDocsRoot, { recursive: true });
  fs.writeFileSync(path.join(cfg.agentDocsRoot, meta.soTay.HFA), "# HFA"); fs.writeFileSync(path.join(cfg.agentDocsRoot, meta.soTay.WEB), "# WEB");
  const sx = [];
  const engS = createEngine({ store, tg, runner: (o) => { sx.push(o); return fakeRunner(["ok", "ok", "ok"])(o); }, cfg, meta, log: () => {} });
  store.insert({ title: "Bài web HFA", brand: "HFA", urgency: 1, pipeline: ["viet-web", "nha-sep"] });
  await engS.tick(); await engS.idle();
  assert.ok(sx[0].prompt.includes(meta.soTay.HFA) && sx[0].prompt.includes(meta.soTay.WEB) && sx[0].prompt.includes("Thứ 3 và Thứ 5"), "bài web: sổ tay HFA + SEO + nhịp mới");
  assert.ok(sx[0].extraDirs.includes(cfg.agentDocsRoot), "phòng đọc được thư mục sổ tay");
  store.insert({ title: "Bài TLG", brand: "TLG", urgency: 1, pipeline: ["viet-content", "nha-sep"] });
  await engS.tick(); await engS.idle();
  assert.ok(!sx[1].prompt.includes("Sổ tay vận hành"), "brand chưa có file sổ tay → không có mục sổ tay");
  const ht = store.insert({ title: "Họp thứ 6", brand: "HFA", urgency: 1, pipeline: meta.pipelines.find((f) => f.ma === "hop-tuan").buoc });
  await engS.tick(); await engS.idle(); await engS.tick(); await engS.idle();
  assert.ok(sx[2].prompt.includes("bao_cao_tuan") && sx[2].prompt.includes("họp thứ 6") && !sx.some((o) => path.basename(o.cwd) === "bao-cao"), "Họp thứ 6 chỉ còn kế hoạch tuần, đọc báo cáo Telegram thứ 6");
  assert.equal(store.rows.get(ht.id).room, "nha-sep");

  // 24. Học kiến thức → duyệt → lưu Thư viện (Bài học) → cập nhật skill; kế hoạch tháng được ghi Google Sheet, phòng khác chỉ đọc
  const hx = [];
  const engH = createEngine({ store, tg, runner: (o) => { hx.push(o); return fakeRunner(["ok", "ok"])(o); }, cfg: { ...cfg, planDriveFolderId: "FOLDER123" }, meta, log: () => {} });
  const hk = store.insert({ title: "Học tuần 1", brand: "HFP", urgency: 1, pipeline: meta.pipelines.find((f) => f.ma === "hoc-kien-thuc").buoc });
  const d1 = store.docs.length;
  await engH.tick(); await engH.idle();
  assert.ok(hx[0].chrome && hx[0].prompt.includes("Kênh học") && hx[0].prompt.includes("KHÔNG tự sửa skill"), "học kiến thức: chỉ đề xuất");
  await engH.boss.approve(hk.id); await engH.tick(); await engH.idle(); await engH.tick(); await engH.idle();
  assert.equal(store.rows.get(hk.id).status, "xong");
  assert.equal(store.docs[d1].loai, "kien-thuc");
  assert.ok(hx[1].prompt.includes("Nội dung hoc-kien-thuc") && hx[1].prompt.includes("git push") && !hx[1].chrome, "cập nhật skill dùng đề xuất đã duyệt");
  store.insert({ title: "KH tháng HFP", brand: "HFP", urgency: 1, pipeline: ["ke-hoach-thang", "nha-sep", "luu-thu-vien"] });
  await engH.tick(); await engH.idle();
  assert.ok(hx[2].tools.includes("mcp__claude_ai_Google_Drive__copy_file") && hx[2].prompt.includes("FOLDER123") && hx[2].prompt.includes("Link kế hoạch"), "kế hoạch tháng ghi Google Sheet vào PLAN");
  assert.ok(!hx[2].tools.some((x) => /trash|share/.test(x)), "không có quyền xóa / chia sẻ");
  store.insert({ title: "Báo cáo", brand: "HFP", urgency: 1, pipeline: ["bao-cao"] });
  await engH.tick(); await engH.idle();
  assert.ok(hx[3].tools.includes("mcp__claude_ai_Google_Sheets__get_values") && !hx[3].tools.some((x) => /update|copy|create|append/.test(x)), "báo cáo chỉ đọc Google");

  // 25. Thư ký: xếp việc theo độ gấp thật, bản tin đúng giờ (một lần), đẩy việc sắp tới hạn, gom nhắc lại, nút xem / giao lại / tạo theo nhịp
  const ThuKy = require("../../app/thu-ky.js");
  const thu5 = Date.parse("2026-12-10T08:00:00Z"); // Thứ 5 10/12/2026 15:00 giờ VN
  let clockT = thu5;
  const sT = fakeStore(), tgT = fakeTg();
  const ins0 = sT.insert.bind(sT); sT.insert = (t) => ins0({ created_at: new Date(clockT).toISOString(), ...t }); // giờ tạo theo đồng hồ giả
  const engT = createEngine({ store: sT, tg: tgT, runner: fakeRunner([]), cfg: { ...cfg, outputRoot: fs.mkdtempSync(path.join(os.tmpdir(), "vp-tk-")) }, meta, log: () => {}, now: () => clockT });
  const iso = (ms) => new Date(ms).toISOString();
  const cao = sT.insert({ title: "Bài thường mức Cao", brand: "HFP", urgency: 2, pipeline: ["nha-sep"], created_at: iso(thu5 - 3600e3), updated_at: iso(thu5 - 3600e3) });
  const dang = sT.insert({ title: "Phiếu đăng tối nay", brand: "HFA", urgency: 3, pipeline: ["viet-content", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"], step: 3,
    outputs: { "viet-content": { text: "x" }, "dang-bai": { text: "phiếu" } }, lich_dang: { trang: [], gio: iso(thu5 + 5 * 3600e3) }, created_at: iso(thu5 - 7200e3) });
  const r = ThuKy.rank([...sT.rows.values()], thu5);
  assert.equal(r[0].t.id, dang.id, "bài sắp tới giờ đăng xếp trên việc mức Cao");
  assert.ok(r[0].reasons.some((x) => x.includes("hôm nay")) && r[0].reasons.includes("phiếu đăng"));
  const tre = sT.insert({ title: "Bài sắp hạn", brand: "TLG", urgency: 4, pipeline: ["viet-content", "nha-sep"], due_at: iso(thu5 + 10 * 3600e3) });
  const loi = sT.insert({ title: "Việc lỗi", brand: "HFP", urgency: 3, pipeline: ["viet-content", "nha-sep"], status: "loi", last_error: "x" });
  // Chưa tới 17:30 → không gửi bản tin; nhưng vẫn đẩy việc sắp hạn
  await engT.secretary();
  assert.equal(tgT.sent.length, 0);
  assert.equal(sT.rows.get(tre.id).urgency, 2, "việc sắp hạn lên mức Cao");
  assert.ok(sT.events.some((e) => e.kind === "thu-ky" && e.id === tre.id));
  clockT = Date.parse("2026-12-10T10:31:00Z"); // 17:31
  await engT.secretary(); await engT.secretary();
  // Bản tin = bảng việc trong ngày (19/12/2026): một tin checklist, mốc 17:30 là bảng đầu tiên của ngày nên gửi tin mới.
  const dg = tgT.sent.filter((m) => m.text && m.text.includes("Bảng việc"));
  assert.equal(dg.length, 1, "một ngày một bảng việc, gọi hai lần không gửi lại");
  assert.ok(dg.some((m) => m.text.includes("☐") && m.text.includes("Phiếu đăng tối nay")) && dg.some((m) => m.text.includes("Việc lỗi")), "bản tin có việc của Sếp, lỗi, nhắc họp thứ 6");
  const btns = JSON.stringify(dg.flatMap((m) => m.buttons));
  assert.ok(btns.includes(`viec=${dang.id}`) && tgT.sent.some((m) => JSON.stringify(m.buttons || "").includes("tao:hop-tuan:HFA")));
  // Nút trên Telegram
  await engT.onTelegram({ kind: "callback", data: `lai:${loi.id}` });
  assert.equal(sT.rows.get(loi.id).status, "cho");
  await engT.onTelegram({ kind: "callback", data: "tao:hop-tuan:HFA" });
  const hop = [...sT.rows.values()].find((t) => t.title === "Họp thứ 6 11/12 · HFA");
  assert.ok(hop && hop.pipeline[0] === "lap-ke-hoach" && !hop.pipeline.includes("bao-cao") && hop.urgency === 2, "tạo việc Họp thứ 6 (không còn bước báo cáo)");
  await engT.onTelegram({ kind: "callback", data: "tao:hop-tuan:HFA" });
  assert.equal([...sT.rows.values()].filter((t) => t.title.startsWith("Họp thứ 6")).length, 1, "bấm lần hai không tạo trùng");
  assert.ok(!ThuKy.cadence([...sT.rows.values()], clockT, { pipelines: meta.pipelines }).some((c) => c.flow === "hop-tuan" && c.brands.includes("HFA")));
  const nSent = tgT.sent.length;
  await engT.onTelegram({ kind: "callback", data: `xem:${dang.id}` });
  assert.ok(tgT.sent.slice(nSent).some((m) => m.text && m.text.includes(`Chi tiết việc #${dang.id}`)));
  // Nhắc lại: việc thường gom thành một tin của Thư ký
  sT.rows.get(cao.id).last_reminded_at = iso(clockT - 10 * 3600e3);
  sT.rows.get(dang.id).last_reminded_at = iso(clockT - 10 * 3600e3);
  const n2 = tgT.sent.length;
  await engT.remind();
  const again = tgT.sent.slice(n2);
  assert.equal(again.length, 1, "hai việc nhắc lại gom thành một tin");
  assert.ok(again[0].text.includes("Phiếu đăng") && !again[0].text.includes("Bài thường"), "chỉ nhắc riêng việc nguy cơ lỡ mốc");
  // Buổi quay: thứ 2 → mai T3
  const cadMon = ThuKy.cadence([], Date.parse("2026-12-07T02:00:00Z"), { pipelines: meta.pipelines });
  assert.ok(cadMon.some((c) => c.info && c.text.startsWith("Mai (T3")) && cadMon.some((c) => c.flow === "hoc-kien-thuc"));
  assert.ok(ThuKy.cadence([], Date.parse("2026-12-25T02:00:00Z"), { pipelines: meta.pipelines }).some((c) => c.flow === "ke-hoach-thang" && c.brands.length === 3));
  assert.match(ThuKy.newTask("ke-hoach-thang", "HFA", Date.parse("2026-12-25T02:00:00Z"), meta.pipelines).title, /Kế hoạch tháng 01\/2027 · HFA/);

  // 26. Tony: sổ hạn mức + /token, order qua tin nhắn (xác nhận mới giao), viết lại yêu cầu sửa, giải thích lỗi, đánh giá win / flop → biến thể
  let clockX = Date.parse("2026-12-08T03:05:00Z"); // T3 08/12 10:05 giờ VN
  const sX = fakeStore(), tgX = fakeTg();
  const insX = sX.insert.bind(sX); sX.insert = (t) => insX({ created_at: new Date(clockX).toISOString(), ...t });
  const cfgX = { ...cfg, outputRoot: fs.mkdtempSync(path.join(os.tmpdir(), "vp-tony-")), maxAttempts: 1, thuKy: { ...cfg.thuKy, danhGiaThu: 2 } }; // đồng hồ thử là Thứ 3
  const engX2 = createEngine({ store: sX, tg: tgX, runner: fakeRunner(["ok", "loi"]), cfg: cfgX, meta, log: () => {}, now: () => clockX });
  const lastX = () => tgX.sent[tgX.sent.length - 1];
  const v1 = sX.insert({ title: "Bài HFA giờ cao điểm", brand: "HFA", urgency: 3, pipeline: ["viet-content", "nha-sep"] });
  await engX2.tick(); await engX2.idle();
  assert.equal(sX.rows.get(v1.id).status, "cho-sep");
  // Lỗi → Tony giải thích + nút Giao lại
  const v2 = sX.insert({ title: "Bài lỗi", brand: "HFP", urgency: 3, pipeline: ["viet-content", "nha-sep"] });
  await engX2.tick(); await engX2.idle();
  assert.ok(lastX().text.includes("💡 Tony") && JSON.stringify(lastX().buttons).includes(`lai:${v2.id}`), "lỗi kèm giải thích của Tony");
  // Sổ hạn mức
  await engX2.onTelegram({ kind: "message", text: "/token" });
  assert.ok(lastX().text.includes("Hạn mức Claude") && lastX().text.includes("Hôm nay: 2 lượt"), "báo hạn mức");
  // Order qua tin nhắn tự do
  global.__tony = JSON.stringify({ tra_loi: "Em giao 1 việc và chuyển lời sửa.", lenh: null,
    viec_moi: [{ title: "3 bài HFA giờ cao điểm", brand: "HFA", quy_trinh: "bai-viet-anh", brief: "Giờ cao điểm 18–20h", trang: ["FB · HT Fitness Active"], gio_dang: new Date(clockX + 3 * 864e5).toISOString() },
      { title: "Việc quy trình lạ", brand: "HFA", quy_trinh: "khong-co" }],
    gui_phong: [{ id: v1.id, loai: "sua", noi_dung: "Cần sửa:\n- Hook nói rõ khung 18–20h" }, { id: 999, loai: "sua", noi_dung: "x" }] });
  const nT = sX.rows.size;
  await engX2.onTelegram({ kind: "message", text: "Tony ơi giao 3 bài giờ cao điểm cho HFA đăng thứ 6, bài #" + v1.id + " sửa hook rõ giờ" }); await engX2.idle();
  assert.equal(sX.rows.size, nT, "chưa giao khi Sếp chưa xác nhận");
  const prop = lastX(); const key = JSON.stringify(prop.buttons).match(/tg:([a-z0-9]+)/)[1];
  assert.ok(prop.text.includes("Giao 1 việc") && prop.text.includes("Gửi phòng") && prop.text.includes("không có hoặc chưa mở") && prop.text.includes("#999"), "đề xuất có việc hợp lệ, bỏ việc sai");
  await engX2.onTelegram({ kind: "callback", data: `tg:${key}` });
  assert.equal(sX.rows.size, nT + 1);
  const ord = [...sX.rows.values()].pop();
  assert.ok(ord.brief.includes("Sếp order qua Tony") && ord.urgency === 3 && ord.lich_dang.trang[0] === "FB · HT Fitness Active");
  assert.equal(sX.rows.get(v1.id).room, "viet-content"); assert.match(sX.rows.get(v1.id).boss_note, /Hook nói rõ[\s\S]*Nguyên văn Sếp/);
  await engX2.onTelegram({ kind: "callback", data: `tg:${key}` });
  assert.equal(sX.rows.size, nT + 1, "bấm hai lần không giao trùng"); assert.match(lastX().text, /đã xử lý/);
  // Câu hỏi / lệnh
  global.__tony = JSON.stringify({ tra_loi: "", lenh: "token", viec_moi: [], gui_phong: [] });
  await engX2.onTelegram({ kind: "message", text: "tuần này tốn token chưa" }); await engX2.idle();
  assert.ok(lastX().text.includes("Hạn mức Claude"));
  // Dữ liệu khách: /insight trả bằng code (0 lượt Claude); Tony chỉ nhận số khách khi câu hỏi về khách / lead
  {
    const { summarize, classify } = require("../lib/customer-insights");
    const kDir = fs.mkdtempSync(path.join(os.tmpdir(), "vp-khach-"));
    const at = Date.now();
    const vn = new Date(at + 7 * 3600e3), dd = `${String(vn.getUTCDate()).padStart(2, "0")}/${String(vn.getUTCMonth() + 1).padStart(2, "0")}/${vn.getUTCFullYear()}`;
    const deals = Array.from({ length: 6 }, (_, i) => classify({ id: String(i), status: "Lost", created: dd, updated: dd, closed: dd, page: "P", pipeline: "Tư vấn Thẻ tập", stage: "Đã Liên Hệ", lostNote: "giá cao quá", source: "Facebook" }, { pages: { P: "HFA" }, pipelines: { "Tư vấn Thẻ tập": "member" } }, "s"));
    fs.writeFileSync(path.join(kDir, "facts.json"), JSON.stringify({ HFA: { ...summarize(deals, null, "HFA", at), mode: "aggregated-only", crm_chot_den: new Date(at).toISOString() } }));
    fs.mkdirSync(path.join(kDir, "lib", "HFA"), { recursive: true });
    fs.writeFileSync(path.join(kDir, "lib", "HFA", "nghien-cuu__nghien-cuu-thang-25-11-2026-nc-hfa_9.md"), "# NC\n\n## Khách hàng tháng này\nNữ 25-34 văn phòng, sợ không có thời gian.\n\n## Đối thủ\nabc");
    const tgK = fakeTg(); let seen = [];
    const engK = createEngine({ store: sX, tg: tgK, runner: fakeRunner([]), cfg: { ...cfgX, customerInsights: { bundleFile: path.join(kDir, "facts.json") }, libraryRoot: path.join(kDir, "lib") }, meta, log: () => {} });
    global.__tony = (p) => { seen.push(p); return JSON.stringify({ tra_loi: "Lead HFA rơi ở bước Đã liên hệ.", viec_moi: [], gui_phong: [] }); };
    await engK.onTelegram({ kind: "message", text: "/insight HFA" }); await engK.idle();
    assert.equal(seen.length, 0, "/insight không gọi Claude");
    assert.match(tgK.sent.at(-1).text, /Phễu thẻ tập: 6 deal tạo/); assert.match(tgK.sent.at(-1).text, /sợ không có thời gian/);
    await engK.onTelegram({ kind: "message", text: "Khách HFA tháng này lost nhiều vì sao?" }); await engK.idle();
    assert.equal(seen.length, 1); assert.match(seen[0], /Dữ liệu khách hàng/); assert.match(seen[0], /giá\/ngân sách 6/); assert.match(seen[0], /Nữ 25-34/);
    await engK.onTelegram({ kind: "message", text: "Viết giúp anh bài khai trương TLG" }); await engK.idle();
    assert.equal(seen.length, 2); assert.doesNotMatch(seen[1], /Dữ liệu khách hàng/, "tin thường không kèm số khách");
    global.__tony = undefined; fs.rmSync(kDir, { recursive: true, force: true });
  }
  // Yêu cầu sửa qua nút Sửa: chuyển NGUYÊN VĂN cho phòng, không gọi Claude (giữ số, link, dấu, "giữ nguyên mặt và body")
  await engX2.tick(); await engX2.idle(); // phòng viết làm lại v1
  let tonyCalls = 0; global.__tony = () => { tonyCalls++; return "{}"; };
  const longNote = "thêm số giờ đông vào: 17h–19h30 (theo https://ht.vn/a?b=1&c=2), giữ nguyên mặt và body, " + "chữ có dấu tiếng Việt ".repeat(120);
  await engX2.onTelegram({ kind: "message", text: longNote, replyTo: `Ghi chú sửa cho việc #${v1.id} [${WF.gate(sX.rows.get(v1.id))}]` }); await engX2.idle();
  assert.equal(sX.rows.get(v1.id).boss_note, longNote, "ghi chú dài giữ nguyên từng ký tự");
  assert.equal(tonyCalls, 0, "nút Sửa không gọi Claude");
  assert.ok(lastX().text.includes("Đã chuyển nguyên văn"));
  // Hỏi tình trạng theo mã việc → trả lời bằng code, không gọi Claude
  await engX2.onTelegram({ kind: "message", text: `#${v1.id} sao rồi?` }); await engX2.idle();
  assert.equal(tonyCalls, 0, "tra cứu mã việc bằng code");
  assert.ok(lastX().text.includes(`#${v1.id}`) && lastX().text.includes("Quy trình:"));
  // Thiếu dữ kiện → Tony hỏi lại (không nút giao); câu trả lời sau được ghép với hội thoại; Tony học tin mẫu của Sếp
  let seen = "";
  global.__tony = (p) => { seen = p; return JSON.stringify({ tra_loi: "Cần thêm:\n1. Cơ sở nào: (a) Thái Hà / (b) Lê Văn Lương\n2. Có giá không?", viec_moi: [], gui_phong: [], lenh: null }); };
  const nQ = sX.rows.size;
  await engX2.onTelegram({ kind: "message", text: "làm cái video tour phòng HFA" }); await engX2.idle();
  assert.ok(lastX().text.includes("1. Cơ sở nào") && !lastX().buttons, "hỏi lại, không có nút giao");
  assert.equal(sX.rows.size, nQ);
  await engX2.onTelegram({ kind: "message", text: "thái hà, ko giá" }); await engX2.idle();
  assert.ok(seen.includes("Sếp: làm cái video tour phòng HFA") && seen.includes("Tony: Cần thêm:") && !seen.includes("Tin mẫu của Sếp"), "nhớ hội thoại, không đính kèm tin mẫu mặc định");
  assert.ok(seen.includes("cơ sở nào (Thái Hà") && seen.includes("NGẮN"), "lời dặn có dữ kiện bắt buộc + văn phong");
  const memF = path.join(cfgX.outputRoot, ".tony", "hoi-thoai.json");
  assert.ok(JSON.parse(fs.readFileSync(memF, "utf8")).samples.includes("thái hà, ko giá"), "trí nhớ lưu file");
  delete global.__tony;
  // Đánh giá nội dung: tự tạo mỗi sáng khi có bài đã đăng, báo WIN / FLOP, nút làm biến thể
  // Giờ đăng thật lấy từ dang-bai.json (posts) — bài job xong hôm qua nhưng đăng 3 ngày trước vẫn đủ 48 giờ; bài mới hẹn 1 ngày thì chưa
  sX.insert({ title: "Bài đã đăng", brand: "HFA", urgency: 3, pipeline: ["dang-bai-lich"], step: 1, outputs: { "dang-bai-lich": { text: "đã đăng", at: new Date(clockX - 1 * 864e5).toISOString(),
    posts: [{ nen_tang: "facebook-reels", trang: "FB · HT Fitness Active", link: "https://fb.com/x", gio_dang: new Date(clockX - 3 * 864e5).toISOString(), trang_thai: "da-dang" }] } } });
  sX.insert({ title: "Bài mới hẹn", brand: "HFA", urgency: 3, pipeline: ["dang-bai-lich"], step: 1, outputs: { "dang-bai-lich": { text: "đã hẹn", at: new Date(clockX - 5 * 864e5).toISOString(),
    posts: [{ nen_tang: "facebook", trang: "FB · HT Fitness Active", link: "https://fb.com/y", gio_dang: new Date(clockX - 1 * 864e5).toISOString(), trang_thai: "da-hen" }] } } });
  await Promise.all([engX2.secretary(), engX2.secretary()]); // hai lượt kiểm tra cùng lúc
  const engX3 = createEngine({ store: sX, tg: tgX, runner: fakeRunner([]), cfg: cfgX, meta, log: () => {}, now: () => clockX });
  await engX3.secretary(); // worker khởi động lại
  const dgT = [...sX.rows.values()].filter((t) => t.pipeline[0] === "danh-gia");
  assert.equal(dgT.length, 1, "đánh giá tự tạo đúng một lần mỗi ngày (kể cả chạy song song, khởi động lại)");
  assert.deepEqual(dgT[0].outputs._bai.map((p) => p.link), ["https://fb.com/x"], "chỉ bài vừa đủ 48 giờ theo giờ đăng thật");
  // Việc tự động bị lỗi / hủy trong ngày → không tự tạo lại; Sếp yêu cầu rõ thì vẫn chạy lại được
  sX.rows.get(dgT[0].id).status = "loi";
  await engX3.secretary();
  assert.equal([...sX.rows.values()].filter((t) => t.pipeline[0] === "danh-gia").length, 1, "lỗi không sinh lại trong ngày");
  const man = await engX3.createEvaluation(null, { manual: true });
  assert.ok(man && /quét toàn bộ/.test(man.brief), "chạy lại thủ công vẫn được");
  sX.rows.get(man.id).status = "huy"; sX.rows.get(dgT[0].id).status = "cho"; sX.rows.get(dgT[0].id).outputs._approval = "approved"; // Sếp duyệt để làm
  global.__dg = { ky: "24/11–08/12", bai: [
    { ten: "Reel giờ cao điểm", brand: "HFA", trang: "FB · HT Fitness Active", link: "https://fb.com/x", dinh_dang: "reel", so_voi_trung_vi: "2,3× lượt xem", ket_luan: "WIN", de_xuat: "day-them", ly_do: "Hook giờ đông" },
    { ten: "Ảnh ưu đãi", brand: "HFA", ket_luan: "FLOP", de_xuat: "dung", ly_do: "0,3× tiếp cận" },
    { ten: "Bài mới", brand: "HFA", ket_luan: "THEO_DOI", de_xuat: "tiep-tuc-test" }] };
  for (let i = 0; i < 6 && sX.rows.get(dgT[0].id).status !== "xong"; i++) { await engX2.tick(); await engX2.idle(); }
  delete global.__dg;
  // Bài đã đánh giá → ngày hôm sau không gọi Claude lại cho bài đó
  const dgDir = path.join(cfgX.outputRoot, fs.readdirSync(cfgX.outputRoot).find((d) => d.endsWith(`_${dgT[0].id}`)), "danh-gia");
  assert.ok(fs.existsSync(path.join(dgDir, "bai-can-danh-gia.json")), "phòng nhận đúng danh sách bài cần đánh giá");
  clockX += 864e5; await engX3.secretary(); // hôm sau (không phải ngày đánh giá) → không chạy
  assert.equal([...sX.rows.values()].filter((t) => t.pipeline[0] === "danh-gia" && /tu-dong/.test((t.outputs || {})._k || "")).length, 1, "đánh giá tự động chỉ 1 lần / tuần");
  clockX += 6 * 864e5; await engX3.secretary(); clockX -= 7 * 864e5; // tuần sau đúng ngày đánh giá
  const auto2 = [...sX.rows.values()].filter((t) => t.pipeline[0] === "danh-gia" && /tu-dong/.test((t.outputs || {})._k || ""));
  assert.equal(auto2.length, 2, "tuần sau: bài mới đủ 48 giờ → một lượt mới");
  assert.deepEqual(auto2[1].outputs._bai.map((p) => p.link), ["https://fb.com/y"], "bài đã đánh giá không gửi lại cho Claude");
  sX.rows.get(auto2[1].id).status = "huy";
  const al = [...tgX.sent].reverse().find((m) => (m.text || "").includes("WIN (1)"));
  assert.ok(al.text.includes("Tony đánh giá") && al.text.includes("WIN (1)") && al.text.includes("FLOP (1)") && al.text.includes("đẩy thêm") && al.text.includes("Theo dõi: 1"), "báo win / flop");
  const bt = JSON.stringify(al.buttons).match(/"(bt:[^"]+)"/)[1];
  await engX2.onTelegram({ kind: "callback", data: bt });
  const vt = [...sX.rows.values()].pop();
  assert.ok(vt.title.startsWith("Biến thể WIN") && vt.pipeline[0] === "kich-ban" && vt.urgency === 2 && vt.lich_dang.trang[0] === "FB · HT Fitness Active");
  const rpt = Tony.usageReport(engX2.ledger.read(0), clockX, (k) => k, cfgX);
  assert.ok(rpt.week.runs >= 5 && rpt.rooms.some((r) => r.room === "tony"), "sổ hạn mức ghi cả lượt của Tony");

  // 27. Khung chat Tony trong app: hỏi vì sao lỗi → Tony đọc chi tiết việc, giải thích + đề xuất giao lại; bấm nút trong app → giao lại
  const er = sX.insert({ title: "Reel ưu đãi TLG", brand: "TLG", pipeline: ["dang-bai"], status: "loi", last_error: "Chưa đăng nhập Meta Business Suite" });
  sX.rows.get(er.id).status = "loi";
  let seen27 = "";
  global.__tony = (p) => { seen27 = p; return JSON.stringify({ tra_loi: `#${er.id} kẹt ở Đăng bài.
Vì sao: Business Suite đòi đăng nhập.
Em đề xuất: anh đăng nhập lại rồi bấm ✅.`, viec_moi: [], gui_phong: [], lam_lai: [er.id, 99999], lenh: null }); };
  const tgBefore = tgX.sent.length;
  sX.chat.push({ id: sX.chat.length + 1, ai: "sep", noi_dung: `sao #${er.id} chưa đăng vậy em`, kenh: "app", xu_ly: false });
  await engX2.appChat(); await engX2.idle();
  assert.ok(seen27.includes("Vì sao:") && seen27.includes(`## #${er.id} TLG · Reel ưu đãi TLG`) && seen27.includes("Chưa đăng nhập Meta Business Suite") && seen27.includes("Tình hình:"), "Tony có chi tiết việc + lỗi + quy tắc tư vấn");
  const rep27 = sX.chat.filter((m) => m.ai === "tony").pop();
  assert.ok(rep27.kenh === "app" && rep27.noi_dung.includes("Xác nhận yêu cầu") && rep27.noi_dung.includes("Giao lại") && !rep27.noi_dung.includes("99999"), "trả lời vào app, chỉ giao lại việc đang lỗi");
  assert.equal(tgX.sent.length, tgBefore, "tin trong app không gửi sang Telegram");
  const ok27 = rep27.nut.find((b) => b.lenh.startsWith("tg:"));
  sX.chat.push({ id: sX.chat.length + 1, ai: "sep", noi_dung: "", lenh: ok27.lenh, kenh: "app", xu_ly: false });
  await engX2.appChat(); await engX2.idle();
  assert.equal(sX.rows.get(er.id).status, "cho", "bấm ✅ trong app → giao lại");
  assert.ok(sX.chat.filter((m) => m.ai === "tony").pop().noi_dung.includes("giao lại"));
  // Telegram: nhắn tự do (không cần lệnh) → Tony trả lời qua Telegram và ghi vào khung chat app
  global.__tony = JSON.stringify({ tra_loi: "Ok anh.", viec_moi: [], gui_phong: [], lenh: null });
  await engX2.onTelegram({ kind: "message", text: "cảm ơn em" }); await engX2.idle();
  assert.equal(lastX().text, "🤖 Ok anh.");
  assert.ok(sX.chat.some((m) => m.ai === "sep" && m.kenh === "telegram" && m.noi_dung === "cảm ơn em") && sX.chat.some((m) => m.ai === "tony" && m.kenh === "telegram" && m.noi_dung === "🤖 Ok anh."), "ghi lại hội thoại Telegram");
  delete global.__tony;

  // 28. File kế hoạch: phòng kế hoạch tuần có quyền SỬA Google Sheets; phòng nào bị chặn công cụ thì Sếp được báo ngay
  const P = require("../lib/prompts");
  const kh = P.ROOM_TASK["lap-ke-hoach"];
  for (const tool of ["update_values", "append_values", "insert_dimension", "update_spreadsheet", "batch_clear_values"]) assert.ok(kh.tools.includes(`mcp__claude_ai_Google_Sheets__${tool}`), `kế hoạch tuần có quyền ${tool}`);
  assert.ok(/SỬA NỘI DUNG file kế hoạch/.test(kh.rule4) && /không đổi tên, di chuyển, xóa, chia sẻ/i.test(kh.rule4), "quyền sửa có giới hạn");
  assert.ok(P.ROOM_TASK["ke-hoach-thang"].tools.includes("mcp__claude_ai_Google_Sheets__update_values"), "kế hoạch tháng vẫn ghi được");
  global.__denied = ["mcp__claude_ai_Google_Sheets__update_values"];
  const kt = sX.insert({ title: "Chỉnh plan T12", brand: "HFP", pipeline: ["lap-ke-hoach", "nha-sep", "tach-viec"] });
  for (let i = 0; i < 3 && sX.rows.get(kt.id).room === "lap-ke-hoach"; i++) { await engX2.tick(); await engX2.idle(); }
  delete global.__denied;
  assert.ok(tgX.sent.some((m) => (m.text || "").includes("bị chặn công cụ") && (m.text || "").includes("Google_Sheets · update_values")), "báo Sếp khi phòng bị chặn công cụ");
  assert.ok(sX.events.some((e) => e.kind === "bi-chan" && e.id === kt.id));
  assert.match(Tony.explainError("Claude requested permissions to use x, but you haven't granted it yet"), /thiếu quyền/);

  // 29. Chưa có ổ Google Drive (G:): việc video giữ trong hàng chờ (không chạy thử rồi hỏi Sếp), tự mở Drive, báo Sếp một lần; ổ có lại thì làm tiếp
  let drive = false, launches = 0, clock29 = clockX;
  const tg29 = fakeTg(), s29 = fakeStore();
  const e29 = createEngine({ store: s29, tg: tg29, runner: fakeRunner([]), cfg: cfgX, meta, log: () => {}, now: () => clock29, driveExists: () => drive, launchDrive: () => { launches++; return true; } });
  const v29 = s29.insert({ title: "Dựng video buổi tập", brand: "HFP", pipeline: ["edit-video", "nha-sep"] });
  const w29 = s29.insert({ title: "Bài viết", brand: "HFP", pipeline: ["viet-content", "nha-sep"] });
  for (let i = 0; i < 3; i++) { await e29.tick(); await e29.idle(); clock29 += 60000; }
  assert.equal(s29.rows.get(v29.id).status, "cho", "video không chạy khi chưa có ổ G:");
  assert.notEqual(s29.rows.get(w29.id).room, "viet-content", "phòng không cần Drive vẫn làm");
  assert.equal(launches, 1, "tự mở Google Drive (không mở liên tục)");
  assert.equal(tg29.sent.filter((m) => (m.text || "").includes("chưa có ổ Google Drive")).length, 1, "báo Sếp đúng một lần");
  drive = true; clock29 += 60000;
  await e29.tick(); await e29.idle();
  assert.notEqual(s29.rows.get(v29.id).room, "edit-video", "ổ có lại → phòng video làm tiếp");
  assert.ok(tg29.sent.some((m) => (m.text || "").includes("đã có lại")));
  assert.match(Tony.explainError("máy hiện không có ổ G: (Google Drive for desktop chưa chạy"), /Google Drive trên máy chưa chạy/);

  // 30. Lên lịch / Base dừng giữa lô: lượt sau biết mục nào đã xong (theo phiên bản phiếu), mục nào phải đối chiếu; đổi lịch sau khi duyệt → duyệt lại
  const { phieuVersion } = require("../lib/prompts");
  const s30 = fakeStore(), tg30 = fakeTg(); const run30 = fakeRunner(["hoi", "ok"]); const seen30 = [];
  const e30 = createEngine({ store: s30, tg: tg30, runner: async (o) => { seen30.push(o.prompt); return run30(o); }, cfg: cfgX, meta, log: () => {}, now: () => clockX, driveExists: () => true });
  const phieu = "# Phiếu đăng\n| FB Reels | HT Fitness Active | 10/12 19:30 |";
  const p30 = s30.insert({ title: "Đăng 2 reel", brand: "HFA", pipeline: ["dang-bai", "nha-sep", "dang-bai-lich", "phieu-base-xong"], step: 2, lich_dang: { trang: ["HT Fitness Active"], gio: null },
    outputs: { "dang-bai": { text: phieu, at: new Date(clockX).toISOString(), lich: { trang: ["HT Fitness Active"], gio: null } } } });
  const ver = phieuVersion(s30.rows.get(p30.id));
  global.__thaotac = { room: "dang-bai-lich", muc: [{ muc: "facebook-reels|HT Fitness Active|Reel 1", phieu_ver: ver, trang_thai: "xong", link: "https://fb.com/r1" }, { muc: "facebook-reels|HT Fitness Active|Reel 2", phieu_ver: ver, trang_thai: "bat-dau" }] };
  await e30.tick(); await e30.idle(); // lượt 1 dừng giữa lô (hỏi Sếp)
  delete global.__thaotac;
  assert.ok(seen30[0].includes(`phiên bản phiếu ${ver}`) && seen30[0].includes("thao-tac.json"), "phòng biết phiên bản phiếu đã duyệt + quy tắc ghi tiến độ");
  await e30.boss.answer(p30.id, "xong"); await e30.tick(); await e30.idle();
  assert.ok(seen30[1].includes("ĐÃ XONG, KHÔNG làm lại: facebook-reels|HT Fitness Active|Reel 1 (https://fb.com/r1)") && seen30[1].includes("CẦN ĐỐI CHIẾU trên nền tảng trước") && seen30[1].includes("Reel 2"), "lượt chạy lại không lặp mục đã xong, đối chiếu mục dở");
  // Đổi Page sau khi duyệt → không đăng, quay lại lập phiếu
  s30.rows.get(p30.id).status = "huy";
  const p31 = s30.insert({ title: "Đăng bài đổi Page", brand: "HFA", pipeline: ["dang-bai", "nha-sep", "dang-bai-lich"], step: 2, lich_dang: { trang: ["The Legend Gym"], gio: null },
    outputs: { "dang-bai": { text: phieu, at: new Date(clockX).toISOString(), lich: { trang: ["HT Fitness Active"], gio: null } } } });
  const n30 = seen30.length; await e30.tick(); await e30.idle();
  assert.equal(seen30.length, n30, "không gọi Claude đăng theo phiếu cũ");
  assert.equal(s30.rows.get(p31.id).room, "dang-bai", "đổi lịch sau duyệt → quay lại lập phiếu");
  assert.match(s30.rows.get(p31.id).boss_note, /duyệt lại/);

  // 31. Tách việc: worker dừng sau khi Supabase đã tạo việc nhưng trước khi ghi tien-do.json → chạy lại không tạo trùng
  const planF = path.join(cfgX.outputRoot, "ke-hoach-31.json");
  fs.writeFileSync(planF, JSON.stringify({ viec: [{ title: "Bài A", brand: "HFP", quy_trinh: "bai-viet" }, { title: "Bài B", brand: "HFP", quy_trinh: "bai-viet" }] }));
  const k31 = s30.insert({ title: "Kế hoạch tuần 31", brand: "HFP", pipeline: ["lap-ke-hoach", "nha-sep", "tach-viec"], step: 2, status: "cho", outputs: { "lap-ke-hoach": { text: "kh", files: [{ name: "ke-hoach.json", local: planF }] } } });
  s30.rows.get(k31.id).status = "cho"; s30.rows.get(k31.id).room = "tach-viec"; s30.rows.get(p31.id).status = "huy";
  await e30.tick(); await e30.idle();
  const count31 = () => [...s30.rows.values()].filter((x) => /^Bài [AB]$/.test(x.title)).length;
  assert.equal(count31(), 2);
  const tachDir = path.join(cfgX.outputRoot, fs.readdirSync(cfgX.outputRoot).find((d) => d.endsWith(`_${k31.id}`) && d.includes("ke-hoach-tuan-31")), "tach-viec");
  fs.unlinkSync(path.join(tachDir, "tien-do.json")); // mất tiến độ trên máy
  Object.assign(s30.rows.get(k31.id), { step: 2, status: "cho", room: "tach-viec" });
  await e30.tick(); await e30.idle();
  assert.equal(count31(), 2, "tách việc chạy lại không tạo trùng");
  // Kế hoạch chỉ cập nhật plan (viec rỗng) → tách việc xong, không lỗi, không tạo việc
  const planE = path.join(cfgX.outputRoot, "ke-hoach-rong.json");
  fs.writeFileSync(planE, JSON.stringify({ viec: [], ghi_chu: "đã giao riêng" }));
  const kE = s30.insert({ title: "Cập nhật plan rỗng", brand: "HFP", pipeline: ["lap-ke-hoach", "nha-sep", "tach-viec"], step: 2, status: "cho", outputs: { "lap-ke-hoach": { text: "kh", files: [{ name: "ke-hoach.json", local: planE }] } } });
  Object.assign(s30.rows.get(kE.id), { status: "cho", room: "tach-viec" });
  await e30.tick(); await e30.idle();
  assert.notEqual(s30.rows.get(kE.id).status, "loi", "kế hoạch rỗng không báo lỗi");
  assert.deepEqual(s30.rows.get(kE.id).outputs["tach-viec"].created, []);

  // 32. Bàn giao gọn: Design chỉ nhận mục cần dùng; Lên lịch nhận nguyên văn phiếu (caption dài không bị cắt), phòng khác chỉ tóm tắt + đường dẫn
  const { buildPrompt: bp } = require("../lib/prompts");
  const longCap = "Caption đã duyệt: " + "giữ nguyên từng chữ có dấu, link https://ht.vn/x?y=1. ".repeat(250);
  const vc = ["# Bài", "## Tiêu đề / hook", "Hook ABC", "## Bài viết", "THÂN BÀI DÀI KHÔNG CẦN CHO DESIGN", "## Gợi ý hình ảnh", "Chữ lớn -30%"].join(String.fromCharCode(10));
  const mk = (room, step, outputs) => bp({ task: { id: 99, title: "x", brand: "HFP", urgency: 3, pipeline: ["viet-content", "nha-sep", "design-anh", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"], step, outputs, brief: "b" }, room, roomName: room, dir: "C:/tmp/99/" + room, rooms: meta.rooms, brands: meta.brands, urgency: meta.urgency, library: [], meta });
  const pd = mk("design-anh", 2, { "viet-content": { text: vc, summary: "bài" } });
  assert.ok(pd.includes("Hook ABC") && pd.includes("Chữ lớn -30%") && !pd.includes("THÂN BÀI DÀI"), "Design chỉ nhận headline + gợi ý hình ảnh");
  const pl = mk("dang-bai-lich", 6, { "viet-content": { text: vc, summary: "bài viết xong" }, "design-anh": { text: "ảnh", summary: "1 ảnh", files: [{ local: "C:/tmp/99/design-anh/a.png" }] }, "dang-bai": { text: "# Phiếu" + String.fromCharCode(10) + longCap, summary: "phiếu" } });
  assert.ok(pl.includes(longCap), "phiếu + caption dài giữ nguyên, không cắt");
  assert.ok(!pl.includes("THÂN BÀI DÀI") && !pl.includes("_dau-vao/viet-content.md") && !pl.includes("C:/tmp/99/design-anh/a.png"), "khâu đăng chỉ đọc đúng phiếu; không nạp lại phần khác");
  // Việc cũ chưa có dữ liệu bàn giao có cấu trúc vẫn chạy (không có mục ## → lấy nguyên văn)
  const old = mk("design-anh", 2, { "viet-content": { text: "Bài cũ không có mục", summary: "" } });
  assert.ok(old.includes("Bài cũ không có mục"));

  // 33. Phiếu đăng lập bằng code khi đủ dữ liệu (không gọi Claude); thiếu Page / nhiều Page → vẫn để phòng làm
  const s33 = fakeStore(), tg33 = fakeTg(); let calls33 = 0; const run33 = fakeRunner([]);
  const e33 = createEngine({ store: s33, tg: tg33, runner: async (o) => { calls33++; return run33(o); }, cfg: cfgX, meta, log: () => {}, now: () => clockX, driveExists: () => true });
  const img33 = path.join(cfgX.outputRoot, "anh-33.png"); fs.writeFileSync(img33, "x");
  const cap33 = "Hook ưu đãi\n\nThân bài có dấu, link https://ht.vn/uu-dai?x=1 " + "nội dung dài ".repeat(300) + "\nHotline 0900 000 000";
  const vc33 = ["# Bài", "## Tiêu đề / hook", "Hook", "## Bài viết", cap33, "## Hashtag", "#HTFitness #HFA", "## Gợi ý hình ảnh", "x"].join("\n");
  const gio33 = new Date(clockX + 2 * 864e5).toISOString();
  const t33 = s33.insert({ title: "Bài ưu đãi HFA", brand: "HFA", pipeline: ["viet-content", "nha-sep", "design-anh", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"], step: 4,
    lich_dang: { trang: ["FB · HT Fitness Active"], gio: gio33 },
    outputs: { "viet-content": { text: vc33, at: gio33 }, "design-anh": { text: "ảnh", files: [{ name: "anh-33.png", local: img33 }], at: gio33 } } });
  await e33.tick(); await e33.idle();
  const ph33 = s33.rows.get(t33.id).outputs["dang-bai"];
  assert.equal(calls33, 0, "đủ dữ liệu → không gọi Claude");
  assert.ok(ph33 && ph33.lap_bang === "code" && ph33.text.includes(cap33) && ph33.text.includes("#HTFitness #HFA") && ph33.text.includes("FB · HT Fitness Active") && ph33.text.includes("anh-33.png"), "phiếu có caption nguyên văn, Page, file");
  assert.equal(s33.rows.get(t33.id).room, "nha-sep", "phiếu tự lập vẫn chờ Sếp duyệt");
  assert.deepEqual(ph33.lich, { trang: ["FB · HT Fitness Active"], gio: gio33 }, "lưu lịch lúc lập phiếu để đối chiếu khi đăng");
  const t33b = s33.insert({ title: "Bài 2 Page", brand: "HFP", pipeline: ["viet-content", "nha-sep", "dang-bai", "nha-sep"], step: 2,
    lich_dang: { trang: ["FB · HT Fitness Private", "FB · HFP Times"], gio: gio33 }, outputs: { "viet-content": { text: vc33, at: gio33 } } });
  await e33.tick(); await e33.idle();
  assert.equal(calls33, 1, "nhiều Page (cần caption riêng) → phòng Đăng bài (Claude) lập phiếu");
  // Sổ token: lượt không có số liệu → "không đo được", không thành 0; sổ cũ vẫn đọc được; lượt code tính riêng
  const rows33 = [
    { at: clockX, task: 1, room: "viet-content", ok: true, secs: 60, costUsd: 0.2, tokens: { in: 1000, out: 500, cacheRead: 9000, cacheWrite: 200 } }, // dòng sổ cũ
    { at: clockX, task: 2, room: "edit-video", result: "timeout", ok: false, secs: 600, costUsd: null, tokens: null, attempt: 1 },
    { at: clockX, task: 2, room: "edit-video", result: "ok", ok: true, secs: 300, costUsd: 1, tokens: { in: 4000, out: 1000, cacheRead: null, cacheWrite: null }, attempt: 2, flow: "video" },
    { at: clockX, task: 3, room: "dang-bai", result: "code", ok: true, secs: 0, tokens: null },
  ];
  const rp33 = Tony.usageReport(rows33, clockX, (k) => k, cfgX), tx33 = Tony.usageText(rp33, (k) => k);
  assert.equal(rp33.today.runs, 3, "lượt code không tính là lượt Claude");
  assert.equal(rp33.today.tok, 1700 + 5000, "chỉ cộng token đo được");
  assert.ok(tx33.includes("+1 lượt không đo được") && tx33.includes("quá giờ 1") && tx33.includes("chạy lại 1") && tx33.includes("Bớt được: 1 lượt"), "báo cáo đúng kết quả từng lượt");
  assert.ok(tx33.includes("Token / việc hoàn thành") && tx33.includes("edit-video ~5k (1 việc)") && tx33.includes("video ~5k"), "token / việc hoàn thành theo phòng và quy trình");
  assert.ok(/Ước tính theo giá API \(không phải tiền gói Claude\)/.test(tx33));
  const tx0 = Tony.usageText(Tony.usageReport([{ at: clockX, task: 9, room: "x", result: "loi", tokens: null }], clockX, (k) => k, cfgX));
  assert.ok(tx0.includes("token: không đo được") && !tx0.includes("0 token"), "không đo được thì không hiện 0");

  // 34. Đọc ít dữ liệu hơn: báo cáo tuần chỉ đúng brand + kỳ; đa brand vẫn đủ; Săn xu hướng không bắt đọc mọi sổ tay;
  //     tư liệu ghim lọc theo phòng; sổ tay trích đúng mục và tự làm mới khi file gốc đổi
  const st34 = path.join(cfgX.outputRoot, "so-tay-34"); fs.mkdirSync(st34, { recursive: true });
  const hb = (b) => [`# ${b} agent`, "## 1. Nhiệm vụ và phạm vi", "phạm vi", "## 3. Thứ tự ưu tiên và cách đọc nguồn", "nguồn", "## 6. Báo cáo thứ Hai", `báo cáo ${b}`, "## 7. Sự thật thương mại", "giá, claim", "## 7b. Skill tích hợp", "### Chọn skill viết", "skill viết", "### Thiết kế ảnh", "thiết kế", "### Đăng và hẹn giờ", "đăng", "## 9. Lịch sử nội bộ dài", "x ".repeat(4000)].join("\n");
  for (const b of ["HFA", "HFP", "TLG"]) fs.writeFileSync(path.join(st34, `${b}_AGENT.md`), hb(b));
  const cfg34 = { ...cfgX, agentDocsRoot: st34, outputRoot: fs.mkdtempSync(path.join(os.tmpdir(), "vp-34-")) };
  const meta34 = { ...meta, soTay: { HFA: "HFA_AGENT.md", HFP: "HFP_AGENT.md", TLG: "TLG_AGENT.md" } };
  const s34 = fakeStore(); const seen34 = [];
  const e34 = createEngine({ store: s34, tg: fakeTg(), runner: async (o) => { seen34.push({ prompt: o.prompt, cwd: o.cwd }); return fakeRunner([])(o); }, cfg: cfg34, meta: meta34, log: () => {}, now: () => clockX, driveExists: () => true });
  const dayAgo = (n) => new Date(clockX - n * 864e5).toISOString();
  const posted = (brand, n) => s34.insert({ title: `Bài ${brand} ${n} ngày trước`, brand, pipeline: ["dang-bai-lich"], step: 1, created_at: dayAgo(n + 1), updated_at: dayAgo(0),
    lich_dang: { trang: ["FB"], gio: dayAgo(n) }, outputs: { "dang-bai-lich": { text: "x".repeat(3000), summary: "đã hẹn", at: dayAgo(n + 1), posts: [{ trang: "FB", link: `https://fb.com/${brand}${n}`, gio_dang: dayAgo(n), trang_thai: "da-dang" }] } } });
  posted("HFA", 2); posted("HFA", 10); posted("HFA", 40); posted("HFP", 2); posted("TLG", 3);
  s34.insert({ title: "Báo cáo tuần HFA", brand: "HFA", pipeline: ["bao-cao"] });
  await e34.tick(); await e34.idle();
  const data34 = JSON.parse(fs.readFileSync(path.join(seen34[0].cwd, "du-lieu-van-phong.json"), "utf8"));
  const links = data34.viec.flatMap((v) => (v.bai_dang || []).map((p) => p.link));
  assert.ok(data34.viec.every((v) => v.brand === "HFA"), "báo cáo HFA không lấy brand khác");
  assert.deepEqual(links.sort(), ["https://fb.com/HFA10", "https://fb.com/HFA2"], "kỳ báo cáo 7 ngày + kỳ đối chiếu 7 ngày trước, theo giờ đăng; bỏ bài 40 ngày");
  assert.ok(data34.ky.tu && data34.ky.doi_chieu && data34.pham_vi.brand[0] === "HFA" && /mặc định/.test(data34.ky.nguon), "ghi rõ kỳ + phạm vi được chọn");
  assert.ok(!JSON.stringify(data34).includes("x".repeat(500)), "không xuất toàn văn kết quả phòng vào JSON");
  assert.ok(data34.viec.every((v) => v.thu_muc), "có đường dẫn để mở toàn văn khi cần");
  const pBc = seen34[0].prompt;
  assert.ok(/HFA_AGENT/.test(pBc) && !/HFP_AGENT|TLG_AGENT/.test(pBc), "báo cáo HFA chỉ nhận sổ tay HFA");
  const ex34 = /- HFA: (\S+--bao-cao\.md)/.exec(pBc);
  assert.ok(ex34 && fs.readFileSync(ex34[1], "utf8").includes("báo cáo HFA") && !fs.readFileSync(ex34[1], "utf8").includes("x x x x x"), "sổ tay trích đúng mục báo cáo, bỏ phần không liên quan");
  // file gốc đổi → bản trích tự làm mới
  fs.writeFileSync(path.join(st34, "HFA_AGENT.md"), hb("HFA").replace("báo cáo HFA", "báo cáo HFA bản mới"));
  const later = new Date(Date.now() + 5000); fs.utimesSync(path.join(st34, "HFA_AGENT.md"), later, later);
  s34.insert({ title: "Báo cáo tuần HFA lần 2", brand: "HFA", pipeline: ["bao-cao"] });
  await e34.tick(); await e34.idle();
  assert.ok(fs.readFileSync(ex34[1], "utf8").includes("bản mới"), "bản trích tự làm mới khi sổ tay gốc đổi");
  // Đa brand khi yêu cầu ghi "tất cả"
  s34.insert({ title: "Báo cáo tuần chung", brand: "HFA", pipeline: ["bao-cao"], brief: "tất cả brand" });
  await e34.tick(); await e34.idle();
  const data34b = JSON.parse(fs.readFileSync(path.join(seen34[2].cwd, "du-lieu-van-phong.json"), "utf8"));
  assert.deepEqual([...new Set(data34b.viec.map((v) => v.brand))].sort(), ["HFA", "HFP", "TLG"], "việc đa brand vẫn đủ dữ liệu");
  // Săn xu hướng: không bắt đọc sổ tay từ đầu
  s34.insert({ title: "Săn xu hướng", brand: "HFP", pipeline: ["xu-huong", "nha-sep", "tach-viec"] });
  await e34.tick(); await e34.idle();
  const pXh = seen34[3].prompt;
  assert.ok(/KHÔNG đọc từ đầu/.test(pXh) && !/Sổ tay vận hành Sếp viết — đọc trước khi làm/.test(pXh), "Săn xu hướng không bắt đọc tất cả sổ tay");
  // Ghim lọc theo phòng
  const { pinnedFor } = require("../lib/prompts");
  const lib34 = [{ count: 4, pinned: ["C:/tv/HFA/logo__logo_1.md", "C:/tv/HFA/ke-hoach__kh-t12_2.md", "C:/tv/HFA/usp__usp_3.md", "C:/tv/HFA/nguon__nguon_4.md"] }];
  assert.deepEqual(pinnedFor(lib34, "design-anh").map((p) => path.basename(p)), ["logo__logo_1.md", "usp__usp_3.md"]);
  assert.deepEqual(pinnedFor(lib34, "bao-cao").map((p) => path.basename(p)), ["ke-hoach__kh-t12_2.md"]);
  assert.deepEqual(pinnedFor(lib34, "xu-huong").map((p) => path.basename(p)), ["nguon__nguon_4.md"]);
  // Sổ đo: ghi độ dài lời dặn, kỳ + số bản ghi, sổ tay gợi ý
  const row34 = e34.ledger.read(0).filter((r) => r.room === "bao-cao").pop();
  assert.ok(row34.prompt_ky_tu > 0 && row34.du_lieu && row34.du_lieu.ban_ghi >= 1 && Array.isArray(row34.so_tay_goi_y), "sổ ghi số đo đầu vào");

  // 35. Lỗi "kết nối Google Drive" 07/12/2026: phòng Design / Viết content nhận link Drive nhưng không có quyền đọc Google, không đọc được ổ G:.
  // Giờ mọi phòng: công cụ ĐỌC Google (Drive, Docs, Sheets) + ổ Drive đồng bộ + quy tắc 8; quyền ghi vẫn chỉ phòng kế hoạch / brief.
  const fs35 = require("fs"), os35 = require("os");
  const drive35 = fs35.mkdtempSync(path.join(os35.tmpdir(), "vp-drive-"));
  const hx35 = [];
  const e35 = createEngine({ store, tg, runner: (o) => { hx35.push(o); return fakeRunner(["ok"])(o); }, cfg: { ...cfg, driveRoot: drive35 }, meta, log: () => {} });
  store.insert({ title: "Album ảnh", brand: "HFP", urgency: 1, brief: "Ảnh ở https://drive.google.com/drive/folders/1L-IOo", pipeline: ["design-anh", "nha-sep"] });
  await e35.tick(); await e35.idle();
  const r35 = hx35[0];
  for (const tool of ["Google_Drive__search_files", "Google_Drive__download_file_content", "Google_Docs__read_doc", "Google_Sheets__get_values"]) assert.ok(r35.tools.includes(`mcp__claude_ai_${tool}`), `design-anh đọc được ${tool}`);
  assert.ok(!r35.tools.some((x) => /update|create|copy|append|trash|share|clear|insert/.test(x)), "design-anh chỉ đọc Google, không ghi");
  assert.ok(r35.extraDirs.includes(drive35), "design-anh đọc được ổ Drive đồng bộ");
  assert.ok(/8\. Link Google/.test(r35.prompt) && r35.prompt.includes("NGUYÊN VĂN") && r35.prompt.includes(drive35.split(path.sep).join("/")), "quy tắc 8: connector → ổ đồng bộ → mới hỏi Sếp");
  const { parseMcpList } = require("../lib/claude");
  const ok3 = "claude.ai Google Docs: u - √ Connected\nclaude.ai Google Sheets: u - √ Connected";
  assert.equal(parseMcpList(`claude.ai Google Drive: u - √ Connected\n${ok3}`).ok, true);
  assert.deepEqual(parseMcpList(`claude.ai Google Drive: u - ! Needs authentication\n${ok3}`).bad, ["Google Drive: ! Needs authentication"]);
  assert.equal(parseMcpList(ok3).bad[0], "Google Drive: chưa kết nối trong claude.ai");
  assert.match(Tony.explainError("Google Drive: invalid_grant, token expired"), /kết nối lại/);
  assert.match(Tony.explainError("Drive trả 404 File not found"), /chia sẻ/);

  console.log("✓ Tất cả 36 kịch bản chạy đúng");
}

if (require.main === module) run().catch((e) => { console.error("✗", e); process.exit(1); });
module.exports = { fakeStore, fakeTg, fakeRunner };
