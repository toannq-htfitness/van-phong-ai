"use strict";
// Hàng chờ (07/12/2026): việc mới chỉ chạy khi Sếp duyệt; phòng nhận việc mới khi việc trước của phòng xong hết các bước;
// nút điều phối (ưu tiên, chạy ngay, tạm dừng, hủy) trên Telegram / app.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const WF = require("../../app/workflow");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");
let clock = Date.parse("2026-12-07T09:00:00+07:00");

function make(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hang-cho-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg(), meta = loadRooms();
  // Như Supabase thật: lấy hàng chờ theo phòng + danh sách việc mở gọn.
  store.queueCandidates = async (rooms) => [...store.rows.values()].filter((x) => x.status === "cho" && rooms.includes(x.room)).map((x) => JSON.parse(JSON.stringify(x)));
  store.openBrief = async () => [...store.rows.values()].filter((x) => ["cho", "dang-lam", "cho-sep", "loi"].includes(x.status)).map((x) => JSON.parse(JSON.stringify(x)));
  const calls = [];
  const runner = async (o) => { calls.push(path.basename(o.cwd)); return fakeRunner([])(o); };
  const cfg = { ...DEFAULTS, appUrl: "https://test.invalid/app/", outputRoot: root, libraryRoot: null, imageExportRoot: null, videoExportRoot: null, driveRoot: root, quietHours: [0, 0] };
  const engine = createEngine({ store, tg, meta, cfg, runner, log() {}, now: () => clock });
  const step = async () => { const r = await engine.tick(); await engine.idle(); return r; };
  const btns = (m) => (m.buttons || []).flat().map((b) => b.callback_data || "");
  return { store, tg, engine, calls, step, btns };
}

test("việc mới không tự chạy: giữ lại, nhắn Sếp có nút, duyệt rồi mới làm", async (t) => {
  const { store, tg, engine, calls, step, btns } = make(t);
  const a = store.insert({ __moi: true, title: "Bài mới", brand: "HFP", pipeline: ["viet-content", "nha-sep"] });
  assert.equal(await step(), false, "không nhận việc chưa duyệt");
  assert.equal(calls.length, 0);
  const row = store.rows.get(a.id);
  assert.equal(row.status, "cho-sep"); assert.equal(WF.kind(row), "lam");
  // 19/12/2026: không gửi tin riêng từng việc mới; việc nằm trên bảng việc trong ngày (một tin, sửa tại chỗ).
  assert.ok(!tg.sent.some((m) => m.text && m.text.includes(`#${a.id}`)), "chưa có bảng hôm nay: không gửi tin lẻ");
  await engine.digestNow(); // bảng đầu ngày (bản tin sáng hoặc /ds)
  const msg = tg.sent.find((m) => m.text && m.text.includes("Bảng việc") && m.text.includes(`☐ #${a.id}`));
  assert.ok(msg, "việc mới có trên bảng");
  const b = btns(msg);
  assert.ok(b.includes(`ok:${a.id}:${WF.gate(row)}`), "nút Duyệt để làm");
  const n = tg.sent.length; await engine.remind(); assert.equal(tg.sent.length, n, "không nhắc lặp, không gửi tin mới");
  const b2 = store.insert({ __moi: true, title: "Bài mới 2", brand: "HFA", pipeline: ["viet-content", "nha-sep"] });
  await step();
  assert.equal(tg.sent.length, n, "việc mới thứ hai: không gửi tin mới");
  assert.ok(tg.edits.some((e) => e.id === tg.sent.indexOf(msg) + 1 && e.text.includes(`☐ #${b2.id}`)), "sửa ngay trên bảng hôm nay");
  await engine.onTelegram({ kind: "callback", data: `ok:${a.id}:${WF.gate(row)}` });
  await step();
  assert.deepEqual(calls, ["viet-content"], "duyệt xong mới làm");
  assert.equal(store.rows.get(a.id).room, "nha-sep");
});

