"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const { createMeter, cycleStart } = require("../lib/luu-luong");

test("chu kỳ tính phí theo ngày bắt đầu (giờ VN)", () => {
  assert.equal(cycleStart(Date.parse("2026-12-22T03:00:00Z"), 1), "2026-12-01");
  assert.equal(cycleStart(Date.parse("2026-12-22T03:00:00Z"), 25), "2026-11-25");
  assert.equal(cycleStart(Date.parse("2027-01-03T03:00:00Z"), 5), "2026-12-05");
  assert.equal(cycleStart(Date.parse("2026-12-31T18:00:00Z"), 1), "2027-01-01", "01:00 giờ VN ngày 1/1 đã sang chu kỳ mới");
});

test("chạm ngưỡng: báo một lần, bật tiết kiệm; sang chu kỳ mới về 0; sổ lưu qua lần bật lại", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vp-ll-")), ".luu-luong.json");
  let clock = Date.parse("2026-12-22T03:00:00Z"); const warns = [];
  const m = createMeter({ file, warnGb: 0.001, now: () => clock, onWarn: (s) => warns.push(s), saveEveryMs: 0 });
  m.add(500000); assert.equal(m.saving(), false);
  m.add(600000); assert.equal(m.saving(), true); assert.equal(warns.length, 1);
  m.add(10); assert.equal(warns.length, 1, "chỉ báo một lần mỗi chu kỳ");
  const again = createMeter({ file, warnGb: 0.001, now: () => clock });
  assert.equal(again.state().bytes, 1100010, "bật lại worker không mất số");
  clock = Date.parse("2027-01-02T03:00:00Z");
  assert.equal(again.saving(), false); assert.equal(again.state().bytes, 0, "sang chu kỳ mới về 0");
});

test("trần cứng: báo một lần, level() = 2; ngưỡng cảnh báo vẫn là 1", () => {
  let clock = Date.parse("2026-12-22T03:00:00Z"); const warns = [], stops = [];
  const m = createMeter({ file: null, warnGb: 0.001, stopGb: 0.002, now: () => clock, onWarn: (s) => warns.push(s), onStop: (s) => stops.push(s) });
  m.add(500000); assert.equal(m.level(), 0);
  m.add(600000); assert.equal(m.level(), 1); assert.equal(warns.length, 1); assert.equal(stops.length, 0);
  m.add(1200000); assert.equal(m.level(), 2); assert.equal(stops.length, 1); assert.equal(m.saving(), true);
  m.add(10); assert.equal(stops.length, 1, "chỉ báo trần một lần mỗi chu kỳ");
  clock = Date.parse("2027-01-02T03:00:00Z");
  assert.equal(m.level(), 0, "sang chu kỳ mới về bình thường");
});
