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

test("mỗi video một việc, theo thứ tự trong ket-qua, có caption → thẳng ô bàn giao (Sếp tự đăng) → phiếu Base", () => {
  const items = TV.plan(task(TEXT), 2);
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((x) => x.row.title.replace(/^Video: /, "").split(" (")[0]), ["Romanian Deadlift", "Barbell Hip Thrust"]);
  for (const it of items) {
    assert.equal(it.hasCaption, true);
    assert.deepEqual(it.row.pipeline, ["edit-video", "nha-sep", "nha-sep", "phieu-base-xong"], "không còn phòng Đăng bài cho video");
    assert.equal(it.row.outputs._ban_giao.buoc, 2, "ô bàn giao ngay sau ô duyệt video");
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
  // Nguyên liệu bàn giao: đường dẫn đầy đủ, caption đúng video (không dòng tiêu đề mục con), trang + nền tảng, giờ đề xuất.
  const bg = items[0].row.outputs._ban_giao;
  assert.equal(bg.video, String.raw`C:\x\HFP_RomanianDeadlift_20261207.mp4`, "đường dẫn Windows để dán vào hộp thoại Mở");
  assert.equal(bg.thu_muc, String.raw`C:\x`);
  assert.equal(bg.thumb, String.raw`C:\x\HFP_RomanianDeadlift_20261207_cover.jpg`);
  assert.equal(bg.srt, String.raw`C:\x\HFP_RomanianDeadlift_20261207.srt`);
  assert.match(bg.caption, /^CÚI LƯNG/); assert.doesNotMatch(bg.caption, /###/);
  assert.deepEqual(bg.dang, [{ trang: "HT Fitness Private", nen_tang: "Facebook Reels", caption: bg.caption }]);
  assert.equal(bg.gio_de_xuat, "2026-12-10T12:00:00.000Z"); assert.equal(bg.viec_goc, 9);
  assert.ok(!items[1].row.outputs._ban_giao.video.includes("_preview"), "không bàn giao bản preview");
  // Có thư mục Video xuất ra thì đưa bản trong đó (bản đầy đủ Sếp dùng).
  const exp = TV.plan(task(TEXT, both, { outputs: { "edit-video": { text: TEXT, files: both, export: { dir: "D:/Video xuat ra/2026-12-07_HFP_lvl", files: both.map((f) => f.name) } } } }), 2);
  assert.equal(exp[0].row.outputs._ban_giao.video, String.raw`D:\Video xuat ra\2026-12-07_HFP_lvl\HFP_RomanianDeadlift_20261207.mp4`);
  // Step Up: bỏ phiếu base → Hoàn thành ở ô bàn giao là xong việc; vị trí ô bàn giao vẫn đúng.
  const su = WF.fit({ ...items[0].row, brand: "STEPUP" });
  assert.deepEqual(su.pipeline, ["edit-video", "nha-sep", "nha-sep"]); assert.equal(su.outputs._ban_giao.buoc, 2);
});

test("ô bàn giao: kind bangiao, Hoàn thành ghi giờ đã đăng (+ link) và đi tiếp phiếu Base", () => {
  const [it] = TV.plan(task(TEXT), 2, "edit-video", Date.parse("2026-12-19T03:00:00Z"));
  const t = { ...it.row, id: 50, room: "nha-sep", status: "cho-sep" };
  assert.equal(WF.kind(t), "bangiao");
  const r = WF.row(t, Date.parse("2026-12-19T03:00:00Z"));
  assert.match(r.action, /tự đăng/); assert.ok(r.canApprove);
  assert.deepEqual(WF.rowActions(t, r).map((a) => a.label), ["Đã đăng · Hoàn thành", "Gửi link bài", "Dời nhắc"]);
  const ok = WF.approve(t, Date.parse("2026-12-19T05:00:00Z"));
  assert.equal(ok.step, 3); assert.equal(ok.status, "cho"); assert.equal(ok.outputs._ban_giao.da_dang_at, "2026-12-19T05:00:00.000Z");
  const link = WF.answer(t, "https://facebook.com/reel/1", Date.parse("2026-12-19T05:00:00Z"));
  assert.equal(link.step, 3); assert.equal(link.boss_note, "https://facebook.com/reel/1"); assert.equal(link.outputs._ban_giao.link, "https://facebook.com/reel/1");
  assert.equal(WF.kind({ ...t, step: 1 }), "duyet", "ô duyệt video (không phải ô bàn giao) giữ nguyên cách hiểu cũ");
});

test("quy trình video cũ có Đăng bài (việc chưa dựng) đổi đuôi thành tách video; việc đã qua duyệt video giữ nguyên", () => {
  const old = ["kich-ban", "nha-sep", "nha-sep", "edit-video", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich", "phieu-base-xong"];
  assert.deepEqual(WF.fit({ brand: "HFA", step: 0, pipeline: old }).pipeline, ["kich-ban", "nha-sep", "nha-sep", "edit-video", "nha-sep", "tach-video"]);
  assert.deepEqual(WF.fit({ brand: "HFA", step: 5, pipeline: old }).pipeline, old, "đã tới bước đăng: không đổi giữa chừng");
  const anh = ["viet-content", "nha-sep", "design-anh", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich", "phieu-base-xong"];
  assert.deepEqual(WF.fit({ brand: "HFP", step: 0, pipeline: anh }).pipeline, anh, "bài ảnh vẫn qua Đăng bài");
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
  assert.match(WF.row(store.rows.get(v.id), Date.now()).action, /mỗi video thành một việc bàn giao/);
  await eng.boss.approve(v.id);
  await eng.tick(); await eng.idle();
  const parent = store.rows.get(v.id);
  assert.equal(parent.status, "xong");
  const kids = [...store.rows.values()].filter((t) => t.outputs?._parent === v.id);
  assert.equal(kids.length, 1, "fake runner dựng 1 video (clip.mp4) → 1 việc");
  assert.equal(kids[0].room, "viet-content", "kết quả giả không có caption → viết content trước");
  assert.ok(WF.approved(kids[0]) && !WF.needsApproval(kids[0]), "việc con đi tiếp, không bắt duyệt để làm lại");
  assert.deepEqual(kids[0].outputs["edit-video"].files.map((f) => f.name).sort(), ["clip.mp4", "clip_cover.jpg", "clip_preview.mp4"]);
  assert.equal(kids[0].outputs._ban_giao.caption, null, "chưa có caption: chờ phòng Viết content");
  // Viết content xong → ô bàn giao; anh bấm Hoàn thành → phiếu Base (worker làm tiếp, không qua Đăng bài).
  await eng.tick(); await eng.idle();
  const kid = store.rows.get(kids[0].id);
  assert.equal(kid.room, "nha-sep"); assert.equal(WF.kind(kid), "bangiao");
  await eng.boss.approve(kid.id);
  assert.equal(store.rows.get(kid.id).room, "phieu-base-xong"); assert.ok(store.rows.get(kid.id).outputs._ban_giao.da_dang_at);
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

// #147, #148 (23/12/2026): long-to-shorts dừng ở điểm duyệt 1 (bảng clip + hook, chưa có .mp4). Bấm Duyệt trước đây đẩy
// thẳng sang Tách video và báo lỗi "chưa có file video thành phẩm".
test("điểm duyệt giữa chừng của Edit video: Duyệt = về lại phòng dựng tiếp kèm lời Sếp, không sang Tách video", () => {
  const at = Date.parse("2026-12-23T10:00:00+07:00");
  const mid = { id: 147, brand: "TLG", title: "Long-to-shorts", pipeline: ["edit-video", "nha-sep", "tach-video"], step: 1, status: "cho-sep", room: "nha-sep",
    outputs: { _approval: "approved", "edit-video": { text: "⏸ Điểm duyệt 1", files: [{ name: "candidates.json" }, { name: "digest.md", cu: true }, { name: "khung.jpg" }] } } };
  assert.equal(WF.kind(mid), "duyet");
  assert.equal(WF.midway(mid), true);
  const f = WF.approve(mid, at, "1a, 2a, 3a");
  assert.equal(f.step, 0, "về lại phòng Edit video");
  assert.equal(f.status, "cho");
  assert.equal(f.outputs._reuse, true);
  assert.match(f.boss_note, /dựng tiếp/);
  assert.match(f.boss_note, /Sếp chốt: 1a, 2a, 3a/);
  assert.doesNotMatch(WF.approve(mid, at).boss_note, /Sếp chốt/, "không ghi gì: theo phương án đề xuất");
  assert.match(WF.row(mid, at).action, /dựng tiếp/);
  assert.equal(WF.row(mid, at).midway, true);
  // Đã có video .mp4 (bản preview không tính): duyệt như cũ, sang Tách video.
  const done = { ...mid, outputs: { ...mid.outputs, "edit-video": { text: "xong", files: [{ name: "a_preview.mp4" }, { name: "a.mp4" }, { name: "a.srt" }] } } };
  assert.equal(WF.midway(done), false);
  assert.deepEqual(WF.approve(done, at, "bỏ qua"), { status: "cho", boss_note: null, step: 2 });
  const onlyPreview = { ...mid, outputs: { ...mid.outputs, "edit-video": { text: "x", files: [{ name: "a_preview.mp4" }] } } };
  assert.equal(WF.midway(onlyPreview), true, "chỉ có bản preview: chưa phải video thành phẩm");
  // Ô duyệt của phòng khác không đổi.
  const content = { ...mid, pipeline: ["viet-content", "nha-sep", "dang-bai"], outputs: { _approval: "approved", "viet-content": { text: "bài", files: [] } } };
  assert.equal(WF.midway(content), false);
  assert.deepEqual(WF.approve(content, at), { status: "cho", boss_note: null, step: 2 });
});

test("worker: Tách video nhận việc chưa có .mp4 thì trả về phòng Edit video, không báo lỗi; Telegram ghi Duyệt, dựng tiếp", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-tv-mid-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, videoExportRoot: path.join(tmp, "V"), imageExportRoot: path.join(tmp, "A"), agentDocsRoot: path.join(tmp, "s"), driveRoot: tmp, quietHours: [0, 0] };
  const meta = loadRooms(), store = fakeStore(), tg = fakeTg();
  const eng = createEngine({ store, tg, runner: fakeRunner([]), cfg, meta, log: () => {} });
  // Việc bị đẩy sang Tách video bởi bản cũ (như #147 trước khi sửa tay).
  const v = store.insert({ title: "Long-to-shorts", brand: "TLG", pipeline: ["edit-video", "nha-sep", "tach-video"], step: 2,
    outputs: { _approval: "approved", "edit-video": { text: "⏸ Điểm duyệt 1", files: [{ name: "candidates.json" }] } } });
  await eng.tick(); await eng.idle();
  const back = store.rows.get(v.id);
  assert.notEqual(back.status, "loi");
  assert.equal(back.last_error ?? null, null);
  assert.ok(back.step === 0 || back.room === "nha-sep", `về phòng Edit video (đang: bước ${back.step}, ${back.room}, ${back.status})`);
  assert.ok(back.boss_note || back.room === "nha-sep");
  assert.ok(store.events.some((e) => e.id === v.id && e.kind === "tra-ve"));
  assert.equal([...store.rows.values()].filter((t) => t.outputs?._parent === v.id).length, 0, "không tạo việc con");
  // Nút Telegram ở điểm duyệt giữa chừng.
  const mid = store.insert({ title: "Clip", brand: "TLG", pipeline: ["edit-video", "nha-sep", "tach-video"], step: 1,
    outputs: { _approval: "approved", "edit-video": { text: "⏸", files: [{ name: "candidates.json" }] } } });
  await eng.notifyBoss(store.rows.get(mid.id));
  const btns = tg.sent.at(-1).buttons.flat().map((b) => b.text);
  assert.ok(btns.some((x) => /Duyệt, dựng tiếp/.test(x)), btns.join(" | "));
});

// Sếp 23/12/2026: bàn giao tự đăng thì đưa đường dẫn file trên Drive (đã đồng bộ về PC), không phải "Video xuất ra".
test("bàn giao: nguyên liệu trỏ bản trên Drive khi có, rồi mới tới thư mục thành phẩm trên máy", () => {
  const names = both.map((f) => f.name).filter((n) => !/_preview/.test(n));
  const exp = { dir: "C:\\Videos\\Video xuất ra\\2026-12-07_HFP_bo", files: [...names, "PHIEU-DUYET.md"] };
  const G = "G:\\Drive của tôi\\[HT Fitness] Marketing\\HFP\\VIDEO\\EDITED\\2026\\THÁNG 12\\2026-12-07_bo";
  const withDrive = task(TEXT, both, {});
  withDrive.outputs["edit-video"] = { ...withDrive.outputs["edit-video"], export: exp, drive: { dir: G, files: [{ name: "HFP_RomanianDeadlift_20261207.mp4", id: "x".repeat(30) }, { name: "HFP_BarbellHipThrust_20261207.mp4" }] } };
  const [rdl] = TV.plan(withDrive, 2);
  const g = G;
  assert.equal(rdl.row.outputs._ban_giao.video, `${g}\\HFP_RomanianDeadlift_20261207.mp4`);
  assert.equal(rdl.row.outputs._ban_giao.srt, `${g}\\HFP_RomanianDeadlift_20261207.srt`);
  assert.equal(rdl.row.outputs._ban_giao.thumb, `${g}\\HFP_RomanianDeadlift_20261207_cover.jpg`);
  assert.equal(rdl.row.outputs._ban_giao.thu_muc, g, "dòng thư mục riêng để dán vào ô địa chỉ");
  // Chưa có bản Drive: như cũ, thư mục thành phẩm.
  const local = task(TEXT, both, {});
  local.outputs["edit-video"] = { ...local.outputs["edit-video"], export: exp };
  assert.equal(TV.plan(local, 2)[0].row.outputs._ban_giao.video, String.raw`C:\Videos\Video xuất ra\2026-12-07_HFP_bo\HFP_RomanianDeadlift_20261207.mp4`);
});

// 23/12/2026: dán "G:/Drive của tôi/…" vào hộp thoại Mở của Windows bị báo "Tên tệp không tồn tại".
test("đường dẫn bàn giao: dấu \\ của Windows, chữ có dấu dạng NFC; đường dẫn không có ổ đĩa giữ nguyên", () => {
  const nfd = "G:/Drive cu\u0309a to\u0302i/[HT Fitness] Marketing/HFA/VIDEO/EDITED/a.mp4";
  const w = WF.winPath(nfd);
  assert.equal(w, String.raw`G:\Drive của tôi\[HT Fitness] Marketing\HFA\VIDEO\EDITED\a.mp4`);
  assert.equal(w, w.normalize("NFC"));
  assert.equal(WF.winPath(String.raw`C:\a\\b/c.mp4`), String.raw`C:\a\b\c.mp4`);
  assert.equal(WF.winPath("/tmp/a/b.mp4"), "/tmp/a/b.mp4");
  assert.equal(WF.winPath(null), null);
  assert.equal(WF.dirOf(String.raw`G:\x\y\a.mp4`), String.raw`G:\x\y`);
});
