"use strict";
// 24/12/2026: báo cáo hiệu quả content tuần gửi Telegram sáng thứ 6, không tạo việc trên bảng.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const BC = require("../lib/bao-cao-tuan");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg } = require("./engine.test");

// Số mẫu, không phải KPI thật.
const KPI = {
  ky: "2026-12",
  er: [
    { ten: "HN · FB", nen_tang: "facebook", trang: ["ht fitness private", "ht fitness active", "times city"], tru: ["the legend gym"], muc_tieu: 0.6 },
    { ten: "HCM · FB", nen_tang: "facebook", trang: ["the legend gym"], muc_tieu: 0.48 },
    { ten: "HCM · TikTok", nen_tang: "tiktok", trang: ["thelegendgym"], muc_tieu: 2.34 },
  ],
  luot_xem: [{ ten: "HFA · xem FB", brand: "HFA", nen_tang: "facebook", trang: ["ht fitness active"], muc_tieu_thang: 31000 }],
};
const DATA = {
  doc_luc: "2026-12-25T00:20:00Z",
  bai: [
    { brand: "HFA", trang: "HT Fitness Active", nen_tang: "facebook", ten: "Thuần gym #2", link: "https://facebook.com/a", luot_xem: 5000, thich: 20, binh_luan: 5, chia_se: 2 },
    { brand: "HFA", trang: "HT Fitness Active", nen_tang: "facebook", ten: "Album thẻ tập", luot_xem: 1000, thich: 1, binh_luan: 0, chia_se: 0 },
    { brand: "HFA", trang: "HT Fitness Active", nen_tang: "facebook", ten: "Giãn cơ", luot_xem: 2000, thich: 30, binh_luan: 10, chia_se: 5 },
    { brand: "HFA", trang: "HT Fitness Active", nen_tang: "facebook", ten: "Story", dinh_dang: "story", luot_xem: 9999, thich: 99 },
    { brand: "HFP", trang: "HT Fitness Private x The Legend Gym", nen_tang: "facebook", ten: "HFP x TLG", luot_xem: 1000, thich: 10, binh_luan: 0, chia_se: 0 },
    { brand: "TLG", trang: "@thelegendgym", nen_tang: "tiktok", ten: "Coach Chính", luot_xem: 10000, thich: 200, binh_luan: 10, chia_se: 5 },
    { brand: "TLG", trang: "The Legend Gym", nen_tang: "facebook", ten: "Bài chưa có số", luot_xem: null, thich: 3 },
  ],
  khong_doc_duoc: ["HFP Times City: chưa đăng nhập"],
};

test("kỳ báo cáo: chạy thứ 6 → thứ 6 tuần trước tới hết thứ 5 (giờ VN)", () => {
  const p = BC.period(Date.parse("2026-12-25T00:05:00Z")); // 07:05 thứ 6 25/12
  assert.equal(p.tu, "2026-12-18"); assert.equal(p.den, "2026-12-24"); assert.equal(p.key, "2026-12-25");
});

test("tính ER theo công thức chấm T11, nhóm KPI theo Page, bỏ story, nhịp lượt xem tuần", () => {
  const ky = BC.period(Date.parse("2026-12-25T00:05:00Z"));
  const r = BC.tinh(DATA, KPI, ky);
  const hfa = r.brands.HFA.kenh.facebook;
  assert.equal(hfa.bai, 3, "bỏ story");
  assert.equal(hfa.luot_xem, 8000);
  // (20+5×2+2×4) + (1) + (30+10×2+5×4) = 38 + 1 + 70 = 109 → 1,3625%
  assert.equal(hfa.er.toFixed(4), "1.3625");
  assert.equal(r.brands.HFA.noi_bat.ten, "Thuần gym #2");
  assert.equal(r.brands.HFA.kem.ten, "Album thẻ tập");
  const hn = r.er.find((g) => g.ten === "HN · FB"), hcm = r.er.find((g) => g.ten === "HCM · FB");
  assert.equal(hn.luot_xem, 8000, "HFP x TLG không tính vào nhóm HN (trừ the legend gym)");
  assert.equal(hcm.luot_xem, 1000, "HFP x TLG tính vào nhóm HCM; bài TLG thiếu lượt xem không tính ER");
  assert.equal(hcm.thieu_xem, 1);
  assert.equal(r.er.find((g) => g.ten === "HCM · TikTok").er.toFixed(1), "2.4");
  assert.equal(Math.round(r.xem[0].nhip), 7000, "31.000 / 31 ngày × 7");
  assert.ok(BC.khopTrang("HT Fitness Active - 23 Lê Văn Lương", KPI.er[0]));
});