test("phòng chờ việc trước xong hết các bước; Chạy ngay bỏ qua; việc giữa quy trình vẫn chạy tiếp", async (t) => {
  const { store, tg, engine, calls, step } = make(t);
  const a = store.insert({ title: "A", brand: "HFP", pipeline: ["viet-content", "nha-sep", "design-anh", "nha-sep"] });
  await step();
  assert.equal(store.rows.get(a.id).room, "nha-sep");
  const b = store.insert({ title: "B", brand: "HFA", pipeline: ["viet-content", "nha-sep"] });
  assert.equal(await step(), false, "B đợi A xong hết (A còn đang chờ duyệt)");
  assert.deepEqual(WF.waitingOn(store.rows.get(b.id), [...store.rows.values()]), [a.id]);
  await engine.boss.approve(a.id);
  await step();
  assert.deepEqual(calls, ["viet-content", "design-anh"], "A làm tiếp bước của nó; B vẫn đợi");
  // Sếp bấm Chạy ngay cho B
  const bb = store.rows.get(b.id);
  await engine.onTelegram({ kind: "callback", data: `q:${b.id}:rush:${WF.gate(bb)}` });
  assert.match(tg.sent.at(-1).text, /chạy ngay/);
  await step();
  assert.equal(calls.at(-1), "viet-content", "B chạy dù A chưa xong");
  // A xong hết → việc mới C của phòng viết nhận bình thường (B đang chờ duyệt cũng giữ phòng)
  await engine.boss.approve(a.id);
  assert.equal(store.rows.get(a.id).status, "xong");
  const c = store.insert({ title: "C", brand: "TLG", pipeline: ["viet-content", "nha-sep"] });
  assert.equal(await step(), false, "B chưa xong thì C vẫn đợi");
  await engine.boss.approve(b.id);
  await step();
  assert.equal(store.rows.get(c.id).room, "nha-sep");
});

test("ưu tiên lên đầu, tạm dừng / chạy tiếp, hủy", async (t) => {
  const { store, engine, calls, step } = make(t);
  const x = store.insert({ title: "X gấp", brand: "HFP", urgency: 1, pipeline: ["viet-content", "nha-sep"] });
  const y = store.insert({ title: "Y thường", brand: "HFA", urgency: 3, pipeline: ["design-anh", "nha-sep"] });
  await engine.boss.queue(y.id, "top", WF.gate(store.rows.get(y.id)));
  assert.ok(WF.pinned(store.rows.get(y.id)));
  await step();
  assert.deepEqual(calls, ["design-anh"], "việc được ưu tiên lên đầu chạy trước việc gấp");
  // Tạm dừng X → không chạy; Chạy tiếp → chạy
  await engine.boss.queue(x.id, "pause", WF.gate(store.rows.get(x.id)));
  const px = store.rows.get(x.id);
  assert.equal(px.status, "cho-sep"); assert.equal(WF.kind(px), "lam");
  assert.equal(await step(), false);
  await engine.onTelegram({ kind: "callback", data: `ok:${x.id}:${WF.gate(px)}` });
  await step();
  assert.equal(calls.at(-1), "viet-content");
  // Hủy việc đang xếp hàng
  const z = store.insert({ title: "Z", brand: "TLG", pipeline: ["kich-ban", "nha-sep"] });
  await engine.onTelegram({ kind: "callback", data: `q:${z.id}:cancel:${WF.gate(store.rows.get(z.id))}` });
  assert.equal(store.rows.get(z.id).status, "huy");
  await assert.rejects(engine.boss.queue(z.id, "rush"), /không còn ở hàng chờ/);
});

test("bảng Nhà Sếp: việc xếp hàng có nút điều phối, việc chờ duyệt có Duyệt chạy ngay", () => {
  const q = { id: 1, status: "cho", room: "viet-content", step: 0, pipeline: ["viet-content", "nha-sep"], outputs: { _approval: "approved" } };
  const h = WF.hold({ id: 2, room: "viet-content", step: 0, pipeline: ["viet-content", "nha-sep"], outputs: {} });
  const rs = WF.rows([q, h], clock);
  assert.deepEqual(WF.rowActions(q, rs.find((r) => r.id === 1)).map((a) => a.action), ["top", "rush", "pause", "cancel"]);
  assert.deepEqual(WF.rowActions(h, rs.find((r) => r.id === 2)).map((a) => a.action), ["approve", "approverush", "defer", "cancel"]);
  assert.equal(WF.needsApproval({ status: "cho", room: "viet-content", step: 0, outputs: {} }), true);
  assert.equal(WF.needsApproval({ status: "cho", room: "design-anh", step: 2, outputs: {} }), false, "việc đã chạy giữa quy trình không phải duyệt lại");
});
