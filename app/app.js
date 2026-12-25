// Toon's Office — app điện thoại. Không cần build: chỉ HTML + JS.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CFG = window.VP_CONFIG || {};
const WF = window.VPWorkflow, UT = window.VPUuTien;
const selectedWork = new Map();
let workFilter = "all";
// Cấu trúc KPI (app/kpi-thang.json, không có số) + trọng số và tiến độ từ Thư viện (tư liệu "KPI tháng", "Tiến độ KPI").
// Thiếu tư liệu thì điểm KPI = 0, chỉ tính theo hạn và mức khẩn.
let KPI_BASE = null;
const kpiNow = () => UT.config(KPI_BASE, docs);
let workQuery = ""; // ô tìm ở Nhà Sếp
const DEMO = !CFG.supabaseUrl || !CFG.supabaseAnonKey || new URLSearchParams(location.search).has("demo");

let META, ROOMS = {}, tasks = [], tab = "sep", openId = null, brandFilter = "";
let linkedTask = null; // chi tiết mở bằng liên kết, kể cả ngoài danh sách gần đây
const taskById = (id) => tasks.find((x) => x.id === id) || (linkedTask?.id === id ? linkedTask : null);
let dinhKy = []; // việc định kỳ
let docs = [], libType = "", libOpen = null; // Thư viện: libOpen = id | "new" | { edit: id }
let view3d = true, o3d = null, o3dLoading = false; // Văn phòng 3D (Bản 2)
try { brandFilter = localStorage.getItem("vp-brand") || ""; tab = localStorage.getItem("vp-tab") || "sep"; view3d = localStorage.getItem("vp-3d") !== "0"; } catch {}

// ---------- Logic chung (giống trigger tasks_normalize trong schema.sql) ----------
function normalize(t, old) {
  const n = t.pipeline.length;
  if (t.step < 0) t.step = 0;
  if (t.step >= n) { t.room = "xong"; if (t.status !== "huy") t.status = "xong"; t.ask = null; }
  else { t.room = t.pipeline[t.step]; if (t.room === "nha-sep" && t.status === "cho") t.status = "cho-sep"; }
  if (old && t.status === "cho-sep" && old.status !== "cho-sep") t.last_reminded_at = null;
  t.updated_at = new Date().toISOString();
  return t;
}
const kindOf = WF.kind;
const KIND_TEXT = { ...WF.words, hoi: "Phòng đang hỏi anh", nhap: "Cần anh gửi dữ liệu" };
const roomName = (k) => ROOMS[k]?.ten || (k === "xong" ? "Xong" : k);
const urgName = (u) => META.muc_khan.find((m) => m.so === u)?.ten || u;

// ---------- Kết nối dữ liệu: Supabase hoặc Demo ----------
let api;
async function makeSupabase() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/+esm");
  const sb = createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
  const urlCache = new Map();
  return {
    async session() { return (await sb.auth.getSession()).data.session; },
    async login(email, password) { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; },
    async logout() { await sb.auth.signOut(); },
    // changedSince: chỉ tải các việc đổi từ lần đồng bộ trước (nhẹ). Không có: tải cả danh sách 30 ngày.
    async list(changedSince) {
      let q = sb.from("tasks").select("*");
      // gt (không phải gte): gte trả lại cả việc sửa gần nhất mỗi phút dù không đổi (log 24/12/2026: 812/869 lượt tải lại
      // đúng 1 việc, 8–27 KB mỗi lượt). Lần tải đủ 10 phút một lần vẫn so mã + giờ sửa nên không sót việc.
      if (changedSince) q = q.gt("updated_at", changedSince);
      else { const since = new Date(Date.now() - 30 * 864e5).toISOString(); q = q.or(`status.not.in.(xong,huy),updated_at.gt.${since}`); }
      const { data, error } = await q.order("updated_at", { ascending: false }).limit(400);
      if (error) throw error; return data;
    },
    // Lần tải đủ (10 phút): chỉ lấy mã + giờ sửa của cả danh sách, rồi tải đầy đủ đúng những việc đã đổi (byIds).
    async stamps() {
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const { data, error } = await sb.from("tasks").select("id,updated_at").or(`status.not.in.(xong,huy),updated_at.gt.${since}`).order("updated_at", { ascending: false }).limit(400);
      if (error) throw error; return data;
    },
    async byIds(ids) {
      const out = [];
      for (let i = 0; i < ids.length; i += 100) { const { data, error } = await sb.from("tasks").select("*").in("id", ids.slice(i, i + 100)); if (error) throw error; out.push(...data); }
      return out;
    },
    async get(id) { const { data, error } = await sb.from("tasks").select("*").eq("id", id).maybeSingle(); if (error) throw error; return data; },
    async create(t) { const { data, error } = await sb.from("tasks").insert(WF.fit(t)).select().single(); if (error) throw error; return data; },
    async update(id, fields, where = {}) {
      let q = sb.from("tasks").update(fields).eq("id", id);
      for (const [k, v] of Object.entries(where)) q = q.eq(k, v);
      const { data, error } = await q.select(); if (error) throw error;
      if (!data.length) throw new Error("Việc vừa thay đổi ở nơi khác, tải lại rồi thử lại.");
      return data[0];
    },
    async event(task_id, kind, room, message) { await sb.from("task_events").insert({ task_id, kind, room, message }); },
    async imageUrl(path, bucket = "ket-qua") {
      const key = bucket + "/" + path, c = urlCache.get(key); if (c && c.exp > Date.now()) return c.url;
      const { data } = await sb.storage.from(bucket).createSignedUrl(path, 3600);
      if (data) urlCache.set(key, { url: data.signedUrl, exp: Date.now() + 3300e3 });
      return data?.signedUrl;
    },
    async libList() { const { data, error } = await sb.from("tu_lieu").select("*").order("brand").order("loai").order("title").limit(1000); if (error) throw error; return data; },
    async libSave(row, file) {
      const old = row.id ? docs.find((d) => d.id === row.id) : null;
      if (file) {
        const safe = file.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^\w.-]+/g, "-").slice(-80);
        const path = `${row.brand}/${Date.now()}-${safe}`;
        const { error } = await sb.storage.from("thu-vien").upload(path, file, { contentType: file.type || "application/octet-stream" });
        if (error) throw error;
        Object.assign(row, { file_path: path, file_name: file.name, mime: file.type || null, size: file.size });
      }
      const { id, ...fields } = row;
      const q = id ? sb.from("tu_lieu").update(fields).eq("id", id) : sb.from("tu_lieu").insert(fields);
      const { data, error } = await q.select().single(); if (error) throw error;
      if (file && old?.file_path) await sb.storage.from("thu-vien").remove([old.file_path]);
      return data;
    },
    async libDelete(d) {
      const { error } = await sb.from("tu_lieu").delete().eq("id", d.id); if (error) throw error;
      if (d.file_path) await sb.storage.from("thu-vien").remove([d.file_path]);
    },
    async dkList() { const { data, error } = await sb.from("viec_dinh_ky").select("*").order("id"); if (error) throw error; return data; },
    async dkSave(row) {
      const { id, ...fields } = row;
      const q = id ? sb.from("viec_dinh_ky").update(fields).eq("id", id) : sb.from("viec_dinh_ky").insert(fields);
      const { data, error } = await q.select().single(); if (error) throw error; return data;
    },
    async dkDelete(id) { const { error } = await sb.from("viec_dinh_ky").delete().eq("id", id); if (error) throw error; },
    subscribe(cb) { sb.channel("tasks").on("postgres_changes", { event: "*", schema: "public", table: "tasks" }, cb).subscribe(); },
    async chatList() { const { data, error } = await sb.from("tony_chat").select("*").order("id", { ascending: false }).limit(60); if (error) throw error; return data.reverse(); },
    async chatSend(row) { const { error } = await sb.from("tony_chat").insert({ ai: "sep", kenh: "app", xu_ly: false, noi_dung: row.noi_dung || "", lenh: row.lenh || null }); if (error) throw error; },
    chatSubscribe(cb) { sb.channel("tony_chat").on("postgres_changes", { event: "INSERT", schema: "public", table: "tony_chat" }, cb).subscribe(); },
  };
}

function makeDemo() {
  const KEY = "vp-demo-tasks";
  const h = (n) => new Date(Date.now() - n * 36e5).toISOString();
  const seed = () => [
    { title: "Ưu đãi tháng 12 cho hội viên mới", brand: "TLG", urgency: 1, pipeline: ["viet-content", "nha-sep"], step: 1, status: "cho", created_at: h(5),
      brief: "Giảm 30% gói 6 tháng, hạn 15/12. Giọng anh em phòng tập.",
      outputs: { "viet-content": { at: h(1), summary: "Viết bài ưu đãi theo giọng TLG", text: "## Tiêu đề / hook\nCuối năm rồi, bụng vẫn chưa chịu đi?\n\n## Bài viết\nAnh em ơi, tháng 12 này The Legend Gym chơi lớn: **giảm 30% gói 6 tháng** cho hội viên mới.\n- Đăng ký trước 15/12\n- Tặng 1 buổi PT làm quen\n\n## Hashtag\n#TheLegendGym #UuDaiThang12\n\n## Gợi ý hình ảnh\nChữ lớn \"-30%\", nền phòng tập tối, ánh đèn vàng.\n\n## Giả định\nKhông ghi giá gốc vì Sếp chưa cung cấp." } } },
    { title: "5 lý do người 40+ nên tập sức mạnh", brand: "HFP", urgency: 2, pipeline: ["viet-content", "nha-sep", "design-anh", "nha-sep"], step: 0, status: "dang-lam", created_at: h(2), brief: "Bài kiến thức longevity, dẫn nghiên cứu." },
    { title: "Album khai trương cơ sở mới", brand: "HFA", urgency: 3, pipeline: ["design-anh", "nha-sep"], step: 0, status: "cho-sep", created_at: h(3),
      ask: "Album dạng nào? a) 4 ảnh vuông  b) 1 ảnh ngang + 3 ảnh vuông", brief: "Ảnh khai trương, dùng logo HFA." },
    { title: "Ảnh từ buổi quay hôm thứ 7", brand: "HFP", urgency: 3, pipeline: ["nha-sep", "design-anh", "nha-sep"], step: 0, status: "cho", created_at: h(1), brief: "Anh gửi link Drive source ảnh buổi quay." },
    { title: "Lịch học hè Step Up", brand: "STEPUP", urgency: 4, pipeline: ["viet-content", "nha-sep"], step: 0, status: "cho", created_at: h(0.5), brief: "Thông báo lịch học hè, 3 ca/tuần." },
    { title: "Video tour cơ sở Thái Hà", brand: "HFA", urgency: 2, pipeline: ["kich-ban", "nha-sep", "nha-sep", "edit-video", "nha-sep"], step: 3, status: "cho", created_at: h(4), brief: "Dựng từ buổi quay T5." },
    { title: "Kế hoạch tháng 01/2027 · TLG", brand: "TLG", urgency: 2, pipeline: ["nghien-cuu-thang", "nha-sep", "luu-thu-vien", "ke-hoach-thang", "nha-sep", "luu-thu-vien"], step: 0, status: "cho", created_at: h(2), brief: "Nghiên cứu khách + đối thủ." },
    { title: "Bài web: tập sức mạnh tuổi 40", brand: "HFP", urgency: 3, pipeline: ["viet-web", "nha-sep", "dang-bai", "nha-sep", "dang-bai-lich", "phieu-base-xong"], step: 2, status: "cho", created_at: h(6), brief: "Từ khóa: tập sức mạnh tuổi 40." },
    { title: "Phiếu base reel VĐV", brand: "TLG", urgency: 3, pipeline: ["phieu-base-xong"], step: 0, status: "loi", created_at: h(8), last_error: "Base chưa đăng nhập", brief: "Link bài đã đăng." },
    { title: "Bài cảm ơn khách hàng tháng 11", brand: "HFP", urgency: 3, pipeline: ["viet-content", "nha-sep"], step: 2, status: "xong", created_at: h(30),
      outputs: { "viet-content": { at: h(26), text: "## Bài viết\nCảm ơn anh chị đã đồng hành cùng HT Fitness trong tháng 11…" } } },
  ].map((t, i) => normalize({ id: i + 1, outputs: {}, attempts: 0, ...t }));
  let rows; try { rows = JSON.parse(localStorage.getItem(KEY)); } catch {}
  if (!Array.isArray(rows)) rows = seed();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch {} listeners.forEach((f) => f()); };
  const listeners = [];
  const chat = [], chatListeners = [];
  // Mô phỏng worker: việc "cho" ở phòng tự động sẽ được làm sau vài giây.
  setInterval(() => {
    const w = rows.find((t) => t.status === "dang-lam");
    if (w) {
      const r = w.room;
      w.outputs = { ...w.outputs, [r]: { at: new Date().toISOString(), summary: "Bản demo", text: `## Kết quả demo của phòng ${roomName(r)}\nĐây là dữ liệu mẫu. Khi nối Supabase + worker, Claude sẽ viết thật ở đây.` } };
      const old = { ...w }; w.step++; w.status = "cho"; w.boss_note = null; normalize(w, old); save(); return;
    }
    const n = rows.filter((t) => t.status === "cho" && ROOMS[t.room]?.bat && !ROOMS[t.room]?.nguoi).sort((a, b) => a.urgency - b.urgency || a.id - b.id)[0];
    if (n) { n.status = "dang-lam"; save(); }
  }, 6000);
  return {
    async session() { return { demo: true }; }, async login() {}, async logout() {},
    async chatList() { return JSON.parse(JSON.stringify(chat)); },
    async chatSend(row) {
      chat.push({ id: chat.length + 1, ai: "sep", noi_dung: row.noi_dung || "", lenh: row.lenh || null, created_at: new Date().toISOString() });
      setTimeout(() => {
        const err = rows.find((t) => t.status === "loi"), wait = rows.filter((t) => t.status === "cho-sep").length;
        const reply = row.lenh ? { noi_dung: "✅ Xong (bản demo, không giao thật)." }
          : err ? { noi_dung: `🤖 Đang có ${wait} việc chờ anh, 1 việc lỗi.
<b>${esc(WF.label(err))}</b> kẹt ở ${esc(roomName(err.room))}.
Vì sao: ${esc(err.last_error || "phòng báo lỗi")}.
Em đề xuất: anh xử lý xong trên máy rồi bấm ✅, em giao lại ngay.`, nut: [{ text: "✅ Giao lại", lenh: "tg:demo" }, { text: "Bỏ", lenh: "tb:demo" }] }
          : { noi_dung: `🤖 ${wait} việc chờ anh duyệt, các phòng đang chạy bình thường. (Bản demo: Tony thật trả lời khi nối worker.)` };
        chat.push({ id: chat.length + 1, ai: "tony", created_at: new Date().toISOString(), ...reply }); chatListeners.forEach((f) => f());
      }, 1200);
    },
    chatSubscribe(cb) { chatListeners.push(cb); },
    async list() { return JSON.parse(JSON.stringify(rows)); },
    async get(id) { const t = rows.find((x) => x.id === id); return t ? JSON.parse(JSON.stringify(t)) : null; },
    async create(t) { const r = normalize(WF.fit({ id: Math.max(0, ...rows.map((x) => x.id)) + 1, step: 0, status: "cho", outputs: {}, attempts: 0, created_at: new Date().toISOString(), ...t })); rows.push(r); save(); return r; },
    async update(id, fields, where = {}) {
      const t = rows.find((x) => x.id === id);
      if (!t || Object.entries(where).some(([k, v]) => t[k] !== v)) throw new Error("Việc vừa thay đổi ở nơi khác, tải lại rồi thử lại.");
      const old = { ...t }; Object.assign(t, fields); normalize(t, old); save(); return t;
    },
    async event() {}, async imageUrl() { return null; },
    async libList() { try { return JSON.parse(localStorage.getItem("vp-demo-lib")) || []; } catch { return []; } },
    async libSave(row, file) {
      const all = await this.libList(); if (file) Object.assign(row, { file_name: file.name, mime: file.type, size: file.size });
      row.updated_at = new Date().toISOString();
      if (row.id) Object.assign(all.find((d) => d.id === row.id), row); else { row = { ...row, id: Math.max(0, ...all.map((d) => d.id)) + 1 }; all.push(row); }
      try { localStorage.setItem("vp-demo-lib", JSON.stringify(all)); } catch {} return row;
    },
    async libDelete(d) { const all = (await this.libList()).filter((x) => x.id !== d.id); try { localStorage.setItem("vp-demo-lib", JSON.stringify(all)); } catch {} },
    async dkList() { try { return JSON.parse(localStorage.getItem("vp-demo-dk")) || []; } catch { return []; } },
    async dkSave(row) {
      const all = await this.dkList();
      if (row.id) Object.assign(all.find((d) => d.id === row.id), row); else { row = { ...row, id: Math.max(0, ...all.map((d) => d.id)) + 1 }; all.push(row); }
      try { localStorage.setItem("vp-demo-dk", JSON.stringify(all)); } catch {} return row;
    },
    async dkDelete(id) { const all = (await this.dkList()).filter((x) => x.id !== id); try { localStorage.setItem("vp-demo-dk", JSON.stringify(all)); } catch {} },
    subscribe(cb) { listeners.push(cb); },
    reset() { rows = seed(); save(); },
  };
}

