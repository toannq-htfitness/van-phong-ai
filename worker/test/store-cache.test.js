"use strict";
// Bộ nhớ việc của worker (giảm egress Supabase 22/12/2026): việc không đổi không tải lại toàn văn.
const test = require("node:test");
const assert = require("node:assert");
const { createStore } = require("../lib/store");

function fakeSupabase() {
  const rows = new Map([[1, { id: 1, status: "cho-sep", updated_at: "t1", outputs: { big: "x".repeat(5000) } }],
    [2, { id: 2, status: "cho-sep", updated_at: "t1", outputs: { big: "y".repeat(5000) } }]]);
  const calls = [];
  async function fetch(url, opts = {}) {
    const u = new URL(url), p = Object.fromEntries(u.searchParams), method = opts.method || "GET";
    calls.push({ method, select: p.select || "*", id: p.id });
    let out = [...rows.values()];
    if (p.id) { const m = /^(eq|in)\.\(?([^)]*)\)?$/.exec(p.id); const ids = m[2].split(",").map(Number); out = out.filter((r) => ids.includes(r.id)); }
    if (p.status) { const m = /^in\.\((.*)\)$/.exec(p.status); out = out.filter((r) => (m ? m[1].split(",").includes(r.status) : r.status === p.status.replace(/^eq\./, ""))); }
    if (p.room) { const m = /^in\.\((.*)\)$/.exec(p.room); out = out.filter((r) => (m ? m[1].split(",").includes(r.room) : r.room === p.room.replace(/^eq\./, ""))); }
    if (method === "PATCH") { const body = JSON.parse(opts.body); out = out.map((r) => Object.assign(r, body, { updated_at: "t" + calls.length })); }
    if (p.select === "id,updated_at") out = out.map(({ id, updated_at }) => ({ id, updated_at }));
    const text = JSON.stringify(out);
    return { ok: true, status: 200, text: async () => text };
  }
  return { rows, calls, fetch };
}

test("list lần hai không tải lại toàn văn việc không đổi", async () => {
  const sb = fakeSupabase(), store = createStore({ url: "https://x.supabase.co", key: "sb_secret_x", fetch: sb.fetch });
  const a = await store.list({ status: "eq.cho-sep" });
  assert.equal(a.length, 2);
  assert.equal(a[0].outputs.big.length, 5000);
  const before = sb.calls.length;
  const b = await store.list({ status: "eq.cho-sep" });
  assert.deepEqual(b, a);
  assert.deepEqual(sb.calls.slice(before).map((c) => c.select), ["id,updated_at"], "chỉ hỏi mã + giờ sửa");
});

test("việc vừa đổi thì tải lại đúng việc đó", async () => {
  const sb = fakeSupabase(), store = createStore({ url: "https://x.supabase.co", key: "sb_secret_x", fetch: sb.fetch });
  await store.list({ status: "eq.cho-sep" });
  sb.rows.get(2).updated_at = "t9"; sb.rows.get(2).outputs = { big: "z" };
  const before = sb.calls.length;
  const b = await store.list({ status: "eq.cho-sep" });
  assert.equal(b.find((r) => r.id === 2).outputs.big, "z");
  const full = sb.calls.slice(before).filter((c) => c.select === "*");
  assert.equal(full.length, 1); assert.equal(full[0].id, "in.(2)");
});

test("patch ghi vào bộ nhớ, get sau đó không tải lại; sửa bản trả về không làm hỏng bộ nhớ", async () => {
  const sb = fakeSupabase(), store = createStore({ url: "https://x.supabase.co", key: "sb_secret_x", fetch: sb.fetch });
  const p = await store.patch(1, { status: "cho" });
  assert.equal(p.status, "cho");
  p.outputs.big = "hỏng";
  const before = sb.calls.length;
  const g = await store.get(1);
  assert.equal(g.status, "cho");
  assert.equal(g.outputs.big.length, 5000);
  assert.deepEqual(sb.calls.slice(before).map((c) => c.select), ["id,updated_at"]);
  assert.equal(await store.get(99), null);
});

test("việc biến khỏi kết quả lọc thì không trả về", async () => {
  const sb = fakeSupabase(), store = createStore({ url: "https://x.supabase.co", key: "sb_secret_x", fetch: sb.fetch });
  await store.list({ status: "eq.cho-sep" });
  sb.rows.delete(1);
  const b = await store.list({ status: "eq.cho-sep" });
  assert.deepEqual(b.map((r) => r.id), [2]);
});

test("openBrief / queueCandidates lấy từ bộ nhớ, giữ đúng dạng gọn; đếm lưu lượng", async () => {
  const sb = fakeSupabase();
  sb.rows.get(1).status = "cho"; sb.rows.get(1).room = "edit-video"; sb.rows.get(1).ask = "?"; sb.rows.get(1).outputs._prep = { a: 1 };
  let bytes = 0; const meter = { add: (n) => { bytes += n; }, saving: () => false };
  const store = createStore({ url: "https://x.supabase.co", key: "sb_secret_x", fetch: sb.fetch, meter });
  const b = await store.openBrief();
  assert.deepEqual(Object.keys(b[0]).sort(), ["ask", "id", "outputs", "pipeline", "room", "status", "step"]);
  assert.deepEqual(b[0].outputs, { _prep: { a: 1 }, _defer_until: null, _approval: null, _reuse: null, _rush: null, _pin: null });
  const before = sb.calls.length;
  const qc = await store.queueCandidates(["edit-video"]);
  assert.equal(qc[0].id, 1); assert.equal(qc[0].outputs.big, undefined, "không mang toàn văn outputs");
  assert.deepEqual(sb.calls.slice(before).map((c) => c.select), ["id,updated_at"], "việc đã có trong bộ nhớ: chỉ hỏi mã + giờ sửa");
  assert.ok(bytes > 10000, "đếm cả lượt tải toàn văn đầu tiên");
  assert.equal(store.saving(), false);
});
