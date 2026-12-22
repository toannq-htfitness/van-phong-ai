"use strict";
// Dọn kho Supabase (14/12/2026): chỉ dọn thư mục của việc Xong / Hủy quá N ngày hoặc việc đã xóa; không đụng thư mục khác.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createDonKho, chonThuMuc } = require("../lib/don-kho");
const { DEFAULTS } = require("../lib/config");

const NOW = Date.parse("2026-12-14T09:00:00+07:00"), DAY = 864e5;

test("mặc định: không tải video lên app nữa (22/12/2026, video xem qua Drive), giữ ảnh 14 ngày", () => {
  assert.equal(DEFAULTS.previewUploadMaxMb, 0);
  assert.equal(DEFAULTS.storageKeepDays, 14);
});

test("chọn thư mục: xong/hủy quá hạn và việc đã xóa; việc mở hoặc mới xong thì giữ", () => {
  const states = [
    { id: 1, status: "xong", updated_at: new Date(NOW - 20 * DAY).toISOString() },
    { id: 2, status: "huy", updated_at: new Date(NOW - 15 * DAY).toISOString() },
    { id: 3, status: "xong", updated_at: new Date(NOW - 3 * DAY).toISOString() },
    { id: 4, status: "cho-sep", updated_at: new Date(NOW - 60 * DAY).toISOString() },
    { id: 5, status: "loi", updated_at: new Date(NOW - 60 * DAY).toISOString() },
  ];
  assert.deepEqual(chonThuMuc(["1", "2", "3", "4", "5", "9", "khac"], states, NOW - 14 * DAY), ["1", "2", "9"]);
});

test("dọn đệ quy mọi file trong thư mục được chọn, theo lô 100", async () => {
  const tree = {
    "": { folders: ["1", "3"], files: [] },
    "1": { folders: ["1/edit-video", "1/phieu"], files: [] },
    "1/edit-video": { folders: ["1/edit-video/a"], files: [] },
    "1/edit-video/a": { folders: [], files: Array.from({ length: 150 }, (_, i) => `1/edit-video/a/${i}.png`) },
    "1/phieu": { folders: [], files: ["1/phieu/x.mp4"] },
    "3": { folders: [], files: ["3/y.png"] },
  };
  const removed = [];
  const store = {
    listFolder: async (p) => JSON.parse(JSON.stringify(tree[p] || { folders: [], files: [] })),
    taskStates: async () => [
      { id: 1, status: "xong", updated_at: new Date(NOW - 30 * DAY).toISOString() },
      { id: 3, status: "dang-lam", updated_at: new Date(NOW - 30 * DAY).toISOString() },
    ],
    remove: async (paths) => { assert.ok(paths.length <= 100); removed.push(...paths); },
  };
  const run = createDonKho({ store, cfg: { storageKeepDays: 14 }, log: () => {}, now: () => NOW });
  assert.deepEqual(await run(), { folders: 1, files: 151 });
  assert.equal(removed.length, 151);
  assert.ok(!removed.some((p) => p.startsWith("3/")), "việc đang làm không bị dọn");
});

test("storageKeepDays = 0 thì tắt", () => {
  assert.equal(createDonKho({ store: { listFolder() {}, taskStates() {} }, cfg: { storageKeepDays: 0 } }), null);
});
