"use strict";
// Nối Claude Duet với Toon's Office (docs/NOI-DUET.md): phòng "ngoai": "duet" do Duet làm, worker không nhận;
// kết quả Duet ghi thẳng vào outputs của việc rồi đi tiếp dây chuyền như phòng thường.
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const { test } = require("node:test");
const { createEngine } = require("../lib/engine");
const { loadRooms, DEFAULTS } = require("../lib/config");
const { fakeStore, fakeTg, fakeRunner } = require("./engine.test");

function make(t, script = []) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noi-duet-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg(), meta = loadRooms(), calls = [];
  const cfg = { ...DEFAULTS, outputRoot: root, libraryRoot: null, imageExportRoot: null, videoExportRoot: null, driveRoot: root, quietHours: [0, 0] };
  const runner = fakeRunner(script);
  const engine = createEngine({ store, tg, meta, cfg, runner: (o) => { calls.push(o); return runner(o); }, log() {} });
  return { store, meta, engine, calls };
}

test("phòng Duet: kịch bản và ghi họp đánh dấu ngoai, worker không nhận việc ở đó", async (t) => {
  const { store, meta, engine, calls } = make(t);
  assert.equal(meta.rooms["kich-ban"].external, "duet");
  assert.equal(meta.rooms["ghi-hop"].external, "duet");
  assert.ok(meta.rooms["kich-ban"].enabled, "vẫn mở cho kế hoạch và việc định kỳ");
  assert.equal(meta.rooms["edit-video"].external, null);
  const kb = store.insert({ title: "Kịch bản tour phòng", brand: "HFA", pipeline: ["kich-ban", "nha-sep"] });
  const vc = store.insert({ title: "Bài khác", brand: "HFA", pipeline: ["viet-content", "nha-sep"] });
  await engine.tick(); await engine.idle(); await engine.tick(); await engine.idle();
  assert.equal((await store.get(kb.id)).status, "cho", "việc kịch bản chờ Duet");
  assert.equal((await store.get(vc.id)).status, "cho-sep", "phòng thường vẫn chạy");
  assert.ok(calls.every((c) => path.basename(c.cwd) !== "kich-ban"));
});

test("kịch bản Duet ghi vào outputs → Sếp duyệt → Edit video nhận nguyên văn", async (t) => {
  const { store, engine, calls } = make(t);
  const script = "## Thoại\nCoach: Chào anh chị, hôm nay mình tour phòng HFA.";
  const v = store.insert({ title: "Tour phòng", brand: "HFA", pipeline: ["kich-ban", "nha-sep", "edit-video", "nha-sep"] });
  // Duet: nhận việc đang chờ ở phòng kich-ban, ghi kết quả, đẩy sang bước kế (như hàm duet_nop_ket_qua).
  const cur = await store.get(v.id);
  await store.patch(v.id, { outputs: { ...cur.outputs, "kich-ban": { text: script, summary: "Kịch bản tour phòng", nguon: "duet", at: new Date().toISOString() } }, step: cur.step + 1, status: "cho" }, { status: "cho", room: "kich-ban" });
  assert.equal((await store.get(v.id)).status, "cho-sep");
  await engine.boss.approve(v.id); await engine.tick(); await engine.idle();
  const ed = calls.find((c) => path.basename(c.cwd) === "edit-video");
  assert.ok(ed && ed.prompt.includes("Coach: Chào anh chị"), "Edit video đọc kịch bản Duet");
});

