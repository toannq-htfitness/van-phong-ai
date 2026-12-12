"use strict";
const assert = require("node:assert/strict");
const { test } = require("node:test");
const UT = require("../../app/uu-tien");
const BASE = require("../../app/kpi-thang.json");
// Trọng số giả để kiểm tra (số thật nằm trong Thư viện, không nằm trong kho).
const W = Object.fromEntries(BASE.chi_tieu.map((m) => [m.ma, 5]));
Object.assign(W, { "hcm-mql": 50, "hn-lead-hfa": 25, "hn-eng-fb": 25 });
const doc = (title, obj, at = "2026-12-12T00:00:00Z") => ({ title, content: "```json\n" + JSON.stringify(obj) + "\n```", updated_at: at });
const KPI = UT.config(BASE, [doc("KPI tháng 12/2026", { ky: "2026-12", trong_so: W })]).cfg;
const now = Date.parse("2026-12-12T09:00:00+07:00");
const codes = (t) => UT.metricsFor(t, KPI).map((m) => m.ma).sort();

test("nhóm theo việc anh cần làm", () => {
  const g = (r) => UT.group({ status: "cho-sep", ...r });
  assert.equal(g({ kind: "lam" }), "lam");
  assert.equal(g({ kind: "hoi" }), "go");
  assert.equal(UT.group({ status: "loi", kind: "nhap" }), "go");
  assert.equal(g({ kind: "nhap" }), "du-lieu");
  assert.equal(g({ kind: "source" }), "du-lieu");
  assert.equal(g({ kind: "duyet" }), "dau-ra");
  assert.equal(g({ kind: "dang" }), "phieu");
  assert.equal(UT.group({ status: "dang-lam", kind: "lam" }), "chay");
  assert.equal(UT.group({ status: "cho", kind: "nhap" }), "chay");
  assert.equal(g({ kind: "lam", deferred: true }), "hoan");
  assert.equal(g({ kind: "lam", paused: true }), "hoan");
});

test("gắn KPI theo trang đăng, brand, từ khóa", () => {
  assert.deepEqual(codes({ brand: "TLG", title: "Clip máy Panatta", lich_dang: { trang: ["TikTok · @thelegendgym"] } }), ["hcm-eng-tiktok", "hcm-lead-tlg"]);
  assert.deepEqual(codes({ brand: "TLG", title: "Album hội viên", lich_dang: { trang: ["FB · The Legend Gym"] } }), ["hcm-eng-fb", "hcm-lead-tlg"]);
  assert.deepEqual(codes({ brand: "HFA", title: "Bài tập Thái Hà", lich_dang: { trang: ["FB · HT Fitness Active"] } }), ["hn-eng-fb", "hn-lead-hfa"]);
  assert.deepEqual(codes({ brand: "HFA", title: "Ưu đãi Thái Hà", lich_dang: { trang: ["FB · HT Fitness Active"] } }), ["hn-eng-fb", "hn-lead-hfa", "hn-mql"]);
  assert.deepEqual(codes({ brand: "TLG", title: "Ads gói 6 tháng" }), ["hcm-eng-fb", "hcm-lead-tlg", "hcm-mql"]);
  assert.deepEqual(codes({ brand: "HFA", title: "Bài cơ sở Phú Nhuận", lich_dang: { trang: ["FB · The Legend Gym"] } }), ["hcm-eng-fb"]);
  assert.deepEqual(codes({ brand: "HFP", title: "Bài web SEO tăng cơ", lich_dang: { trang: ["Web · private.htfitness.vn"] } }), ["hn-lead-hfp"]);
  assert.deepEqual(codes({ brand: "HFP", title: "Feedback hội viên Bình Tây" }), ["hcm-eng-fb"]);
  assert.deepEqual(codes({ brand: "HFP", title: "Video NTT" }), ["hcm-lead-ntt"]);
  assert.deepEqual(codes({ brand: "STEPUP", title: "Lịch học tháng 1" }), []);
  assert.deepEqual(codes({ brand: "HFI", title: "Lớp HLV mới (antt)" }), [], "ntt chỉ khớp nguyên từ");
});

test("anh chọn tay thắng tự đoán; [] là không gắn", () => {
  assert.deepEqual(codes({ brand: "TLG", outputs: { _kpi: ["hcm-mql"] } }), ["hcm-mql"]);
  assert.deepEqual(codes({ brand: "TLG", outputs: { _kpi: [] } }), []);
  assert.deepEqual(codes({ brand: "TLG", outputs: { _kpi: null } }), ["hcm-eng-fb", "hcm-lead-tlg"]);
});

