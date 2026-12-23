"use strict";
// 22/12/2026: video dựng trước khi có tính năng chép lên Drive (#123, #128–#130, việc bàn giao #142, #144–#146) chỉ nằm ở
// "Video xuất ra" trên máy, app không có trình phát. Worker chép bù (không di chuyển) lên thư mục Drive brand rồi ghi
// outputs.drive để tra mã như video dựng mới.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");

const PIPE = ["edit-video", "nha-sep"];
const mk = (p, size = 10) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, "x".repeat(size)); return p; };

function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-chep-bu-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const G = path.join(tmp, "G");
  fs.mkdirSync(path.join(G, "[HT Fitness] Marketing", "HFA", "VIDEO", "EDITED"), { recursive: true });
  const cfg = { ...DEFAULTS, outputRoot: path.join(tmp, "ket-qua"), videoExportRoot: path.join(tmp, "Video xuat ra"), imageExportRoot: null, driveRoot: G, videoDriveRoot: path.join(G, "Toon's Office", "Video"), quietHours: [0, 0] };
  const store = fakeStore(), logs = [];
  const engine = createEngine({ store, tg: fakeTg(), meta: loadRooms(), cfg, runner: fakeRunner([]), log: (m) => logs.push(m), now: () => Date.now() });
  // Thành phẩm cũ ở "Video xuất ra" (như #123): video chính, phụ đề, ảnh bìa, preview, phiếu duyệt.
  const exportOf = (name, brand = "HFA") => {
    const dir = path.join(cfg.videoExportRoot, name), files = [`${brand}_A.mp4`, `${brand}_A.srt`, `${brand}_A_cover.jpg`, `${brand}_A_preview.mp4`, "PHIEU-DUYET.md"];
    for (const f of files) mk(path.join(dir, f), f.endsWith(".mp4") ? 50 : 5);
    return { dir, files, cleaned: false };
  };
  const add = (brand, ex, extra = {}) => store.insert({ title: `Video ${brand}`, brand, pipeline: PIPE, step: 1, ...extra, outputs: { _approval: "approved", ...(extra.outputs || {}), "edit-video": { text: "xong", files: [], export: ex } } });
  return { tmp, G, cfg, store, engine, logs, exportOf, add };
}

test("việc chờ duyệt dựng trước khi có Drive: chép bù vào thư mục brand đúng tháng dựng, giữ bản trên máy", async (t) => {
  const { G, store, engine, exportOf, add } = setup(t);
  const ex = exportOf("2026-12-17_HFA_hfa-76-video-1-6-review-may-dual-smith-t");
  const v = add("HFA", ex);
  await engine.driveBackfill();
  const o = store.rows.get(v.id).outputs["edit-video"];
  const want = path.join(G, "[HT Fitness] Marketing", "HFA", "VIDEO", "EDITED", "2026", "12-2026", "2026-12-17_hfa-76-video-1-6-review-may-dual-smith-t");
  assert.equal(o.drive.dir, want, "đúng thư mục brand, theo ngày trong tên thư mục cũ");
  assert.deepEqual(o.drive.files, [{ name: "HFA_A.mp4" }], "chỉ video chính chờ tra mã");
  assert.equal(o.drive.tries, 0);
  assert.equal(o.export.dir, ex.dir, "đường dẫn bàn giao trên máy giữ nguyên");
  assert.deepEqual(fs.readdirSync(want).sort(), ["HFA_A.mp4", "HFA_A.srt", "HFA_A_cover.jpg", "PHIEU-DUYET.md"], "không chép preview");
  assert.ok(fs.existsSync(path.join(ex.dir, "HFA_A.mp4")), "chép, không di chuyển");
  assert.ok(store.events.some((e) => e.id === v.id && e.kind === "chep-drive"));
  // Lượt sau: không chép lại, không đụng việc đã có drive.
  const before = JSON.stringify(store.rows.get(v.id).outputs);
  await engine.driveBackfill();
  assert.equal(JSON.stringify(store.rows.get(v.id).outputs), before);
});

