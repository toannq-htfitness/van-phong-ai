"use strict";
// Máy giọng VoiceStudio (14/12/2026, việc #23 bị chặn 5 lần): việc Edit video cần giọng máy chỉ giao phòng khi máy giọng chạy;
// phòng báo lỗi máy giọng thì giữ việc chờ máy, không hỏi Sếp; tự giao lại tối đa voiceRetry lần rồi mới hỏi Sếp.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");

const LOI = "MÁY GIỌNG: chưa chạy\nVoiceStudio backend not reachable at http://localhost:3900 (stage: setup_required)";

function make(t, { up = false, script = [], candidates = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "may-giong-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg(), meta = loadRooms(), calls = [], st = { up, launches: 0, clock: Date.parse("2026-12-14T08:00:00Z") };
  if (candidates) store.queueCandidates = async (rooms) => [...store.rows.values()].filter((x) => x.status === "cho" && rooms.includes(x.room)).map((x) => JSON.parse(JSON.stringify(x)));
  const cfg = { ...DEFAULTS, outputRoot: root, libraryRoot: null, imageExportRoot: null, videoExportRoot: null, driveRoot: root, quietHours: [0, 0] };
  const base = fakeRunner([]);
  const runner = async (o) => {
    calls.push(o);
    const act = script.shift() || "ok";
    if (act === "giong") { fs.writeFileSync(path.join(o.cwd, "can-sep.md"), LOI); return { ok: true, summary: "Hỏi Sếp", secs: 1 }; }
    if (act === "hoi") { fs.writeFileSync(path.join(o.cwd, "can-sep.md"), "Bản 30 s hay 60 s?"); return { ok: true, summary: "Hỏi Sếp", secs: 1 }; }
    return base(o);
  };
  const engine = createEngine({ store, tg, meta, cfg, runner, log() {}, now: () => st.clock, driveExists: () => true,
    voiceHealth: async () => st.up, launchVoice: () => { st.launches++; return true; } });
  const step = async (n = 1) => { for (let i = 0; i < n; i++) { await engine.tick(); await engine.idle(); st.clock += 61000; } };
  return { store, tg, engine, calls, st, step };
}
const voiceTask = (store, extra = {}) => store.insert({ title: "Reel voice off", brand: "HFP", brief: "Video voice off giọng máy (nam), ghép footage SG", pipeline: ["edit-video", "nha-sep"], ...extra });
const warns = (tg) => tg.sent.filter((m) => (m.text || "").includes("Máy giọng (VoiceStudio) trên máy văn phòng chưa chạy"));

test("máy giọng chưa chạy: giữ việc, không gọi Claude, báo Sếp một lần, chạy lại thì tự làm tiếp", async (t) => {
  for (const candidates of [false, true]) {
    const { store, tg, calls, st, step } = make(t, { candidates });
    const v = voiceTask(store);
    await step(3);
    assert.equal(calls.length, 0, "không mở phiên Claude khi máy giọng chưa chạy");
    assert.equal(store.rows.get(v.id).status, "cho");
    assert.equal(st.launches, 1, "thử bật VoiceStudio một lần, không bật liên tục");
    assert.equal(warns(tg).length, 1, "báo Sếp đúng một lần");
    assert.equal(store.events.filter((e) => e.id === v.id && e.kind === "cho-may").length, 1);
    st.up = true; await step();
    assert.equal(calls.length, 1, "máy giọng chạy lại → giao phòng");
    assert.notEqual(store.rows.get(v.id).room, "edit-video");
    assert.ok(tg.sent.some((m) => (m.text || "").includes("đã chạy lại") && (m.text || "").includes(`#${v.id}`)));
  }
});

test("máy giọng chưa chạy không chặn việc dựng không cần giọng máy", async (t) => {
  const { store, calls, step } = make(t, { candidates: true });
  const v = voiceTask(store);
  const w = store.insert({ title: "Talking head", brand: "HFP", brief: "Dựng talking head từ footage", pipeline: ["edit-video", "nha-sep"] });
  await step(2);
  assert.equal(calls.length, 1);
  assert.notEqual(store.rows.get(w.id).room, "edit-video", "việc không cần giọng máy vẫn làm");
  assert.equal(store.rows.get(v.id).room, "edit-video");
});

test("phòng báo lỗi máy giọng: không hỏi Sếp, chờ máy, tự giao lại; quá số lần mới hỏi Sếp", async (t) => {
  const { store, tg, calls, st, step, engine } = make(t, { up: true, script: ["hoi", "giong", "giong", "giong"] });
  const v = voiceTask(store);
  await step(); // lượt 1: phòng hỏi Sếp câu thật
  assert.equal(store.rows.get(v.id).status, "cho-sep");
  await engine.boss.answer(v.id, "bản 60 s");
  await step(); // lượt 2: vướng máy giọng
  let r = store.rows.get(v.id);
  assert.equal(r.status, "cho", "không chuyển sang chờ Sếp");
  assert.equal(r.outputs._may_giong.lan, 1);
  assert.equal(r.boss_note, "bản 60 s", "giữ câu trả lời của Sếp cho lượt sau");
  const dir = path.dirname(calls[1].cwd);
  assert.match(fs.readFileSync(path.join(dir, "edit-video", "can-sep.lan-truoc.md"), "utf8"), /30 s hay 60 s/, "giữ câu hỏi lượt trước");
  st.up = false; await step(2);
  assert.equal(calls.length, 2, "máy vẫn chưa chạy: không mở phiên mới");
  assert.equal(warns(tg).length, 1);
  st.up = true; await step(); // lượt 3: lỗi máy giọng lần 2
  assert.equal(calls.length, 3);
  assert.match(calls[2].prompt, /bản 60 s/);
  assert.equal(store.rows.get(v.id).outputs._may_giong.lan, 2);
  await step(2); // lượt 4: đã hết 2 lần tự giao lại → hỏi Sếp như cũ
  r = store.rows.get(v.id);
  assert.equal(calls.length, 4);
  assert.equal(r.status, "cho-sep");
  assert.match(r.ask, /MÁY GIỌNG/);
});

test("dựng xong thì bỏ cờ chờ máy; Chạy ngay bỏ qua cổng máy giọng", async (t) => {
  const { store, calls, st, step } = make(t, { up: true, script: ["giong", "ok"] });
  const v = voiceTask(store);
  await step(); await step();
  assert.equal(store.rows.get(v.id).outputs._may_giong, undefined);
  const w = voiceTask(store, { title: "Reel gấp", outputs: { _rush: true } });
  st.up = false; const n = calls.length; await step();
  assert.equal(calls.length, n + 1, "Sếp bấm Chạy ngay: giao phòng dù máy giọng chưa chạy");
  assert.notEqual(store.rows.get(w.id).room, "edit-video");
});

test("lời dặn phòng Edit video: kiểm máy giọng đầu lượt, không chờ 25 phút", () => {
  const { ROOM_TASK } = require("../lib/prompts");
  const task = (ROOM_TASK || {})["edit-video"]?.task || require("node:fs").readFileSync(require.resolve("../lib/prompts"), "utf8");
  assert.match(task, /localhost:3900\/health/);
  assert.match(task, /KHÔNG chạy vo_tts\.py/);
  assert.doesNotMatch(task, /chờ tối đa 25 phút \(chạy nền \+ Monitor\)/);
});