// ---------- Hành động của Sếp ----------
const cas = (t) => ({ status: t.status, step: t.step, ...(t.updated_at ? { updated_at: t.updated_at } : {}) });
const boss = {
  // Điểm duyệt giữa chừng của phòng Edit video: chữ anh gõ trong ô đi kèm (câu chốt), việc về lại phòng Edit video dựng tiếp.
  approve: (t, note) => {
    const fields = WF.approve(t, Date.now(), WF.midway(t) ? note : "");
    if (!fields) throw new Error("Việc này không còn ở bước có thể duyệt.");
    return api.update(t.id, fields, cas(t));
  },
  revise: (t, note) => {
    if (!["duyet", "dang"].includes(kindOf(t))) throw new Error("Chưa có đầu ra để sửa.");
    return api.update(t.id, { step: t.step - 1, status: "cho", boss_note: note, outputs: { ...t.outputs, _reuse: true } }, cas(t));
  },
  answer: (t, text) => {
    const fields = WF.answer(t, text);
    if (!fields) throw new Error("Việc này không chờ dữ liệu hoặc câu trả lời.");
    return api.update(t.id, fields, cas(t));
  },
  retry: (t) => api.update(t.id, { status: "cho", attempts: 0, last_error: null }, { status: "loi" }),
  cancel: (t) => api.update(t.id, { status: "huy" }),
  urgency: (t, u) => api.update(t.id, { urgency: u }),
  // Điều phối hàng chờ: ưu tiên lên đầu / chạy ngay / tạm dừng / hủy / duyệt và chạy ngay.
  queue: (t, what) => {
    const fields = WF.queueAction(t, what, Date.now());
    if (!fields) throw new Error("Việc không còn ở hàng chờ.");
    return api.update(t.id, fields, cas(t)).then((u) => { api.event?.(t.id, "sep-dieu-phoi", t.room, QUEUE_MSG[what]).catch?.(() => {}); return u; });
  },
};
const QUEUE_MSG = { top: "Đã đổi thứ tự ưu tiên.", rush: "Chạy ngay khi tới lượt, không chờ việc trước của phòng.", pause: "Đã tạm dừng. Bấm Chạy tiếp khi muốn làm lại.",
  finish: "Đã hoàn thiện. Các bước còn lại anh tự xử lý.", tomachine: "Đã trả lại máy: làm khi hạn mức reset.",
  cancel: "Đã hủy việc.", approverush: "Đã duyệt, chạy ngay khi tới lượt." };
// Hoàn thiện: hỏi lại, nói rõ bước nào sẽ bỏ qua (anh tự làm: đăng bài, phiếu base…).
function finishAsk(t) {
  const left = t.pipeline.slice(t.step).filter((r) => r !== "nha-sep").map(roomName);
  return `Đánh dấu #${t.id} hoàn thiện?${left.length ? ` Các bước còn lại (${left.join(", ")}) sẽ bỏ qua, anh tự xử lý.` : ""}${t.status === "dang-lam" ? " Phòng đang làm sẽ dừng lượt hiện tại." : ""}`;
}
async function act(fn, t, okMsg, ...args) {
  try { await fn(t, ...args); api.event?.(t.id, "sep", t.room, okMsg).catch?.(() => {}); toast(okMsg); await reload(); renderSheet(); return true; }
  catch (e) { toast(e.message || "Có lỗi"); return false; }
}

// Bản nháp ô gõ trong khung việc (trả lời / yêu cầu sửa / sửa yêu cầu): lưu trên máy theo từng việc, để
// khung vẽ lại (worker cập nhật, tải lại mỗi phút) hay app bị tắt giữa chừng cũng không mất chữ đang gõ.
const DRAFT_KEY = "vp-drafts", DRAFT_FIELDS = new Set(["note", "briefText"]);
const readDrafts = () => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY)) || {}; } catch { return {}; } };
const writeDrafts = (d) => { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(d)); } catch { /* hết chỗ / chế độ riêng tư */ } };
function saveDraft(id, field, value) {
  const d = readDrafts(), k = `${id}:${field}`;
  if (String(value).trim()) d[k] = { v: value, at: Date.now() }; else delete d[k];
  for (const [x, o] of Object.entries(d)) if (Date.now() - (o.at || 0) > 14 * 864e5) delete d[x]; // nháp quá 14 ngày: bỏ
  writeDrafts(d);
}
const draftOf = (id, field) => readDrafts()[`${id}:${field}`]?.v;
function clearDraft(id, field) { const d = readDrafts(); delete d[`${id}:${field}`]; writeDrafts(d); }

// ---------- Hiển thị ----------
function toast(msg) { const el = $("#toast"); el.textContent = msg; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, 2600); }
const visible = () => tasks.filter((t) => !brandFilter || t.brand === brandFilter);
const urgPill = (t) => `<span class="pill u${t.urgency}">${esc(urgName(t.urgency))}</span>`;
const late = (t) => t.due_at && Date.parse(t.due_at) < Date.now() && !["xong", "huy"].includes(t.status);
const dueTxt = (t) => t.due_at ? new Date(t.due_at).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : "";
const sortU = (a, b) => a.urgency - b.urgency || (a.due_at ? Date.parse(a.due_at) : 9e15) - (b.due_at ? Date.parse(b.due_at) : 9e15) || a.id - b.id;
const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 6e4); return m < 1 ? "vừa xong" : m < 60 ? `${m} phút trước` : m < 1440 ? `${Math.round(m / 60)} giờ trước` : `${Math.round(m / 1440)} ngày trước`; };

// Tên việc theo quy chuẩn (19/12/2026): ngắn, không lặp brand (brand đã có nhãn riêng).
const nm = (t) => WF.shortName(t.title, t.brand).title;
function card(t, what) {
  return `<button class="card" data-open="${t.id}">
    <span class="meta">${urgPill(t)}<span class="pill">${esc(t.brand)}</span>${late(t) ? `<span class="pill late">Quá hạn ${esc(dueTxt(t))}</span>` : t.due_at ? `<span>Hạn ${esc(dueTxt(t))}</span>` : ""}<span>#${t.id}</span></span>
    <span class="title">${esc(nm(t))}</span>
    ${what ? `<span class="what">${what}</span>` : ""}
  </button>`;
}

const TK_OPT = () => ({ pipelines: META.quy_trinh, brands: ["HFA", "HFP", "TLG"], trendBrand: "HFP" });
const TK_LABEL = { "hop-tuan": "Họp T6", "xu-huong": "Xu hướng", "ke-hoach-thang": "KH tháng", "hoc-kien-thuc": "Học KT" };

// Tony (thư ký): việc chờ anh xếp theo mức cần làm trước (giờ đăng, hạn, kế hoạch chặn việc khác), cảnh báo các phòng, nhịp làm việc.
function renderThuKy(vis, now) {
  const a = ThuKy.alerts(vis, now), cad = ThuKy.cadence(tasks, now, TK_OPT());
  const items = [];
  a.posts.forEach((x) => items.push(`<li data-open="${x.t.id}">⏰ Bài đăng <b>${esc(ThuKy.when(x.at, now))}</b> chưa lên lịch: ${esc(WF.label(x.t))} <span class="muted">· đang ở ${esc(roomName(x.t.room))}</span></li>`));
  a.overdue.slice(0, 4).forEach((t) => items.push(`<li data-open="${t.id}">⌛ Quá hạn: ${esc(WF.label(t))} <span class="muted">· ${esc(roomName(t.room))}</span></li>`));
  if (a.stuck.length) items.push(`<li>🐢 ${a.stuck.length} việc xếp hàng quá 24 giờ — các phòng đang bận hoặc worker chưa bật</li>`);
  cad.forEach((c) => items.push(`<li>${c.info ? "📅" : "📌"} ${esc(c.text)}${c.info ? "" : `<span class="tk-btns">${c.brands.map((b) => `<button class="ghost small" data-tao="${c.flow}:${b}">Tạo ${esc(TK_LABEL[c.flow] || c.flow)}${c.flow === "hop-tuan" || c.flow === "ke-hoach-thang" ? " " + esc(b) : ""}</button>`).join("")}</span>`}</li>`));
  if (!items.length) return "";
  return `<div class="tk panel"><h3>🤖 Tony nhắc</h3><ul>${items.join("")}</ul></div>`;
}

