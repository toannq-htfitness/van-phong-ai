"use strict";
// Đo đầu vào Claude trên CÙNG dữ liệu mẫu cho 3 luồng: sửa caption HFA, bài có Design + Lên lịch, báo cáo tuần 1 brand.
// Không gọi Claude thật: runner giả ghi lại lời dặn. Đo số lượt gọi, độ dài lời dặn, số bản ghi + dung lượng du-lieu-van-phong.json,
// dung lượng sổ tay phải đọc (file nêu trong lời dặn).
// Dùng: node test/do-dau-vao.js [thư mục worker/lib để so phiên bản khác]
const fs = require("fs");
const os = require("os");
const path = require("path");

const LIB = path.resolve(process.argv[2] || path.join(__dirname, "..", "lib"));
const { createEngine } = require(path.join(LIB, "engine.js"));
const { loadRooms, DEFAULTS } = require(path.join(LIB, "config.js"));

const NOW = Date.parse("2026-12-05T03:00:00Z"); // Thứ 7 05/12/2026 10:00 giờ VN
const D = 864e5;

function fakeStore() {
  const rows = new Map(); let seq = 0;
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const norm = (n) => { if (n.step >= n.pipeline.length) { n.room = "xong"; n.status = n.status === "huy" ? "huy" : "xong"; } else { n.room = n.pipeline[n.step]; if (n.room === "nha-sep" && n.status === "cho") n.status = "cho-sep"; } return n; };
  const match = (t, where) => Object.entries(where).every(([k, v]) => String(t[k]) === String(v));
  return {
    rows,
    insert(t) { const r = norm({ id: ++seq, step: 0, status: "cho", urgency: 3, outputs: {}, attempts: 0, brief: "", created_at: new Date(NOW).toISOString(), updated_at: new Date(NOW).toISOString(), ...t }); rows.set(r.id, r); return clone(r); },
    insertOnce(t, key) { const had = [...rows.values()].find((x) => (x.outputs || {})._k === key); if (had) return { row: clone(had), created: false }; return { row: this.insert({ ...t, outputs: { ...(t.outputs || {}), _k: key } }), created: true }; },
    async nextTask(rooms) { return clone([...rows.values()].filter((t) => t.status === "cho" && rooms.includes(t.room)).sort((a, b) => a.urgency - b.urgency || a.id - b.id)[0] || null); },
    async claim(id) { const t = rows.get(id); if (!t || t.status !== "cho") return null; t.status = "dang-lam"; return clone(t); },
    async patch(id, f, where = {}) { const t = rows.get(id); if (!t || !match(t, where)) return null; Object.assign(t, clone(f)); norm(t); return clone(t); },
    async get(id) { return rows.has(id) ? clone(rows.get(id)) : null; },
    async list(filter = {}) {
      // Mô phỏng PostgREST cho các bộ lọc worker dùng: status, brand (eq / in), updated_at / created_at (gt).
      let out = [...rows.values()];
      for (const [k, v] of Object.entries(filter)) {
        const m = /^(eq|in|gt|gte|lt|lte)\.(.*)$/.exec(String(v)); if (!m) continue;
        const [, op, val] = m, set = op === "in" ? val.replace(/^\(|\)$/g, "").split(",") : null;
        out = out.filter((t) => { const x = t[k]; if (op === "eq") return String(x) === val; if (op === "in") return set.includes(String(x)); const a = Date.parse(x), b = Date.parse(val); return op === "gt" ? a > b : op === "gte" ? a >= b : op === "lt" ? a < b : a <= b; });
      }
      return out.map(clone);
    },
    async listStale() { return []; },
    async event() {}, async upload(p) { return p; },
  };
}

