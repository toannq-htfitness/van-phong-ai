"use strict";
// Edit video xong → mỗi video một việc đăng; Nhà Sếp gom việc giữa quy trình + ô tìm.
const test = require("node:test");
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const TV = require("../lib/tach-video");
const WF = require("../../app/workflow");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");

const TEXT = `# Việc #9 · bộ 2 video

## Tóm tắt
- \`HFP_RomanianDeadlift_20261207.mp4\` · 34 s
- \`HFP_BarbellHipThrust_20261207.mp4\` · 32 s

⚠️ Poster lọt nền ở tập Hip Thrust.

## Caption
Gợi ý đăng lên Page HFP.

### 1 · Romanian Deadlift
CÚI LƯNG HAY GẬP HÔNG? Sai một chữ, đau lưng cả tuần. #hfp

### 2 · Barbell Hip Thrust
ĐẨY HÔNG MÀ MỎI LƯNG? Lỗi rất nhiều người mắc. #hfp

## Giả định
- Tắt tiếng gốc cảnh nền.`;

const files = (names) => names.map((n) => ({ name: n, local: `C:/x/${n}` }));
const both = files(["HFP_BarbellHipThrust_20261207.mp4", "HFP_BarbellHipThrust_20261207.srt", "HFP_BarbellHipThrust_20261207_cover.jpg", "HFP_BarbellHipThrust_20261207_preview.mp4",
  "HFP_RomanianDeadlift_20261207.mp4", "HFP_RomanianDeadlift_20261207.srt", "HFP_RomanianDeadlift_20261207_cover.jpg"]);
const task = (text, fs_ = both, extra = {}) => ({ id: 9, title: "Bộ video LVL", brand: "HFP", urgency: 2, brief: "Source …", pipeline: ["edit-video", "nha-sep", "tach-video"], step: 2,
  lich_dang: { trang: ["HT Fitness Private"], gio: "2026-12-10T12:00:00.000Z" }, outputs: { "edit-video": { text, files: fs_ }, _approval: "approved", _k: "cha" }, ...extra });

