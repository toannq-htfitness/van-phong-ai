"use strict";
// 15/12/2026: hạn mức 5 giờ dùng chung (máy văn phòng + Duet + chat). Bước có Claude chỉ bắt đầu khi còn đủ làm trọn;
// đăng bài / phiếu base khi còn ít thì để Sếp tự làm; Sếp có nút Tạm dừng (cả khi đang làm) và Hoàn thiện.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const WF = require("../../app/workflow");
const HM = require("../lib/han-muc");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");

const memLedger = (rows = []) => ({ rows, add(r) { rows.push(r); }, read(since = 0) { return rows.filter((r) => r.at >= since); } });

test("đọc số đo: usage_report, chữ của /usage, rate_limit_event", () => {
  const reset = "2026-12-15T13:20:00Z";
  assert.deepEqual(HM.fromUsageReport({ rate_limits: { limits: [{ kind: "weekly_all", group: "weekly", percent: 40 }, { kind: "session", group: "session", percent: 63, resets_at: reset }] } }),
    { pct: 63, resetAt: Date.parse(reset) });
  assert.equal(HM.fromUsageReport({ rate_limits: null }), null, "không có số → không đoán");
  assert.equal(HM.fromUsageText("Current session\n███ 37% used\nResets 8:20pm").pct, 37);
  assert.equal(HM.fromUsageText("Estimated cost: $0.00"), null);
  assert.equal(HM.fromRateInfo({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.82, resetsAt: 1765800000 }).pct, 82);
  assert.equal(HM.fromRateInfo({ status: "rejected", rateLimitType: "five_hour", resetsAt: 1765800000 }).pct, 100);
  assert.equal(HM.fromRateInfo({ status: "allowed", rateLimitType: "seven_day", utilization: 0.5 }), null, "cửa sổ 7 ngày không trộn vào 5 giờ");
});

test("quyết định: đủ thì làm; không đủ làm trọn thì giữ; đăng bài / phiếu base để Sếp tự làm khi còn ít", () => {
  let t = Date.parse("2026-12-15T10:00:00Z");
  const m = HM.createMeter({ ledger: memLedger(), now: () => t });
  assert.equal(m.decide("edit-video").go, true, "chưa đo được, chưa có lịch sử → làm như cũ");
  assert.equal(m.decide("edit-video").unknown, true);
  m.observe({ pct: 20, resetAt: t + 3 * 3600e3 });
  assert.equal(m.decide("edit-video").go, true, "còn 80%");
  m.observe({ pct: 70, resetAt: t + 3 * 3600e3 });
  const d = m.decide("edit-video");
  assert.equal(d.hold, true, "còn 30% < 30×1,2+5 → giữ, không làm dở");
  assert.equal(m.decide("dang-bai-lich").go, true, "còn 30% ≥ 25%: máy vẫn lên lịch");
  m.observe({ pct: 80, resetAt: t + 3 * 3600e3 });
  assert.equal(m.decide("dang-bai-lich").handoff, true, "còn 20% → Sếp tự đăng");
  assert.equal(m.decide("phieu-base").handoff, true);
  t += 3 * 3600e3 + 1;
  assert.equal(m.state().pct, 0, "qua giờ reset → cửa sổ mới");
  assert.equal(m.decide("edit-video").go, true);
});

test("chi phí mỗi phòng học từ % đo trước / sau; không đo được thì ước theo token / sức chứa từng chạm hạn mức", () => {
  const t0 = Date.parse("2026-12-14T00:00:00Z");
  const rows = [
    { at: t0, room: "design-anh", ok: true, pct_truoc: 10, pct_sau: 18, tokens: { in: 100, out: 0 } },
    { at: t0 + 1e5, room: "design-anh", ok: true, pct_truoc: 18, pct_sau: 30, tokens: { in: 100, out: 0 } },
    { at: t0 + 2e5, room: "design-anh", ok: true, pct_truoc: 30, pct_sau: 40, tokens: { in: 100, out: 0 } },
  ];
  const m = HM.createMeter({ ledger: memLedger(rows), now: () => t0 + 3e5 });
  assert.deepEqual(m.costOf("design-anh"), { pct: 10, from: "do" });
  assert.equal(m.costOf("edit-video").from, "mac-dinh");
  // Ước: cửa sổ 14/12 chạm hạn mức ở 1.000.000 token; cửa sổ hiện tại đã dùng 600.000 → ~60%.
  const day = Date.parse("2026-12-15T00:00:00Z");
  const r2 = [
    { at: day - 20 * 3600e3, room: "edit-video", ok: true, tokens: { in: 500000, out: 0 } },
    { at: day - 19 * 3600e3, room: "edit-video", ok: true, tokens: { in: 500000, out: 0 } },
    { at: day - 18 * 3600e3, room: "edit-video", ok: false, limited: true, result: "het-han-muc", resetAt: day - 16 * 3600e3 },
    { at: day, room: "edit-video", ok: true, tokens: { in: 300000, out: 0 } },
    { at: day + 3600e3, room: "viet-content", ok: true, tokens: { in: 300000, out: 0 } },
  ];
  const e = HM.createMeter({ ledger: memLedger(r2), now: () => day + 2 * 3600e3 });
  const s = e.state();
  assert.equal(s.src, "uoc");
  assert.equal(Math.round(s.pct), 60);
  assert.equal(s.resetAt, day + 5 * 3600e3, "cửa sổ mở ở lượt đầu tiên sau reset");
  assert.equal(e.costOf("edit-video").from, "token");
});

