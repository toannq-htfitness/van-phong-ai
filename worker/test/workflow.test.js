"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const WF = require("../../app/workflow");
const { createEngine } = require("../lib/engine");
const { parsePlan } = require("../lib/plan");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");
const now = Date.parse("2026-12-07T01:00:00+07:00");
const iso = (s) => new Date(s).toISOString();
function make(t, runner) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tony-workflow-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg(), meta = loadRooms();
  // Các kịch bản ở đây giả lập phòng Claude Duet (kich-ban, ghi-hop) bằng runner như phòng thường; worker bỏ qua phòng Duet có test riêng (noi-duet.test.js).
  for (const r of Object.values(meta.rooms)) r.external = null;
  const cfg = { ...DEFAULTS, maxParallel: 8, appUrl: "https://test.invalid/app/", outputRoot: root, libraryRoot: null, imageExportRoot: null, videoExportRoot: null, driveRoot: root, quietHours: [0, 0] };
  const engine = createEngine({ store, tg, meta, cfg, runner: runner || fakeRunner([]), log() {}, now: () => now });
  return { root, store, tg, meta, engine };
}
test("duyệt hai việc riêng: phòng một làn; Tony app + Telegram vẫn trả lời khi phòng đang làm", async (t) => {
  const active = { phong: 0, chat: 0 }, high = { phong: 0, chat: 0 };
  let release, started;
  const workStarted = new Promise((r) => { started = r; });
  const calls = [];
  const { store, engine } = make(t, async (opts) => {
    const lane = path.basename(opts.cwd) === "chat" ? "chat" : "phong";
    active[lane]++; high[lane] = Math.max(active[lane], high[lane]); calls.push(path.basename(opts.cwd));
    try {
      if (calls.length === 1) await new Promise((r) => { release = r; started(); });
      if (lane === "chat") { await new Promise((r) => setTimeout(r, 2)); return { ok: true, text: '{"tra_loi":"Đã nhận"}' }; }
      return await fakeRunner([])(opts);
    } finally { active[lane]--; }
  });
  const w = ["STEPUP", "HFI"].map((brand) => store.insert(WF.hold({ title: brand, brand, pipeline: ["viet-content", "nha-sep"] })));
  for (const row of w) assert.equal(row.status, "cho-sep");
  await Promise.all(w.map((row) => engine.boss.approve(row.id, WF.gate(row))));
  const claims = await Promise.all([engine.tick(), engine.tick()]);
  assert.equal(claims.filter(Boolean).length, 1);
  await workStarted;
  await engine.onTelegram({ kind: "message", text: "Tư vấn một hướng làm việc" });
  store.chat.push({ id: 101, ai: "sep", noi_dung: "Nên chuẩn bị gì tiếp?", xu_ly: false });
  await engine.appChat();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(calls, ["viet-content", "chat", "chat"], "Tony trả lời cả hai kênh trong lúc phòng còn làm");
  assert.ok(store.chat.some((m) => m.ai === "tony" && m.kenh === "app"), "app nhận được trả lời của Tony");
  release(); await engine.idle(); await engine.tick(); await engine.idle();
  assert.deepEqual(high, { phong: 1, chat: 1 }, "phòng một làn, tin Tony lần lượt");
  assert.deepEqual(calls, ["viet-content", "chat", "chat", "viet-content"]);
  for (const row of w) assert.equal(WF.kind(await store.get(row.id)), "duyet");
});