// Khung "Đang xử lý": việc phòng đang làm (phòng, bước, bắt đầu lúc, chạy bao lâu) + việc phòng sẽ nhận tiếp theo.
const runFor = (t) => { const m = Math.max(0, Math.round((Date.now() - Date.parse(t.locked_at || t.updated_at || Date.now())) / 6e4)); return m < 1 ? "vừa bắt đầu" : m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ ${m % 60} phút`; };
const startAt = (t) => t.locked_at ? new Date(t.locked_at).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }) : "";
// Thanh tiến độ: ước theo thời gian các lượt trước của cùng phòng (WF.runProgress). Phòng làm xong → hiện 100% ~40 giây.
const progBar = (pct, label, done) => `<span class="prog${done ? " done" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Tiến độ ${pct}%"><span class="prog-fill" style="width:${pct}%"></span></span><span class="prog-text"><b>${pct}%</b> · ${esc(label)}</span>`;
let lastDoing = new Map(); const justDone = new Map();
function trackDone(vis) {
  const now = Date.now(), cur = new Map(vis.filter((t) => t.status === "dang-lam").map((t) => [t.id, t]));
  for (const [id, prev] of lastDoing) {
    const t = vis.find((x) => x.id === id);
    if (!cur.has(id) && t && !["loi", "huy"].includes(t.status) && !(t.status === "cho" && t.step === prev.step)) justDone.set(id, { t: prev, at: now });
  }
  for (const [id, d] of justDone) if (now - d.at > 40000 || cur.has(id)) justDone.delete(id);
  lastDoing = cur;
}
const miniFlow = (t) => `<div class="flow">${t.pipeline.map((r, i) => `<span class="${i < t.step ? "done" : i === t.step ? "now" : ""}">${esc(roomName(r))}</span>`).join("<i>›</i>")}</div>`;
function renderDangXuLy() {
  const el = $("#dangXuLy"); if (!el) return;
  const vis = visible(), doing = vis.filter((t) => t.status === "dang-lam");
  const holders = WF.roomHolders(tasks);
  const queue = WF.queueOrder(vis.filter((t) => t.status === "cho" && t.room !== "nha-sep" && WF.approved(t) && !WF.deferred(t, Date.now())), Date.now(), META.thoi_gian_chuan_bi_gio);
  const ready = queue.filter((t) => !WF.waitingOn(t, null, holders).length), blocked = queue.length - ready.length;
  trackDone(vis);
  const finished = [...justDone.values()].map(({ t }) => `<button class="doing-item done" data-open="${t.id}">
      <span class="doing-head"><b>✓ #${t.id} ${esc(nm(t))}</b></span>
      <span class="doing-meta">Phòng <b>${esc(roomName(t.room))}</b> đã làm xong bước ${t.step + 1}/${t.pipeline.length}</span>
      ${progBar(100, "xong", true)}</button>`).join("");
  const now = doing.map((t) => { const p = WF.runProgress(t, tasks, Date.now()); return `<button class="doing-item" data-open="${t.id}">
      <span class="doing-head"><span class="pulse" aria-hidden="true"></span><b>#${t.id} ${esc(nm(t))}</b></span>
      <span class="doing-meta">${esc(t.brand)} · Phòng <b>${esc(roomName(t.room))}</b> · bước ${t.step + 1}/${t.pipeline.length}${t.locked_at ? ` · bắt đầu ${esc(startAt(t))}` : ""} · đã chạy <b>${esc(runFor(t))}</b>${t.attempts ? ` · lần thử ${t.attempts + 1}` : ""}</span>
      ${progBar(p.pct, p.note + (p.samples ? ` (thường ~${Math.max(1, Math.round(p.expected / 60))} phút)` : " (chưa có lượt trước để ước)"))}
      ${miniFlow(t)}</button>`; }).join("") + finished;
  const next = ready[0];
  el.innerHTML = `<div class="panel doing ${doing.length ? "on" : ""}" aria-live="polite">
    <h3>${doing.length ? "▶ Đang xử lý" : "⏸ Chưa có việc nào đang xử lý"}</h3>
    ${now || (ready.length ? `<p class="muted">Có việc đã duyệt đang chờ mà chưa phòng nào nhận. Nếu vài phút vẫn vậy, kiểm tra worker trên PC đã bật (chay-worker.cmd).</p>` : `<p class="muted">Hàng chờ trống. Việc mới cần anh duyệt để làm trước.</p>`)}
    ${next ? `<p class="doing-next">Tiếp theo: <button class="linkish" data-open="${next.id}">#${next.id} ${esc(nm(next))}</button> · ${esc(roomName(next.room))}${WF.pinned(next) ? " · ưu tiên" : ""}${WF.rush(next) ? " · chạy ngay" : ""}</p>` : ""}
    ${queue.length ? `<p class="muted doing-count">${queue.length} việc xếp hàng${blocked ? ` · ${blocked} việc đợi phòng làm xong việc trước` : ""}</p>` : ""}
  </div>`;
}
setInterval(() => { if (tab === "sep") renderDangXuLy(); }, 5000);

// Dòng nhắc bộ KPI đang dùng để chấm điểm (nói rõ khi là bản chưa duyệt hoặc không phải tháng này).
function kpiNote(now, k) {
  if (k.set?._loi) return `<p class="kpi-note">Tư liệu “KPI tháng” trong Thư viện không đọc được (nội dung cần là một khối JSON), điểm chỉ tính theo hạn và mức khẩn.</p>`;
  if (!k.cfg) return `<p class="kpi-note">Thư viện chưa có tư liệu “KPI tháng”, điểm chỉ tính theo hạn và mức khẩn.</p>`;
  const KPI = k.cfg, D = k.dat, p = UT.monthPace(now), stale = KPI.ky && KPI.ky !== p.ky;
  const dat = D?.cap_nhat ? `Tiến độ cập nhật ${esc(WF.stamp(D.cap_nhat))}.` : "Chưa có số tiến độ, mọi chỉ tiêu coi như đúng nhịp.";
  return `<p class="kpi-note">Điểm KPI theo ${esc(KPI.bo || "bộ KPI tháng")}${KPI.trang_thai ? `: <b>${esc(KPI.trang_thai)}</b>` : ""} ${dat}${stale ? ` <b>Tư liệu KPI tháng là của kỳ ${esc(KPI.ky)}, chưa cập nhật cho tháng này.</b>` : ""}</p>`;
}

function renderSep() {
  const now = Date.now(), vis = visible();
  const count = vis.filter((t) => t.status === "cho-sep").length;
  const found = vis.filter((t) => WF.matches(t, workQuery, roomName));
  const rows = WF.rows(found, now, META.thoi_gian_chuan_bi_gio);
  for (const [id, token] of selectedWork) if (!rows.some((r) => r.id === id && r.kind === "lam" && r.canApprove && r.gate === token)) selectedWork.delete(id);
  $("#badge").hidden = !count; $("#badge").textContent = count;
  const columns = ["Mã việc", "Brand", "Đầu ra", "Việc cần tôi làm", "Hạn bước tới", "Ngày đăng"];
  const byId = new Map(vis.map((t) => [t.id, t]));
  const stages = new Map(vis.map((t) => [t.id, WF.stage(t)]));
  const stageOf = (id) => stages.get(id);
  // 7 nhóm theo việc anh cần làm; trong nhóm xếp theo điểm 40% hạn + 40% KPI + 20% mức khẩn.
  const kpi = kpiNow(), parts = UT.arrange(rows, byId, kpi.cfg, kpi.dat, now).filter((g) => g.rows.length);
  const all = { id: "all", label: "Tất cả", rows: parts.flatMap((g) => g.rows) };
  const shown = parts.find((g) => g.id === workFilter) || all;
  const table = (rs) => rs.length ? `<div class="work-scroll"><table class="work-table" aria-label="Việc theo thứ tự ưu tiên"><thead><tr>${columns.map((c) => `<th scope="col">${c}</th>`).join("")}</tr></thead><tbody>${
    rs.map((r) => {
      const pick = r.kind === "lam" && r.canApprove ? `<input type="checkbox" aria-label="Chọn ${r.code}" data-pick-work="${r.id}" ${selectedWork.has(r.id) ? "checked" : ""}>` : "";
      const actions = WF.rowActions(byId.get(r.id), r);
      const buttons = actions.map((a) =>
        `<button type="button" class="${a.primary ? "primary" : "ghost"} small" data-work-action="${a.action}" data-id="${r.id}" data-gate="${r.gate}" aria-label="${esc(a.label)} ${r.code}">${esc(a.label)}</button>`).join("");
      const st = stageOf(r.id);
      const u = r.uu, m = u?.metric;
      const marker = (st ? `<small class="stage-tag s${st.rank}">${esc(st.label)}</small>` : "") + (r.early ? '<small>Cần xử lý sớm</small>' : "") +
        (m ? `<small class="kpi-tag" title="${esc(m.ten)} · mục tiêu ${esc(m.muc_tieu)} · ${esc(u.note || "")}">KPI ${esc(m.khu_vuc)}: ${esc(m.ten)} · ${m.trong_so}%${m.tay ? "" : " (tự đoán)"}${u.note && u.note !== "chưa có số tiến độ" ? " · " + esc(u.note) : ""}</small>` : "");
      const cells = [`${pick}<button class="ghost small" data-open="${r.id}">${r.code}</button><small class="work-priority wp${r.priority}" title="Hạn ${u?.han ?? 0} · KPI ${u?.kpi ?? 0} · Mức khẩn ${u?.khan ?? 0} (40% · 40% · 20%)">${u ? `${u.score} điểm · ` : ""}${esc(r.priorityLabel)}</small>`,
        esc(r.brand), `<button class="work-title" data-open="${r.id}">${esc(r.title)}</button>${marker}`,
        `${r.status === "dang-lam" ? `<b class="doing-tag">▶ Đang làm · ${esc(roomName(byId.get(r.id).room))} · ${esc(runFor(byId.get(r.id)))}</b>${progBar(WF.runProgress(byId.get(r.id), tasks, now).pct, WF.runProgress(byId.get(r.id), tasks, now).note)}` : actions.some((a) => a.label === r.action) ? "" : esc(r.action)}${r.alert ? `<small class="work-alert">${esc(r.alert)}</small>` : ""}${buttons ? `<div class="work-row-actions">${buttons}</div>` : ""}`,
        `${esc(WF.stamp(r.next))}${r.proposed ? "<small>Đề xuất</small>" : ""}`, esc(WF.stamp(r.post))];
      return `<tr${r.status === "dang-lam" ? ' class="doing-row"' : ""}>${cells.map((v, i) => `<td data-label="${columns[i]}">${v}</td>`).join("")}</tr>`;
    }).join("")}</tbody></table></div>` : '<p class="empty">Không có việc.</p>';
  $("#view-sep").innerHTML = `<div class="sec-title"><h2>Nhà Sếp</h2><small>${count} việc chờ anh</small></div>
    <div id="dangXuLy"></div>
    <div class="work-toolbar"><button class="primary small" data-work-batch ${selectedWork.size ? "" : "disabled"}>Duyệt để làm (${selectedWork.size})</button><small>Trong mỗi nhóm: điểm cao lên trước · 40% hạn, 40% KPI, 20% mức khẩn</small></div>
    ${kpiNote(now, kpi)}
    <div class="work-search"><input type="search" id="workSearch" placeholder="Tìm việc: mã (18), tên, brand, phòng…" aria-label="Tìm việc" value="${esc(workQuery)}" autocomplete="off">${workQuery ? `<button type="button" class="ghost small" data-work-clear>Xóa</button>` : ""}</div>
    <div class="work-filters" role="group" aria-label="Lọc nhóm việc">${[all, ...parts].map((g) => `<button type="button" class="${g.id === shown.id ? "primary" : "ghost"} small" data-work-filter="${g.id}" aria-pressed="${g.id === shown.id}">${g.label} (${g.rows.length})</button>`).join("")}</div>
    ${shown.id === "all" ? (parts.length ? parts.map((g) => `<section class="work-section"><h3 class="sub">${esc(g.label)} (${g.rows.length}) <small class="muted">${esc(g.hint)}</small></h3>${table(g.rows)}</section>`).join("") : '<p class="empty">Không có việc.</p>')
      : `<section class="work-section"><p class="muted">${esc(shown.hint)}</p>${table(shown.rows)}</section>`}${doneMatches(vis)}${workQuery ? "" : renderThuKy(vis, now)}`;
  renderDangXuLy();
}

// Khi tìm: thêm việc đã xong / đã hủy khớp từ khóa (bảng chính chỉ có việc đang mở).
function doneMatches(vis) {
  if (!workQuery.trim()) return "";
  const hit = vis.filter((t) => ["xong", "huy"].includes(t.status) && WF.matches(t, workQuery, roomName)).sort((a, b) => b.id - a.id).slice(0, 30);
  if (!hit.length) return "";
  return `<section class="work-section"><h3 class="sub">Đã xong / đã hủy khớp “${esc(workQuery)}” (${hit.length})</h3><ul class="done-hits">${hit.map((t) =>
    `<li><button class="ghost small" data-open="${t.id}">#${t.id}</button> ${esc(t.brand)} · ${esc(nm(t))} <small>${t.status === "huy" ? "Đã hủy" : "Xong"}</small></li>`).join("")}</ul></section>`;
}

function renderPhong() {
  const live = visible().filter((t) => !["xong", "huy", "loi"].includes(t.status));
  // Phòng có cùng "nha" (vd. Đăng bài · lập phiếu / · lên lịch) gộp thành một ô.
  const groups = [];
  for (const r of META.phong) {
    const key = r.nha || r.ma, g = groups.find((x) => x.key === key);
    if (g) { g.codes.push(r.ma); g.bat = g.bat || r.bat; } else groups.push({ key, ma: r.ma, ten: r.nha || r.ten, bat: r.bat, nguoi: r.nguoi, codes: [r.ma] });
  }
  // Trạng thái phòng (19/12/2026): phòng còn việc xếp hàng / giữ vì hạn mức / đang hỏi anh / lỗi thì KHÔNG vào căng tin.
  const nowMs = Date.now(), states = {};
  const tiles = groups.map((r) => {
    const here = live.filter((t) => r.codes.includes(t.room)).sort(sortU);
    const doing = here.filter((t) => t.status === "dang-lam");
    const rs = states[r.key] = WF.roomState(r.codes, visible(), nowMs);
    const cls = r.nguoi ? "boss" : !r.bat ? "off" : doing.length ? "busy" : rs.state !== "trong" ? "queued" : "";
    const parts = [doing.length ? "Đang làm" : "", rs.queued ? `${rs.queued} chờ lượt` : "", rs.held ? `${rs.held} giữ vì hạn mức${rs.until ? " tới " + WF.stamp(rs.until).slice(0, 5) : ""}` : "", rs.asking ? `${rs.asking} chờ anh trả lời` : "", rs.errs ? `${rs.errs} lỗi` : ""].filter(Boolean);
    const state = !r.bat ? "Sắp mở" : r.nguoi ? `${here.length} việc chờ anh` : parts.length ? parts.join(" · ") : "Trống";
    const bots = r.nguoi || !r.bat ? "" : `<span class="bot" aria-hidden="true"><i class="${doing.length ? "" : rs.state === "trong" ? "rest" : "wait"}"></i></span>`;
    return { r, html: `<div class="room ${cls}" data-house="${esc(r.key)}"><h3>${esc(r.ten)}</h3><div class="room-state">${bots}${esc(state)}</div>${here.length ? `<ul>${here.slice(0, 5).map((t) => `<li><button data-open="${t.id}"><span class="dot u${t.urgency}"></span><span>${t.status === "dang-lam" ? "▶ " : !r.nguoi && t.status === "cho-sep" ? "? " : ""}${esc(nm(t))}</span></button></li>`).join("")}${here.length > 5 ? `<li class="muted" style="font-size:12px">+${here.length - 5} việc nữa</li>` : ""}</ul>` : ""}</div>`, idle: r.bat && !r.nguoi && rs.state === "trong" };
  });
  const idle = tiles.filter((x) => x.idle).map((x) => x.r.ten);
  const canteen = `<div class="room canteen" data-house="_canteen"><h3>Căng tin</h3><div class="room-state">${idle.length ? `<span class="bot" aria-hidden="true">${idle.map(() => '<i class="rest"></i>').join("")}</span> Đang nghỉ: ${esc(idle.join(", "))}` : "Không ai nghỉ, cả nhà đang làm"}</div></div>`;
  const nDocs = docs.filter(inBrand).length;
  const lib = `<button class="room lib" data-go="thuvien" data-house="_lib"><h3>Thư viện</h3><div class="room-state">${nDocs} tư liệu · hồ sơ, USP, quy chuẩn, logo — các phòng đọc trước khi làm</div></button>`;
  $("#phongSum").textContent = `${live.filter((t) => t.status === "dang-lam").length} phòng đang làm`;
  $("#phongList").innerHTML = `<div class="house">${tiles.map((x) => x.html).join("")}${lib}${canteen}</div>`;
  render3d(groups, visible().filter((t) => !["xong", "huy"].includes(t.status)), tiles.filter((x) => x.idle).map((x) => x.r.key), states);
}

// Văn phòng 3D: tải three.js khi mở tab lần đầu; không có WebGL / mất mạng thì chỉ hiện danh sách.
function render3d(groups, live, resting, states = {}) {
  const on = tab === "phong" && view3d;
  $("#o3d").hidden = !view3d; $("#o3dLegend").hidden = !view3d; $("#o3dReset").hidden = !view3d || !o3d;
  $("#o3dToggle").textContent = view3d ? "Ẩn 3D" : "Xem 3D";
  const state = { groups, tasks: live, resting, states };
  if (o3d) { o3d.update(state); o3d.setVisible(on); return; }
  if (!on || o3dLoading) return;
  o3dLoading = true; $("#o3d").classList.add("loading");
  import("./van-phong-3d.js").then((m) => {
    o3d = m.mount($("#o3d"), {
      onTask: (id) => { openId = id; libOpen = null; renderSheet(); },
      onHouse: (key) => { const el = document.querySelector(`#phongList [data-house="${CSS.escape(key)}"]`); if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.classList.add("flash"); setTimeout(() => el.classList.remove("flash"), 1400); } },
    });
    $("#o3d").classList.remove("loading"); render();
  }).catch(() => { $("#o3d").classList.remove("loading"); $("#o3d").innerHTML = '<p class="hint" style="padding:16px">Không tải được bản 3D (cần mạng và trình duyệt hỗ trợ WebGL). Danh sách bên dưới vẫn dùng bình thường.</p>'; })
    .finally(() => { o3dLoading = false; });
}

function renderXong() {
  const done = visible().filter((t) => ["xong", "huy"].includes(t.status)).sort((a, b) => Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0));
  $("#view-xong").innerHTML = `<div class="sec-title"><h2>Đã xong (30 ngày)</h2><small>${done.length} việc</small></div>` +
    (done.length ? done.map((t) => card(t, t.status === "huy" ? "Đã hủy" : `Xong ${t.updated_at ? esc(ago(t.updated_at)) : ""}`)).join("") : `<p class="empty">Chưa có việc nào xong.</p>`);
}