test("tin Telegram: nhóm KPI trước, từng brand, phần chưa đọc được; so tuần trước", () => {
  const ky = BC.period(Date.parse("2026-12-25T00:05:00Z"));
  const truoc = { brands: { HFA: { kenh: { facebook: { luot_xem: 4000 } } } } };
  const msg = BC.tinNhan(BC.tinh(DATA, KPI, ky, truoc));
  assert.match(msg, /Hiệu quả content tuần 18\/12–24\/12/);
  assert.match(msg, /KPI engagement[\s\S]*✅ HN · FB: 1,36% \/ ≥0,60%/);
  assert.match(msg, /<b>HFA<\/b>\n• FB: 3 bài · 8\.000 xem \(▲100%\) · ER 1,36%/);
  assert.match(msg, /Nổi bật: <a href="https:\/\/facebook.com\/a">Thuần gym #2<\/a>/);
  assert.match(msg, /<b>TLG<\/b>\n• TikTok: 1 bài · 10\.000 xem/);
  assert.match(msg, /<b>Chưa đọc được<\/b>\n• HFP Times City: chưa đăng nhập/);
  assert.match(msg, /• FB: 1 bài · chưa có lượt xem · ER chưa có/);
  assert.ok(msg.length < 4000);
  const none = BC.tinNhan(BC.tinh(DATA, null, ky));
  assert.match(none, /Chưa có tư liệu “KPI content tuần”/);
});

test("tư liệu KPI content tuần: đọc khối JSON, bản mới nhất, lỗi thì báo", () => {
  assert.equal(BC.readKpi([{ title: "Hồ sơ HFA", content: "{}" }]), null);
  const k = BC.readKpi([{ title: "KPI content tuần T12", content: "Ghi chú\n" + JSON.stringify(KPI), updated_at: "2026-12-24" }, { title: "KPI content tuần cũ", content: "{}", updated_at: "2026-12-01" }]);
  assert.equal(k.er.length, 3);
  assert.equal(BC.readKpi([{ title: "KPI content tuần", content: "{ sai" }])._loi, true);
});

test("engine: thứ 6 07:00 tự chạy một lần, gửi Telegram, không tạo việc trên bảng; /baocao chạy lại", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bct-"));
  let clock = Date.parse("2026-12-24T23:30:00Z"); // 06:30 thứ 6 25/12 giờ VN
  const store = fakeStore();
  store.docs.push({ id: 1, brand: "HT", title: "KPI content tuần", content: JSON.stringify(KPI) }, { id: 2, brand: "HT", title: "Quy tắc đăng Page Facebook mới", content: "Danh sách Page" });
  store.listDocs = async () => store.docs;
  const tg = fakeTg(), calls = [];
  const runner = async (o) => {
    calls.push(o);
    fs.writeFileSync(path.join(o.cwd, "so-lieu-tuan.json"), JSON.stringify(DATA));
    return { ok: true, summary: "ok", secs: 1 };
  };
  const cfg = { ...DEFAULTS, outputRoot: tmp, quietHours: [0, 0], thuKy: { ...DEFAULTS.thuKy, gio: [] } };
  const eng = createEngine({ store, tg, runner, cfg, meta: loadRooms(), log: () => {}, now: () => clock });
  await eng.secretary(); await eng.idle();
  assert.equal(calls.length, 0, "chưa tới 07:00");
  clock = Date.parse("2026-12-25T00:05:00Z");
  await eng.secretary(); await eng.idle();
  await eng.secretary(); await eng.idle();
  assert.equal(calls.length, 1, "một lần mỗi thứ 6");
  assert.ok(calls[0].chrome && calls[0].prompt.includes("so-lieu-tuan.json") && calls[0].prompt.includes("Danh sách Page") && calls[0].prompt.includes("chỉ ĐỌC"));
  assert.ok(!calls[0].tools.some((x) => /update|append|create|copy|trash|share/i.test(x)), "chỉ quyền đọc");
  assert.equal(store.rows.size, 0, "không tạo việc trên bảng");
  const msg = tg.sent.find((m) => m.text && m.text.includes("Hiệu quả content tuần"));
  assert.ok(msg && msg.text.includes("KPI engagement"));
  const saved = JSON.parse(fs.readFileSync(path.join(eng.ledger.dir, "bao-cao-tuan.json"), "utf8"));
  assert.ok(saved.lich_su["2026-12-25"].tom_tat.includes("HFA FB: 3 bài"));
  // Không phải thứ 6 → không chạy; /baocao chạy tay.
  clock = Date.parse("2026-12-26T01:00:00Z");
  await eng.secretary(); await eng.idle();
  assert.equal(calls.length, 1);
  await eng.onTelegram({ kind: "message", text: "/baocao" }); await eng.idle();
  assert.equal(calls.length, 2);
});

test("engine: hết hạn mức thì thử lại sau 1 giờ, lỗi 3 lần thì báo Sếp", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bct2-"));
  let clock = Date.parse("2026-12-25T00:05:00Z");
  const store = fakeStore(); store.listDocs = async () => [];
  const tg = fakeTg(); let n = 0;
  const runner = async () => { n++; return { ok: false, error: "Claude báo lỗi", secs: 1 }; };
  const cfg = { ...DEFAULTS, outputRoot: tmp, quietHours: [0, 0], thuKy: { ...DEFAULTS.thuKy, gio: [] } };
  const eng = createEngine({ store, tg, runner, cfg, meta: loadRooms(), log: () => {}, now: () => clock });
  for (let i = 0; i < 5; i++) { await eng.secretary(); await eng.idle(); clock += 61 * 60000; }
  assert.equal(n, 3, "tối đa 3 lần trong ngày");
  assert.equal(tg.sent.filter((m) => m.text && m.text.includes("chưa đọc được số liệu")).length, 1);
});