test("biên bản họp Duet: duyệt → lưu Thư viện (Quyết định) → tạo việc từ kế hoạch ghi kèm", async (t) => {
  const { store, meta, engine, calls } = make(t);
  const flow = meta.pipelines.find((f) => f.ma === "ghi-hop").buoc;
  const viec = { viec: [{ title: "Viết bài ưu đãi Tết HFA", brand: "HFA", quy_trinh: "bai-viet" }] };
  const h = store.insert({ title: "Họp thứ 6 · HFA 19/12", brand: "HFA", pipeline: flow, step: 1, status: "cho",
    outputs: { "ghi-hop": { text: "## Quyết định\n- Đẩy ưu đãi Tết từ 20/12", summary: "Biên bản họp", nguon: "duet", ke_hoach: viec } } });
  assert.equal((await store.get(h.id)).status, "cho-sep");
  await engine.boss.approve(h.id);
  for (let i = 0; i < 3; i++) { await engine.tick(); await engine.idle(); }
  const done = await store.get(h.id);
  assert.equal(done.status, "xong");
  assert.equal(store.docs.at(-1).loai, "quyet-dinh");
  assert.match(store.docs.at(-1).title, /^Biên bản họp/);
  const kid = store.rows.get(done.outputs["tach-viec"].created[0]);
  assert.equal(kid.title, "Viết bài ưu đãi Tết HFA");
  assert.ok(calls.every((c) => !["ghi-hop", "kich-ban"].includes(path.basename(c.cwd))), "không gọi Claude cho phòng Duet");
});

test("cập nhật skill: đẩy <tên>.skill vào MỘT thư mục Drive, bản mới ghi đè bản cũ", async (t) => {
  const SkillDrive = require("../lib/skill-drive");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-drive-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const skills = path.join(root, "skills"), dest = SkillDrive.skillDriveDir({ skillDriveDir: path.join(root, "G", "Skill Claude (đầy đủ)") }, []);
  fs.mkdirSync(path.join(skills, "hfa-ads", "references"), { recursive: true });
  fs.writeFileSync(path.join(skills, "hfa-ads", "SKILL.md"), "---\nname: hfa-ads\n---\nbản 1");
  fs.writeFileSync(path.join(skills, "hfa-ads", "references", "a.md"), "tham khảo");
  const r1 = SkillDrive.pushSkills({ skillsRoot: skills, dest, names: ["hfa-ads", "../ngoai", "synced", "khong-co"] });
  assert.deepEqual(r1.done.map((x) => x.ten), ["hfa-ads"]);
  assert.equal(r1.skipped.length, 3);
  assert.ok(dest.split(path.sep).join("/").endsWith("Skill Claude (đầy đủ)"));
  fs.writeFileSync(path.join(skills, "hfa-ads", "SKILL.md"), "---\nname: hfa-ads\n---\nbản 2");
  SkillDrive.pushSkills({ skillsRoot: skills, dest, names: ["hfa-ads"] });
  assert.deepEqual(fs.readdirSync(dest), ["hfa-ads.skill"], "chỉ một file, không bản trùng");
  // Giải nén bằng zlib để chắc file zip đọc được và là bản mới.
  const buf = fs.readFileSync(path.join(dest, "hfa-ads.skill"));
  const names = [], texts = {};
  for (let o = 0; buf.readUInt32LE(o) === 0x04034b50;) {
    const csize = buf.readUInt32LE(o + 18), nlen = buf.readUInt16LE(o + 26), name = buf.slice(o + 30, o + 30 + nlen).toString();
    texts[name] = require("zlib").inflateRawSync(buf.slice(o + 30 + nlen, o + 30 + nlen + csize)).toString(); names.push(name); o += 30 + nlen + csize;
  }
  assert.deepEqual(names.sort(), ["hfa-ads/SKILL.md", "hfa-ads/references/a.md"]);
  assert.match(texts["hfa-ads/SKILL.md"], /bản 2/);
});

test("học kiến thức là phòng Duet; cập nhật skill vẫn chạy trên máy", () => {
  const meta = loadRooms();
  assert.equal(meta.rooms["hoc-kien-thuc"].external, "duet");
  assert.equal(meta.rooms["cap-nhat-skill"].external, null);
});