test("việc bàn giao con dùng chung thành phẩm với việc khác: chép một lần, cả hai có drive", async (t) => {
  const { G, store, engine, exportOf, add } = setup(t);
  const ex = exportOf("2026-12-14_HFA_hfa-vj-nu-6-mo-cua-tu-do-den-tet-41s");
  const cha = add("HFA", ex);
  const con = add("HFA", { ...ex, cleaned: true }, { step: 1, outputs: { _parent: cha.id } });
  await engine.driveBackfill();
  const a = store.rows.get(cha.id).outputs["edit-video"].drive, b = store.rows.get(con.id).outputs["edit-video"].drive;
  assert.ok(a && b);
  assert.equal(a.dir, b.dir);
  assert.ok(a.dir.startsWith(path.join(G, "[HT Fitness] Marketing", "HFA")), a.dir);
  assert.ok(a.dir.includes(`${path.sep}12-2026${path.sep}2026-12-14_`), "tháng theo ngày dựng gốc, không theo ngày tạo việc con");
});

test("brand chưa có thư mục Drive riêng: vào thư mục video chung; bỏ qua việc sắp dựng lại, đã có drive, hoặc đã nằm trên Drive", async (t) => {
  const { cfg, store, engine, exportOf, add } = setup(t);
  const hfi = add("HFI", exportOf("2026-12-18_HFI_bai-giang"));
  const redo = add("HFA", exportOf("2026-12-18_HFA_dung-lai"), { step: 0 }); // trả về phòng Edit video
  const has = add("HFA", exportOf("2026-12-18_HFA_da-co"));
  store.rows.get(has.id).outputs["edit-video"].drive = { dir: "x", files: [{ name: "HFA_A.mp4", id: "abc" }], tries: 1 };
  const onG = add("HFP", { dir: path.join(cfg.driveRoot, "HFP", "x"), files: ["HFP_A.mp4"], drive: true });
  await engine.driveBackfill();
  assert.equal(store.rows.get(hfi.id).outputs["edit-video"].drive.dir, path.join(cfg.videoDriveRoot, "2026-12-18_HFI_bai-giang"));
  assert.equal(store.rows.get(redo.id).outputs["edit-video"].drive, undefined, "việc đang ở phòng Edit video: bản mới sẽ tự lên Drive");
  assert.equal(store.rows.get(has.id).outputs["edit-video"].drive.dir, "x");
  assert.equal(store.rows.get(onG.id).outputs["edit-video"].drive, undefined);
});

test("tối đa 3 bộ một lượt, việc đã xong không chép", async (t) => {
  const { store, engine, exportOf, add } = setup(t);
  const ids = [1, 2, 3, 4].map((i) => add("HFA", exportOf(`2026-12-1${i}_HFA_bo-${i}`)).id);
  const xong = add("HFA", exportOf("2026-12-19_HFA_xong"), { step: 2 });
  await engine.driveBackfill();
  assert.equal(ids.filter((id) => store.rows.get(id).outputs["edit-video"].drive).length, 3);
  assert.equal(store.rows.get(xong.id).status, "xong");
  assert.equal(store.rows.get(xong.id).outputs["edit-video"].drive, undefined);
  await engine.driveBackfill();
  assert.equal(ids.filter((id) => store.rows.get(id).outputs["edit-video"].drive).length, 4);
});

test("việc bàn giao tạo trước khi chép bù: nguyên liệu bàn giao đổi sang đường dẫn trên Drive", async (t) => {
  const { G, store, engine, exportOf, add } = setup(t);
  const ex = exportOf("2026-12-14_HFA_hfa-vj-nu-6");
  const sl = (p) => p.replace(/\\/g, "/");
  const v = add("HFA", ex, { step: 1, outputs: { _parent: 84, _ban_giao: { v: 1, buoc: 1, video: sl(path.join(ex.dir, "HFA_A.mp4")), srt: sl(path.join(ex.dir, "HFA_A.srt")), thumb: sl(path.join(ex.dir, "HFA_A_cover.jpg")), caption: "cap", link: "https://fb.com/x" } } });
  await engine.driveBackfill();
  const row = store.rows.get(v.id), d = row.outputs["edit-video"].drive.dir;
  assert.ok(d.startsWith(path.join(G, "[HT Fitness] Marketing", "HFA")));
  assert.equal(row.outputs._ban_giao.video, sl(path.join(d, "HFA_A.mp4")));
  assert.equal(row.outputs._ban_giao.srt, sl(path.join(d, "HFA_A.srt")));
  assert.equal(row.outputs._ban_giao.thumb, sl(path.join(d, "HFA_A_cover.jpg")));
  assert.equal(row.outputs._ban_giao.caption, "cap"); assert.equal(row.outputs._ban_giao.link, "https://fb.com/x");
  assert.ok(fs.existsSync(row.outputs._ban_giao.video), "file có thật ở đường dẫn mới");
});