test("một Reel nhiều Page giữ một việc; hiện sớm theo lịch quay, source không chặn việc khác", async (t) => {
  const { store, engine, meta } = make(t);
  const schedule = { quay_at: "2026-12-08T18:00:00+07:00", source_at: "2026-12-09T09:00:00+07:00", source: "footage Thái Hà", source_owner: "Ekip quay" };
  const pages = meta.pages.filter((x) => /^FB/.test(x.ten)).slice(0, 2).map((x) => x.ten);
  const plan = parsePlan(JSON.stringify({ viec: [
    { title: "Tour phòng", brand: "HFA", quy_trinh: "quay-dung-dang", gio_dang: "2026-12-11T19:30:00+07:00", trang: pages, chuan_bi: schedule },
    { title: "Video khác", brand: "HFA", quy_trinh: "kich-ban" },
  ] }), { meta, task: { id: 1, title: "Tháng này" }, now }).items;
  assert.equal(plan.length, 2); assert.deepEqual(plan[0].lich_dang.trang, pages);
  const video = store.insert(WF.hold(plan[0]));
  assert.equal(WF.row(video, now).early, true);
  assert.ok(Date.parse(WF.row(video, now).next) < Date.parse(schedule.quay_at));
  assert.equal(WF.row(video, now).post, iso("2026-12-11T19:30:00+07:00"));
  await engine.boss.approve(video.id); await engine.tick(); await engine.idle();
  await engine.boss.approve(video.id);
  const waiting = await store.get(video.id);
  assert.equal(WF.kind(waiting), "source");
  assert.match(WF.row(waiting, now).action, /Chờ quay: footage Thái Hà · Ekip quay/);
  const direct = store.insert({ ...plan[1], brand: "TLG" });
  assert.equal(direct.status, "cho", "thao tác giao trực tiếp đã xác nhận");
  await engine.tick(); await engine.idle(); assert.equal((await store.get(direct.id)).status, "cho-sep");
  assert.equal((await store.get(video.id)).status, "cho-sep");
  await engine.boss.answer(video.id, "https://drive.google.com/nguon");
  const ready = await store.get(video.id);
  assert.equal(ready.room, "edit-video"); assert.equal(ready.outputs._sources[ready.step], "https://drive.google.com/nguon");
});

test("bản tin không gọi Claude, không mang caption; link mở đúng việc, nút cũ không duyệt phiếu", async (t) => {
  const { store, tg, engine } = make(t, () => { throw new Error("không được gọi Claude"); });
  const caption = "Caption riêng được duyệt. ".repeat(400);
  const w = store.insert(WF.hold({ title: "Phiếu đã soạn: test", brand: "HFP", pipeline: ["dang-bai", "nha-sep", "dang-bai-lich"], brief: caption }));
  const initial = WF.gate(w);
  await engine.digestNow("sáng");
  assert.ok(tg.sent.some((m) => m.buttons.flat().some((b) => b.url?.endsWith(`?viec=${w.id}`))));
  assert.ok(tg.sent.every((m) => !m.text.includes(caption.slice(0, 100))));
  await assert.rejects(engine.boss.answer(w.id, "Bấm nhầm"), /cần duyệt/);
  await engine.boss.approve(w.id, initial);
  await store.patch(w.id, { step: 1, status: "cho-sep", outputs: { _approval: "approved", "dang-bai": {
    at: new Date(now).toISOString(), text: caption, phieu: { bai: [{ caption, trang: "Page A", files: ["C:/file.mp4"], gio: new Date(now + 864e5).toISOString() }] },
  } } });
  await assert.rejects(engine.boss.approve(w.id, initial), /đã thay đổi/);
  const current = await store.get(w.id);
  assert.equal(WF.kind(current), "dang"); assert.equal(current.outputs["dang-bai"].phieu.bai[0].caption, caption);
  await engine.onTelegram({ kind: "message", text: "/ds" });
  assert.ok(!tg.sent.at(-1).buttons.flat().some((b) => b.callback_data?.startsWith("ok:")));
  assert.equal((await store.get(w.id)).status, "cho-sep");
});