test("skill drive: bỏ file rác, image-design kèm brand kit (không video), chỉ đẩy skill chưa có", (t) => {
  const SkillDrive = require("../lib/skill-drive");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-drive2-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const skills = path.join(root, "skills"), dest = path.join(root, "dest");
  const w = (p, c = "x") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
  w(path.join(skills, "image-design", "SKILL.md")); w(path.join(skills, "image-design", "__pycache__", "a.pyc"));
  w(path.join(skills, "image-design", "brands", "hfa", "kit.json"), "{}"); w(path.join(skills, "image-design", "brands", "hfa", "outro.mp4"));
  w(path.join(skills, "edit-feedback", "SKILL.md")); w(path.join(skills, "edit-feedback", "SKILL.md.bak-1"));
  w(path.join(skills, "edit-feedback", "assets", "nhac.mp3"));
  w(path.join(skills, "long-to-shorts", "SKILL.md"));
  w(path.join(dest, "long-to-shorts.skill"), "cũ");
  const r = SkillDrive.pushMissing({ skillsRoot: skills, dest, names: ["image-design", "edit-feedback", "long-to-shorts"] });
  assert.deepEqual(r.done.map((x) => x.ten).sort(), ["edit-feedback", "image-design"]);
  assert.equal(fs.readFileSync(path.join(dest, "long-to-shorts.skill"), "utf8"), "cũ", "không ghi đè bản đã có");
  const list = (f) => { const b = fs.readFileSync(path.join(dest, f)), n = []; for (let o = 0; b.readUInt32LE(o) === 0x04034b50;) { const cs = b.readUInt32LE(o + 18), nl = b.readUInt16LE(o + 26); n.push(b.slice(o + 30, o + 30 + nl).toString()); o += 30 + nl + cs; } return n.sort(); };
  assert.deepEqual(list("image-design.skill"), ["image-design/SKILL.md", "image-design/brands/hfa/kit.json"]);
  assert.deepEqual(list("edit-feedback.skill"), ["edit-feedback/SKILL.md", "edit-feedback/assets/nhac.mp3"]);
  assert.deepEqual(SkillDrive.pushMissing({ skillsRoot: skills, dest: path.join(root, "khong-co"), names: ["image-design"] }).done, []);
});

test("skill drive: xóa gói skill đã bỏ, cả trong thư mục con", (t) => {
  const SkillDrive = require("../lib/skill-drive");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-drive4-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const w = (p) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, "x"); };
  w(path.join(root, "talking-head-edit.skill")); w(path.join(root, "Ảnh - Video", "hybrid-explainer.skill"));
  w(path.join(root, "Ảnh - Video", "edit-feedback.skill")); w(path.join(root, "image-design.skill"));
  assert.equal(SkillDrive.pruneRetired(root).length, 2);
  assert.ok(fs.existsSync(path.join(root, "Ảnh - Video", "edit-feedback.skill")));
  assert.ok(fs.existsSync(path.join(root, "image-design.skill")));
  assert.ok(!SkillDrive.DEFAULT_SYNC.some((n) => SkillDrive.RETIRED.includes(n)));
  assert.deepEqual(SkillDrive.pruneRetired(""), []);
});

test("skill drive: tự tìm thư mục trên ổ Drive của tài khoản thứ hai", (t) => {
  const SkillDrive = require("../lib/skill-drive");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-drive3-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const g = path.join(root, "G", "Drive của tôi"), h = path.join(root, "H", "My Drive");
  fs.mkdirSync(path.join(h, SkillDrive.DEFAULT_SUB), { recursive: true }); fs.mkdirSync(g, { recursive: true });
  assert.equal(SkillDrive.skillDriveDir({ driveRoot: g }, [g, h]), path.join(h, SkillDrive.DEFAULT_SUB));
  assert.equal(SkillDrive.skillDriveDir({ driveRoot: g, skillDriveDir: "X:/tay" }, [g, h]), "X:/tay");
  assert.equal(SkillDrive.skillDriveDir({ driveRoot: g }, [g]), "", "không có ổ toannq thì không đẩy, không rơi vào G:");
});

test("skill drive: dọn bản .skill trùng tên, giữ bản mới nhất, không đụng file khác", (t) => {
  const SkillDrive = require("../lib/skill-drive");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "skill-drive4-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const a = path.join(root, "Ảnh - Video"), b = path.join(root, "Hồ sơ");
  fs.mkdirSync(a, { recursive: true }); fs.mkdirSync(b, { recursive: true });
  const w = (p, c, sec) => { fs.writeFileSync(p, c); const d = new Date(Date.UTC(2026, 11, 14, 0, 0, sec)); fs.utimesSync(p, d, d); };
  w(path.join(a, "image-design.skill"), "cũ", 1); w(path.join(b, "image-design.skill"), "mới", 9);
  w(path.join(a, "long.skill"), "một", 1); w(path.join(b, "ghi-chu.md"), "x", 1); w(path.join(a, "ghi-chu.md"), "y", 9);
  const r = SkillDrive.dedupe(root);
  assert.equal(r.length, 1);
  assert.ok(!fs.existsSync(path.join(a, "image-design.skill")));
  assert.equal(fs.readFileSync(path.join(b, "image-design.skill"), "utf8"), "mới");
  assert.ok(fs.existsSync(path.join(a, "long.skill")) && fs.existsSync(path.join(b, "ghi-chu.md")) && fs.existsSync(path.join(a, "ghi-chu.md")));
  assert.deepEqual(SkillDrive.dedupe(path.join(root, "khong-co")), []);
});

