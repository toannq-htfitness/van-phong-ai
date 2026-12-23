"use strict";
// 15/12/2026, việc #23: app không có preview để xem (bản 14/12 tắt tải preview) và lời nhắn của Sếp ở bước duyệt
// bị coi là trả lời một câu hỏi cũ còn sót trong ask → việc đứng yên ở Nhà Sếp, không phòng nào nhận.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const WF = require("../../app/workflow");
const { createEngine, newOfRun, previewsToUpload, taskDir } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");

const PIPE = ["edit-video", "nha-sep", "dang-bai", "nha-sep"];
const atReview = (extra = {}) => ({ id: 23, pipeline: PIPE, step: 1, room: "nha-sep", status: "cho-sep", outputs: { _approval: "approved", "edit-video": { text: "xong", files: [{ name: "clip.mp4" }] } }, ...extra }); // đã có video (không phải điểm duyệt giữa chừng)

test("ask sót lại ở bước duyệt không biến việc thành 'phòng hỏi anh'", () => {
  const t = atReview({ ask: "Câu hỏi cũ của phòng Edit video" });
  assert.equal(WF.kind(t), "duyet");
  assert.equal(WF.liveAsk(t), null);
  assert.equal(WF.answer(t, "Cho tôi xem preview"), null, "không nhận lời nhắn như câu trả lời (sẽ đứng yên)");
  assert.deepEqual(WF.approve(t, Date.now()), { status: "cho", boss_note: null, step: 2 });
  // câu hỏi thật của phòng đang giữ việc vẫn là "hoi"
  const q = { ...atReview(), step: 0, room: "edit-video", ask: "Giọng nam hay nữ?" };
  assert.equal(WF.kind(q), "hoi");
  assert.deepEqual(WF.answer(q, "nam"), { status: "cho", ask: null, boss_note: "nam", outputs: { ...q.outputs, _approval: "approved" } });
});

test("chọn preview: chỉ bản của lượt này; lượt không có file mới thì preview mới nhất", () => {
  const started = Date.parse("2026-12-15T08:00:00Z"), old = started - 864e5;
  const list = [{ name: "a_20261209.mp4", mtime: old }, { name: "a_20261209_preview.mp4", mtime: old }, { name: "a_20261209_cover.jpg", mtime: old },
    { name: "b_20261215.mp4", mtime: started + 9e5 }, { name: "b_20261215_preview.mp4", mtime: started + 9e5 }, { name: "b_20261215_cover.jpg", mtime: started + 9e5 }];
  const isNew = newOfRun(list, started);
  assert.deepEqual([...isNew].sort(), ["b_20261215.mp4", "b_20261215_cover.jpg", "b_20261215_preview.mp4"]);
  assert.deepEqual([...previewsToUpload(list, isNew)], ["b_20261215_preview.mp4"]);
  const reused = newOfRun(list, started + 864e5);
  assert.equal(reused.size, 6, "lượt dùng lại: vẫn liệt kê đủ như trước");
  assert.deepEqual([...previewsToUpload(list, reused)], ["b_20261215_preview.mp4"], "nhưng chỉ tải preview mới nhất");
});

test("phòng dựng xong: xóa ask cũ, chỉ bản mới lên app + Telegram, bản cũ đánh dấu cu", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vp-preview-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg();
  // Chế độ cũ (trước 22/12/2026): không có thư mục video Drive, bật tải preview lên app.
  const cfg = { ...DEFAULTS, outputRoot: root, videoExportRoot: null, imageExportRoot: null, driveRoot: root, videoDriveRoot: "", previewUploadMaxMb: 15, appUrl: "https://test.invalid/app/", quietHours: [0, 0] };
  const engine = createEngine({ store, tg, meta: loadRooms(), cfg, runner: fakeRunner([]), log() {}, now: () => Date.now() });
  const v = store.insert({ title: "Reel buổi tập 1:1", brand: "HFP", pipeline: PIPE, ask: "Câu hỏi cũ đã được trả lời" });
  const dir = path.join(taskDir(root, v), "edit-video");
  fs.mkdirSync(dir, { recursive: true });
  const past = new Date(Date.now() - 2 * 864e5);
  for (const n of ["cu.mp4", "cu_preview.mp4", "cu_cover.jpg"]) { fs.writeFileSync(path.join(dir, n), "x"); fs.utimesSync(path.join(dir, n), past, past); }
  await engine.work(await store.claim(v.id));
  const row = store.rows.get(v.id), files = row.outputs["edit-video"].files;
  assert.equal(row.ask, null, "ask cũ đã xóa khi phòng xong");
  assert.equal(row.status, "cho-sep"); assert.equal(WF.kind(row), "duyet");
  const by = Object.fromEntries(files.map((f) => [f.name, f]));
  assert.ok(by["clip_preview.mp4"].storage, "preview mới lên app");
  assert.ok(by["clip_cover.jpg"].storage, "ảnh bìa mới lên app");
  assert.ok(by["cu_preview.mp4"].cu && !by["cu_preview.mp4"].storage, "preview cũ không lên app");
  assert.ok(by["cu_cover.jpg"].cu && !by["cu_cover.jpg"].storage, "ảnh bìa cũ không lên app");
  const vids = tg.sent.filter((m) => m.video).map((m) => path.basename(m.video));
  assert.deepEqual(vids, ["clip_preview.mp4"], "Telegram chỉ gửi preview mới");
});

test("việc đang chờ duyệt chưa có preview trên app: worker tải đúng một preview mới nhất", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vp-backfill-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg();
  // Chế độ cũ (trước 22/12/2026): không có thư mục video Drive, bật tải preview lên app.
  const cfg = { ...DEFAULTS, outputRoot: root, videoExportRoot: null, imageExportRoot: null, driveRoot: root, videoDriveRoot: "", previewUploadMaxMb: 15, appUrl: "https://test.invalid/app/", quietHours: [0, 0] };
  const engine = createEngine({ store, tg, meta: loadRooms(), cfg, runner: fakeRunner([]), log() {}, now: () => Date.now() });
  const p1 = path.join(root, "a_preview.mp4"), p2 = path.join(root, "b_preview.mp4"), big = path.join(root, "c.mp4");
  fs.writeFileSync(p1, "x"); fs.writeFileSync(p2, "y"); fs.writeFileSync(big, "z");
  fs.utimesSync(p1, new Date(Date.now() - 864e5), new Date(Date.now() - 864e5));
  const v = store.insert({ title: "#23", brand: "HFP", pipeline: PIPE, step: 1, status: "cho", ask: "câu cũ", updated_at: new Date().toISOString(),
    outputs: { "edit-video": { text: "xong", files: [{ name: "a_preview.mp4", local: p1 }, { name: "b_preview.mp4", local: p2 }, { name: "c.mp4", local: big }] } } });
  assert.equal(store.rows.get(v.id).status, "cho-sep");
  await engine.cleanPreviews();
  const files = store.rows.get(v.id).outputs["edit-video"].files;
  assert.deepEqual(files.filter((f) => f.storage).map((f) => f.name), ["b_preview.mp4"]);
  await engine.cleanPreviews();
  assert.equal(store.rows.get(v.id).outputs["edit-video"].files.filter((f) => f.storage).length, 1, "lần sau không tải lại");
});
