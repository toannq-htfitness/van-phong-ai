"use strict";
// 22/12/2026: video chính lên thư mục Drive, không tải video lên Supabase, app phát từ Drive (mã file tra bằng Claude ngắn).
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");

test("video dựng xong: bản chính vào thư mục Drive, không tải video lên app, có nút Drive, tra được mã Drive", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-drive-"));
  const drive = path.join(tmp, "G"); fs.mkdirSync(drive);
  const cfg = { ...DEFAULTS, outputRoot: path.join(tmp, "ket-qua"), videoExportRoot: path.join(tmp, "Video xuat ra"), imageExportRoot: path.join(tmp, "Anh final"),
    agentDocsRoot: path.join(tmp, "so-tay"), driveRoot: drive, videoDriveRoot: path.join(drive, "Toon's Office", "Video"), appUrl: "https://vi-du.github.io/van-phong-ai/", quietHours: [0, 0] };
  fs.mkdirSync(cfg.outputRoot);
  const store = fakeStore(), tg = fakeTg(), calls = [];
  const runner = async (o) => {
    calls.push(o);
    if (o.tools && o.tools.length === 1 && /search_files$/.test(o.tools[0])) return { ok: true, text: 'Đây: {"clip.mp4": "1AbCdEfGhIjKlMnOpQrStUvWxYz012345"}', secs: 1 };
    return fakeRunner(["ok"])(o);
  };
  const eng = createEngine({ store, tg, runner, cfg, meta: loadRooms(), log: () => {} });
  const v = store.insert({ title: "Video Drive", brand: "HFA", urgency: 1, pipeline: ["edit-video", "nha-sep"] });
  await eng.tick(); await eng.idle();
  const o = store.rows.get(v.id).outputs["edit-video"];
  assert.ok(o.export.dir.startsWith(cfg.videoDriveRoot), "thành phẩm vào thư mục Drive");
  assert.deepEqual(fs.readdirSync(o.export.dir).sort(), ["PHIEU-DUYET.md", "clip.mp4", "clip_cover.jpg"], "không chép bản preview");
  assert.ok(!fs.existsSync(cfg.videoExportRoot), "không còn bản trong Video xuất ra trên máy");
  assert.ok(o.files.filter((f) => /\.mp4$/.test(f.name)).every((f) => !f.storage), "không tải video nào lên Supabase");
  assert.deepEqual(o.drive.files, [{ name: "clip.mp4" }]);
  const btn = tg.sent.flatMap((m) => (m.buttons || []).flat()).find((b) => b.url && /drive\.google\.com/.test(b.url));
  assert.ok(btn && /search\?q=/.test(btn.url), "Telegram có nút mở Drive (chưa có mã thì tìm theo tên)");

  await eng.driveIds();
  const d = store.rows.get(v.id).outputs["edit-video"].drive;
  assert.equal(d.files[0].id, "1AbCdEfGhIjKlMnOpQrStUvWxYz012345");
  const look = calls.find((c) => c.tools && c.tools.length === 1);
  assert.equal(look.model, "haiku"); assert.match(look.prompt, /clip\.mp4/);
  const n = calls.length;
  await eng.driveIds();
  assert.equal(calls.length, n, "đủ mã rồi thì không tra nữa");
});

test("mã Drive lạ (không đúng dạng) thì bỏ qua; tối đa 8 lần thử", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-drive2-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, driveRoot: tmp, videoDriveRoot: path.join(tmp, "V"), quietHours: [0, 0] };
  const store = fakeStore();
  let clock = Date.now();
  const runner = async () => ({ ok: true, text: '{"a.mp4": "../../etc"}', secs: 1 });
  const eng = createEngine({ store, tg: fakeTg(), runner, cfg, meta: loadRooms(), log: () => {}, now: () => clock });
  const t = store.insert({ title: "x", brand: "HFA", pipeline: ["edit-video", "nha-sep"] });
  const row = store.rows.get(t.id); row.step = 1; row.room = "nha-sep"; row.status = "cho-sep";
  row.outputs["edit-video"] = { text: "", files: [], drive: { dir: "x", files: [{ name: "a.mp4" }], tries: 0 } };
  for (let i = 0; i < 10; i++) { await eng.driveIds(); clock += 6 * 60000; }
  const d = store.rows.get(t.id).outputs["edit-video"].drive;
  assert.equal(d.files[0].id, undefined);
  assert.equal(d.tries, 8);
});