test("nút Sếp: Tạm dừng cả khi đang làm, Hoàn thiện bỏ qua bước còn lại, Để máy làm đợi giờ reset", () => {
  const now = Date.parse("2026-12-15T10:00:00Z");
  const PIPE = ["edit-video", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"];
  const running = { id: 9, pipeline: PIPE, step: 0, room: "edit-video", status: "dang-lam", outputs: { _approval: "approved" } };
  const p = WF.queueAction(running, "pause", now);
  assert.equal(p.status, "cho-sep");
  const paused = { ...running, ...p };
  assert.equal(WF.kind(paused), "lam");
  assert.deepEqual(WF.approve(paused, now).status, "cho", "Chạy tiếp ở đúng bước");
  assert.equal(WF.queueAction({ ...running, room: "nha-sep", step: 1, status: "cho-sep" }, "pause", now), null, "ô Nhà Sếp không có tạm dừng");
  const f = WF.queueAction({ ...running, step: 2, room: "dang-bai", status: "cho" }, "finish", now);
  assert.equal(f.step, PIPE.length);
  assert.equal(f.outputs._sep_hoan_thien.buoc, "dang-bai");
  assert.equal(WF.queueAction({ ...running, status: "xong" }, "finish", now), null);
  const self = { ...running, step: 4, room: "dang-bai-lich", status: "cho-sep", outputs: { _tu_lam: { room: "dang-bai-lich", con: 18, reset: new Date(now + 2 * 3600e3).toISOString() } } };
  assert.equal(WF.kind(self), "tulam");
  assert.deepEqual(WF.rowActions(self, WF.row(self, now)).map((a) => a.action), ["finish", "tomachine"]);
  assert.equal(WF.answer(self, "ok"), null, "không nhận lời nhắn như câu trả lời");
  const back = WF.queueAction(self, "tomachine", now);
  assert.equal(back.status, "cho");
  assert.equal(back.outputs._tu_lam, null);
  assert.equal(Date.parse(back.outputs._defer_until), now + 2 * 3600e3);
  assert.deepEqual(WF.rowActions(running, WF.row(running, now)).map((a) => a.action), ["pause"]);
});

test("worker: giữ việc dựng khi không đủ hạn mức, để Sếp tự lên lịch, đo lại sau mỗi lượt", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vp-hanmuc-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg();
  // Như store thật: worker xét lần lượt các việc trong hàng chờ (việc lớn không vừa thì xét việc kế).
  store.queueCandidates = async (rooms) => [...store.rows.values()].filter((x) => x.status === "cho" && rooms.includes(x.room)).map((x) => JSON.parse(JSON.stringify(x)));
  const cfg = { ...DEFAULTS, outputRoot: root, videoExportRoot: null, imageExportRoot: null, driveRoot: root, quietHours: [0, 0] };
  const meta = loadRooms();
  for (const r of Object.values(meta.rooms)) r.external = null;
  let pct = 80, probes = 0;
  const probeUsage = async () => { probes++; return { pct, resetAt: Date.now() + 2 * 3600e3 }; };
  const engine = createEngine({ store, tg, meta, cfg, runner: fakeRunner([]), log() {}, probeUsage });
  const v = store.insert({ title: "Reel buổi tập", brand: "HFP", urgency: 1, pipeline: ["edit-video", "nha-sep"] });
  const l = store.insert({ title: "Lên lịch bài", brand: "HFP", urgency: 2, pipeline: ["dang-bai-lich", "nha-sep"] });
  assert.equal(await engine.tick(), false, "không bắt đầu gì");
  assert.equal(store.rows.get(v.id).status, "cho", "việc dựng vẫn trong hàng chờ");
  const lr = store.rows.get(l.id);
  assert.equal(lr.status, "cho-sep"); assert.equal(WF.kind(lr), "tulam"); assert.equal(lr.outputs._tu_lam.con, 20);
  assert.ok(tg.sent.some((m) => /tự làm/.test(m.text || "")), "nhắn Sếp việc để anh tự làm");
  assert.ok(tg.sent.some((m) => /Em giữ lại/.test(m.text || "") && /#\d+ Edit video/.test(m.text)), "nhắn việc đang giữ");
  const n = tg.sent.length;
  assert.equal(await engine.tick(), false);
  assert.equal(tg.sent.length, n, "không nhắn lặp mỗi vòng");
  // Sau reset (đo lại còn nhiều) → làm, và ghi % trước / sau vào sổ.
  pct = 10;
  await engine.quota.refresh(true);
  assert.equal(await engine.tick(), true);
  await engine.idle();
  assert.equal(store.rows.get(v.id).status, "cho-sep");
  const row = engine.ledger.read().find((r) => r.task === v.id && r.room === "edit-video");
  assert.equal(row.pct_truoc, 10); assert.equal(row.pct_sau, 10);
  assert.ok(probes >= 3);
});

test("Chạy ngay: bỏ dư phòng và phần chừa lại, còn ≥ chi phí ước là chạy; việc bị giữ có dòng nhật ký lý do", async (t) => {
  let now = Date.parse("2026-12-15T10:00:00Z");
  const m = HM.createMeter({ ledger: memLedger(), now: () => now, cfg: { defaultCostPct: { produce: 17 } } });
  m.observe({ pct: 78, resetAt: now + 2 * 3600e3 });
  assert.equal(m.decide("edit-video").hold, true, "việc thường: 22% < 17×1,2+5");
  assert.equal(m.decide("edit-video", { rush: true }).go, true, "#89: Chạy ngay, 22% ≥ 17%");
  m.observe({ pct: 90, resetAt: now + 2 * 3600e3 });
  assert.equal(m.decide("edit-video", { rush: true }).hold, true, "còn 10% < 17%: vẫn giữ");
  assert.equal(m.decide("dang-bai-lich", { rush: true }).go, true, "Chạy ngay việc nhẹ: không chuyển Sếp tự làm");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vp-rush-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg();
  store.queueCandidates = async (rooms) => [...store.rows.values()].filter((x) => x.status === "cho" && rooms.includes(x.room)).map((x) => JSON.parse(JSON.stringify(x)));
  const events = []; const ev = store.event.bind(store); store.event = async (id, kind, room, msg) => { events.push({ id, kind, msg }); return ev(id, kind, room, msg); };
  const cfg = { ...DEFAULTS, outputRoot: root, videoExportRoot: null, imageExportRoot: null, driveRoot: root, quietHours: [0, 0], hanMuc: { ...DEFAULTS.hanMuc, defaultCostPct: { produce: 17 } } };
  const meta = loadRooms();
  for (const r of Object.values(meta.rooms)) r.external = null;
  const engine = createEngine({ store, tg, meta, cfg, runner: fakeRunner([]), log() {}, probeUsage: async () => ({ pct: 78, resetAt: Date.now() + 2 * 3600e3 }) });
  const v = store.insert({ title: "Reel cần gấp", brand: "HFP", urgency: 1, pipeline: ["edit-video", "nha-sep"] });
  assert.equal(await engine.tick(), false);
  const held = events.filter((e) => e.id === v.id && e.kind === "giu-han-muc");
  assert.equal(held.length, 1, "có dòng nhật ký lý do");
  assert.match(held[0].msg, /còn 22%.*cần tạm tính 17%.*Chạy ngay/);
  await engine.tick();
  assert.equal(events.filter((e) => e.kind === "giu-han-muc").length, 1, "không ghi lặp mỗi vòng");
  await store.patch(v.id, { outputs: { ...store.rows.get(v.id).outputs, _rush: true } });
  assert.equal(await engine.tick(), true, "bấm Chạy ngay → chạy");
  await engine.idle();
  assert.equal(store.rows.get(v.id).status, "cho-sep");
});
