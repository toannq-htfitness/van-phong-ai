"use strict";
// Nhà Thư viện: chép tư liệu (bảng tu_lieu + file trong bucket thu-vien) của một brand về máy
// để phòng đọc trước khi làm. Mỗi brand một thư mục: thu-vien/<BRAND>/ và thu-vien/CHUNG/.
// Chỉ tải lại file khi tư liệu được sửa (so updated_at), xóa bản trên máy khi tư liệu bị xóa.
const fs = require("fs");
const path = require("path");

const slug = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D")
  .replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 50) || "tu-lieu";
const safeFile = (s) => String(s || "file").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d")
  .replace(/[^\w.-]+/g, "-").slice(-80);

const label = (b) => (b === "CHUNG" ? "Chung (mọi brand)" : b === "HT" ? "Hệ HT (dùng cho HFP, HFA, HFI, TLG)" : b);
function readJson(f) { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; } }

async function syncBrand({ store, root, brand, rows, loai, log }) {
  const dir = path.join(root, brand);
  fs.mkdirSync(path.join(dir, "file"), { recursive: true });
  const manPath = path.join(dir, ".dong-bo.json");
  const man = readJson(manPath), next = {};

  for (const d of rows) {
    const base = `${d.loai}__${slug(d.title)}_${d.id}`;
    const prev = man[d.id] || {};
    let local = null;
    if (d.file_path) {
      local = path.join("file", `${d.id}_${safeFile(d.file_name || path.basename(d.file_path))}`);
      const abs = path.join(dir, local);
      if (prev.updated_at !== d.updated_at || prev.file !== local || !fs.existsSync(abs)) {
        try { fs.writeFileSync(abs, await store.download(d.file_path)); }
        catch (e) { log(`  [thư viện] không tải được file "${d.file_name}": ${e.message}`); local = prev.file && fs.existsSync(path.join(dir, prev.file)) ? prev.file : null; }
      }
    }
    if (prev.file && prev.file !== local) { try { fs.unlinkSync(path.join(dir, prev.file)); } catch { /* đã xóa */ } }
    if (prev.md && prev.md !== `${base}.md`) { try { fs.unlinkSync(path.join(dir, prev.md)); } catch { /* đã xóa */ } }
    const head = [`# ${d.title}`, "", `- Thương hiệu: ${label(brand)}`, `- Loại: ${loai[d.loai] || d.loai}`,
      `- Cập nhật: ${d.updated_at}`, d.ghim ? "- GHIM: bắt buộc đọc" : null, local ? `- File: ${local.split(path.sep).join("/")}` : null].filter((x) => x !== null);
    fs.writeFileSync(path.join(dir, `${base}.md`), `${head.join("\n")}\n\n${d.content || ""}\n`, "utf8");
    next[d.id] = { updated_at: d.updated_at, md: `${base}.md`, file: local };
  }
  // Tư liệu đã bị xóa trên app → xóa bản trên máy.
  for (const [id, p] of Object.entries(man)) {
    if (next[id]) continue;
    for (const f of [p.md, p.file]) if (f) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* đã xóa */ } }
  }
  const sorted = [...rows].sort((a, b) => (b.ghim - a.ghim) || a.loai.localeCompare(b.loai) || a.title.localeCompare(b.title));
  const idx = [`# Thư viện · ${label(brand)}`, "",
    rows.length ? "Mỗi dòng là một tư liệu; mở file .md tương ứng để đọc. (GHIM) = bắt buộc đọc." : "Chưa có tư liệu.", "",
    ...sorted.map((d) => `- ${d.ghim ? "(GHIM) " : ""}[${loai[d.loai] || d.loai}] ${d.title} → ${next[d.id].md}${next[d.id].file ? ` · file: ${next[d.id].file.split(path.sep).join("/")}` : ""}`)];
  fs.writeFileSync(path.join(dir, "INDEX.md"), idx.join("\n") + "\n", "utf8");
  fs.writeFileSync(manPath, JSON.stringify(next, null, 1));
  return { dir, count: rows.length, pinned: sorted.filter((d) => d.ghim).map((d) => path.join(dir, next[d.id].md)) };
}

// Trả về thư mục CHUNG + nhóm (vd. HT cho HFP/HFA/HFI/TLG) + thư mục brand đã đồng bộ. Mất mạng thì dùng bản đã có trên máy.
async function syncLibrary({ store, root, brand, meta, log = () => {} }) {
  const loai = Object.fromEntries((meta.docTypes || []).map((x) => [x.ma, x.ten]));
  const groups = [...new Set(["CHUNG", (meta.brandGroup || {})[brand], brand].filter(Boolean))];
  let rows = null;
  try { rows = await store.listDocs(groups); }
  catch (e) { log(`  [thư viện] không tải được danh sách, dùng bản trên máy: ${e.message}`); }
  const out = [];
  for (const g of groups) {
    if (rows) out.push(await syncBrand({ store, root, brand: g, rows: rows.filter((d) => d.brand === g), loai, log }));
    else if (fs.existsSync(path.join(root, g, "INDEX.md"))) {
      const man = readJson(path.join(root, g, ".dong-bo.json"));
      out.push({ dir: path.join(root, g), count: Object.keys(man).length, pinned: [] });
    }
  }
  return out;
}

module.exports = { syncLibrary };