test("mỗi video một việc, theo thứ tự trong ket-qua, có caption → thẳng Đăng bài → phiếu Base", () => {
  const items = TV.plan(task(TEXT), 2);
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((x) => x.row.title.replace(/^Video: /, "").split(" (")[0]), ["Romanian Deadlift", "Barbell Hip Thrust"]);
  for (const it of items) {
    assert.equal(it.hasCaption, true);
    assert.deepEqual(it.row.pipeline, ["edit-video", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich", "phieu-base-xong"]);
    assert.equal(it.row.step, 2); assert.equal(it.row.status, "cho");
    assert.ok(!it.row.outputs._k && !it.row.outputs._approval, "không chép khóa / trạng thái duyệt của việc mẹ");
  }
  const [rdl, ht] = items.map((x) => x.row.outputs["edit-video"]);
  assert.deepEqual(rdl.files.map((f) => f.name), ["HFP_RomanianDeadlift_20261207.mp4", "HFP_RomanianDeadlift_20261207.srt", "HFP_RomanianDeadlift_20261207_cover.jpg"]);
  assert.ok(ht.files.some((f) => f.name.endsWith("_preview.mp4")));
  assert.match(rdl.text, /CÚI LƯNG/); assert.doesNotMatch(rdl.text, /ĐẨY HÔNG/, "chỉ caption của đúng video");
  assert.doesNotMatch(rdl.text, /BarbellHipThrust_20261207\.mp4/, "tóm tắt chỉ dòng của video đó");
  assert.match(ht.text, /Poster lọt nền/); assert.match(ht.text, /## Giả định/, "giữ cảnh báo và giả định chung");
  assert.equal(items[0].row.lich_dang.gio, "2026-12-10T12:00:00.000Z");
  assert.equal(items[1].row.lich_dang.gio, "2026-12-11T12:00:00.000Z", "giờ đăng giãn mỗi video một ngày, không đăng dồn");
});

test("chưa có caption → Viết content trước rồi mới Đăng bài; thiếu caption một video chỉ video đó đi Viết content", () => {
  const none = TV.plan(task("# Kết quả\n## Tóm tắt\n- a"), 2);
  assert.ok(none.every((x) => !x.hasCaption && x.row.pipeline[2] === "viet-content" && x.row.pipeline.at(-1) === "phieu-base-xong"));
  assert.match(none[0].row.brief, /viết CAPTION/);
  const one = TV.plan(task(TEXT.replace(/### 2 · Barbell Hip Thrust\n.*\n/, "")), 2);
  const byName = Object.fromEntries(one.map((x) => [x.row.title.replace(/^Video: /, "").split(" (")[0], x.hasCaption]));
  assert.deepEqual(byName, { "Romanian Deadlift": true, "Barbell Hip Thrust": false });
  assert.throws(() => TV.plan(task(TEXT, files(["a.srt"])), 2), /chưa có file video/);
});

test("worker: duyệt video → phòng tách tạo đúng số việc, chạy tiếp không chờ duyệt lại, chạy lại không tạo trùng", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-tv-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, videoExportRoot: path.join(tmp, "V"), imageExportRoot: path.join(tmp, "A"), agentDocsRoot: path.join(tmp, "s"), driveRoot: tmp, quietHours: [0, 0] };
  const meta = loadRooms(), store = fakeStore(), tg = fakeTg();
  assert.deepEqual(meta.pipelines.find((f) => f.ma === "video-dang").buoc, ["edit-video", "nha-sep", "tach-video"]);
  const eng = createEngine({ store, tg, runner: fakeRunner([]), cfg, meta, log: () => {} });
  const v = store.insert({ title: "Bộ video", brand: "HFP", pipeline: ["edit-video", "nha-sep", "tach-video"] });
  await eng.tick(); await eng.idle();
  assert.equal(store.rows.get(v.id).status, "cho-sep");
  assert.match(WF.row(store.rows.get(v.id), Date.now()).action, /mỗi video thành một việc đăng/);
  await eng.boss.approve(v.id);
  await eng.tick(); await eng.idle();
  const parent = store.rows.get(v.id);
  assert.equal(parent.status, "xong");
  const kids = [...store.rows.values()].filter((t) => t.outputs?._parent === v.id);
  assert.equal(kids.length, 1, "fake runner dựng 1 video (clip.mp4) → 1 việc");
  assert.equal(kids[0].room, "viet-content", "kết quả giả không có caption → viết content trước");
  assert.ok(WF.approved(kids[0]) && !WF.needsApproval(kids[0]), "việc con đi tiếp, không bắt duyệt để làm lại");
  assert.deepEqual(kids[0].outputs["edit-video"].files.map((f) => f.name).sort(), ["clip.mp4", "clip_cover.jpg", "clip_preview.mp4"]);
  // Chạy lại phòng tách (vd. worker tắt giữa chừng) → không tạo trùng.
  await store.patch(v.id, { step: 2, status: "cho" });
  await eng.tick(); await eng.idle();
  assert.equal([...store.rows.values()].filter((t) => t.outputs?._parent === v.id).length, 1);
});

test("Nhà Sếp: gom việc giữa quy trình (duyệt đầu ra / đang sửa / đang hoàn thiện) và tìm việc", () => {
  const base = { brand: "HFP", urgency: 3, brief: "", outputs: {} };
  const moi = { ...base, id: 1, title: "Việc mới", pipeline: ["viet-content", "nha-sep"], step: 0, status: "cho-sep", room: "viet-content", outputs: { _approval: "todo" } };
  const duyet = { ...base, id: 2, title: "Video Romanian Deadlift", pipeline: ["edit-video", "nha-sep", "tach-video"], step: 1, status: "cho-sep", room: "nha-sep", outputs: { "edit-video": { text: "x" } } };
  const sua = { ...base, id: 3, title: "Bài sửa", pipeline: ["viet-content", "nha-sep"], step: 0, status: "cho", room: "viet-content", boss_note: "ngắn hơn", outputs: { _reuse: true } };
  const lam = { ...base, id: 4, title: "Đăng Hip Thrust", brand: "HFA", pipeline: ["edit-video", "nha-sep", "dang-bai", "nha-sep"], step: 2, status: "dang-lam", room: "dang-bai" };
  const xong = { ...base, id: 18, title: "Bộ video Lê Văn Lương", pipeline: ["edit-video"], step: 1, status: "xong", room: "xong" };
  assert.equal(WF.stage(moi), null, "việc mới chưa duyệt không thuộc nhóm giữa quy trình");
  assert.equal(WF.stage(duyet).label, "Cần duyệt đầu ra"); assert.equal(WF.stage(duyet).rank, 0);
  assert.match(WF.stage(sua).label, /^Đang sửa theo ý anh/);
  assert.equal(WF.stage(lam).label, "Đang hoàn thiện · bước 3/4");
  assert.equal(WF.stage(xong), null);
  const all = [moi, duyet, sua, lam, xong];
  const find = (q) => all.filter((t) => WF.matches(t, q, (r) => ({ "dang-bai": "Đăng bài · lập phiếu" })[r] || r)).map((t) => t.id);
  assert.deepEqual(find("18"), [18]); assert.deepEqual(find("#2"), [2]);
  assert.deepEqual(find("romanian"), [2]); assert.deepEqual(find("le van luong"), [18], "không dấu vẫn tìm được");
  assert.deepEqual(find("hfa"), [4]); assert.deepEqual(find("đăng bài"), [4], "tìm theo phòng đang làm");
  assert.deepEqual(find(""), [1, 2, 3, 4, 18]);
});
