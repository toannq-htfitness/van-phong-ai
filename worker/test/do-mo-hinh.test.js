"use strict";
// Sổ hạn mức ghi đủ từng mô hình của lượt (gồm trợ lý con / mô hình phụ) và hai phòng chuyển Sonnet (19/12/2026).
const test = require("node:test");
const assert = require("node:assert");
const { modelsFrom, mainModel } = require("../lib/claude");
const { DEFAULTS } = require("../lib/config");

test("modelsFrom: tách token + $ theo từng mô hình", () => {
  const m = modelsFrom({
    "claude-haiku-5-5": { inputTokens: 900, outputTokens: 40, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.01 },
    "claude-opus-5-5": { inputTokens: 20, outputTokens: 7000, cacheReadInputTokens: 1900000, cacheCreationInputTokens: 16000, costUSD: 8.1 },
  });
  assert.deepStrictEqual(m["claude-opus-5-5"], { in: 20, out: 7000, cacheRead: 1900000, cacheWrite: 16000, costUsd: 8.1 });
  assert.strictEqual(m["claude-haiku-5-5"].costUsd, 0.01);
  // Mô hình chính = mô hình tốn nhiều nhất, không phải mô hình đứng đầu danh sách.
  assert.strictEqual(mainModel(m), "claude-opus-5-5");
});

test("modelsFrom: CLI không trả modelUsage → null, không bịa số", () => {
  assert.strictEqual(modelsFrom(undefined), null);
  assert.strictEqual(modelsFrom({}), null);
  assert.deepStrictEqual(modelsFrom({ x: { outputTokens: 5 } }), { x: { in: null, out: 5, cacheRead: null, cacheWrite: null, costUsd: null } });
  assert.strictEqual(mainModel(null), "");
});

test("Đăng bài và Lập kế hoạch tuần chạy Sonnet theo mặc định", () => {
  assert.strictEqual(DEFAULTS.roomModels["dang-bai"], "sonnet");
  assert.strictEqual(DEFAULTS.roomModels["lap-ke-hoach"], "sonnet");
  // Phòng sản xuất vẫn dùng mô hình mặc định (mạnh nhất).
  for (const r of ["edit-video", "design-anh", "viet-content", "viet-web"]) assert.strictEqual(DEFAULTS.roomModels[r], undefined);
});
