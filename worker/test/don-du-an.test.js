"use strict";
// Dọn dung lượng PC khi việc xong (Sếp 19/12/2026).
const test = require("node:test");
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const { createDonDuAn, inside } = require("../lib/don-du-an");
const { fakeStore } = require("./engine.test");

function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-dd-"));
  const cfg = { outputRoot: path.join(tmp, "ket-qua"), videoExportRoot: path.join(tmp, "Video xuat ra"), imageExportRoot: path.join(tmp, "Anh final"), driveRoot: path.join(tmp, "G") };
  const mk = (p, size = 10) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, Buffer.alloc(size)); return p; };
  return { tmp, cfg, mk };
}

test("chỉ xóa khi cả nhóm (việc mẹ + việc bàn giao) đã xong; xóa footage tải về, giữ footage trên Drive; ghi sự kiện trước, báo thành phẩm chưa có trên Drive", async () => {
  const { tmp, cfg, mk } = setup();
  let clock = Date.parse("2026-12-19T03:00:00Z");
  const store = fakeStore();
  const parent = store.insert({ title: "Bộ video", brand: "HFP", pipeline: ["edit-video", "nha-sep", "tach-video"], step: 3, status: "xong" });
  const exp = path.join(cfg.videoExportRoot, "2026-12-19_HFP_bo-video");
  const p = store.rows.get(parent.id); p.outputs["edit-video"] = { export: { dir: exp } };
  const kid1 = store.insert({ title: "Video 1", brand: "HFP", pipeline: ["nha-sep", "phieu-base-xong"], step: 0, outputs: { _parent: parent.id } });
  const kid2 = store.insert({ title: "Video 2", brand: "HFP", pipeline: ["nha-sep", "phieu-base-xong"], step: 0, outputs: { _parent: parent.id } });
  const pdir = path.join(cfg.outputRoot, `2026-12-19_HFP_bo-video_${parent.id}`);
  mk(path.join(pdir, "edit-video", "a.mp4"), 3000); mk(path.join(pdir, "edit-video", "_tam", "build", "x.tmp"), 5000);
  mk(path.join(pdir, "edit-video", "_tam", "raw", "goc.mp4"), 9000); // footage tải về máy: xóa cùng việc (Sếp 19/12/2026)
  const onDrive = mk(path.join(cfg.driveRoot, "[HT Fitness] Marketing", "FOOTAGE", "buoi-quay.mp4"), 8000); // footage dùng thẳng trên Drive
  fs.symlinkSync(path.dirname(onDrive), path.join(pdir, "edit-video", "footage-drive"), "junction"); // liên kết sang ổ Drive: không đi theo
  mk(path.join(exp, "a.mp4"), 3000); mk(path.join(exp, "b.mp4"), 4000); mk(path.join(exp, "PHIEU-DUYET.md"));
  mk(path.join(cfg.driveRoot, "[HT Fitness] Marketing", "VIDEO", "a.mp4"), 3000); // a.mp4 có trên Drive, b.mp4 chưa
  const outside = mk(path.join(tmp, "khac", "giu.mp4"));
  const dirsOf = (t) => [path.join(cfg.outputRoot, `2026-12-19_HFP_bo-video_${t.id}`), t.outputs?.["edit-video"]?.export?.dir, path.join(tmp, "khac")].filter(Boolean);
  const run = createDonDuAn({ store, cfg, log: () => {}, now: () => clock, dirsOf });
  await run(); // lần đầu: ghi mốc, việc xong trước đó không đụng
  clock += 60000;
  for (const r of store.rows.values()) r.updated_at = new Date(clock).toISOString();
  await run();
  assert.ok(fs.existsSync(path.join(exp, "b.mp4")), "còn việc bàn giao chưa xong → chưa xóa");
  await store.patch(kid1.id, { step: 2 }); await store.patch(kid2.id, { step: 2 });
  clock += 60000;
  for (const r of store.rows.values()) r.updated_at = new Date(clock).toISOString();
  await run();
  // 22/12/2026: b.mp4 chưa có bản trên Drive → GIỮ LẠI (không xóa nữa); a.mp4 đã có trên Drive → xóa.
  assert.ok(fs.existsSync(path.join(exp, "b.mp4")), "thành phẩm chưa có trên Drive được giữ");
  assert.ok(!fs.existsSync(path.join(exp, "a.mp4")) && !fs.existsSync(path.join(exp, "PHIEU-DUYET.md")), "phần còn lại của thư mục thành phẩm đã xóa");
  assert.ok(!fs.existsSync(path.join(pdir, "edit-video", "a.mp4")) && !fs.existsSync(path.join(pdir, "edit-video", "_tam", "build")));
  assert.ok(!fs.existsSync(path.join(pdir, "edit-video", "_tam", "raw", "goc.mp4")), "footage tải về đã xóa");
  assert.ok(fs.existsSync(onDrive), "footage trên ổ Drive (qua liên kết) giữ nguyên");
  assert.ok(fs.existsSync(outside), "không xóa ngoài thư mục gốc đã cấu hình");
  const ev = store.events.find((e) => e.kind === "don-dep");
  assert.equal(ev.id, parent.id);
  assert.match(ev.msg, /Giữ lại trên máy \(chưa thấy bản trên Drive[^\n]*b\.mp4/); assert.doesNotMatch(ev.msg.split("Giữ lại trên máy")[1].split("\n")[0], /a\.mp4/);
  assert.match(ev.msg, /footage đã tải về máy/); assert.match(ev.msg, /Giữ \(liên kết/);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("nhóm có việc bị hủy hoặc việc xong trước lần chạy đầu: không xóa", async () => {
  const { tmp, cfg, mk } = setup();
  let clock = Date.parse("2026-12-19T03:00:00Z");
  const store = fakeStore();
  const a = store.insert({ title: "Ảnh", brand: "HFA", pipeline: ["design-anh"], step: 1 });
  const huy = store.insert({ title: "Video hủy", brand: "HFA", pipeline: ["edit-video"], status: "huy", outputs: { _parent: a.id } });
  const f = mk(path.join(cfg.outputRoot, `x_${a.id}`, "design-anh", "anh.png"));
  const run = createDonDuAn({ store, cfg, log: () => {}, now: () => clock, dirsOf: (t) => [path.join(cfg.outputRoot, `x_${t.id}`)] });
  await run(); clock += 60000;
  for (const r of store.rows.values()) r.updated_at = new Date(clock).toISOString();
  await run();
  assert.ok(fs.existsSync(f), "có việc hủy trong nhóm → giữ");
  assert.equal(huy.status, "huy");
  assert.ok(!inside(cfg.outputRoot, cfg.outputRoot) && inside(cfg.outputRoot, path.join(cfg.outputRoot, "a")) && !inside(cfg.outputRoot, path.join(cfg.outputRoot, "..", "b")));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("file có vị trí thật thuộc ổ Drive không bao giờ bị xóa, kể cả khi lọt vào thư mục việc", () => {
  const { tmp, cfg, mk } = setup();
  const { scan } = require("../lib/don-du-an");
  const dir = path.join(cfg.outputRoot, "x_1");
  mk(path.join(dir, "edit-video", "out.mp4"));
  const drv = mk(path.join(cfg.driveRoot, "clip.mp4"));
  fs.symlinkSync(drv, path.join(dir, "edit-video", "clip.mp4"));
  const r = scan(dir, [cfg.driveRoot]);
  assert.deepEqual(r.files.map((f) => path.basename(f.p)), ["out.mp4"]);
  assert.equal(r.kept.length, 1);
  assert.deepEqual(scan(path.join(cfg.driveRoot), [cfg.driveRoot]).files, [], "thư mục thuộc ổ Drive: không nhận file nào");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("quét một lần việc xong trước mốc (sổ cũ chưa có quet_cu): dọn, giữ video chưa có trên Drive, chỉ chạy một lần", async () => {
  const { tmp, cfg, mk } = setup();
  let clock = Date.parse("2026-12-22T05:00:00Z");
  const store = fakeStore();
  const old = store.insert({ title: "Video cũ", brand: "HFA", pipeline: ["edit-video", "nha-sep"], step: 2 });
  store.rows.get(old.id).updated_at = "2026-12-15T03:00:00.000Z";
  const huy = store.insert({ title: "Nhóm có hủy", brand: "HFA", pipeline: ["edit-video"], step: 1 });
  store.insert({ title: "con hủy", brand: "HFA", pipeline: ["nha-sep"], status: "huy", outputs: { _parent: huy.id } });
  const d1 = path.join(cfg.outputRoot, `x_${old.id}`), d2 = path.join(cfg.outputRoot, `x_${huy.id}`);
  mk(path.join(d1, "edit-video", "_tam", "build.tmp"), 7000); const vid = mk(path.join(d1, "edit-video", "final.mp4"), 5000);
  const keep2 = mk(path.join(d2, "edit-video", "_tam", "b.tmp"), 100);
  fs.mkdirSync(cfg.outputRoot, { recursive: true });
  fs.writeFileSync(path.join(cfg.outputRoot, ".don-du-an.json"), JSON.stringify({ since: "2026-12-19T03:00:00.000Z", done: {} })); // sổ trên TOON từ 19/12
  const logs = [];
  const run = createDonDuAn({ store, cfg, log: (m) => logs.push(m), now: () => clock, dirsOf: (t) => [path.join(cfg.outputRoot, `x_${t.id}`)] });
  await run();
  assert.ok(!fs.existsSync(path.join(d1, "edit-video", "_tam")), "việc xong trước 19/12 được dọn");
  assert.ok(fs.existsSync(vid), "video thành phẩm chưa có trên Drive: giữ");
  assert.ok(fs.existsSync(keep2), "nhóm có việc hủy: không đụng");
  assert.ok(logs.some((m) => /quét một lần/.test(m)));
  const st = JSON.parse(fs.readFileSync(path.join(cfg.outputRoot, ".don-du-an.json"), "utf8"));
  assert.ok(st.quet_cu, "đánh dấu đã quét");
  const old2 = store.insert({ title: "Cũ khác", brand: "HFA", pipeline: ["edit-video"], step: 1 });
  store.rows.get(old2.id).updated_at = "2026-12-10T03:00:00.000Z";
  const f3 = mk(path.join(cfg.outputRoot, `x_${old2.id}`, "edit-video", "_tam", "c.tmp"));
  await run();
  assert.ok(fs.existsSync(f3), "lần sau không quét việc cũ nữa");
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("việc dựng đã xong nhưng việc bàn giao còn chờ anh đăng: giữ nguyên thư mục dựng + video xuất (lỗi #143 22/12/2026)", async () => {
  const { tmp, cfg, mk } = setup();
  let clock = Date.parse("2026-12-22T03:00:00Z");
  const store = fakeStore();
  const run0 = createDonDuAn({ store, cfg, log: () => {}, now: () => clock, dirsOf: () => [] });
  await run0(); // mốc since
  clock += 60000;
  const exp = path.join(cfg.videoExportRoot, "2026-12-09_HFP_gym-kid");
  const parent = store.insert({ title: "Gym Kid phỏng vấn", brand: "HFP", pipeline: ["nha-sep", "edit-video", "nha-sep", "tach-video"], step: 4 });
  store.rows.get(parent.id).outputs["edit-video"] = { export: { dir: exp, files: ["a.mp4"] } };
  const pdir = path.join(cfg.outputRoot, `2026-12-09_HFP_gym-kid_${parent.id}`);
  const vid = mk(path.join(exp, "a.mp4"), 3000), work = mk(path.join(pdir, "edit-video", "a.mp4"), 3000);
  mk(path.join(cfg.driveRoot, "[HT Fitness] Marketing", "a.mp4"), 3000); // có bản trên Drive: luật "giữ thành phẩm chưa có trên Drive" không cứu
  const banGiao = { video: vid.split(path.sep).join("/"), buoc: 3 };
  // (a) việc con có _parent: nhóm chưa xong → không dọn.
  const kid = store.insert({ title: "Video: Gym Kid", brand: "HFP", pipeline: ["nha-sep", "edit-video", "nha-sep", "nha-sep", "phieu-base-xong"], step: 3, outputs: { _parent: parent.id, _ban_giao: banGiao } });
  const dirsOf = (t) => [path.join(cfg.outputRoot, `2026-12-09_HFP_gym-kid_${t.id}`), t.outputs?.["edit-video"]?.export?.dir].filter(Boolean);
  const run = createDonDuAn({ store, cfg, log: () => {}, now: () => clock, dirsOf });
  for (const r of store.rows.values()) r.updated_at = new Date(clock).toISOString();
  await run();
  assert.equal(store.rows.get(kid.id).status, "cho-sep");
  assert.ok(fs.existsSync(vid) && fs.existsSync(work), "cha xong, con còn chờ: không xóa gì");
  // (b) mất liên kết nhóm (con không ghi _parent) nhưng nguyên liệu bàn giao trỏ vào thư mục xuất: chốt thứ hai vẫn giữ.
  delete store.rows.get(kid.id).outputs._parent;
  clock += 60000;
  for (const r of store.rows.values()) r.updated_at = new Date(clock).toISOString();
  await run();
  assert.ok(fs.existsSync(vid), "thư mục video xuất đang được việc mở dùng: giữ");
  assert.ok(store.events.some((e) => e.kind === "don-dep" && /Giữ, chưa dọn[^]*#\d+ còn mở đang dùng/.test(e.msg)));
  // (c) anh bấm Hoàn thành ở việc bàn giao, việc con xong → lượt sau mới dọn.
  store.rows.get(kid.id).outputs._parent = parent.id;
  await store.patch(kid.id, { step: 5 });
  clock += 60000;
  for (const r of store.rows.values()) r.updated_at = new Date(clock).toISOString();
  await run();
  assert.ok(!fs.existsSync(vid) && !fs.existsSync(work), "cả nhóm xong: dọn (video đã có bản trên Drive)");
  fs.rmSync(tmp, { recursive: true, force: true });
});