test("bảng ưu tiên việc lỡ mốc, việc gấp, việc chờ anh và việc đến hạn; đã dời luôn cuối", () => {
  const row = (id, urgency, hours, extra = {}) => ({
    id, title: "Việc", brand: "HFA", step: 0, pipeline: ["viet-content"], room: "viet-content", status: "cho",
    urgency, ...(hours === null ? {} : { due_at: new Date(now + hours * 3600000).toISOString() }), ...extra,
  });
  const rows = WF.rows([
    row(1, 4, 30), row(2, 1, null), row(3, 3, -1),
    row(4, 3, 10), row(5, 1, -2, { outputs: { _defer_until: new Date(now + 864e5).toISOString() } }),
    WF.hold(row(6, 2, 20)), row(7, 4, 2),
  ], now);
  assert.deepEqual(rows.map((x) => [x.id, x.priority]), [[3, 1], [7, 1], [2, 1], [6, 2], [4, 2], [1, 4], [5, 5]]);
});

test("nút ngay ở dòng đúng bước, phiếu đăng và kế hoạch vẫn cần mở bản đầy đủ", () => {
  const w = (id, pipeline, step = 0, outputs = {}) => ({ id, title: "X", brand: "HFA", pipeline, step, room: pipeline[step], status: "cho-sep", outputs });
  const actions = (t) => WF.rowActions(t, WF.row(t, now)).map((x) => [x.action, x.label]);
  assert.deepEqual(actions(WF.hold(w(1, ["viet-content"])))[0], ["approve", "Duyệt để làm"]);
  assert.deepEqual(actions(w(2, ["viet-content", "nha-sep"], 1, { "viet-content": { text: "Bản nháp" } }))[0], ["approve", "Duyệt đầu ra"]);
  assert.deepEqual(actions(w(3, ["dang-bai", "nha-sep", "dang-bai-lich"], 1, { "dang-bai": { text: "Phiếu đã lập" } })), [["open", "Xem phiếu để duyệt"]]);
  assert.deepEqual(actions(w(4, ["lap-ke-hoach", "nha-sep", "tach-viec"], 1, { "lap-ke-hoach": { text: "Kế hoạch" } }))[0], ["open", "Xem để duyệt"]);
  assert.deepEqual(actions(w(5, ["kich-ban", "nha-sep", "nha-sep", "edit-video"], 2))[0], ["note", "Gửi source"]);
});

test("video / ảnh thực tế (không kịch bản): bước đầu là gửi source, không hỏi duyệt để làm", () => {
  const meta = require("../../app/rooms.json").quy_trinh;
  const flow = (ma) => meta.find((f) => f.ma === ma).buoc;
  for (const ma of ["source-video", "source-anh"]) {
    const t = WF.hold({ id: 9, title: "Feedback hội viên", brand: "HFP", pipeline: flow(ma), step: 0, room: "nha-sep", status: "cho", outputs: { _prep: { source: "video buổi tập" } } });
    assert.equal(WF.kind(t), "source", ma);
    const r = WF.row(t, now);
    assert.match(r.action, /^Chờ gửi source: video buổi tập/);
    assert.deepEqual(WF.rowActions(t, r)[0], { action: "note", label: "Gửi source", primary: true });
    const next = WF.answer(t, "https://drive.google.com/x");
    assert.equal(next.step, 1);
    assert.equal(next.status, "cho");
    assert.equal(next.outputs._sources[1], "https://drive.google.com/x");
  }
  // Quy trình có viết bài trước ảnh vẫn là duyệt bài, không phải gửi source.
  assert.equal(WF.sourceAt({ pipeline: flow("bai-viet-anh") }), -1);
  assert.equal(WF.kind(WF.hold({ id: 8, pipeline: flow("video"), step: 0, room: "edit-video", status: "cho" })), "lam");
});

