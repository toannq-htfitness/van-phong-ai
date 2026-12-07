"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { refOf, noteFor, statusFor, cellMap, createCalendarSync } = require("../lib/calendar");
const { parsePlan } = require("../lib/plan");
const { loadRooms } = require("../lib/config");
const ref = { spreadsheetId: "one-test-sheet-id-1234567", sheet: "Content Calendar", key: "HFA-04" };
const rooms = { "edit-video": { name: "Dựng video" }, "nha-sep": { human: true } };
const sample = { id: 18, brand: "HFA", room: "nha-sep", pipeline: ["edit-video", "nha-sep"], step: 1, status: "cho-sep", outputs: { _calendar: ref } };
test("nhận đúng ID Calendar đã xác minh; không suy đoán từ số dòng hay mã gộp", () => {
  assert.deepEqual(refOf(ref), ref);
  assert.equal(refOf({ ...ref, key: "-01…-05" }), null);
  assert.equal(refOf({ spreadsheetId: ref.spreadsheetId, sheet: ref.sheet, row: 18 }), null);
  const meta = loadRooms();
  const flow = meta.pipelines.find((p) => p.ke_hoach !== false && p.buoc.every((r) => meta.rooms[r]?.enabled));
  const data = { viec: [{ title: "Video", brand: "HFA", quy_trinh: flow.ma, calendar: ref }] };
  assert.deepEqual(parsePlan(JSON.stringify(data), { meta, task: { brand: "HFA", id: 12 } }).items[0].outputs._calendar, ref);
});
test("xong bước khác xong việc; đã lên lịch không phải đã đăng", () => {
  assert.match(statusFor(sample, rooms), /^Xong Dựng video · /);
  const post = { ...sample, pipeline: ["dang-bai-lich"], step: 1, status: "xong", outputs: { "dang-bai-lich": { posts: [{ link: "https://example.com/p", trang_thai: "da-hen" }] } } };
  assert.match(statusFor(post, rooms), /^Đã lên lịch/);
  post.outputs["dang-bai-lich"].posts[0].trang_thai = "da-dang";
  assert.match(statusFor(post, rooms), /^Đã đăng/);
  post.outputs["dang-bai-lich"].posts[0].link = null;
  assert.match(statusFor(post, rooms), /chưa xác nhận trạng thái đăng/);
  assert.equal(statusFor({ ...sample, step: 0, status: "cho" }, rooms), null);
});
test("ghi chú giữ nguyên chữ cũ; dò đúng dòng qua cột ID dù đã chèn dòng", () => {
  const col = (formattedValue, note) => ({ formattedValue, note });
  const rowData = [{}, { values: [col("ID"), col("Trạng thái")] }, {}, { values: [col("HFA-04"), col("Đang duyệt", "ghi chú người dùng")] }];
  const sheet = { properties: { title: ref.sheet, sheetId: 7 }, data: [{ rowData }] };
  const original = cellMap(sheet, ref.sheet, 20).map.get(ref.key);
  assert.deepEqual(original, { row: 3, col: 1, note: "ghi chú người dùng" });
  assert.equal(noteFor(original.note, "#18 · Hoàn thành"), "ghi chú người dùng\n\n[Toon's Office]\n#18 · Hoàn thành\n[/Toon's Office]");
  assert.equal(noteFor(noteFor(original.note, "A"), "B"), noteFor(original.note, "B"));
  rowData.push(rowData[3]);
  assert.equal(cellMap(sheet, ref.sheet, 20).map.get(ref.key), null);
});
test("lỗi ghi tự thử lại mà không lặp Claude; từ chối workbook không được duyệt và tranh chấp dòng", async () => {
  const cfg = { calendarSync: { enabled: true, workbooks: { HFA: [ref.spreadsheetId] } } };
  let writes = 0, reads = 0, stored = "ghi chú cũ";
  const other = { ...sample, id: 31, brand: "TLG" };
  let tasks = [sample, other];
  const store = { calendarTasks: async () => tasks };
  const client = {
    async tab() { reads++; return { id: 0, map: new Map([[ref.key, { row: 10, col: 6, note: stored }]]) }; },
    async notes(r, id, [edit]) { if (++writes === 1) throw new Error("503"); stored = edit.note; },
  };
  const sync = createCalendarSync({ cfg, store, meta: { rooms }, log() {}, client });
  await sync(); await sync(); await sync();
  assert.deepEqual([reads, writes], [2, 2]);
  assert.match(stored, /^ghi chú cũ\n/);
  tasks = [{ ...sample, id: 52 }];
  await sync();
  assert.equal(writes, 2);
  assert.match(stored, /#18/);
  tasks = [{ ...sample, status: "xong" }, { ...sample, id: 99 }];
  await sync();
  assert.equal(writes, 2);
});
