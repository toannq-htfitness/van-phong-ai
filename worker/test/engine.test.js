"use strict";
// Chạy thử toàn bộ quy trình không cần Supabase / Telegram / Claude: node test/engine.test.js
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createEngine } = require("../lib/engine");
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
    insert(t) { const r = norm({ id: ++seq, step: 0, status: "cho", urgency: 3, outputs: {}, attempts: 0, brief: "", created_at: new Date().toISOString(), ...t }); rows.set(r.id, r); return clone(r); },
    async nextTask(rooms) { return clone([...rows.values()].filter((t) => t.status === "cho" && rooms.includes(t.room)).sort((a, b) => a.urgency - b.urgency || a.id - b.id)[0] || null); },
    async claim(id) { const t = rows.get(id); if (!t || t.status !== "cho") return null; t.status = "dang-lam"; t.locked_at = new Date().toISOString(); return clone(t); },
    async patch(id, f, where = {}) { const t = rows.get(id); if (!t || !match(t, where)) return null; const old = clone(t); Object.assign(t, clone(f)); norm(t, old); return clone(t); },
    async get(id) { return rows.has(id) ? clone(rows.get(id)) : null; },
    async list(filter) { const st = (filter.status || "").replace(/^eq\./, ""); return [...rows.values()].filter((t) => !st || st.startsWith("in.") || t.status === st).map(clone); },
    async listStale(min) { const cut = Date.now() - min * 60000; return [...rows.values()].filter((t) => t.status === "dang-lam" && Date.parse(t.locked_at) <= cut).map(clone); },
    async event(id, kind, room, msg) { events.push({ id, kind, room, msg }); },
    async upload(p) { return p; },
  };
}

function fakeTg() { const sent = []; return { enabled: true, sent, async send(text, buttons, opts) { sent.push({ text, buttons, opts }); }, async sendPhotos(files) { sent.push({ photos: files }); }, async sendVideo(file) { sent.push({ video: file }); return true; } }; }