test("thư mục video theo brand: HFP năm/THÁNG m, HFA m-năm, TLG năm/bộ source, brand khác dùng thư mục chung", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-brand-"));
  const drive = path.join(tmp, "G");
  const mkd = (rel) => fs.mkdirSync(path.join(drive, ...rel.split("/")), { recursive: true });
  mkd("[HT Fitness] Marketing/HFP/VIDEO/EDITED"); mkd("[HT Fitness] Marketing/HFA/VIDEO/EDITED"); mkd("[HT Fitness] Marketing/THE LEGEND GYM/VIDEO/EDITED");
  const cfg = { ...DEFAULTS, outputRoot: path.join(tmp, "ket-qua"), videoExportRoot: path.join(tmp, "Video xuat ra"), imageExportRoot: path.join(tmp, "Anh final"),
    agentDocsRoot: path.join(tmp, "so-tay"), driveRoot: drive, videoDriveRoot: path.join(drive, "Toon's Office", "Video"), driveIdLookup: false, quietHours: [0, 0] };
  fs.mkdirSync(cfg.outputRoot);
  const store = fakeStore();
  const runner = async (o) => {
    if (/TLG/.test(o.prompt) && path.basename(o.cwd) === "edit-video") fs.writeFileSync(path.join(o.cwd, "bo-source.txt"), "Tập lưng TLG (Tiên Hoàng: Duy/Phúc)\n");
    return fakeRunner(["ok"])(o);
  };
  const eng = createEngine({ store, tg: fakeTg(), runner, cfg, meta: loadRooms(), log: () => {} });
  const ids = {};
  for (const brand of ["HFP", "HFA", "TLG", "STEPUP"]) {
    const v = store.insert({ title: `Video ${brand}`, brand, urgency: 1, pipeline: ["edit-video", "nha-sep"], brief: `brand ${brand}` });
    ids[brand] = v.id;
    await eng.tick(); await eng.idle();
  }
  const day = new Date(store.rows.get(ids.HFP).created_at).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const [y, m] = day.split("-"), mm = String(+m);
  const dirOf = (b) => store.rows.get(ids[b]).outputs["edit-video"].export.dir;
  const MK = path.join(drive, "[HT Fitness] Marketing");
  assert.equal(path.dirname(dirOf("HFP")), path.join(MK, "HFP", "VIDEO", "EDITED", y, `THÁNG ${mm}`));
  assert.equal(path.dirname(dirOf("HFA")), path.join(MK, "HFA", "VIDEO", "EDITED", y, `${mm}-${y}`));
  assert.equal(path.dirname(dirOf("TLG")), path.join(MK, "THE LEGEND GYM", "VIDEO", "EDITED", y, "Tập lưng TLG (Tiên Hoàng Duy Phúc)"), "tên bộ source bỏ ký tự cấm");
  assert.ok(dirOf("STEPUP").startsWith(cfg.videoDriveRoot), "brand chưa có thư mục: dùng thư mục chung");
  assert.ok(fs.existsSync(path.join(dirOf("HFP"), "clip.mp4")));
  assert.match(path.basename(dirOf("HFP")), new RegExp(`^${day}_`));
});

test("Step Up: chọn thư mục theo loại video trên ổ Drive Step Up; chưa rõ loại thì thư mục chung", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-stepup-"));
  const g = path.join(tmp, "G"), iDrive = path.join(tmp, "I");
  fs.mkdirSync(g, { recursive: true });
  // Trên Drive tên thư mục là "VIDEO " (có dấu cách cuối), cấu hình ghi "VIDEO": vẫn tìm ra.
  for (const rel of ["MARKETING/VIDEO /BRANDING/EDITED", "MARKETING/VIDEO /KIẾN THỨC", "MARKETING/VIDEO /THÀNH QUẢ/EDITED"]) fs.mkdirSync(path.join(iDrive, ...rel.split("/")), { recursive: true });
  const brands = { ...DEFAULTS.videoDriveBrands, STEPUP: { ...DEFAULTS.videoDriveBrands.STEPUP, o: iDrive } };
  const cfg = { ...DEFAULTS, outputRoot: path.join(tmp, "ket-qua"), videoExportRoot: path.join(tmp, "Video xuat ra"), imageExportRoot: path.join(tmp, "Anh final"),
    agentDocsRoot: path.join(tmp, "so-tay"), driveRoot: g, videoDriveRoot: path.join(g, "Toon's Office", "Video"), videoDriveBrands: brands, driveIdLookup: false, quietHours: [0, 0] };
  fs.mkdirSync(cfg.outputRoot);
  const store = fakeStore();
  const runner = async (o) => {
    if (/VJ-THU/.test(o.prompt) && path.basename(o.cwd) === "edit-video") fs.writeFileSync(path.join(o.cwd, "loai-video.txt"), "vj\n");
    return fakeRunner(["ok"])(o);
  };
  const eng = createEngine({ store, tg: fakeTg(), runner, cfg, meta: loadRooms(), log: () => {} });
  const ids = {};
  for (const [k, title] of [["tre", "Góc của con #7"], ["vj", "Video VJ-THU chỉ đường"], ["none", "Video không rõ loại"]]) {
    const v = store.insert({ title, brand: "STEPUP", urgency: 1, pipeline: ["edit-video", "nha-sep"], brief: title });
    ids[k] = v.id; await eng.tick(); await eng.idle();
  }
  const day = new Date(store.rows.get(ids.tre).created_at).toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
  const [y, m] = day.split("-");
  const dirOf = (k) => store.rows.get(ids[k]).outputs["edit-video"].export.dir;
  assert.equal(path.dirname(dirOf("tre")), path.join(iDrive, "MARKETING", "VIDEO ", "THÀNH QUẢ", "EDITED", y, `THÁNG ${+m}`));
  assert.equal(path.dirname(dirOf("vj")), path.join(iDrive, "MARKETING", "VIDEO ", "BRANDING", "EDITED", y, `THÁNG ${+m}`), "loai-video.txt quyết định");
  assert.ok(dirOf("none").startsWith(cfg.videoDriveRoot), "chưa rõ loại: thư mục chung");
});