// ---------- Việc định kỳ ----------
const LL = window.LapLich;
const flowName = (buoc) => META.quy_trinh.find((q) => q.buoc.join() === (buoc || []).join())?.ten || (buoc || []).map(roomName).join(" › ");
const whenTxt = (iso) => new Date(iso).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", weekday: "short", day: "2-digit", month: "2-digit" });
function renderDinhKy() {
  const list = dinhKy.filter((d) => !brandFilter || d.brand === brandFilter);
  const cards = list.map((d) => `<div class="dk ${d.bat ? "" : "off"}">
    <span class="meta" style="display:flex;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--muted)"><span class="pill">${esc(d.brand)}</span><span>${esc(flowName(d.pipeline))}</span></span>
    <span class="title">${esc(d.title)}</span>
    <span class="what">${esc(LL.describe(d.lap))} · ${d.bat ? (d.lan_toi ? `lần tới ${esc(whenTxt(d.lan_toi))}` : "chờ worker tính lần tới") : "đang tạm dừng"}${d.viec_cuoi ? ` · gần nhất #${d.viec_cuoi}` : ""}</span>
    <div class="toolbar"><button class="ghost small" data-dk="toggle" data-id="${d.id}">${d.bat ? "Tạm dừng" : "Bật lại"}</button>${d.bat ? `<button class="ghost small" data-dk="now" data-id="${d.id}">Giao ngay 1 lần</button>` : ""}<button class="ghost small" data-dk="del" data-id="${d.id}">Xóa</button></div>
  </div>`).join("");
  $("#dinhKy").innerHTML = `<div class="sec-title" style="margin-top:20px"><h2>Việc định kỳ</h2><small>${list.length}</small></div>` +
    (cards || `<p class="empty">Chưa có việc định kỳ. Ở form trên, chọn "Lặp lại" để văn phòng tự giao việc đúng giờ (VD: thứ 2 hằng tuần lập kế hoạch, thứ 6 báo cáo).</p>`);
}

// ---------- Thư viện ----------
const groupOf = (b) => META.thuong_hieu.find((x) => x.ma === b)?.nhom;
const inBrand = (d) => !brandFilter || d.brand === brandFilter || d.brand === "CHUNG" || d.brand === groupOf(brandFilter);
const loaiName = (k) => META.loai_tu_lieu.find((x) => x.ma === k)?.ten || k;
const brandName = (k) => k === "CHUNG" ? "Chung" : (META.nhom_tu_lieu || []).some((g) => g.ma === k) ? `Hệ ${k}` : k;
const kb = (n) => !n ? "" : n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const isImg = (d) => /^image\//.test(d.mime || "") || /\.(png|jpe?g|webp|gif|svg)$/i.test(d.file_name || "");

function renderThuVien() {
  const list = docs.filter(inBrand).filter((d) => !libType || d.loai === libType)
    .sort((a, b) => (b.ghim - a.ghim) || (a.brand === "CHUNG" ? -1 : b.brand === "CHUNG" ? 1 : a.brand.localeCompare(b.brand)) || a.title.localeCompare(b.title, "vi"));
  const chips = `<div class="chips"><button data-loai="" class="${libType ? "" : "on"}">Tất cả</button>${META.loai_tu_lieu.map((l) => `<button data-loai="${l.ma}" class="${libType === l.ma ? "on" : ""}">${esc(l.ten.replace(/ \(.*\)/, ""))}</button>`).join("")}</div>`;
  const cards = list.map((d) => `<button class="card" data-lib="${d.id}">
    <span class="meta">${d.ghim ? `<span class="pill u1">Ghim</span>` : ""}<span class="pill">${esc(brandName(d.brand))}</span><span>${esc(loaiName(d.loai))}</span>${d.file_name ? `<span>· có file</span>` : ""}</span>
    <span class="title">${esc(d.title)}</span>
    <span class="what">${esc((d.content || d.file_name || "").replace(/[#*>|-]+/g, " ").slice(0, 160))}</span></button>`).join("");
  $("#view-thuvien").innerHTML = `<div class="lib-head"><div class="sec-title" style="margin:0"><h2>Thư viện${brandFilter ? " · " + esc(brandFilter) : ""}</h2><small>${list.length} tư liệu</small></div><button class="primary small" data-lib="new">+ Thêm</button></div>
    <p class="hint" style="margin-top:0">Các phòng đọc tư liệu của đúng brand, nhóm Hệ HT (với HFP, HFA, HFI, TLG) và mục Chung trước khi làm. Mục có Ghim là bắt buộc đọc.</p>${chips}
    ${cards || `<p class="empty">Chưa có tư liệu nào${libType ? " loại này" : ""}.</p>`}`;
}

function renderLibSheet() {
  const editing = libOpen === "new" || typeof libOpen === "object";
  const d = editing ? (libOpen === "new" ? { brand: brandFilter || "CHUNG", loai: libType || "ho-so", title: "", content: "", ghim: false } : docs.find((x) => x.id === libOpen.edit)) : docs.find((x) => x.id === libOpen);
  if (!d) { libOpen = null; $("#sheet").hidden = true; return; }
  let h;
  if (editing) {
    const bopts = [{ ma: "CHUNG", ten: "Chung (mọi brand)" }, ...(META.nhom_tu_lieu || []), ...META.thuong_hieu].map((b) => `<option value="${esc(b.ma)}" ${b.ma === d.brand ? "selected" : ""}>${esc(b.ten)}</option>`).join("");
    const lopts = META.loai_tu_lieu.map((l) => `<option value="${l.ma}" ${l.ma === d.loai ? "selected" : ""}>${esc(l.ten)}</option>`).join("");
    h = `<h2 id="sheetTitle">${d.id ? "Sửa tư liệu" : "Thêm tư liệu"}</h2>
      <form id="libForm" class="form" style="margin-top:12px">
        <div class="row2"><label>Thương hiệu<select name="brand">${bopts}</select></label><label>Loại<select name="loai">${lopts}</select></label></div>
        <label>Tên tư liệu<input name="title" maxlength="200" value="${esc(d.title)}" placeholder="VD: USP HFP 2026, Logo HFA bản Since 2017"></label>
        <label>Nội dung (chữ)<textarea name="content" rows="10" placeholder="Dán nội dung: USP, giá, quy chuẩn, văn phong, điều cấm…">${esc(d.content)}</textarea></label>
        <label>File (logo, ảnh, PDF… tối đa 20 MB)${d.file_name ? `<small>Đang có: ${esc(d.file_name)} — chọn file mới để thay</small>` : ""}<input name="file" type="file"></label>
        <label class="check"><input name="ghim" type="checkbox" ${d.ghim ? "checked" : ""}> Ghim: phòng nào cũng phải đọc</label>
        <button class="primary" type="submit">Lưu</button><p id="libErr" class="err" role="alert"></p>
      </form>`;
  } else {
    h = `<span class="meta" style="display:flex;gap:6px;flex-wrap:wrap;font-size:12px">${d.ghim ? `<span class="pill u1">Ghim</span>` : ""}<span class="pill">${esc(brandName(d.brand))}</span><span class="pill">${esc(loaiName(d.loai))}</span></span>
      <h2 id="sheetTitle" style="margin-top:8px">${esc(d.title)}</h2>
      ${d.content ? `<div class="block"><h3><span>Nội dung</span><button class="ghost small" data-libcopy>Chép chữ</button></h3><div class="md">${md(d.content)}</div></div>` : ""}
      ${d.file_name ? `<div class="block"><h3>File</h3><div class="lib-file">${isImg(d) ? `<a data-libfile target="_blank" rel="noopener"><img alt="${esc(d.file_name)}"></a>` : `<a data-libfile target="_blank" rel="noopener">${esc(d.file_name)}</a>`}</div><div class="files">${esc(d.file_name)} · ${kb(d.size)}</div></div>` : ""}
      <div class="files">Cập nhật ${d.updated_at ? esc(ago(d.updated_at)) : ""}</div>
      <div class="toolbar"><button class="primary small" data-libedit>Sửa</button><button class="ghost small" data-libdel>Xóa</button></div>`;
  }
  $("#sheetBody").innerHTML = h; $("#sheet").hidden = false; sheetShown = null;
  const a = $("#sheetBody [data-libfile]");
  if (a && d.file_path) api.imageUrl(d.file_path, "thu-vien").then((url) => { if (!url) return; a.href = url; const img = a.querySelector("img"); if (img) img.src = url; });
}

function md(s) {
  const lines = esc(s).split(/\r?\n/); let out = "", list = false;
  const inline = (x) => x.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  for (const l of lines) {
    const hm = /^(#{1,4})\s+(.*)/.exec(l), li = /^\s*[-*•]\s+(.*)/.exec(l);
    if (li) { if (!list) { out += "<ul>"; list = true; } out += `<li>${inline(li[1])}</li>`; continue; }
    if (list) { out += "</ul>"; list = false; }
    if (hm) out += `<h4>${inline(hm[2])}</h4>`; else if (l.trim()) out += `<p>${inline(l)}</p>`;
  }
  return out + (list ? "</ul>" : "");
}

let sheetShown = null; // id việc đang hiện trong khung (để biết lần vẽ lại là cùng việc)
let sheetHtmlKey = ""; // nội dung khung lần vẽ trước (bỏ chữ "x phút trước"), để không vẽ lại khi không có gì đổi
const sheetKey = (h) => String(h).replace(/(<span data-ago="[^"]*">)[^<]*(<\/span>)/g, "$1$2");
function renderSheet() {
  const t = taskById(openId);
  if (!t) { $("#sheet").hidden = true; openId = null; sheetShown = null; return; }
  const flow = t.pipeline.map((r, i) => `<span class="${i < t.step || t.status === "xong" ? "done" : i === t.step && t.status !== "huy" ? "now" : ""}">${esc(roomName(r))}</span>`).join("<i>›</i>");
  const st = { cho: "Đang xếp hàng", "dang-lam": "Phòng đang làm", "cho-sep": KIND_TEXT[kindOf(t)], xong: "Hoàn thành", loi: "Bị lỗi", huy: "Đã hủy" }[t.status];
  let h = `<span class="meta" style="display:flex;gap:6px;flex-wrap:wrap;font-size:12px">${urgPill(t)}<span class="pill">${esc(t.brand)}</span><span class="pill ${t.status === "xong" ? "ok" : ""}">${esc(st)}</span>${t.due_at ? `<span class="pill ${late(t) ? "late" : ""}">Hạn ${esc(dueTxt(t))}</span>` : ""}</span>
    <h2 id="sheetTitle" style="margin-top:8px">#${t.id} ${esc(nm(t))}</h2><div class="flow">${flow}</div>`;
  // Thẻ việc 3 dòng (quy chuẩn 19/12/2026): Mục tiêu, Đầu ra, Hạn. Yêu cầu đầy đủ gập bên dưới.
  const c3 = WF.brief3(t, flowName);
  h += `<div class="block card3"><p><b>Mục tiêu:</b> ${esc(c3.goal)}</p><p><b>Đầu ra:</b> ${esc(c3.output)}</p><p><b>Hạn:</b> ${esc(c3.due)}</p></div>`;
  const canEdit = !["xong", "huy"].includes(t.status);
  if (t.brief || canEdit) h += `<details class="block" id="briefBox"><summary>Chi tiết yêu cầu</summary><h3><span>Yêu cầu</span>${canEdit ? `<button class="ghost small" data-a="editbrief">Sửa yêu cầu</button>` : ""}</h3>
    <div class="md" id="briefView">${md(t.brief || "(chưa ghi)")}</div>
    <div id="briefEdit" hidden><textarea id="briefText" rows="6">${esc(t.brief || "")}</textarea>
    <p class="hint">${t.status === "dang-lam" ? "Phòng đang làm: lưu xong phòng sẽ dừng lượt hiện tại và làm lại theo yêu cầu mới (trong khoảng 30 giây)." : "Phòng sẽ làm theo yêu cầu mới."}</p>
    <button class="primary small" data-a="savebrief">Lưu yêu cầu</button></div></details>`;
  h += lichText(t);
  if (t.status === "loi") h += `<div class="block error"><h3>Lỗi</h3>${esc(t.last_error || "Không rõ")}</div>`;
  if (WF.liveAsk(t)) h += `<div class="block ask"><h3>Phòng ${esc(roomName(t.room))} hỏi anh</h3><div class="md">${md(t.ask)}</div></div>`;
  if (t.boss_note && t.status !== "cho-sep") h += `<div class="block"><h3>Ghi chú của anh cho lượt này</h3><div class="md">${md(t.boss_note)}</div></div>`;

  let reviewActions = "";
  if (t.status === "cho-sep") {
    const k = kindOf(t);
    const nx = t.pipeline[t.step + 1], publish = k === "dang", plan = k === "duyet" && nx === "tach-viec";
    if (publish) h += `<div class="block ask"><h3>Đây là phiếu đăng</h3>Bấm duyệt nghĩa là cho phòng Đăng bài tự đăng / hẹn giờ ĐÚNG như phiếu trên Chrome của anh. Sai chỗ nào thì Yêu cầu sửa.</div>`;
    if (k === "duyet" && plan) h += `<div class="block ask"><h3>Đây là kế hoạch</h3>Bấm duyệt nghĩa là văn phòng tự tạo các việc trong bảng Lịch (mức khẩn thấp) ở trạng thái chờ duyệt để làm. Bài nào cần bỏ / đổi thì Yêu cầu sửa trước.</div>`;
    if (k === "duyet" && nx === "luu-thu-vien") {
      const src = t.pipeline[t.step - 1], loai = { "quet-doi-thu": "Đối thủ", "ke-hoach-thang": "Kế hoạch tháng & lịch quay", "hoc-kien-thuc": "Bài học nghề content" }[src] || "Nghiên cứu khách hàng & thị trường";
      const more = t.pipeline.slice(t.step + 2).filter((r) => r !== "nha-sep" && r !== "luu-thu-vien").map(roomName);
      h += `<div class="block"><h3>Sau khi duyệt</h3>Bản này được lưu vào Thư viện (loại ${esc(loai)}) để các phòng tham khảo.${more.length ? ` Sau đó chuyển tiếp: ${esc(more.join(" › "))}.` : ""}</div>`;
    }
    if (k === "bangiao") {
      // Bàn giao video (19/12/2026): anh tự đăng theo nguyên liệu dưới, đăng xong bấm Hoàn thành → phòng sau làm tiếp.
      const bg = t.outputs._ban_giao || {}, cap = bg.caption || "";
      // Đường dẫn dạng Windows ("\", NFC) để dán vào hộp thoại Mở; bản lưu trước 23/12 có "/" cũng đổi khi hiện.
      const pth = (label, p) => { const w = WF.winPath(p); return w ? `<p><b>${label}:</b> <button class="ghost small" data-copypath="${esc(w)}">Chép</button></p><pre class="ticket-caption">${esc(w)}</pre>` : ""; };
      const dir = WF.winPath(bg.thu_muc) || WF.dirOf(WF.winPath(bg.video));
      const after = t.pipeline.slice(t.step + 1).filter((r) => r !== "nha-sep").map(roomName);
      // Link xem trên Drive theo mã file (worker tra mã sau khi file đồng bộ xong).
      const dv = (t.outputs["edit-video"]?.drive?.files || []).find((f) => DRIVE_ID.test(f.id || "") && (!bg.video || String(bg.video).endsWith(f.name)));
      const dlink = dv ? `<p><b>Trên Drive:</b> <a href="https://drive.google.com/file/d/${encodeURIComponent(dv.id)}/view" target="_blank" rel="noopener">Mở ${esc(dv.name)}</a></p>` : "";
      h += `<div class="block ask"><h3>Bàn giao: anh tự đăng</h3>
        ${pth("Thư mục (dán vào ô địa chỉ của hộp thoại Mở)", dir)}${pth("Video", bg.video)}${dlink}${pth("Ảnh bìa", bg.thumb)}${pth("Phụ đề .srt", bg.srt)}
        <p><b>Giờ đăng đề xuất:</b> ${bg.gio_de_xuat ? esc(WF.stamp(bg.gio_de_xuat)) : "chưa đặt"}</p>
        ${(bg.dang || []).length ? `<p><b>Trang:</b> ${esc(bg.dang.map((d) => `${d.trang} (${d.nen_tang})`).join(" · "))}</p>` : "<p><b>Trang:</b> chưa chọn, theo Danh bạ Page</p>"}
        ${cap ? `<p><b>Caption</b> <button class="ghost small" data-copycap>Chép caption</button></p><pre class="ticket-caption">${esc(cap)}</pre>` : "<p>Chưa có caption.</p>"}
        <p class="hint">Đăng xong anh bấm Hoàn thành${after.length ? `, văn phòng làm tiếp: ${esc(after.join(" › "))}` : ", việc chuyển sang Xong"}. Có link bài thì dán vào ô dưới rồi bấm Gửi link (phiếu Base dùng link này).</p></div>
        <div class="actions"><button class="ok-btn" data-a="approve" ${WF.deferred(t, Date.now()) ? "disabled" : ""}>Đã đăng · Hoàn thành</button>
        <textarea id="note" rows="2" placeholder="Link bài đã đăng (mỗi trang một dòng)"></textarea><button class="ghost" data-a="answer">Gửi link, hoàn thành</button></div>`;
    } else if (k === "tulam") {
      const tl = t.outputs._tu_lam;
      h += `<div class="block ask"><h3>Anh tự làm bước ${esc(roomName(t.room))}</h3>Hạn mức Claude còn ${tl.nguon === "uoc" ? "khoảng " : ""}${esc(tl.con)}%${tl.reset ? `, reset ${esc(WF.stamp(tl.reset))}` : ""}. Em giữ phần còn lại cho việc sản xuất (edit, design, brief). Anh làm xong bấm Hoàn thiện; muốn máy làm sau giờ reset thì bấm Để máy làm.</div>
      <div class="actions"><button class="ok-btn" data-q="finish">Hoàn thiện</button><button class="ghost" data-q="tomachine">Để máy làm</button></div>`;
    } else if (k === "lam") h += `<div class="block ask">${WF.paused(t) ? "Anh đã tạm dừng việc này. Bấm Chạy tiếp để phòng làm tiếp từ bước đang dừng." : "Việc mới chỉ chạy khi anh duyệt. Phòng đang giữ việc chưa xong thì việc này đợi tới lượt, trừ khi anh chọn Chạy ngay."}</div>
      <div class="actions"><button class="ok-btn" data-a="approve" ${WF.deferred(t, Date.now()) ? "disabled" : ""}>${WF.paused(t) ? "Chạy tiếp" : "Duyệt để làm"}</button>
      <button class="ghost" data-q="approverush" ${WF.deferred(t, Date.now()) ? "disabled" : ""}>${WF.paused(t) ? "Chạy tiếp ngay" : "Duyệt, chạy ngay"}</button></div>`;
    else if (k === "duyet" && WF.midway(t)) reviewActions = `<div class="block ask">Phòng Edit video đang dừng ở điểm duyệt giữa chừng, chưa có video. Anh duyệt thì phòng dựng tiếp; câu chốt (VD: 1a, 2b, đổi hook clip 2) gõ vào ô dưới rồi bấm Duyệt, để trống thì theo phương án phòng đề xuất.</div>
      <div class="actions"><button class="ok-btn" data-a="approve" ${WF.deferred(t, Date.now()) ? "disabled" : ""}>Duyệt, dựng tiếp</button>
      <textarea id="note" rows="3" placeholder="Câu chốt cho phòng Edit video (để trống = theo đề xuất)"></textarea><button class="ghost" data-a="revise">Gửi yêu cầu sửa</button></div>`;
    else if (["duyet", "dang"].includes(k)) reviewActions = `<div class="actions"><button class="ok-btn" data-a="approve" ${WF.deferred(t, Date.now()) ? "disabled" : ""}>${publish ? "Duyệt phiếu, cho đăng" : plan ? "Duyệt kế hoạch, tạo việc chờ duyệt" : "Duyệt đầu ra"}</button>
      <textarea id="note" rows="3" placeholder="Cần sửa gì? (VD: hook mạnh hơn, bỏ giá)"></textarea><button class="ghost" data-a="revise">Gửi yêu cầu sửa</button></div>`;
    else h += `<div class="actions"><textarea id="note" rows="3" placeholder="${k === "hoi" ? "Câu trả lời của anh" : "Link source, từ khóa, dữ liệu…"}"></textarea><button class="primary" data-a="answer">${k === "hoi" ? "Trả lời" : "Gửi dữ liệu"}</button></div>`;
  }

  if (t.status === "cho-sep" && kindOf(t) !== "dang") {
    h += WF.deferred(t, Date.now())
      ? `<div class="block"><span>Đã dời nhắc tới ${esc(WF.stamp(t.outputs._defer_until))}.</span> <button class="ghost small" data-a="undodefer">Hiện lại ngay</button></div>`
      : `<button class="ghost small" data-a="defer">Dời nhắc 24 giờ</button>`;
  }
  if (t.status === "cho" && t.room !== "nha-sep") {
    const wait = WF.waitingOn(t, tasks);
    h += `<div class="block"><h3>Hàng chờ</h3>${WF.rush(t) ? "Chạy ngay khi tới lượt (không chờ việc trước của phòng). " : wait.length ? `Phòng ${esc(roomName(t.room))} đang chờ ${wait.map((x) => "#" + x).join(", ")} xong hết các bước mới nhận việc này. ` : ""}${WF.pinned(t) ? "Đang được ưu tiên lên đầu." : ""}
      <div class="actions"><button class="ghost small" data-q="top">${WF.pinned(t) ? "Bỏ ưu tiên" : "Ưu tiên lên đầu"}</button>${WF.rush(t) ? "" : `<button class="ghost small" data-q="rush">Chạy ngay</button>`}<button class="ghost small" data-q="pause">Tạm dừng</button></div></div>`;
  }
  const queued = WF.row(t, Date.now(), META.thoi_gian_chuan_bi_gio);
  const prep = t.outputs?._prep || {};
  if (queued.alert) h += `<div class="block ask"><h3>Nguy cơ lỡ mốc</h3>${esc(queued.alert)}</div>`;
  const canPrep = !["xong", "huy", "dang-lam"].includes(t.status);
  if (canPrep) h += `<details class="block"><summary>Mốc chuẩn bị / nguồn</summary>
    <label>Lịch quay (giờ máy)<input id="prepShoot" type="datetime-local" value="${prep.quay_at ? esc(localInput(new Date(prep.quay_at))) : ""}"></label>
    <label>Hạn có source (giờ máy)<input id="prepSourceAt" type="datetime-local" value="${prep.source_at ? esc(localInput(new Date(prep.source_at))) : ""}"></label>
    <label>Source đang thiếu<input id="prepSource" maxlength="200" value="${esc(prep.source || "")}"></label>
    <label>Người phụ trách<input id="prepOwner" maxlength="120" value="${esc(prep.source_owner || "")}"></label>
    <button class="ghost small" data-a="saveprep">Lưu mốc chuẩn bị</button>
    ${t.pipeline.includes("dang-bai") && !t.outputs?.["dang-bai-lich"] && !(t.pipeline[t.step] === "dang-bai-lich") ? `<label>Đổi giờ đăng (giờ máy)<input id="newPostAt" type="datetime-local" value="${t.lich_dang?.gio ? esc(localInput(new Date(t.lich_dang.gio))) : ""}"></label><button class="ghost small" data-a="savepost">Lưu giờ đăng mới</button>` : ""}
    </details>`;
  const KPI = kpiNow().cfg;
  if (canPrep && KPI?.chi_tieu?.length) {
    const cur = UT.metricsFor(t, KPI), set = t.outputs?._kpi, pick = set === undefined || set === null ? "auto" : [].concat(set)[0] || "none";
    h += `<details class="block"><summary>KPI tháng: ${cur.length ? esc(cur.map((m) => `${m.khu_vuc} ${m.ten}`).join("; ")) : "chưa gắn"}${set === undefined || set === null ? (cur.length ? " (tự đoán)" : "") : " (anh chọn)"}</summary>
      <label>Gắn việc vào chỉ tiêu<select id="kpiPick"><option value="auto"${pick === "auto" ? " selected" : ""}>Tự đoán theo brand, trang đăng, tên việc</option><option value="none"${pick === "none" ? " selected" : ""}>Không gắn KPI</option>${KPI.chi_tieu.map((m) => `<option value="${esc(m.ma)}"${pick === m.ma ? " selected" : ""}>${esc(m.khu_vuc)} · ${esc(m.ten)} · ${m.trong_so}%</option>`).join("")}</select></label>
      <button class="ghost small" data-a="savekpi">Lưu KPI</button></details>`;
  }
  const ticket = t.outputs?.["dang-bai"];
  if (ticket?.phieu?.bai?.length) h += `<div class="block"><h3>Chi tiết phiếu đăng · ${esc(WF.stamp(ticket.at))}</h3>
    ${ticket.phieu.bai.map((b) => `<details open><summary>${esc(b.trang)} · ${esc(WF.stamp(b.gio || b.gio_dang))}</summary>
      <pre class="ticket-caption">${esc(b.caption || "")}</pre>
      <ul>${(b.files || []).map((raw) => {
        const f = typeof raw === "string" ? raw : raw.local || raw.path || raw.link || raw.name || "";
        const stored = (ticket.ticket_files || []).find((x) => x.local === f);
        return stored ? `<li><a data-ticket-storage="${esc(stored.storage)}" target="_blank" rel="noopener">${esc(f.split(/[\\/]/).pop())}</a></li>`
          : /^https:\/\//i.test(f) ? `<li><a href="${esc(f)}" target="_blank" rel="noopener">Mở file nguồn</a></li>` : `<li>File trên PC: ${esc(f)}</li>`;
      }).join("")}</ul></details>`).join("")}</div>`;
  const outs = t.pipeline.filter((r, i, a) => a.indexOf(r) === i && t.outputs?.[r]);
  for (const r of outs.reverse()) {
    const o = t.outputs[r], cur = (o.files || []).filter((f) => !f.cu), nOld = (o.files || []).length - cur.length; // cu: file của lượt dựng trước
    const imgs = cur.filter((f) => /\.(png|jpe?g|webp|gif)$/i.test(f.name));
    const vids = (o.files || []).filter((f) => f.storage && /\.(mp4|mov)$/i.test(f.name));
    // Video chính trên Google Drive (từ 22/12/2026): có mã file thì nhúng trình phát Drive, chưa có thì nút mở Drive.
    const dvs = Array.isArray(o.drive?.files) ? o.drive.files : [];
    const vidOff = !vids.length && !dvs.length && (o.files || []).some((f) => /\.(mp4|mov)$/i.test(f.name));
    h += `<div class="block"><h3><span>Kết quả · ${esc(roomName(r))}</span><button class="ghost small" data-copy="${esc(r)}">Chép chữ</button></h3>
      ${vids.map((f) => `<div class="vid"><button class="ghost small" data-play>▶ Xem video</button><video data-vid="${esc(f.storage)}" controls playsinline preload="none" hidden style="width:100%;max-height:70vh;background:#000;border-radius:8px"></video><div class="files">${esc(f.name)}</div></div>`).join("")}
      ${dvs.map((f) => driveVideo(f)).join("")}
      ${vidOff ? `<div class="files">Video không tải lên app để tiết kiệm lưu lượng: xem bản preview trên Telegram hoặc bản trên PC.</div>` : ""}
      <div class="md clamp" data-md>${md(o.text || "")}</div><button class="ghost small" data-more>Xem hết</button>
      ${imgs.length ? `<div class="imgs">${imgs.map((f) => `<a data-img="${esc(f.storage || "")}" target="_blank" rel="noopener"><img alt="${esc(f.name)}" loading="lazy"></a>`).join("")}</div>` : ""}
      ${cur.length ? `<div class="files">File trên PC: ${cur.map((f) => esc(f.local || f.name)).join(" · ")}${nOld ? ` · (còn ${nOld} file của bản cũ trong thư mục)` : ""}</div>` : ""}
      <div class="files">${o.at ? `<span data-ago="${esc(o.at)}">${esc(ago(o.at))}</span>` : ""}${o.secs ? ` · ${Math.round(o.secs / 60)} phút` : ""}</div></div>`;
  }
  h += reviewActions;
  if (!["xong", "huy"].includes(t.status)) {
    h += `<div class="toolbar"><select data-a="urgency" aria-label="Đổi mức khẩn">${META.muc_khan.map((m) => `<option value="${m.so}" ${m.so === t.urgency ? "selected" : ""}>Mức: ${esc(m.ten)}</option>`).join("")}</select>
      ${t.status === "loi" ? `<button class="primary small" data-a="retry">Giao lại</button>` : ""}${t.status === "dang-lam" && t.room !== "nha-sep" ? `<button class="ghost small" data-q="pause">Tạm dừng</button>` : ""}${WF.kind(t) === "tulam" ? "" : `<button class="ghost small" data-q="finish">Hoàn thiện</button>`}<button class="ghost small" data-a="cancel">Hủy việc</button></div>`;
  }
  // Nội dung khung chi tiết không đổi (chỉ khác dòng "x phút trước") thì KHÔNG vẽ lại (22/12/2026): mỗi lần realtime báo
  // một việc bất kỳ đổi (worker sửa việc liên tục) app gọi render(), vẽ lại bằng innerHTML làm khung trình phát Drive bị
  // gỡ ra gắn lại → tải lại từ đầu, video Drive không xem được; video preview cũng bị dừng.
  const key = sheetKey(h);
  if (sheetShown === t.id && key === sheetHtmlKey && !$("#sheet").hidden) {
    $("#sheetBody").querySelectorAll("[data-ago]").forEach((el) => { el.textContent = ago(el.dataset.ago); });
    return;
  }
  sheetHtmlKey = key;
  // Giữ nguyên trình phát video đang mở khi bảng vẽ lại (dữ liệu đổi) để không bị phát lại từ đầu.
  const oldVids = new Map([...$("#sheetBody").querySelectorAll("video[data-vid]")].filter((v) => v.src).map((v) => [v.dataset.vid, v]));
  const oldFrames = new Map([...$("#sheetBody").querySelectorAll("iframe[data-drive-fr]")].map((f) => [f.dataset.driveFr, f]));
  // Vẽ lại cùng một việc: giữ chữ đang gõ (kể cả ô ngày giờ), ô đang mở, con trỏ và vị trí cuộn.
  const same = sheetShown === t.id, card = $("#sheet .sheet-card"), body = $("#sheetBody");
  const kept = same ? [...body.querySelectorAll("textarea[id], input[id], select[id]")].filter((x) => x.type !== "file" && (x.type === "checkbox" ? x.checked !== x.defaultChecked : x.value !== x.defaultValue)).map((x) => [x.id, x.type === "checkbox" ? x.checked : x.value]) : [];
  const act0 = same && body.contains(document.activeElement) && document.activeElement.id ? document.activeElement : null;
  const focus = act0 ? { id: act0.id, a: act0.selectionStart, b: act0.selectionEnd } : null;
  const briefOpen = same && $("#briefEdit") && !$("#briefEdit").hidden, scroll = same && card ? card.scrollTop : 0;
  body.innerHTML = h; sheetShown = t.id;
  let briefDraft = false;
  for (const f of DRAFT_FIELDS) { const v = draftOf(t.id, f), el = $("#" + f); if (el && v != null && el.value === el.defaultValue && v !== el.defaultValue) { el.value = v; if (f === "briefText") briefDraft = true; } }
  for (const [id, v] of kept) { const el = document.getElementById(id); if (el && body.contains(el)) { if (el.type === "checkbox") el.checked = v; else el.value = v; } }
  if ((briefOpen || briefDraft) && $("#briefEdit")) { $("#briefBox") && ($("#briefBox").open = true); $("#briefEdit").hidden = false; $("#briefView") && ($("#briefView").hidden = true); const eb = body.querySelector('[data-a="editbrief"]'); if (eb) eb.hidden = true; }
  if (card && same) card.scrollTop = scroll;
  if (focus) { const el = document.getElementById(focus.id); if (el && body.contains(el)) { el.focus({ preventScroll: true }); try { el.setSelectionRange(focus.a, focus.b); } catch { /* ô không có con trỏ */ } } }
  $("#sheetBody").querySelectorAll("[data-drive]").forEach((b) => { const old = oldFrames.get(b.dataset.drive); if (old) b.replaceWith(old); });
  $("#sheetBody").querySelectorAll("video[data-vid]").forEach((v) => { const old = oldVids.get(v.dataset.vid); if (old) { v.replaceWith(old); const b = old.parentElement?.querySelector("[data-play]"); if (b) b.hidden = true; } });
  $("#sheet").hidden = false;
  $("#sheetBody").querySelectorAll("[data-ticket-storage]").forEach(async (el) => {
    const url = await api.imageUrl(el.dataset.ticketStorage); if (url) el.href = url; else el.textContent += " (chưa mở được, xem bản PC)";
  });
  $("#sheetBody").querySelectorAll("[data-drive]").forEach((b) => b.addEventListener("click", () => {
    if (!DRIVE_ID.test(b.dataset.drive || "")) return;
    const fr = Object.assign(document.createElement("iframe"), { src: `https://drive.google.com/file/d/${encodeURIComponent(b.dataset.drive)}/preview`, allow: "autoplay; fullscreen", allowFullscreen: true });
    fr.style.cssText = "width:100%;aspect-ratio:9/16;max-height:75vh;border:0;border-radius:8px;background:#000";
    fr.dataset.driveFr = b.dataset.drive;
    b.replaceWith(fr);
  }));
  // Video chỉ tải khi anh bấm xem: mở chi tiết việc không còn kéo video từ Supabase (lưu lượng gói Free).
  // Tải một lần rồi giữ trong máy (cachedVideo): xem lại, tua, mở lại app không tải lại từ Supabase.
  $("#sheetBody").querySelectorAll("[data-play]").forEach((b) => b.addEventListener("click", async () => {
    const v = b.parentElement.querySelector("video[data-vid]"); if (!v) return;
    b.disabled = true; b.textContent = "Đang tải video…";
    const kept = await cachedVideo(v.dataset.vid);
    const url = kept === null ? await api.imageUrl(v.dataset.vid) : kept;
    if (!url) { b.replaceWith(Object.assign(document.createElement("div"), { className: "files", textContent: "Bản preview đã xóa sau khi duyệt hoặc chưa tải lên — xem trên Telegram hoặc bản trên PC." })); return; }
    b.hidden = true; v.hidden = false; v.src = url; v.play().catch(() => {});
  }));
  $("#sheetBody").querySelectorAll("[data-img]").forEach(async (a) => {
    const url = a.dataset.img && await api.imageUrl(a.dataset.img);
    if (url) { a.href = url; a.querySelector("img").src = url; }
    else if (a.dataset.img) a.replaceWith(Object.assign(document.createElement("div"), { className: "files", textContent: "Ảnh trên app đã dọn (việc xong quá 14 ngày): xem bản trên PC / Drive." }));
  });
  $("#sheetBody").querySelectorAll("[data-md]").forEach((el) => { if (el.scrollHeight <= 270) { el.classList.remove("clamp"); el.nextElementSibling.hidden = true; } });
}

function render() {
  renderSep(); renderPhong(); renderXong(); renderThuVien(); renderDinhKy();
  document.querySelectorAll(".view").forEach((v) => { v.hidden = v.dataset.view !== tab; });
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
  if (openId) renderSheet();
}

// Trình phát Google Drive cho video chính. Chỉ tải khi anh bấm (iframe tạo lúc bấm), xem được khi trình duyệt / điện thoại
// đang đăng nhập tài khoản Google có quyền xem thư mục video. Lưu lượng đi từ Google, không tính vào Supabase.
const DRIVE_ID = /^[A-Za-z0-9_-]{20,80}$/;
function driveVideo(f) {
  const id = DRIVE_ID.test(f.id || "") ? f.id : "";
  const open = id ? `https://drive.google.com/file/d/${encodeURIComponent(id)}/view` : `https://drive.google.com/drive/search?q=${encodeURIComponent(`"${f.name}"`)}`;
  return `<div class="vid">${id ? `<button class="ghost small" data-drive="${esc(id)}">▶ Xem video</button>` : ""}<a class="ghost small" href="${esc(open)}" target="_blank" rel="noopener">${id ? "Mở trên Drive" : "Mở trên Drive (đang đồng bộ, tìm theo tên)"}</a><div class="files">${esc(f.name)}</div></div>`;
}

// Video preview giữ trong máy (Cache Storage "vp-video", tối đa VID_KEEP video gần nhất). 21/12/2026 một preview ~15 MB
// bị tải 5–9 lần (mỗi lần xem / tua là một lượt tải từ Supabase) ≈ 200 MB/ngày. Trả "" khi không có file trên app,
// null khi máy không giữ được (trình duyệt cũ, đầy bộ nhớ…) để xem thẳng như trước.
const VID_CACHE = "vp-video", VID_KEEP = 8;
async function cachedVideo(path) {
  if (!path || typeof caches === "undefined") return null;
  let blob = null;
  try {
    const c = await caches.open(VID_CACHE), key = new Request(new URL("__vid/" + encodeURIComponent(path), location.href).href);
    const hit = await c.match(key);
    if (hit) return URL.createObjectURL(await hit.blob());
    const url = await api.imageUrl(path); if (!url) return "";
    const res = await fetch(url); if (!res.ok) return res.status === 400 || res.status === 404 ? "" : null;
    blob = await res.blob();
    try {
      await c.put(key, new Response(blob, { headers: { "Content-Type": res.headers.get("Content-Type") || "video/mp4" } }));
      const ks = await c.keys(); for (const k of ks.slice(0, Math.max(0, ks.length - VID_KEEP))) await c.delete(k);
    } catch { /* đầy bộ nhớ: vẫn xem được bản vừa tải */ }
    return URL.createObjectURL(blob);
  } catch { return blob ? URL.createObjectURL(blob) : null; }
}

// Giảm lưu lượng Supabase: thường chỉ tải các việc vừa đổi (theo updated_at), 10 phút tải đủ một lần
// để bỏ việc đã xóa / ra ngoài 30 ngày. Thư viện + việc định kỳ chỉ tải lúc mở, sau khi anh sửa, hoặc 30 phút một lần.
const FULL_EVERY = 10 * 60000, LIB_EVERY = 30 * 60000;
let lastSync = null, lastFull = 0, lastLib = 0, reloading = null, reloadAgain = false;
function syncMark(rows) { for (const r of rows) if (r.updated_at && (!lastSync || r.updated_at > lastSync)) lastSync = r.updated_at; }
function mergeTasks(rows) {
  const m = new Map(tasks.map((t) => [t.id, t]));
  for (const r of rows) m.set(r.id, r);
  tasks = [...m.values()].sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
}
async function lightReload() {
  const stamps = await api.stamps(), have = new Map(tasks.map((t) => [t.id, t]));
  const changed = stamps.filter((s) => have.get(s.id)?.updated_at !== s.updated_at).map((s) => s.id);
  const fresh = new Map((changed.length ? await api.byIds(changed) : []).map((t) => [t.id, t]));
  // Giữ đúng tập việc máy chủ trả (việc đã xóa / ra ngoài 30 ngày tự rơi khỏi danh sách), đúng thứ tự giờ sửa.
  return stamps.map((s) => fresh.get(s.id) || have.get(s.id)).filter(Boolean);
}
async function reload({ full = false, lib = false } = {}) {
  if (reloading) { reloadAgain = { full: full || !!reloadAgain?.full, lib: lib || !!reloadAgain?.lib }; return reloading; }
  reloading = (async () => {
    try {
      const now = Date.now(), whole = full || !lastSync || now - lastFull > FULL_EVERY, withLib = lib || !lastLib || (whole && now - lastLib > LIB_EVERY);
      // Đã có danh sách trong máy: lần tải đủ chỉ so mã + giờ sửa, không kéo lại nội dung các việc không đổi.
      const light = whole && !full && tasks.length && api.stamps;
      const [rows, d, k] = await Promise.all([light ? lightReload() : api.list(whole ? undefined : lastSync), withLib ? api.libList().catch(() => docs) : docs, withLib ? api.dkList().catch(() => dinhKy) : dinhKy]);
      if (light) { tasks = rows; lastFull = now; }
      else if (whole) { tasks = rows; lastSync = null; lastFull = now; } else mergeTasks(rows);
      syncMark(rows);
      if (withLib) { docs = d; dinhKy = k; lastLib = now; }
      if (openId && !tasks.some((t) => t.id === openId)) linkedTask = await api.get(openId);
      render();
    }
    catch (e) { toast("Không tải được việc: " + (e.message || e)); }
  })();
  try { await reloading; } finally { reloading = null; }
  if (reloadAgain) { const o = reloadAgain; reloadAgain = false; await reload(o); }
}
// Realtime báo việc đổi: gom các báo trong 1 giây rồi tải phần đổi một lần.
let rtTimer = null;
function onTaskChange() { clearTimeout(rtTimer); rtTimer = setTimeout(() => { void reload(); }, 1000); }

async function openTask(id) {
  if (!(Number.isSafeInteger(id) && id > 0)) return;
  if (!tasks.some((t) => t.id === id)) {
    try { linkedTask = await api.get(id); }
    catch { return toast("Không mở được việc. Kiểm tra quyền hoặc kết nối."); }
    if (!linkedTask) return toast("Không tìm thấy việc hoặc không có quyền xem.");
  }
  libOpen = null; openId = id; renderSheet();
}

// ---------- Sự kiện ----------
function wire() {
  $("#view-sep").addEventListener("change", (e) => {
    const x = e.target.closest("[data-pick-work]"); if (!x) return;
    const t = tasks.find((t) => t.id === +x.dataset.pickWork);
    if (!t) return;
    if (x.checked) selectedWork.set(t.id, WF.gate(t)); else selectedWork.delete(t.id);
    const btn = $("#view-sep [data-work-batch]"); btn.disabled = !selectedWork.size; btn.textContent = `Duyệt để làm (${selectedWork.size})`;
  });
  // Ô tìm: lọc ngay khi gõ; vẽ lại rồi trả con trỏ về đúng chỗ.
  $("#view-sep").addEventListener("input", (e) => {
    if (e.target.id !== "workSearch") return;
    const pos = e.target.selectionStart; workQuery = e.target.value; renderSep();
    const box = $("#workSearch"); box.focus(); try { box.setSelectionRange(pos, pos); } catch { /* type=search */ }
  });
  $("#view-sep").addEventListener("click", async (e) => {
    if (e.target.closest("[data-work-clear]")) { workQuery = ""; renderSep(); $("#workSearch").focus(); return; }
    const filter = e.target.closest("[data-work-filter]");
    if (filter) { workFilter = filter.dataset.workFilter; renderSep(); return; }
    const rowBtn = e.target.closest("[data-work-action]");
    if (rowBtn) {
      const t = taskById(+rowBtn.dataset.id);
      const what = rowBtn.dataset.workAction;
      if (!t || WF.gate(t) !== rowBtn.dataset.gate) { toast("Việc vừa thay đổi. Đang tải lại."); return reload(); }
      const r = WF.row(t, Date.now(), META.thoi_gian_chuan_bi_gio);
      if (!WF.rowActions(t, r).some((a) => a.action === what)) { toast("Việc không còn ở bước này."); return reload(); }
      if (what === "open" || what === "note") { await openTask(t.id); if (what === "note") $("#note")?.focus(); return; }
      rowBtn.disabled = true;
      try {
        if (what === "approve") {
          await boss.approve(t);
          selectedWork.delete(t.id);
          api.event?.(t.id, "sep-duyet", t.room, r.kind === "lam" ? "Duyệt để làm" : r.kind === "bangiao" ? "Sếp đã đăng, bấm Hoàn thành" : "Duyệt đầu ra").catch?.(() => {});
          toast(r.kind === "lam" ? "Đã duyệt để làm." : r.kind === "bangiao" ? "Đã ghi nhận anh đăng xong." : "Đã duyệt đầu ra.");
        } else if (QUEUE_MSG[what]) {
          if (what === "cancel" && !confirm(`Hủy việc #${t.id}?`)) return;
          if (what === "finish" && !confirm(finishAsk(t))) return;
          await boss.queue(t, what);
          selectedWork.delete(t.id);
          toast(QUEUE_MSG[what]);
        } else {
          const delay = what === "defer";
          await api.update(t.id, { outputs: { ...t.outputs, _defer_until: delay ? new Date(Date.now() + 864e5).toISOString() : null } }, cas(t));
          toast(delay ? "Đã dời nhắc 24 giờ, không đổi lịch." : "Đã hiện lại.");
        }
      } catch (err) { toast(err.message || "Không cập nhật được việc."); }
      finally { await reload(); rowBtn.disabled = false; }
      return;
    }
    const btn = e.target.closest("[data-work-batch]"); if (!btn) return;
    const ids = [...selectedWork];
    btn.disabled = true;
    let ok = 0;
    for (const [id, token] of ids) {
      const t = taskById(id);
      if (!t || !WF.initial(t) || WF.gate(t) !== token) continue;
      try { await boss.approve(t); ok++; selectedWork.delete(id); api.event?.(t.id, "sep-duyet", t.room, "Duyệt để làm").catch?.(() => {}); } catch { /* hàng đã đổi */ }
    }
    toast(`Đã duyệt để làm ${ok}/${ids.length} việc.`); await reload(); btn.disabled = false;
  });
  $("#o3dToggle").addEventListener("click", () => { view3d = !view3d; try { localStorage.setItem("vp-3d", view3d ? "1" : "0"); } catch {} render(); });
  $("#o3dReset").addEventListener("click", () => o3d && o3d.resetView());
  $("#tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]"); if (!b) return;
    tab = b.dataset.tab; try { localStorage.setItem("vp-tab", tab); } catch {}
    render(); window.scrollTo({ top: 0 });
  });
  document.addEventListener("click", (e) => {
    const o = e.target.closest("[data-open]");
    if (o) { void openTask(+o.dataset.open); return; }
    const lb = e.target.closest("[data-lib]");
    if (lb) { openId = null; libOpen = lb.dataset.lib === "new" ? "new" : +lb.dataset.lib; renderLibSheet(); return; }
    const go = e.target.closest("[data-go]");
    if (go) { tab = go.dataset.go; try { localStorage.setItem("vp-tab", tab); } catch {} render(); window.scrollTo({ top: 0 }); return; }
    const tz = e.target.closest("[data-tao]");
    if (tz) {
      const [flow, brand] = tz.dataset.tao.split(":"), row = ThuKy.newTask(flow, brand, Date.now(), META.quy_trinh);
      if (row) { tz.disabled = true; api.create(WF.hold(row)).then(() => { toast(`Đã tạo: ${row.title} · chờ duyệt để làm`); return reload(); }).catch((er) => { tz.disabled = false; toast(er.message || "Có lỗi"); }); }
      return;
    }
    const ch = e.target.closest("[data-loai]");
    if (ch) { libType = ch.dataset.loai; renderThuVien(); return; }
    if (e.target.closest("[data-close]")) { $("#sheet").hidden = true; openId = null; libOpen = null; }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && (openId || libOpen)) { $("#sheet").hidden = true; openId = null; libOpen = null; } });
  $("#sheetBody").addEventListener("click", async (e) => {
    if (libOpen === null || typeof libOpen !== "number") return;
    const d = docs.find((x) => x.id === libOpen); if (!d) return;
    if (e.target.closest("[data-libedit]")) { libOpen = { edit: d.id }; renderLibSheet(); return; }
    if (e.target.closest("[data-libcopy]")) { try { await navigator.clipboard.writeText(d.content); toast("Đã chép"); } catch { toast("Không chép được"); } return; }
    if (e.target.closest("[data-libdel]") && confirm(`Xóa tư liệu "${d.title}"? File đi kèm cũng bị xóa, không lấy lại được.`)) {
      try { await api.libDelete(d); toast("Đã xóa"); libOpen = null; $("#sheet").hidden = true; await reload({ lib: true }); } catch (err) { toast(err.message || "Không xóa được"); }
    }
  });
  $("#sheetBody").addEventListener("input", (e) => {
    if (e.target.closest("#libForm")) $("#libErr").textContent = "";
    if (openId && DRAFT_FIELDS.has(e.target.id)) saveDraft(openId, e.target.id, e.target.value);
  });
  $("#sheetBody").addEventListener("submit", async (e) => {
    if (e.target.id !== "libForm") return; e.preventDefault();
    const f = new FormData(e.target), title = String(f.get("title") || "").trim(), file = f.get("file");
    const content = String(f.get("content") || "").trim(), hasFile = file && file.size;
    const cur = typeof libOpen === "object" ? docs.find((x) => x.id === libOpen.edit) : null;
    if (!title) { $("#libErr").textContent = "Nhập tên tư liệu trước đã."; return; }
    if (!content && !hasFile && !cur?.file_path) { $("#libErr").textContent = "Cần có nội dung chữ hoặc một file."; return; }
    if (hasFile && file.size > 20971520) { $("#libErr").textContent = "File lớn hơn 20 MB. Để file trên Drive rồi dán link vào phần nội dung."; return; }
    const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true; btn.textContent = hasFile ? "Đang tải file lên…" : "Đang lưu…";
    try {
      const row = { brand: f.get("brand"), loai: f.get("loai"), title, content, ghim: !!f.get("ghim") };
      if (cur) row.id = cur.id;
      const saved = await api.libSave(row, hasFile ? file : null);
      toast("Đã lưu vào Thư viện"); await reload({ lib: true }); libOpen = saved.id || null; if (libOpen) renderLibSheet(); else $("#sheet").hidden = true;
    } catch (err) { $("#libErr").textContent = err.message || "Không lưu được"; btn.disabled = false; btn.textContent = "Lưu"; }
  });
  $("#sheetBody").addEventListener("click", async (e) => {
    const t = taskById(openId); if (!t) return;
    const more = e.target.closest("[data-more]");
    if (more) { more.previousElementSibling.classList.remove("clamp"); more.hidden = true; return; }
    const cpth = e.target.closest("[data-copypath]");
    if (cpth) { try { await navigator.clipboard.writeText(cpth.dataset.copypath); toast("Đã chép đường dẫn"); } catch { toast("Không chép được"); } return; }
    if (e.target.closest("[data-copycap]")) { try { await navigator.clipboard.writeText(t.outputs._ban_giao.caption || ""); toast("Đã chép caption"); } catch { toast("Không chép được"); } return; }
    const cp = e.target.closest("[data-copy]");
    if (cp) { try { await navigator.clipboard.writeText(t.outputs[cp.dataset.copy].text); toast("Đã chép"); } catch { toast("Không chép được"); } return; }
    const qb = e.target.closest("button[data-q]");
    if (qb && qb.dataset.q === "finish" && !confirm(finishAsk(t))) return;
    if (qb) { qb.disabled = true; try { return await act(boss.queue, t, QUEUE_MSG[qb.dataset.q], qb.dataset.q); } finally { qb.disabled = false; } }
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const note = ($("#note")?.value || "").trim();
    if (b.dataset.a === "approve") {
      const mid = WF.midway(t);
      b.disabled = true;
      try {
        const ok = await act(boss.approve, t, kindOf(t) === "bangiao" ? "Đã ghi nhận anh đăng xong" : mid ? "Đã duyệt, phòng Edit video dựng tiếp" : "Đã duyệt", note);
        if (ok && mid && note) { clearDraft(t.id, "note"); if ($("#note")) $("#note").value = ""; }
        return;
      } finally { b.disabled = false; }
    }
    if (["defer", "undodefer"].includes(b.dataset.a)) {
      const delay = b.dataset.a === "defer";
      return act((x) => api.update(x.id, { outputs: { ...x.outputs, _defer_until: delay ? new Date(Date.now() + 864e5).toISOString() : null } }, cas(x)), t,
        delay ? "Đã dời nhắc 24 giờ, không đổi lịch." : "Đã đưa việc trở lại danh sách cần xem.");
    }
    if (b.dataset.a === "saveprep") {
      const asISO = (id) => $(id).value ? new Date($(id).value).toISOString() : null;
      const prep = { ...t.outputs?._prep, quay_at: asISO("#prepShoot"), source_at: asISO("#prepSourceAt"),
        source: $("#prepSource").value.trim(), source_owner: $("#prepOwner").value.trim() };
      return act((x) => api.update(x.id, { outputs: { ...x.outputs, _prep: prep } }, cas(x)), t, "Đã lưu mốc chuẩn bị");
    }
    if (b.dataset.a === "savekpi") {
      const v = $("#kpiPick").value, kpi = v === "auto" ? null : v === "none" ? [] : [v];
      return act((x) => api.update(x.id, { outputs: { ...x.outputs, _kpi: kpi } }, cas(x)), t, "Đã lưu KPI cho việc");
    }
    if (b.dataset.a === "savepost") {
      const when = $("#newPostAt").value ? new Date($("#newPostAt").value).getTime() : NaN;
      if (!Number.isFinite(when) || when < Date.now() + 20 * 60000 || when > Date.now() + 29 * 864e5) return toast("Giờ đăng cần nằm trong khoảng 20 phút đến 29 ngày tới.");
      const ticketStep = t.pipeline.indexOf("dang-bai"), lich_dang = { ...t.lich_dang, gio: new Date(when).toISOString() };
      const needsTicket = ticketStep >= 0 && t.step > ticketStep && t.outputs?.["dang-bai"];
      return act((x) => api.update(x.id, { lich_dang, ...(needsTicket ? { step: ticketStep, status: "cho", ask: null, boss_note: null } : {}) }, cas(x)), t, needsTicket ? "Đã đổi giờ; phiếu mới phải duyệt lại" : "Đã đổi giờ đăng");
    }
    if (b.dataset.a === "revise") { if (!note) return toast("Ghi cần sửa gì trước đã"); if (await act(boss.revise, t, "Đã gửi yêu cầu sửa", note)) { clearDraft(t.id, "note"); if ($("#note")) $("#note").value = ""; } return; }
    if (b.dataset.a === "answer") { if (!note) return toast("Nhập câu trả lời trước đã"); if (await act(boss.answer, t, "Đã gửi", note)) { clearDraft(t.id, "note"); if ($("#note")) $("#note").value = ""; } return; }
    if (b.dataset.a === "retry") return act(boss.retry, t, "Đã giao lại");
    if (b.dataset.a === "editbrief") { $("#briefBox") && ($("#briefBox").open = true); $("#briefEdit").hidden = false; $("#briefView").hidden = true; b.hidden = true; $("#briefText").focus(); return; }
    if (b.dataset.a === "savebrief") {
      const text = $("#briefText").value.trim(); if (!text) return toast("Yêu cầu không được để trống");
      if (await act((x) => api.update(x.id, { brief: text }), t, "Đã sửa yêu cầu")) { clearDraft(t.id, "briefText"); sheetShown = null; renderSheet(); }
      return;
    }
    if (b.dataset.a === "cancel") { if (confirm(`Hủy việc #${t.id}?`)) return act(boss.cancel, t, "Đã hủy việc"); }
  });
  $("#sheetBody").addEventListener("change", (e) => {
    const s = e.target.closest("select[data-a=urgency]"); const t = taskById(openId);
    if (s && t) act(boss.urgency, t, "Đã đổi mức khẩn", +s.value);
  });

  $("#dinhKy").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-dk]"); if (!b) return;
    const d = dinhKy.find((x) => x.id === +b.dataset.id); if (!d) return;
    try {
      if (b.dataset.dk === "toggle") {
        const on = !d.bat;
        await api.dkSave({ id: d.id, bat: on, lan_toi: on ? new Date(LL.nextRun(d.lap, Date.now())).toISOString() : d.lan_toi });
        toast(on ? "Đã bật lại" : "Đã tạm dừng");
      } else if (b.dataset.dk === "now") {
        await api.dkSave({ id: d.id, lan_toi: new Date().toISOString() }); toast("Worker sẽ giao trong khoảng 1 phút");
      } else if (b.dataset.dk === "del") {
        if (!confirm(`Xóa việc định kỳ "${d.title}"? Các việc đã giao trước đó vẫn giữ nguyên.`)) return;
        await api.dkDelete(d.id); toast("Đã xóa");
      }
      await reload({ lib: true });
    } catch (err) { toast(err.message || "Có lỗi"); }
  });

  $("#brandFilter").addEventListener("change", (e) => { brandFilter = e.target.value; try { localStorage.setItem("vp-brand", brandFilter); } catch {} render(); });

  const flowSel = $("#fFlow");
  const hint = () => {
    const f = META.quy_trinh.find((x) => x.ma === flowSel.value); if (!f) { $("#flowHint").textContent = ""; return; }
    const need = f.buoc[0] === "phieu-base" ? " — Dán link ticket Base vào Yêu cầu chi tiết."
      : f.buoc[0] === "phieu-base-xong" ? " — Dán link bài đã đăng vào Yêu cầu chi tiết (một hoặc nhiều Page)."
      : f.buoc[0] === "kich-ban" ? " — Ghi chủ đề, cơ sở, ngày quay (mặc định T3 / T5). Duyệt kịch bản → quay → anh gửi link footage → phòng Edit dựng."
      : f.ma === "source-video" || f.ma === "source-anh" ? " — Không có kịch bản. Ghi bé / hội viên / buổi nào, và Hạn có source. Đến hạn văn phòng nhắc anh gửi link Drive, gửi xong phòng làm luôn (không cần Duyệt để làm)."
      : f.buoc.includes("edit-video") ? " — Dán link Drive / thư mục footage vào Yêu cầu chi tiết."
      : f.buoc[0] === "dang-bai" ? " — Ghi nội dung / file cần đăng, trang và giờ nếu có."
      : f.buoc[0] === "lap-ke-hoach" ? " — Để trống: kế hoạch tuần sau (lấy từ kế hoạch tháng, 2 buổi quay T3 / T5, chừa chỗ bài xu hướng). Anh duyệt thì văn phòng tự tạo từng việc."
      : f.ma === "hop-tuan" ? " — Dùng trước buổi họp thứ 6: báo cáo tuần rồi kế hoạch tuần sau. Anh duyệt kế hoạch thì văn phòng tự tạo từng việc."
      : f.buoc[0] === "xu-huong" ? " — Quét Threads / nhóm Facebook trong Thư viện (loại Nguồn quét), chọn 2 topic nóng, lên 2–3 bài mỗi topic cho tuần sau. Chỉ đọc, không tương tác."
      : f.buoc[0] === "nghien-cuu-thang" ? " — Ngày 25: đọc hội thoại khách trên Page, kênh đối thủ / KOL / KOC → anh duyệt → kế hoạch tháng sau ghi vào Google Sheet (PLAN / năm / tháng) → anh duyệt → lưu Thư viện."
      : f.buoc[0] === "hoc-kien-thuc" ? " — Đọc các kênh học content (Thư viện, loại Nguồn quét), rút bài học, đề xuất sửa skill. Anh duyệt → lưu Thư viện → tự sửa skill trên máy và đẩy lên GitHub; skill plugin claude.ai thì gửi anh đoạn cần dán."
      : f.buoc[0] === "brief-thang" ? " — Gom brief quay cả tháng của brand thành 1 Google Doc (mẫu BRIEF <BRAND> MM.YY; Step Up theo mẫu riêng) và đưa vào thư mục Brief trên Drive. Ghi tháng nếu không phải tháng tới."
      : f.buoc[0] === "viet-web" ? " — Ghi từ khóa chính, chủ đề, dịch vụ / cơ sở cần dẫn về. Bài theo quy chuẩn web HFP (ảnh 4:3, video HT Fitness…)."
      : f.buoc[0] === "quet-doi-thu" ? " — Ghi tên / link đối thủ; để trống thì dùng danh sách loại Đối thủ trong Thư viện. Chỉ đọc, không tương tác."
      : f.buoc[0] === "danh-gia" ? " — Tony đọc số liệu bài 14 ngày qua (Business Suite, sheet ads), báo WIN / FLOP và đề xuất dừng / test tiếp / đẩy thêm. Ghi \"tất cả\" để xem mọi brand. Tony tự chạy 1 lần / tuần vào Thứ 7 cho các bài đủ 48 giờ chưa đánh giá."
      : f.buoc[0] === "bao-cao" ? " — Để trống: báo cáo 7 ngày qua của brand này, gửi qua Telegram. Ghi \"tất cả\" để gộp mọi brand." : "";
    $("#flowHint").textContent = f.buoc.map(roomName).join(" › ") + need;
    $("#fLich").hidden = !f.buoc.some((r) => r === "dang-bai" || r === "tach-video");
    $("#fPrep").hidden = !f.buoc.includes("edit-video") || !!$("#fLapKieu").value;
    if (!$("#fLich").hidden) renderTrang();
    lapHint();
  };
  // Lặp lại: hiện ô theo kiểu lặp; việc định kỳ không có hạn và giờ đăng cố định (phòng tự đề xuất giờ mỗi lần).
  $("#fLapThu").innerHTML = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((x, i) => `<label class="check"><input type="checkbox" name="lap_thu" value="${i + 1}" ${i === 0 ? "checked" : ""}> ${x}</label>`).join("");
  const lapHint = () => {
    const k = $("#fLapKieu").value;
    $("#fLapGioL").hidden = !k; $("#fLapThu").hidden = k !== "tuan"; $("#fLapNgayL").hidden = k !== "thang";
    $("#fDueL").hidden = !!k; $("#fPrep").hidden = !!k || !META.quy_trinh.find((x) => x.ma === $("#fFlow").value)?.buoc.includes("edit-video"); $("#fLichGio").closest("label").hidden = !!k;
    $("#fSubmit").textContent = k ? "Đặt việc định kỳ" : "Giao việc";
    const lap = readLap(); const nx = lap && LL.nextRun(lap, Date.now());
    $("#fLapHint").hidden = !k;
    $("#fLapHint").textContent = !k ? "" : nx ? `${LL.describe(lap)}. Lần đầu: ${whenTxt(new Date(nx).toISOString())}. Mỗi lần văn phòng tự tạo một việc mới (cần worker đang chạy).` : "Chọn ít nhất một thứ / ngày và giờ.";
  };
  $("#fLap").addEventListener("change", lapHint); $("#fLap").addEventListener("input", lapHint);
  $("#fBrand").addEventListener("change", () => { if (!$("#fLich").hidden) renderTrang(); });
  flowSel.addEventListener("change", hint); hint();
  $("#newTask").addEventListener("input", () => { $("#newErr").textContent = ""; });
  $("#newTask").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target), title = String(f.get("title") || "").trim();
    if (!title) { $("#newErr").textContent = "Nhập tên việc trước đã."; return; }
    const flow = META.quy_trinh.find((x) => x.ma === f.get("flow"));
    if (f.get("lap")) {
      const lap = readLap();
      if (!lap || !LL.nextRun(lap, Date.now())) { $("#newErr").textContent = "Lịch lặp chưa đủ: chọn giờ và ít nhất một thứ / ngày."; return; }
      const trang = flow.buoc.some((r) => r === "dang-bai" || r === "tach-video") ? f.getAll("trang").map(String) : [];
      const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
      try {
        await api.dkSave({ title, brand: f.get("brand"), urgency: +f.get("urgency") || 3, pipeline: flow.buoc, brief: String(f.get("brief") || "").trim(),
          lich_dang: trang.length ? { trang } : null, lap, bat: true, lan_toi: new Date(LL.nextRun(lap, Date.now())).toISOString() });
        e.target.reset(); setUrgDefault(); hint(); toast(`Đã đặt việc định kỳ: ${LL.describe(lap)}`);
        await reload({ lib: true }); $("#dinhKy").scrollIntoView({ behavior: "smooth" });
      } catch (err) { $("#newErr").textContent = err.message || "Không lưu được"; }
      finally { btn.disabled = false; }
      return;
    }
    const due = f.get("due") ? new Date(f.get("due")).toISOString() : null;
    let lich_dang = null;
    if (flow.buoc.some((r) => r === "dang-bai" || r === "tach-video")) {
      const trang = f.getAll("trang").map(String), gioV = f.get("lich_gio");
      if (gioV) {
        const g = new Date(gioV).getTime();
        if (g < Date.now() + 20 * 6e4) { $("#newErr").textContent = "Giờ đăng phải sau bây giờ ít nhất 20 phút."; return; }
        if (g > Date.now() + 29 * 864e5) { $("#newErr").textContent = "Facebook chỉ cho hẹn trước tối đa 29 ngày. Chọn ngày gần hơn."; return; }
      }
      if (trang.length || gioV) lich_dang = { trang, gio: gioV ? new Date(gioV).toISOString() : null };
    }
    const btn = e.target.querySelector("button[type=submit]"); btn.disabled = true;
    try {
      const prep = flow.buoc.includes("edit-video") ? {
        quay_at: f.get("quay_at") ? new Date(f.get("quay_at")).toISOString() : null,
        source_at: f.get("source_at") ? new Date(f.get("source_at")).toISOString() : null,
        source: String(f.get("source_needed") || "").trim(),
        source_owner: String(f.get("source_owner") || "").trim(),
      } : {};
      // Việc mới chờ anh duyệt để làm (Nhà Sếp / Telegram), chưa duyệt thì không phòng nào nhận.
      const t = await api.create(WF.hold(WF.named({ outputs: Object.values(prep).some(Boolean) ? { _prep: prep } : {}, title, brand: f.get("brand"), urgency: +f.get("urgency") || 3, pipeline: flow.buoc, brief: String(f.get("brief") || "").trim(), due_at: due, lich_dang })));
      e.target.reset(); setUrgDefault(); hint(); toast(`Đã tạo việc #${t.id}, chờ anh duyệt để làm`);
      tab = "sep"; await reload();
    } catch (err) { $("#newErr").textContent = err.message || "Không giao được việc"; }
    finally { btn.disabled = false; }
  });

  $("#loginForm").addEventListener("submit", async (e) => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await api.login(f.get("email"), f.get("password")); $("#login").hidden = true; await start(); }
    catch (err) { $("#loginErr").textContent = err.message === "Invalid login credentials" ? "Sai email hoặc mật khẩu." : err.message; }
  });
  $("#logout").addEventListener("click", async () => { await api.logout(); location.reload(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) reload(); });
}