test("thanh tiến độ: ước theo trung vị lượt trước cùng phòng, không tự lên 100%", () => {
  const t0 = Date.parse("2026-12-09T10:00:00+07:00");
  const past = [300, 600, 900].map((secs, i) => ({ id: 100 + i, outputs: { "viet-content": { secs, at: iso(t0 - (i + 1) * 3600e3) } } }));
  const run = { id: 1, room: "viet-content", status: "dang-lam", locked_at: iso(t0) };
  const half = WF.runProgress(run, past, t0 + 300e3);
  assert.equal(half.expected, 600); assert.equal(half.pct, 50); assert.equal(half.samples, 3); assert.match(half.note, /còn khoảng 5 phút/);
  const late = WF.runProgress(run, past, t0 + 3600e3);
  assert.ok(late.pct >= 90 && late.pct <= 99); assert.match(late.note, /lâu hơn thường lệ/);
  const none = WF.runProgress({ ...run, room: "edit-video" }, past, t0 + 60e3);
  assert.equal(none.expected, 600); assert.equal(none.samples, 0); assert.equal(none.pct, 10);
});

test("quy chuẩn tên 19/12/2026: tên ngắn, brand một lần, tên dài giữ trong brief", () => {
  assert.equal(WF.label({ id: 87, brand: "HFP", title: "HFP · HFP · Video: VJ nữ gói 12 buổi" }), "#87 HFP · Video: VJ nữ gói 12 buổi");
  assert.equal(WF.label({ id: 5, brand: "TLG", title: "[TLG] Tony đánh giá nội dung · 19/12 (tự động)" }), "#5 TLG · Tony đánh giá nội dung · 19/12");
  const r = WF.named({ title: "HFA · Thuần Gym #4 \"Mua thẻ rồi sao cứ hẹn mai đi tập\" (mã -12, Hoàng Bi)", brand: "HFA", brief: "Dựng video." });
  assert.ok(r.title.split(" ").length <= 8 && !/HFA/.test(r.title), r.title);
  assert.match(r.brief, /^Tên đầy đủ \(dùng làm tiêu đề đầu ra\): Thuần Gym #4 .*Hoàng Bi\)\n\nDựng video\.$/);
  assert.equal(WF.fullTitle(r), "Thuần Gym #4 \"Mua thẻ rồi sao cứ hẹn mai đi tập\" (mã -12, Hoàng Bi)");
  const ok = WF.named({ title: "Web: gym cho người tiểu đường", brand: "HFP", brief: "x" });
  assert.deepEqual([ok.title, ok.brief], ["Web: gym cho người tiểu đường", "x"], "tên đúng chuẩn giữ nguyên");
  assert.equal(WF.named({ title: "Video: Hip Thrust (2/4)", brand: "HFP" }).title, "Video: Hip Thrust (2/4)", "giữ số thứ tự");
  const again = WF.named(r);
  assert.equal(again.brief, r.brief, "không chèn tên đầy đủ hai lần");
});

test("báo cáo 3 nhóm, mỗi việc 1 dòng, tối đa 10 dòng, việc kẹt luôn có chỗ", () => {
  const base = (id, extra) => ({ id, brand: "HFP", title: `Web: bài ${id}`, pipeline: ["viet-web", "nha-sep"], step: 0, room: "viet-web", urgency: 3, ...extra });
  const tasks = [
    ...Array.from({ length: 12 }, (_, i) => WF.hold(base(i + 1, {}))),
    base(50, { status: "dang-lam" }),
    base(60, { status: "loi", last_error: "Business Suite đòi đăng nhập lại" }),
  ];
  const rep = WF.report(tasks, now, { roomName: (k) => ({ "viet-web": "Viết web" })[k] || k });
  assert.deepEqual(rep.groups.map((g) => g.name), ["Cần anh duyệt", "Đang làm", "Kẹt"]);
  assert.equal(rep.shown, 10); assert.equal(rep.rest, 4);
  assert.equal(rep.groups[2].lines.length, 1, "việc kẹt không bị đẩy ra ngoài");
  assert.match(rep.groups[2].lines[0].text, /^#60 HFP · Web: bài 60 — lỗi: Business Suite/);
  assert.match(rep.groups[0].lines[0].text, /^#\d+ HFP · Web: bài \d+ — duyệt để làm/);
  assert.ok(rep.groups.flatMap((g) => g.lines).every((x) => !x.text.includes("\n")));
});

test("căng tin: phòng còn việc xếp hàng / giữ hạn mức / hỏi anh / lỗi không tính là nghỉ (19/12/2026)", () => {
  const now = Date.parse("2026-12-19T03:00:00Z");
  const t = (id, room, status, extra = {}) => ({ id, room, status, step: 1, pipeline: ["x", room], outputs: {}, ...extra });
  const tasks = [
    t(1, "edit-video", "cho"),
    t(2, "design-anh", "cho", { outputs: { _giu_han_muc: { reset: "2026-12-19T05:00:00Z" } } }),
    t(3, "design-anh", "cho", { outputs: { _giu_han_muc: { reset: "2026-12-19T02:00:00Z" } } }), // mốc giữ đã qua → chờ lượt
    t(4, "viet-web", "cho", { outputs: { _giu_han_muc: { reset: "2026-12-19T05:00:00Z" } } }),
    t(5, "viet-content", "cho-sep", { ask: "Ảnh dọc hay vuông?" }),
    t(6, "xu-huong", "cho-sep", { step: 0, outputs: { _approval: "todo" } }), // việc mới chưa duyệt: phòng vẫn trống
    t(7, "bao-cao", "loi"),
    t(8, "lap-ke-hoach", "dang-lam"),
  ];
  const st = (codes) => WF.roomState(codes, tasks, now);
  assert.equal(st(["edit-video", "tach-video"]).state, "cho-luot");
  assert.deepEqual([st(["design-anh"]).state, st(["design-anh"]).queued, st(["design-anh"]).held], ["cho-luot", 1, 1]);
  assert.equal(st(["viet-web"]).state, "han-muc"); assert.equal(st(["viet-web"]).until, "2026-12-19T05:00:00.000Z");
  assert.equal(st(["viet-content"]).state, "hoi");
  assert.equal(st(["xu-huong"]).state, "trong");
  assert.equal(st(["bao-cao"]).state, "loi");
  assert.equal(st(["lap-ke-hoach"]).state, "lam");
  assert.equal(st(["phieu-base"]).state, "trong");
});

test("bảng việc trong ngày: ☐ việc mở theo 3 nhóm, ☑ việc xong hôm nay (giờ VN), tối đa 10 dòng", () => {
  const now = Date.parse("2026-12-19T03:00:00Z"); // 10:00 VN
  const base = { brand: "HFP", pipeline: ["viet-content", "nha-sep"], outputs: { "viet-content": { text: "x" } } };
  const tasks = [
    ...Array.from({ length: 12 }, (_, i) => ({ ...base, id: i + 1, title: `Bài FB: số ${i + 1}`, status: "cho-sep", step: 1, room: "nha-sep" })),
    { ...base, id: 20, title: "Video: xong sáng nay", status: "xong", step: 2, updated_at: "2026-12-19T01:30:00Z" },
    { ...base, id: 21, title: "Video: xong 23h hôm qua", status: "xong", step: 2, updated_at: "2026-12-18T16:30:00Z" }, // 23:30 VN 18/12
    { ...base, id: 22, title: "Video: xong 0h30 hôm nay", status: "xong", step: 2, updated_at: "2026-12-18T17:30:00Z" }, // 00:30 VN 19/12
  ];
  const c = WF.checklist(tasks, now);
  const lines = c.groups.flatMap((g) => g.lines);
  assert.equal(lines.length, 10);
  assert.ok(lines.filter((x) => x.text.startsWith("☐")).length === 8 && c.rest === 4);
  assert.deepEqual(c.groups.at(-1).lines.map((x) => x.id), [20, 22]); assert.equal(c.done, 2);
  assert.match(c.groups.at(-1).lines[0].text, /^☑ #20 HFP · Video: xong sáng nay — xong 08:30/);
  assert.equal(c.day, "2026-12-19");
});