// Claude giả: viết ket-qua.md (và ảnh) theo kịch bản
function fakeRunner(script) {
  return async ({ prompt, cwd }) => {
    const room = path.basename(cwd);
    const act = script.shift() || "ok";
    fs.writeFileSync(path.join(cwd, "_prompt.txt"), prompt);
    if (act === "hoi") { fs.writeFileSync(path.join(cwd, "can-sep.md"), "Ảnh dọc hay vuông? a) 1080x1080 b) 1080x1350"); return { ok: true, summary: "Hỏi Sếp", secs: 1 }; }
    if (act === "loi") return { ok: false, error: "Claude báo lỗi: thử", secs: 1 };
    if (act === "rong") return { ok: true, summary: "quên ghi file", secs: 1 };
    fs.writeFileSync(path.join(cwd, "ket-qua.md"), `# Kết quả ${room}\nNội dung ${room}`);
    if (room === "design-anh") { fs.writeFileSync(path.join(cwd, "anh-1.png"), Buffer.from([137, 80, 78, 71])); fs.writeFileSync(path.join(cwd, "preview_anh-1.jpg"), "x"); }
    if (room === "edit-video") { fs.writeFileSync(path.join(cwd, "clip.mp4"), "x"); fs.writeFileSync(path.join(cwd, "clip_preview.mp4"), "x"); fs.writeFileSync(path.join(cwd, "clip_cover.jpg"), "x"); }
    return { ok: true, summary: `${room} xong`, secs: 2, costUsd: 0.1 };
  };
}

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-test-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, videoExportRoot: path.join(tmp, "Video xuat ra"), imageExportRoot: path.join(tmp, "Anh final"), appUrl: "https://vi-du.github.io/van-phong-ai/", quietHours: [0, 0] };
  const meta = loadRooms();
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
  assert.ok(msg && msg.buttons[0][0].callback_data === `ok:${b.id}`, "tin nhắc có nút Duyệt");
  assert.ok(store.rows.get(b.id).last_reminded_at);
  const n = tg.sent.length; await eng.remind(); assert.equal(tg.sent.length, n, "không nhắc lại ngay");

  // 3. Sếp yêu cầu sửa qua Telegram (reply) → quay lại phòng viết, có ghi chú
  await eng.onTelegram({ kind: "callback", data: `sua:${b.id}` });
  await eng.onTelegram({ kind: "message", text: "Hook mạnh hơn, thêm giá", replyTo: `Ghi chú sửa cho việc #${b.id}` });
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
  await eng.onTelegram({ kind: "callback", data: `ok:${b.id}` });
  assert.equal(store.rows.get(b.id).status, "xong");

  // 6. Việc a đi hết: viết → duyệt → design (có ảnh) → duyệt → xong
  await step(); await eng.boss.approve(a.id);
  assert.equal(store.rows.get(a.id).room, "design-anh");
  await step();
  const ta = store.rows.get(a.id);
  assert.equal(ta.room, "nha-sep"); assert.equal(ta.outputs["design-anh"].files[0].name, "anh-1.png");
  assert.equal(ta.outputs["design-anh"].files[0].storage, `${a.id}/design-anh/anh-1.png`);
  const designPrompt = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${a.id}`)), "design-anh", "_prompt.txt"), "utf8");
  assert.match(designPrompt, /Kết quả các phòng trước[\s\S]*Nội dung viet-content/, "design nhận bài viết đã duyệt");
  await eng.remind();
  assert.ok(tg.sent.some((m) => m.photos && m.photos[0].endsWith("anh-1.png")), "gửi ảnh lên Telegram để duyệt");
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

  // 9. Việc bắt đầu bằng Nhà Sếp (cần anh gửi source) → "Gửi dữ liệu" → sang phòng
  const e = store.insert({ title: "Ảnh từ source quay", brand: "HFP", pipeline: ["nha-sep", "design-anh", "nha-sep"], brief: "Gửi link Drive source" });
  assert.equal(e.status, "cho-sep"); assert.equal(eng.kindOf(e), "nhap");
  await eng.onTelegram({ kind: "message", text: "https://drive.google.com/x", replyTo: `Trả lời cho việc #${e.id}` });
  assert.equal(store.rows.get(e.id).room, "design-anh"); assert.equal(store.rows.get(e.id).boss_note, "https://drive.google.com/x");

  // 10. Video + đăng: dựng video → gửi bản xem trước → phiếu đăng (cảnh báo, nút "Duyệt & cho đăng") → lên lịch qua Chrome
  const calls = [];
  const rec = (o) => { calls.push({ room: path.basename(o.cwd), chrome: o.chrome, dirs: o.extraDirs }); return fakeRunner(["ok"])(o); };
  const eng4 = createEngine({ store, tg, runner: rec, cfg, meta, log: () => {} });
  const v = store.insert({ title: "Video thử", brand: "TLG", urgency: 1, pipeline: ["edit-video", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"] });
  await eng4.tick(); await eng4.idle();
  const tv = store.rows.get(v.id);
  assert.deepEqual(tv.outputs["edit-video"].files.map((f) => f.name).sort(), ["clip.mp4", "clip_cover.jpg", "clip_preview.mp4"]);
  assert.ok(tv.outputs["edit-video"].files.find((f) => f.name === "clip_cover.jpg").storage, "ảnh bìa tải lên để xem trên app");
  await eng4.remind();
  assert.ok(tg.sent.some((m) => m.video && m.video.endsWith("clip_preview.mp4")), "gửi bản xem trước, không gửi bản đầy đủ");
  assert.equal(calls[0].chrome, false);
  const ex = tv.outputs["edit-video"].export;
  assert.ok(ex && ex.dir.startsWith(cfg.videoExportRoot) && /_TLG_video-thu$/.test(ex.dir), "thư mục thành phẩm <ngày>_<BRAND>_<chủ-đề>");
  assert.deepEqual(fs.readdirSync(ex.dir).sort(), ["PHIEU-DUYET.md", "clip.mp4", "clip_cover.jpg", "clip_preview.mp4"]);
  await eng4.cleanPreviews();
  assert.ok(fs.existsSync(path.join(ex.dir, "clip_preview.mp4")), "chưa duyệt thì giữ preview");
  await eng4.boss.approve(v.id);
  await eng4.cleanPreviews();
  assert.deepEqual(fs.readdirSync(ex.dir).sort(), ["PHIEU-DUYET.md", "clip.mp4", "clip_cover.jpg"], "duyệt xong: xóa preview, giữ bản đầy đủ");
  await eng4.tick(); await eng4.idle();
  const pPhieu = fs.readFileSync(path.join(tmp, fs.readdirSync(tmp).find((d) => d.endsWith(`_${v.id}`)), "dang-bai", "_prompt.txt"), "utf8");
  assert.match(pPhieu, /File: .*clip\.mp4/, "phòng lập phiếu thấy đường dẫn file video");
  assert.match(pPhieu, /Không đăng bài/, "lập phiếu: vẫn cấm đăng");
  await eng4.remind();
  const phieuMsg = tg.sent.filter((m) => m.text && m.text.includes(`#${v.id}`)).pop();
  assert.match(phieuMsg.text, /PHIẾU ĐĂNG/); assert.equal(phieuMsg.buttons[0][0].text, "Duyệt & cho đăng");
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
  const k3 = store.insert({ title: "Bài thường", brand: "HFP", urgency: 3, pipeline: ["viet-content", "nha-sep"] });
  while (await eng5.tick()) { /* nhận hết chỗ trống */ }
  assert.equal(store.rows.get(k1.id).status, "dang-lam");
  assert.equal(store.rows.get(k2.id).status, "cho", "Chrome đang bận thì việc Chrome thứ hai chờ");
  assert.equal(store.rows.get(k3.id).status, "dang-lam", "việc không cần Chrome vẫn chạy");
  rel.forEach((f) => f()); rel = []; await new Promise((r) => setTimeout(r, 20)); await eng5.idle();
  await eng5.tick(); assert.equal(store.rows.get(k2.id).status, "dang-lam"); rel.forEach((f) => f()); await new Promise((r) => setTimeout(r, 20)); await eng5.idle();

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
  assert.match(pb[0].prompt, /tạo MỘT ticket mới/); assert.match(pb[0].prompt, /không tạo trùng/); assert.doesNotMatch(pb[0].prompt, /4\. Không đăng bài/);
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

  console.log("✓ Tất cả 16 kịch bản chạy đúng");
}

run().catch((e) => { console.error("✗", e); process.exit(1); });