// ---------- Lịch đăng (chọn lúc giao việc) ----------
const pad = (n) => String(n).padStart(2, "0");
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
function renderTrang() {
  const b = $("#fBrand").value;
  const list = (META.trang_dang || []).filter((p) => p.brand.includes(b));
  $("#fTrang").innerHTML = list.length ? list.map((p) => `<label class="check"><input type="checkbox" name="trang" value="${esc(p.ten)}"> ${esc(p.ten)}${p.ghi_chu?.[b] ? ` <small>· ${esc(p.ghi_chu[b])}</small>` : ""}</label>`).join("")
    : `<p class="hint" style="margin:0">Brand này chưa có trang đăng trong danh bạ: ghi trang muốn đăng vào Yêu cầu chi tiết.</p>`;
  const now = Date.now(); $("#fLichGio").min = localInput(new Date(now + 30 * 6e4)); $("#fLichGio").max = localInput(new Date(now + 29 * 864e5));
}
const lichText = (t) => {
  if (!t.pipeline.some((r) => r === "dang-bai" || r === "tach-video")) return "";
  const l = t.lich_dang || {};
  const trang = l.trang?.length ? l.trang.join(", ") : "phòng chọn theo danh bạ Page";
  const gio = l.gio ? new Date(l.gio).toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" }) : "phòng đề xuất (sau 24 giờ, khung giờ vàng)";
  return `<div class="block"><h3>Lịch đăng</h3><div class="md"><p><b>Trang:</b> ${esc(trang)}</p><p><b>Giờ:</b> ${esc(gio)}</p></div></div>`;
};

