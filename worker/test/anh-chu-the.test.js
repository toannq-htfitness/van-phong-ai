"use strict";
// Phòng Design ảnh phải biết kho ảnh Drive và xác nhận đồng ý hình ảnh của Sếp (24/12/2026).
const test = require("node:test");
const assert = require("node:assert");
const { ROOM_TASK } = require("../lib/prompts");

test("design-anh: chủ động lấy ảnh người thật từ kho Drive, không bỏ người", () => {
  const t = ROOM_TASK["design-anh"].task;
  assert.match(t, /\[HT Fitness\] Marketing/);
  assert.match(t, /1XcJZRWqd0ZeLEE__SNabBgXlXpkiMdDU/);
  assert.match(t, /1RzQME_avWrNA4r2Sr1HjY2q1P2nhIR5s/);
  assert.match(t, /không bỏ người/);
});

test("design-anh và edit-video: không hỏi đồng ý, không làm mờ mặt với tư liệu Drive của Sếp", () => {
  for (const room of ["design-anh", "edit-video"]) {
    const t = ROOM_TASK[room].task;
    assert.match(t, /Sếp xác nhận 24\/12\/2026/, room);
    assert.match(t, /không hỏi lại/, room);
    assert.match(t, /không làm mờ/, room);
  }
});
