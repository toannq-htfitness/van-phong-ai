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