test("Duet nhờ gửi Telegram: worker gửi tới chat Sếp, chia tin dài, không gọi Tony, đánh xu_ly", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noi-duet-tg-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), tg = fakeTg(), meta = loadRooms(), calls = [];
  const cfg = { ...DEFAULTS, outputRoot: root, libraryRoot: null, imageExportRoot: null, videoExportRoot: null, driveRoot: root, quietHours: [0, 0], telegramChatId: "123" };
  const engine = createEngine({ store, tg, meta, cfg, runner: async (o) => { calls.push(o); return { ok: true, text: "", secs: 1 }; }, log() {} });
  const dong = Array.from({ length: 120 }, (_, i) => `<b>Dòng ${i}</b> ${"x".repeat(60)}`).join("\n");
  store.chat.push({ id: 1, ai: "duet", noi_dung: dong, kenh: "telegram", xu_ly: false });
  await engine.appChat(); await engine.idle();
  assert.equal(calls.length, 0, "không gọi Claude");
  assert.ok(tg.sent.length >= 2, "tin dài chia nhiều phần");
  assert.ok(tg.sent.every((m) => m.text.length <= 3900), "mỗi phần dưới giới hạn Telegram");
  assert.equal(tg.sent.map((m) => m.text).join("\n"), dong, "ghép lại đủ nội dung, không cắt giữa dòng");
  assert.equal(store.chat[0].xu_ly, true);
  assert.ok(!store.chat.some((m) => m.ai === "tony"), "không ghi tin Tony");
  const n = tg.sent.length;
  await engine.appChat(); await engine.idle();
  assert.equal(tg.sent.length, n, "không gửi lại");
});

test("Duet nhờ gửi Telegram: lỗi ngay phần đầu thì trả về chờ; chưa cấu hình chat thì không nhận", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noi-duet-tg2-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = fakeStore(), meta = loadRooms();
  const base = { ...DEFAULTS, outputRoot: root, libraryRoot: null, imageExportRoot: null, videoExportRoot: null, driveRoot: root, quietHours: [0, 0] };
  const runner = async () => ({ ok: true, text: "", secs: 1 });
  store.chat.push({ id: 1, ai: "duet", noi_dung: "Báo cáo tuần", kenh: "telegram", xu_ly: false });
  const off = createEngine({ store, tg: fakeTg(), meta, cfg: base, runner, log() {} });
  await off.appChat(); await off.idle();
  assert.equal(store.chat[0].xu_ly, false, "chưa có telegramChatId: để nguyên");
  const bad = { ...fakeTg(), async send() { throw new Error("Telegram sendMessage: Bad Gateway"); } };
  const e1 = createEngine({ store, tg: bad, meta, cfg: { ...base, telegramChatId: "123" }, runner, log() {} });
  await e1.appChat(); await e1.idle();
  assert.equal(store.chat[0].xu_ly, false, "gửi lỗi: trả về để lần sau gửi lại");
  const sent = [];
  const html = { ...fakeTg(), async send(text, b, o) { if (!o) throw new Error("Telegram sendMessage: Bad Request: can't parse entities"); sent.push({ text, o }); } };
  store.chat[0].noi_dung = "<b>Lỗi thẻ";
  const e2 = createEngine({ store, tg: html, meta, cfg: { ...base, telegramChatId: "123" }, runner, log() {} });
  await e2.appChat(); await e2.idle();
  assert.equal(sent[0].text, "Lỗi thẻ", "HTML hỏng: gửi chữ trơn");
  assert.equal(store.chat[0].xu_ly, true);
});
