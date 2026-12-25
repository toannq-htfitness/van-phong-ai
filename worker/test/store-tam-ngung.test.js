"use strict";
// 25/12/2026: org Supabase bị chặn vì vượt egress, mọi lệnh trả 402 mà worker vẫn gọi ~180 lần/giờ.
// Gặp 402 thì worker ngừng gọi, chờ dài dần, gọi được thì chạy lại.
const test = require("node:test");
const assert = require("node:assert");
const { createStore } = require("../lib/store");

function fake() {
  const st = { status: 402, calls: 0 };
  st.fetch = async () => { st.calls++; const ok = st.status < 300; return { ok, status: st.status, text: async () => (ok ? "[]" : '{"message":"exceed"}') }; };
  return st;
}

test("402: ngừng gọi, thử lại sau 30 phút, lỗi tiếp thì chờ gấp đôi, gọi được thì bình thường", async () => {
  const sb = fake(); let clock = 0; const pauses = [], resumes = [];
  const store = createStore({ url: "https://x.supabase.co", key: "sb_secret_x", fetch: sb.fetch, now: () => clock,
    onPause: (p) => pauses.push(p), onResume: () => resumes.push(1) });
  await assert.rejects(store.chatPending(), /402/);
  assert.equal(sb.calls, 1); assert.equal(pauses.length, 1); assert.equal(pauses[0].first, true); assert.equal(pauses[0].minutes, 30);
  for (let i = 0; i < 50; i++) await assert.rejects(store.chatPending(), (e) => e.paused === true);
  assert.equal(sb.calls, 1, "đang ngừng thì không gọi Supabase");
  assert.ok(store.pausedUntil() > 0);
  clock += 30 * 60000;
  await assert.rejects(store.chatPending(), /402/);
  assert.equal(sb.calls, 2); assert.equal(pauses[1].minutes, 60); assert.equal(pauses[1].first, false);
  clock += 60 * 60000; await assert.rejects(store.chatPending(), /402/);
  clock += 120 * 60000; await assert.rejects(store.chatPending(), /402/);
  clock += 180 * 60000; await assert.rejects(store.chatPending(), /402/);
  assert.equal(pauses.at(-1).minutes, 180, "chờ tối đa 3 giờ");
  sb.status = 200; clock += 180 * 60000;
  assert.deepEqual(await store.chatPending(), []);
  assert.equal(resumes.length, 1); assert.equal(store.pausedUntil(), 0);
  await store.chatPending(); assert.equal(resumes.length, 1, "chỉ báo gọi lại được một lần");
});

test("lỗi truy vấn thường (400) không làm ngừng gọi", async () => {
  const sb = fake(); sb.status = 400; const pauses = [];
  const store = createStore({ url: "https://x.supabase.co", key: "sb_secret_x", fetch: sb.fetch, onPause: (p) => pauses.push(p) });
  await assert.rejects(store.chatPending(), /400/);
  await assert.rejects(store.chatPending(), /400/);
  assert.equal(sb.calls, 2); assert.equal(pauses.length, 0);
});
