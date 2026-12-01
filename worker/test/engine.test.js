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
    async listStale() { return []; },
    async event(id, kind, room, msg) { events.push({ id, kind, room, msg }); },
    async upload(p) { return p; },
  };
}

function fakeTg() { const sent = []; return { enabled: true, sent, async send(text, buttons, opts) { sent.push({ text, buttons, opts }); }, async sendPhotos(files) { sent.push({ photos: files }); } }; }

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
    if (room === "design-anh") fs.writeFileSync(path.join(cwd, "anh-1.png"), Buffer.from([137, 80, 78, 71]));
    return { ok: true, summary: `${room} xong`, secs: 2, costUsd: 0.1 };
  };
}

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-test-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, appUrl: "https://vi-du.github.io/van-phong-ai/", quietHours: [0, 0] };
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

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("✓ Tất cả 9 kịch bản chạy đúng");
}

run().catch((e) => { console.error("✗", e); process.exit(1); });