test("hệ số theo tiến độ trong tháng", () => {
  const lead = { ma: "x", kieu: "cong_don" }, rate = { ma: "y", kieu: "ty_le" };
  const at = (dat, ky = "2026-12") => ({ ky, dat: { x: dat, y: dat } });
  assert.equal(UT.pace(lead, null, now).f, 1);
  assert.equal(UT.pace(lead, at(20), now).f, 1.5, "ngày 12/31 cần ~39%, mới 20% là chậm");
  assert.equal(UT.pace(lead, at(40), now).f, 1);
  assert.equal(UT.pace(lead, at(105), now).f, 0.5);
  assert.equal(UT.pace(lead, at(140), now).f, 0.2);
  assert.equal(UT.pace(rate, at(90), now).f, 1.5);
  assert.equal(UT.pace(rate, at(97), now).f, 1);
  assert.equal(UT.pace(lead, at(20, "2026-11"), now).f, 1, "số của tháng khác không dùng");
});

test("điểm = 40% hạn + 40% KPI + 20% mức khẩn", () => {
  const hfa = { brand: "HFA", title: "Bài Thái Hà", urgency: 1, lich_dang: { trang: ["FB · HT Fitness Active"] } };
  const over = UT.score(hfa, { next: new Date(now - 3600e3).toISOString() }, KPI, null, now);
  assert.equal(over.han, 100); assert.equal(over.kpi, 50); assert.equal(over.khan, 100);
  assert.equal(over.score, Math.round(40 + 0.4 * 50 + 20));
  const far = UT.score({ ...hfa, urgency: 4 }, { next: new Date(now + 10 * 864e5).toISOString() }, KPI, null, now);
  assert.equal(far.score, Math.round(0.4 * 20 + 0.4 * 50 + 0.2 * 10));
  const slow = UT.score(hfa, { next: null }, KPI, { ky: "2026-12", dat: { "hn-lead-hfa": 10 } }, now);
  assert.equal(slow.kpi, 75); assert.equal(slow.metric.ma, "hn-lead-hfa");
  const none = UT.score({ brand: "STEPUP", urgency: 3 }, { next: null }, null, null, now);
  assert.equal(none.score, Math.round(0.4 * 10 + 0.2 * 40));
});

test("xếp trong nhóm: điểm cao trước, bằng điểm giữ thứ tự cũ", () => {
  const tasks = [
    { id: 1, brand: "STEPUP", urgency: 3 },
    { id: 2, brand: "HFA", title: "Thái Hà", urgency: 3 },
    { id: 3, brand: "STEPUP", urgency: 3 },
    { id: 4, brand: "TLG", urgency: 3 },
  ];
  const rows = tasks.map((t) => ({ id: t.id, status: "cho-sep", kind: t.id === 4 ? "duyet" : "lam", next: null }));
  const g = UT.arrange(rows, new Map(tasks.map((t) => [t.id, t])), KPI, null, now);
  assert.deepEqual(g.find((x) => x.id === "lam").rows.map((r) => r.id), [2, 1, 3]);
  assert.deepEqual(g.find((x) => x.id === "dau-ra").rows.map((r) => r.id), [4]);
  assert.equal(g.length, 7);
});

test("đọc trọng số và tiến độ từ Thư viện", () => {
  assert.equal(UT.config(BASE, []).cfg, null, "chưa có tư liệu thì không chấm KPI");
  assert.equal(UT.config(BASE, [{ title: "KPI tháng", content: "không phải JSON" }]).set._loi, true);
  const k = UT.config(BASE, [doc("KPI tháng cũ", { ky: "2026-11", trong_so: { "hn-mql": 10 } }, "2026-11-01T00:00:00Z"), doc("KPI tháng 12", { ky: "2026-12", trong_so: { "hn-mql": 30 }, muc_tieu: { "hn-mql": "x" } }),
    doc("Tiến độ KPI", { ky: "2026-12", cap_nhat: "2026-12-12T01:00:00Z", dat: { "hn-mql": 50 } })]);
  assert.equal(k.cfg.ky, "2026-12"); assert.deepEqual(k.cfg.chi_tieu.map((m) => [m.ma, m.trong_so, m.muc_tieu]), [["hn-mql", 30, "x"]]);
  assert.equal(k.dat.dat["hn-mql"], 50);
  assert.equal(JSON.stringify(BASE).match(/trong_so|muc_tieu/), null, "kho công khai không chứa trọng số hay mục tiêu");
});