function readLap() {
  const k = $("#fLapKieu").value; if (!k) return null;
  const lap = { kieu: k, gio: $("#fLapGio").value };
  if (k === "tuan") lap.thu = [...document.querySelectorAll('#fLapThu input:checked')].map((x) => +x.value);
  if (k === "thang") lap.ngay = [...new Set(($("#fLapNgay").value.match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= 31))];
  return LL.valid(lap) ? lap : null;
}

function setUrgDefault() { const r = document.querySelector('#fUrg input[value="3"]'); if (r) r.checked = true; }

function fillForm() {
  const opts = (arr, v, l) => arr.map((x) => `<option value="${esc(x[v])}">${esc(x[l])}</option>`).join("");
  $("#fBrand").innerHTML = opts(META.thuong_hieu, "ma", "ten");
  $("#brandFilter").innerHTML = `<option value="">Mọi brand</option>` + opts(META.thuong_hieu, "ma", "ma");
  $("#brandFilter").value = brandFilter;
  const flows = META.quy_trinh.filter((q) => q.buoc.every((b) => ROOMS[b]?.bat));
  $("#fFlow").innerHTML = opts(flows, "ma", "ten");
  $("#fUrg").innerHTML = `<legend>Mức khẩn</legend>` + META.muc_khan.map((m) => `<label class="u${m.so}" style="background:none"><input type="radio" name="urgency" value="${m.so}"><span>${esc(m.ten)}</span></label>`).join("");
  setUrgDefault();
}