// Dữ liệu mẫu: 3 brand × 35 ngày, mỗi ngày mỗi brand 1 việc bài + ảnh + lên lịch; vài báo cáo / xu hướng / kịch bản.
function seed(store) {
  const long = (k, n) => `## Tóm tắt\n${k}\n\n## Chi tiết\n` + `${k} — nội dung mẫu có dấu tiếng Việt, số liệu, link https://ht.vn/${k}. `.repeat(n);
  for (const brand of ["HFA", "HFP", "TLG"]) for (let d = 1; d <= 35; d++) {
    const at = new Date(NOW - d * D).toISOString();
    store.insert({ title: `Bài ${brand} ngày ${d}`, brand, pipeline: ["viet-content", "nha-sep", "design-anh", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"], step: 7, status: "xong",
      created_at: at, updated_at: new Date(NOW - (d - 1) * D).toISOString(), lich_dang: { trang: [brand === "HFA" ? "FB · HT Fitness Active" : brand === "TLG" ? "FB · The Legend Gym" : "FB · HT Fitness Private"], gio: at },
      outputs: { "viet-content": { text: long("bài viết", 20), summary: "bài viết", at }, "design-anh": { text: long("ảnh", 5), summary: "ảnh", at },
        "dang-bai": { text: long("phiếu", 15), summary: "phiếu", at }, "dang-bai-lich": { text: long("đã lên lịch", 10), summary: "đã hẹn", at, posts: [{ nen_tang: "facebook", trang: "FB", link: `https://fb.com/${brand}${d}`, gio_dang: at, trang_thai: "da-dang" }] } } });
    if (d % 7 === 0) {
      store.insert({ title: `Báo cáo tuần ${brand} ${d}`, brand, pipeline: ["bao-cao"], step: 1, status: "xong", created_at: at, updated_at: at, outputs: { "bao-cao": { text: long("báo cáo", 60), summary: "báo cáo tuần", at } } });
      store.insert({ title: `Kịch bản ${brand} ${d}`, brand, pipeline: ["kich-ban", "nha-sep"], step: 2, status: "xong", created_at: at, updated_at: at, outputs: { "kich-ban": { text: long("kịch bản", 40), summary: "kịch bản", at } } });
    }
  }
  for (let d = 7; d <= 35; d += 7) store.insert({ title: `Săn xu hướng ${d}`, brand: "HFP", pipeline: ["xu-huong", "nha-sep", "tach-viec"], step: 3, status: "xong", created_at: new Date(NOW - d * D).toISOString(), updated_at: new Date(NOW - d * D).toISOString(), outputs: { "xu-huong": { text: long("xu hướng", 60), summary: "2 topic", at: new Date(NOW - d * D).toISOString() } } });
}

async function measure(flow) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "vp-do-"));
  const cfg = { ...DEFAULTS, outputRoot: tmp, libraryRoot: path.join(tmp, "thu-vien"), videoExportRoot: "", imageExportRoot: "", quietHours: [0, 0], driveRoot: tmp };
  const meta = loadRooms();
  const store = fakeStore(); seed(store);
  const prompts = [];
  const runner = async ({ prompt, cwd }) => {
    prompts.push({ room: path.basename(cwd), prompt, data: fs.existsSync(path.join(cwd, "du-lieu-van-phong.json")) ? fs.readFileSync(path.join(cwd, "du-lieu-van-phong.json"), "utf8") : "" });
    const room = path.basename(cwd);
    if (room === "design-anh") fs.writeFileSync(path.join(cwd, "anh-1.png"), "x");
    fs.writeFileSync(path.join(cwd, "ket-qua.md"), room === "viet-content" ? "# Bài\n## Tiêu đề / hook\nHook\n## Bài viết\nThân bài đủ dài để làm caption đã duyệt cho bài đăng.\n## Hashtag\n#HFA\n## Gợi ý hình ảnh\nChữ lớn" : `# ${room}\nxong`);
    return { ok: true, summary: `${room} xong`, text: "", secs: 1, costUsd: 0, tokens: null };
  };
  const tg = { enabled: false, async send() {}, async sendPhotos() {}, async sendVideo() { return true; } };
  const engine = createEngine({ store, tg, runner, cfg, meta, log: () => {}, now: () => NOW, driveExists: () => true });
  const run = async (task, approve = true) => {
    const t = store.insert(task);
    for (let i = 0; i < 12; i++) {
      const cur = store.rows.get(t.id);
      if (cur.status === "xong") break;
      if (cur.status === "cho-sep") { if (!approve) break; await engine.boss.approve(t.id); continue; }
      if (!(await engine.tick())) break;
      await engine.idle();
    }
  };
  if (flow === "sua-caption-hfa") await run({ title: "Sửa caption ưu đãi HFA", brand: "HFA", pipeline: ["viet-content", "nha-sep"], step: 0, boss_note: "Sửa hook ngắn hơn, giữ nguyên giá 399k và link https://ht.vn/uu-dai", outputs: { "viet-content": { text: "# Bài\n## Bài viết\nBản cũ", at: new Date(NOW - D).toISOString() } } }, false);
  if (flow === "bai-design-len-lich") await run({ title: "Bài ưu đãi HFA có ảnh", brand: "HFA", pipeline: ["viet-content", "nha-sep", "design-anh", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich"], lich_dang: { trang: ["FB · HT Fitness Active"], gio: new Date(NOW + 2 * D).toISOString() } });
  if (flow === "bao-cao-tuan-hfa") await run({ title: "Báo cáo tuần HFA", brand: "HFA", pipeline: ["bao-cao"] });
  const soTayBytes = (p) => {
    // Chỉ file BẮT BUỘC đọc: đường dẫn đứng ngay sau "- <brand>: " trong mục sổ tay (không tính file gốc "chỉ mở khi thiếu").
    const files = [...new Set([...p.matchAll(/^- (?:[A-Z]+|Website SEO): ([A-Z]:[\\/][^\n`()]*?\.md)/gm)].map((m) => m[1]).filter((f) => /AI Agent|\.so-tay/i.test(f)))];
    return files.reduce((a, f) => a + (fs.existsSync(f) ? fs.statSync(f).size : 0), 0);
  };
  const data = prompts.map((p) => { let n = null; try { n = JSON.parse(p.data).viec.length; } catch {} return n; });
  return {
    luot_claude: prompts.length,
    loi_dan_ky_tu: prompts.reduce((a, p) => a + p.prompt.length, 0),
    so_tay_phai_doc_byte: prompts.reduce((a, p) => a + soTayBytes(p.prompt), 0),
    du_lieu_byte: prompts.reduce((a, p) => a + p.data.length, 0),
    du_lieu_ban_ghi: data.filter((x) => x !== null).reduce((a, b) => a + b, 0),
    theo_phong: prompts.map((p) => `${p.room}:${p.prompt.length}`).join(" "),
  };
}

(async () => {
  const out = {};
  for (const f of ["sua-caption-hfa", "bai-design-len-lich", "bao-cao-tuan-hfa"]) out[f] = await measure(f);
  console.log(JSON.stringify({ lib: LIB, ...out }, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
