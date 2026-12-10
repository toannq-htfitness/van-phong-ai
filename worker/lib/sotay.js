"use strict";
// Trích sổ tay AI Agent theo phòng: phòng chỉ phải đọc đúng các mục liên quan, file gốc vẫn là nguồn duy nhất.
// Bản trích là bộ nhớ đệm tự sinh từ file gốc (ghi mốc sửa của file gốc), file gốc đổi là tự làm mới — không sửa tay.
const fs = require("fs");
const path = require("path");

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

// Mục cần cho từng loại việc (so khớp tên mục đã bỏ dấu). "full" = cả sổ tay (quy trình ngày 25 dùng gần hết).
const COMMON = ["thu tu uu tien", "su that", "quy tac chung", "visual", "nguoi that", "quyen thuc hien", "pham vi"];
const BRAND_SECTIONS = {
  "viet-content": [...COMMON, "chon skill viet", "noi dung theo ngay", "cong viec hang ngay"],
  "viet-web": [...COMMON, "chon skill viet"],
  "kich-ban": [...COMMON, "brief video", "chon skill viet", "nguon luc"],
  "edit-video": [...COMMON, "brief video"],
  "brief-thang": [...COMMON, "brief video", "chon skill viet", "nguon luc", "noi dung theo ngay"],
  "design-anh": [...COMMON, "thiet ke anh"],
  "dang-bai": [...COMMON, "dang va hen gio"],
  "dang-bai-lich": ["dang va hen gio", "quyen thuc hien"],
  "phieu-base": ["ticket base", "quyen thuc hien"],
  "phieu-base-xong": ["ticket base", "quyen thuc hien"],
  "bao-cao": ["thu tu uu tien", "bao cao", "quy uoc chi so", "mau dau ra", "vong dieu chinh"],
  "danh-gia": ["bao cao", "quy uoc chi so", "vong dieu chinh"],
  "lap-ke-hoach": ["thu tu uu tien", "bao cao", "quy uoc chi so", "cong viec hang ngay", "noi dung theo ngay", "ban giao", "brief video"],
  "ke-hoach-thang": "full",
  "nghien-cuu-thang": "full",
};
const WEB_SECTIONS = {
  "viet-web": ["boi canh thuong hieu", "thu tu uu tien", "giai doan d", "quy tac bat buoc", "giai doan e", "15b"],
  "dang-bai": ["15b", "giai doan f", "giai doan g"],
  "dang-bai-lich": ["15b", "giai doan f", "giai doan g", "giai doan h"],
  "ke-hoach-thang": ["boi canh thuong hieu", "giai doan b", "giai doan c", "15b"],
};

// Quy chuẩn KPI đội MKT (Sếp gửi 10/12/2026): dùng chung mọi brand, mỗi phòng đọc đúng mục KPI liên quan.
// Phòng không có trong bảng thì không nạp quy chuẩn KPI.
const KPI_COMMON = ["cach dung", "dinh nghia", "5 nguyen tac du lieu", "ap dung theo phong"];
const KPI_SECTIONS = {
  "viet-content": [...KPI_COMMON, "kpi content"],
  "viet-web": [...KPI_COMMON, "kpi content"],
  "kich-ban": [...KPI_COMMON, "kpi content", "kpi editor", "kpi digital ads"],
  "brief-thang": [...KPI_COMMON, "kpi content", "kpi editor"],
  "design-anh": [...KPI_COMMON, "kpi editor"],
  "edit-video": [...KPI_COMMON, "kpi editor"],
  "dang-bai": [...KPI_COMMON, "kpi content"],
  "xu-huong": [...KPI_COMMON, "kpi content"],
  "danh-gia": "full",
  "bao-cao": "full",
  "lap-ke-hoach": "full",
  "ke-hoach-thang": "full",
  "nghien-cuu-thang": "full",
};

function parse(md) {
  const lines = md.split(/\r?\n/), out = { title: "", secs: [] };
  let cur = null, sub = null;
  for (const l of lines) {
    const h1 = /^# (.+)/.exec(l), h2 = /^## (.+)/.exec(l), h3 = /^### (.+)/.exec(l);
    if (h1 && !out.title) { out.title = l; continue; }
    if (h2) { cur = { title: h2[1], head: [l], subs: [] }; sub = null; out.secs.push(cur); continue; }
    if (h3 && cur) { sub = { title: h3[1], lines: [l] }; cur.subs.push(sub); continue; }
    if (!cur) continue;
    (sub ? sub.lines : cur.head).push(l);
  }
  return out;
}

// Trả về { text, sections } — các mục khớp; không khớp mục nào → null (dùng file gốc).
function pick(md, keys) {
  const doc = parse(md), hit = (t) => keys.some((k) => norm(t).includes(k)), parts = [], names = [];
  for (const s of doc.secs) {
    if (hit(s.title)) { parts.push([...s.head, ...s.subs.flatMap((x) => x.lines)].join("\n")); names.push(s.title); continue; }
    const subs = s.subs.filter((x) => hit(x.title));
    if (subs.length) { parts.push([`## ${s.title} (trích)`, ...subs.flatMap((x) => x.lines)].join("\n")); names.push(...subs.map((x) => `${s.title} › ${x.title}`)); }
  }
  if (!parts.length) return null;
  const toc = doc.secs.map((s) => `- ${s.title}${s.subs.length ? ` (${s.subs.map((x) => x.title).join("; ")})` : ""}`).join("\n");
  return { text: parts.join("\n\n"), sections: names, toc };
}

// Một sổ tay cho một phòng → file cần đọc (bản trích hoặc gốc). cacheDir: nơi giữ bản trích tự sinh.
function excerpt({ key, file, room, cacheDir }) {
  const keys = (key === "WEB" ? WEB_SECTIONS : key === "KPI" ? KPI_SECTIONS : BRAND_SECTIONS)[room];
  const st = fs.statSync(file);
  if (!keys || keys === "full") return { key, file, source: file, mode: "full", sections: [], bytes: st.size };
  const out = path.join(cacheDir, `${key}--${room}.md`), stamp = `nguon-sua: ${Math.round(st.mtimeMs)}`;
  try {
    const head = fs.readFileSync(out, "utf8").slice(0, 400);
    if (head.includes(stamp)) { const sec = (/^<!-- muc: (.*) -->$/m.exec(head) || [])[1]; return { key, file: out, source: file, mode: "trich", sections: sec ? sec.split(" | ") : [], bytes: fs.statSync(out).size }; }
  } catch { /* chưa có bản trích */ }
  const p = pick(fs.readFileSync(file, "utf8"), keys);
  if (!p) return { key, file, source: file, mode: "full", sections: [], bytes: st.size };
  const slash = (x) => x.split(path.sep).join("/");
  const body = [`<!-- ${stamp} -->`, `<!-- muc: ${p.sections.join(" | ")} -->`,
    `# Trích sổ tay ${key} cho phòng ${room}`,
    `> Tự trích từ ${slash(file)} (bản sửa ${new Date(st.mtimeMs).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}). Đủ thì dùng bản này; thiếu dữ kiện thì mở đúng mục cần trong file gốc theo mục lục cuối file. Không sửa bản trích — văn phòng tự tạo lại khi file gốc đổi.`,
    "", p.text, "", "## Mục lục file gốc", p.toc, ""].join("\n");
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(out, body, "utf8");
  return { key, file: out, source: file, mode: "trich", sections: p.sections, bytes: Buffer.byteLength(body) };
}

module.exports = { excerpt, pick, BRAND_SECTIONS, WEB_SECTIONS, KPI_SECTIONS };