test("dọn một lần video preview cũ trên Supabase: xóa file, bỏ đường dẫn app, không chạy lại", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-donapp-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, driveRoot: tmp, quietHours: [0, 0] };
  const store = fakeStore();
  const t = store.insert({ title: "x", brand: "HFA", pipeline: ["edit-video", "nha-sep"] });
  store.rows.get(t.id).outputs["edit-video"] = { text: "", files: [{ name: "a_preview.mp4", storage: "1/edit-video/x/a_preview.mp4" }, { name: "a_cover.jpg", storage: "1/edit-video/x/a_cover.jpg" }, { name: "a.mp4", local: "C:/a.mp4" }] };
  const eng = createEngine({ store, tg: fakeTg(), runner: fakeRunner([]), cfg, meta: loadRooms(), log: () => {} });
  const r = await eng.donVideoApp();
  assert.equal(r.removed, 1);
  assert.deepEqual(store.removed, ["1/edit-video/x/a_preview.mp4"], "chỉ xóa video preview, giữ ảnh bìa");
  const files = store.rows.get(t.id).outputs["edit-video"].files;
  assert.equal(files.find((f) => f.name === "a_preview.mp4").storage, undefined);
  assert.equal(files.find((f) => f.name === "a_cover.jpg").storage, "1/edit-video/x/a_cover.jpg");
  assert.equal(await eng.donVideoApp(), null, "đã dọn thì không chạy lại");
});

test("đoán loại video Step Up: bỏ câu phủ định, VJ / chỉ đường xét trước video trẻ (#122, 22/12/2026)", () => {
  const { videoKind } = require("../lib/video-drive");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vp-kind-"));
  const brief = 'Dựng video dọc 1080×1920, 40–50s. Người dẫn: VJ (không phải video học sinh, KHÔNG dùng skill kid-showcase-edit; dựng theo kit Step Up).\nĐã xem trước 2 clip: IMG_5028 = VJ áo Step Up cầm mic nói trước camera trên đường Vũ Chí Thắng.';
  assert.equal(videoKind({ title: "SU12-10 · Từ đường Vũ Chí Thắng vào Step Up: đi thế nào? (VJ chỉ đường)", brief }, dir), "vj");
  assert.equal(videoKind({ title: "Video: Đường vào Step Up (1/1)", brief }, dir), "vj", "tên ngắn không có VJ: vẫn ra VJ từ brief, không vì câu KHÔNG kid-showcase");
  assert.equal(videoKind({ title: "Video: Đường vào Step Up", brief: "KHÔNG dùng skill kid-showcase-edit." }, dir), null, "chỉ có câu phủ định: chưa rõ loại");
  assert.equal(videoKind({ title: "Video: Góc của con #8", brief: "Dùng skill kid-showcase-edit." }, dir), "tre");
  assert.equal(videoKind({ title: "Mẹo dạy con đọc sớm", brief: "Video kiến thức cho phụ huynh." }, dir), "kien-thuc");
  fs.writeFileSync(path.join(dir, "loai-video.txt"), "tre\n");
  assert.equal(videoKind({ title: "x (VJ chỉ đường)", brief }, dir), "tre", "loại bước dựng ghi luôn được ưu tiên");
});