// ---------- Chat với Tony (thư ký): nhắn tự nhiên, Tony (worker) trả lời vào bảng tony_chat ----------
let chat = [], chatOpen = false, chatOk = true;
const tonyHtml = (t) => esc(t).replace(/&lt;(\/?)(b|i)&gt;/g, "<$1$2>").replace(/\n/g, "<br>");
function renderChat() {
  const used = new Set(chat.filter((m) => m.ai === "sep" && m.lenh).map((m) => m.lenh.replace(/^t[gb]:/, "")));
  const box = $("#tonyMsgs");
  const items = chat.map((m) => {
    if (m.ai === "sep") return m.lenh ? "" : `<div class="tm me">${esc(m.noi_dung).replace(/\n/g, "<br>")}</div>`;
    const key = (m.nut || []).map((b) => b.lenh.replace(/^t[gb]:/, ""))[0];
    const done = key && used.has(key);
    const nut = m.nut?.length ? `<div class="tm-btns">${m.nut.map((b) => `<button type="button" class="${/^tg:|^lai:|^tao:|^bt:/.test(b.lenh) ? "primary" : "ghost"} small" data-tl="${esc(b.lenh)}" ${done ? "disabled" : ""}>${esc(b.text)}</button>`).join("")}${done ? '<small class="muted">đã chọn</small>' : ""}</div>` : "";
    const via = m.ai === "duet" ? `<small class="muted">Duet${m.xu_ly ? " · đã gửi Telegram" : " · chờ gửi Telegram"}</small>` : m.kenh === "telegram" ? '<small class="muted">qua Telegram</small>' : "";
    return `<div class="tm tony">${via}<div>${tonyHtml(m.noi_dung)}</div>${nut}</div>`;
  });
  const last = chat[chat.length - 1];
  const waiting = last && last.ai === "sep" && Date.now() - Date.parse(last.created_at || Date.now()) < 3 * 60000;
  const late = last && last.ai === "sep" && !waiting;
  if (!chat.length) items.push(`<div class="tm tony"><div>Em là Tony. Anh cứ nhắn tự nhiên, không cần lệnh:<br>- giao việc ("làm 2 bài ưu đãi T12 cho TLG")<br>- hỏi tình hình, việc nào kẹt, vì sao<br>- nhờ tư vấn nên làm gì tiếp<br>Em đọc dữ liệu văn phòng rồi trả lời, việc cần làm em đề xuất kèm nút ✅.</div></div>`);
  if (waiting) items.push('<div class="tm tony typing" aria-label="Tony đang soạn"><i></i><i></i><i></i></div>');
  if (late) items.push('<p class="tm-note">Tony chưa trả lời: máy văn phòng (chay-worker.cmd) có thể chưa bật. Bật lên là Tony trả lời ngay.</p>');
  if (!chatOk) items.push('<p class="tm-note">Chưa mở được khung chat: cần chạy supabase/tony-chat.sql trong Supabase (một lần).</p>');
  box.innerHTML = items.join("");
  box.scrollTop = box.scrollHeight;
  const seen = +(localStorage.getItem("vp-tony-seen") || 0), lastTony = [...chat].reverse().find((m) => m.ai === "tony");
  if (chatOpen && lastTony) { try { localStorage.setItem("vp-tony-seen", lastTony.id); } catch {} }
  $("#tonyDot").hidden = chatOpen || !lastTony || lastTony.id <= seen;
  $("#tonyState").textContent = waiting ? "Đang soạn trả lời…" : "Thư ký của anh";
}
async function loadChat() {
  try { chat = await api.chatList(); chatOk = true; } catch { chatOk = false; }
  renderChat();
}
async function sendChat(row) {
  const local = { id: -Date.now(), ai: "sep", noi_dung: row.noi_dung || "", lenh: row.lenh || null, created_at: new Date().toISOString() };
  chat.push(local); renderChat();
  try { await api.chatSend(row); } catch (e) { chat = chat.filter((m) => m !== local); renderChat(); toast(/tony_chat/.test(e.message || "") ? "Chưa có bảng chat: chạy supabase/tony-chat.sql" : e.message || "Không gửi được"); }
}
function initChat() {
  $("#tonyBtn").hidden = false;
  const open = (on) => { chatOpen = on; $("#tonyChat").hidden = !on; $("#tonyBtn").hidden = on; document.body.classList.toggle("chat-on", on); if (on) { renderChat(); setTimeout(() => $("#tonyInput").focus(), 50); } };
  $("#tonyBtn").addEventListener("click", () => open(true));
  $("#tonyChat").addEventListener("click", (e) => {
    if (e.target.closest("[data-tclose]")) return open(false);
    const b = e.target.closest("[data-tl]"); if (b) {
      if (/^detail:\d+$/.test(b.dataset.tl)) { const id = +b.dataset.tl.split(":")[1]; open(false); void openTask(id); return; }
      b.disabled = true; return sendChat({ lenh: b.dataset.tl, noi_dung: b.textContent.trim() });
    }
    const c = e.target.closest("#tonyChips button"); if (c) return sendChat({ noi_dung: c.textContent.trim() });
  });
  const inp = $("#tonyInput");
  inp.addEventListener("input", () => { inp.style.height = "auto"; inp.style.height = Math.min(inp.scrollHeight, 140) + "px"; });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#tonyForm").requestSubmit(); } });
  $("#tonyForm").addEventListener("submit", (e) => { e.preventDefault(); const t = inp.value.trim(); if (!t) return; inp.value = ""; inp.style.height = "auto"; sendChat({ noi_dung: t }); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && chatOpen) open(false); });
  try { api.chatSubscribe(() => loadChat()); } catch {}
  let chatTick = 0;
  setInterval(() => {
    if (document.hidden) return;
    chatTick++;
    if (chat[chat.length - 1]?.ai === "sep" || (chatOpen && chatTick % 6 === 0)) loadChat();
  }, 5000);
  loadChat();
}

let started = false;
async function start() {
  if (started) return; started = true;
  $("#logout").hidden = DEMO;
  await reload();
  const linkId = Number(new URLSearchParams(location.search).get("viec"));
  if (linkId > 0) await openTask(linkId);
  api.subscribe(onTaskChange);
  setInterval(() => { if (!document.hidden) void reload(); }, 60000);
  initChat();
}

(async function boot() {
  META = await (await fetch("rooms.json", { cache: "no-cache" })).json();
  const json = (f) => fetch(f, { cache: "no-cache" }).then((r) => r.ok ? r.json() : null).catch(() => null);
  KPI_BASE = await json("kpi-thang.json");
  for (const r of META.phong) ROOMS[r.ma] = r;
  fillForm(); wire();
  $("#mode").hidden = !DEMO;
  try { api = DEMO ? makeDemo() : await makeSupabase(); }
  catch { toast("Không tải được thư viện Supabase. Kiểm tra mạng."); return; }
  if (await api.session()) await start(); else { $("#login").hidden = false; document.querySelectorAll(".view").forEach((v) => { v.hidden = true; }); }
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
