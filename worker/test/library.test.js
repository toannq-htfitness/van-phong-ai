"use strict";
// Kiểm thử Thư viện: đồng bộ về máy, tải file, sửa / xóa, mất mạng, và lời dặn cho phòng.
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert");
const { syncLibrary } = require("../lib/library");
const { buildPrompt } = require("../lib/prompts");
const { loadRooms } = require("../lib/config");

async function run() {
  const meta = loadRooms();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vp-lib-"));
  let rows = [
    { id: 1, brand: "CHUNG", loai: "quy-chuan", title: "Quy tắc chung hệ HT", content: "Hotline 0941.18.18.05", ghim: true, updated_at: "t1" },
    { id: 2, brand: "HFP", loai: "usp", title: "USP HFP", content: "5 USP", ghim: false, updated_at: "t1" },
    { id: 3, brand: "HFP", loai: "logo", title: "Logo HFP", content: "", file_path: "HFP/1-logo.png", file_name: "logo.png", ghim: false, updated_at: "t1" },
    { id: 4, brand: "TLG", loai: "usp", title: "USP TLG", content: "không được lẫn vào HFP", ghim: false, updated_at: "t1" },
  ];
  let downloads = 0, offline = false;
  const store = {
    async listDocs(brands) { if (offline) throw new Error("mất mạng"); return rows.filter((d) => brands.includes(d.brand)); },
    async download() { downloads++; return Buffer.from([137, 80, 78, 71]); },
  };

  // 1. Đồng bộ lần đầu: chỉ CHUNG + HFP, không lẫn TLG; tải logo.
  let lib = await syncLibrary({ store, root, brand: "HFP", meta });
  assert.deepStrictEqual(lib.map((l) => path.basename(l.dir)), ["CHUNG", "HT", "HFP"]);
  assert.strictEqual(lib[2].count, 2);
  const su = await syncLibrary({ store, root, brand: "STEPUP", meta });
  assert.deepStrictEqual(su.map((l) => path.basename(l.dir)), ["CHUNG", "STEPUP"], "Step Up không đọc tư liệu hệ HT");
  assert.ok(!fs.existsSync(path.join(root, "TLG")), "không tải thư viện brand khác");
  const idx = fs.readFileSync(path.join(root, "HFP", "INDEX.md"), "utf8");
  assert.ok(idx.includes("USP HFP") && idx.includes("Logo HFP") && idx.includes("file/3_logo.png"));
  assert.ok(fs.existsSync(path.join(root, "HFP", "file", "3_logo.png")));
  assert.strictEqual(downloads, 1);
  assert.strictEqual(lib[0].pinned.length, 1);
  assert.ok(fs.readFileSync(lib[0].pinned[0], "utf8").includes("Hotline 0941.18.18.05"));

  // 2. Không đổi gì: không tải lại file.
  await syncLibrary({ store, root, brand: "HFP", meta });
  assert.strictEqual(downloads, 1, "file không đổi thì không tải lại");

  // 3. Sửa tên + nội dung USP, thay logo; xóa tư liệu khác → bản trên máy cập nhật theo.
  rows = rows.map((d) => d.id === 2 ? { ...d, title: "USP HFP 2027", content: "6 USP", updated_at: "t2" } : d.id === 3 ? { ...d, updated_at: "t2", file_path: "HFP/2-logo-moi.png", file_name: "logo-moi.png" } : d);
  lib = await syncLibrary({ store, root, brand: "HFP", meta });
  const files = fs.readdirSync(path.join(root, "HFP"));
  assert.ok(files.some((f) => f.includes("usp-hfp-2027")) && !files.some((f) => /usp-hfp_2\.md$/.test(f)), "đổi tên thì bỏ file .md cũ");
  assert.deepStrictEqual(fs.readdirSync(path.join(root, "HFP", "file")), ["3_logo-moi.png"], "thay file thì bỏ file cũ");
  assert.strictEqual(downloads, 2);
  rows = rows.filter((d) => d.id !== 3);
  lib = await syncLibrary({ store, root, brand: "HFP", meta });
  assert.deepStrictEqual(fs.readdirSync(path.join(root, "HFP", "file")), [], "xóa tư liệu thì xóa file trên máy");
  assert.ok(!fs.readFileSync(path.join(root, "HFP", "INDEX.md"), "utf8").includes("Logo HFP"));

  // 4. Mất mạng: dùng bản đã có trên máy, không lỗi.
  offline = true;
  lib = await syncLibrary({ store, root, brand: "HFP", meta });
  assert.deepStrictEqual(lib.map((l) => [path.basename(l.dir), l.count]), [["CHUNG", 1], ["HT", 0], ["HFP", 1]], "mất mạng: dùng bản trên máy");
  offline = false;

  // 5. Lời dặn cho phòng có Thư viện + mục Ghim; không có tư liệu thì không thêm mục.
  lib = await syncLibrary({ store, root, brand: "HFP", meta });
  const task = { id: 9, title: "Bài thử", brand: "HFP", urgency: 3, pipeline: ["viet-content", "nha-sep"], step: 0, outputs: {} };
  const p = buildPrompt({ task, room: "viet-content", roomName: "Viết content", dir: "D:/x", rooms: meta.rooms, brands: meta.brands, urgency: meta.urgency, library: lib });
  assert.ok(p.includes("## Thư viện — đọc trước khi làm") && p.includes("HFP/INDEX.md") && p.includes("Bắt buộc đọc (Ghim)") && p.includes("làm theo Thư viện"));
  const p2 = buildPrompt({ task, room: "viet-content", roomName: "Viết content", dir: "D:/x", rooms: meta.rooms, brands: meta.brands, urgency: meta.urgency, library: [] });
  assert.ok(!p2.includes("## Thư viện"));

  fs.rmSync(root, { recursive: true, force: true });
  console.log("✓ Thư viện: 5 kịch bản chạy đúng");
}

run().catch((e) => { console.error("✗", e); process.exit(1); });
