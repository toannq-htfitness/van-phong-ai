"use strict";
// Nói chuyện với Supabase qua REST (không cần thư viện ngoài). Dùng khóa service_role nên bỏ qua RLS:
// chỉ chạy trên máy của anh.

// Các khóa trong outputs mà hàng chờ cần (không kéo toàn văn kết quả).
const WF = require("../../app/workflow.js"); // fit(): Step Up bỏ khâu phiếu base; named(): quy chuẩn tên việc
const KEYS = ["_prep", "_defer_until", "_approval", "_reuse", "_rush", "_pin"];

function createStore({ url, key, fetch = globalThis.fetch, meter = null, now = () => Date.now(), onPause = () => {}, onResume = () => {} }) {
  if (!url || !key) throw new Error("Thiếu supabaseUrl hoặc supabaseServiceKey trong worker/config.json");
  // Khóa mới (sb_secret_…) chỉ gửi ở header apikey; khóa cũ dạng JWT (eyJ…) gửi thêm Authorization.
  const base = /^eyJ/.test(key) ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };

  // Ngừng gọi khi Supabase từ chối cả tài khoản (25/12/2026: org bị chặn vì vượt egress, mọi lệnh trả 402 nhưng worker
  // vẫn gọi ~180 lần/giờ). Gặp mã dưới đây thì không gọi nữa tới hết thời gian chờ; lần thử lại vẫn lỗi thì chờ gấp đôi,
  // tới mức trần. Gọi được lại thì về bình thường. [phút chờ đầu, phút chờ tối đa]
  const PAUSE = { 402: [30, 180], 401: [10, 60], 403: [10, 60], 429: [2, 15], 502: [1, 10], 503: [1, 10], 504: [1, 10] };
  const WHY = { 402: "402: Supabase chặn vì vượt hạn mức gói Free", 401: "401: khóa Supabase bị từ chối", 403: "403: khóa Supabase bị từ chối", 429: "429: gọi quá nhanh" };
  let pausedUntil = 0, pauseMs = 0, pauseStatus = 0;
  const hhmm = (t) => new Date(t).toLocaleTimeString("vi-VN", { hour12: false, hour: "2-digit", minute: "2-digit" });
  function gate() {
    if (now() < pausedUntil) {
      const e = new Error(`Supabase tạm ngừng gọi tới ${hhmm(pausedUntil)} (${WHY[pauseStatus] || `lỗi ${pauseStatus}`})`);
      e.paused = true; throw e;
    }
  }
  function trip(status) {
    const r = PAUSE[status];
    if (!r || now() < pausedUntil) return; // lệnh gửi song song cùng lúc: chỉ tính một lần
    const first = !pauseStatus;
    pauseMs = pauseMs ? Math.min(pauseMs * 2, r[1] * 60000) : r[0] * 60000;
    pausedUntil = now() + pauseMs; pauseStatus = status;
    try { onPause({ status, why: WHY[status] || `lỗi ${status}`, until: pausedUntil, minutes: Math.round(pauseMs / 60000), first }); } catch { /* báo lỗi không chặn */ }
  }
  function ok() {
    if (!pauseStatus) return;
    const was = pauseStatus; pauseStatus = 0; pauseMs = 0; pausedUntil = 0;
    try { onResume({ status: was }); } catch { /* báo lỗi không chặn */ }
  }

  async function req(method, p, body, extra = {}) {
    gate();
    const res = await fetch(url + p, {
      method,
      headers: { ...base, "Content-Type": "application/json", ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    // Đếm lưu lượng tải về (lib/luu-luong.js): thân trả về + ~400 byte header ước.
    if (meter) meter.add(Buffer.byteLength(text) + 400);
    if (!res.ok) { trip(res.status); throw new Error(`Supabase ${method} ${p.split("?")[0]} → ${res.status}: ${text.slice(0, 300)}`); }
    ok();
    return text ? JSON.parse(text) : null;
  }
  const q = (o) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");

  // Giảm egress (22/12/2026: vượt 12,76 GB / 5,5 GB của gói Free). Trước đây bảng việc Telegram mỗi phút kéo toàn văn
  // ~120 việc (≈1,5 MB/lần, ≈2.400 lần/ngày). Nay: hỏi trước "mã + giờ sửa" (vài KB), chỉ tải toàn văn việc mới đổi,
  // việc không đổi lấy từ bộ nhớ của worker. updated_at do trigger trong schema.sql cập nhật mỗi lần sửa nên luôn đúng.
  const caches = { tasks: new Map(), viec_dinh_ky: new Map() }; // bảng → (id → bản đầy đủ gần nhất)
  const cache = caches.tasks;
  const keep = (row, table = "tasks") => { if (row && row.id != null && row.updated_at) caches[table].set(row.id, row); return row; };
  const copy = (row) => (row ? JSON.parse(JSON.stringify(row)) : row);
  async function hydrate(stamps, table = "tasks") {
    const c = caches[table];
    const need = stamps.filter((s) => c.get(s.id)?.updated_at !== s.updated_at).map((s) => s.id);
    for (let i = 0; i < need.length; i += 100) {
      for (const r of await req("GET", `/rest/v1/${table}?${q({ id: `in.(${need.slice(i, i + 100).join(",")})` })}`)) keep(r, table);
    }
    return stamps.map((s) => c.get(s.id)).filter(Boolean).map(copy);
  }
  // Chỉ giữ các khóa outputs hàng chờ cần (như select gọn trước đây), từ bản đầy đủ trong bộ nhớ.
  const pick = (r, cols) => { const o = {}; for (const k of cols) o[k] = r[k]; const outputs = {}; for (const k of KEYS) outputs[k] = r.outputs && r.outputs[k] !== undefined ? r.outputs[k] : null; return { ...o, outputs }; };
  const stampList = async (filter, order) => hydrate(await req("GET", `/rest/v1/tasks?${q({ select: "id,updated_at", ...filter, order })}`));

  return {
    // Đã chạm ngưỡng lưu lượng tháng (lib/luu-luong.js): engine / worker chạy thưa hơn.
    saving: () => !!(meter && meter.saving()),
    // 0 bình thường, 1 tiết kiệm (chạm ngưỡng cảnh báo), 2 tối thiểu (chạm trần cứng): worker giãn nhịp quét theo mức.
    level: () => (meter && meter.level ? meter.level() : meter && meter.saving() ? 1 : 0),
    pausedUntil: () => (now() < pausedUntil ? pausedUntil : 0),
    meter,
    async calendarTasks(since, linkedIds = []) {
      const select = "id,brand,room,status,step,pipeline,_calendar:outputs->_calendar,_posts:outputs->dang-bai-lich->posts";
      const all = new Map();
      const ids = linkedIds.filter((id) => /^\d{1,12}$/.test(String(id)));
      function add(rows) {
        for (const { _calendar, _posts, ...t } of rows) all.set(t.id, { ...t, outputs: { _calendar, "dang-bai-lich": { posts: _posts } } });
      }
      for (let i = 0; i < ids.length; i += 100) {
        add(await req("GET", `/rest/v1/tasks?${q({ select, id: `in.(${ids.slice(i, i + 100).join(",")})` })}`));
      }
      let after = 0;
      for (;;) {
        const rows = await req("GET", `/rest/v1/tasks?${q({ select, updated_at: `gte.${since}`, "outputs->>_calendar": "not.is.null", id: `gt.${after}`, order: "id.asc", limit: 200 })}`);
        add(rows);
        if (rows.length < 200) break;
        after = rows[rows.length - 1].id;
      }
      return [...all.values()];
    },
    async nextTask(rooms) {
      if (!rooms.length) return null;
      const rows = await req("GET", `/rest/v1/tasks?${q({ status: "eq.cho", room: `in.(${rooms.join(",")})`, order: "urgency.asc,due_at.asc.nullslast,created_at.asc", limit: 1 })}`);
      return rows[0] || null;
    },
    async queueCandidates(rooms) {
      if (!rooms.length) return [];
      // Hỏi mã + giờ sửa (20 giây/lần), toàn văn lấy từ bộ nhớ: trước đây kéo lại cột gọn mỗi lượt.
      const rows = await stampList({ status: "eq.cho", room: `in.(${rooms.join(",")})` }, "due_at.asc.nullslast,urgency.asc,id.asc");
      return rows.map((r) => pick(r, ["id", "title", "brand", "urgency", "step", "pipeline", "room", "status", "due_at", "lich_dang", "created_at"]));
    },
    // Mọi việc còn mở (gọn, không kéo nội dung kết quả): để biết phòng nào còn giữ việc chưa xong.
    async openBrief() {
      const rows = await stampList({ status: "in.(cho,dang-lam,cho-sep,loi)" }, "id.asc");
      return rows.map((r) => pick(r, ["id", "room", "status", "step", "pipeline", "ask"]));
    },
    // Nhận việc: chỉ thành công nếu việc vẫn đang "cho" (tránh hai worker cùng nhận).
    async claim(id) {
      const rows = await req("PATCH", `/rest/v1/tasks?${q({ id: `eq.${id}`, status: "eq.cho" })}`,
        { status: "dang-lam", locked_at: new Date().toISOString() }, { Prefer: "return=representation" });
      return copy(keep(rows[0])) || null;
    },
    // Sửa việc; `where` thêm điều kiện (ví dụ { status: "dang-lam" }) để không ghi đè thay đổi của Sếp.
    async patch(id, fields, where = {}) {
      const filt = { id: `eq.${id}` };
      for (const [k, v] of Object.entries(where)) filt[k] = `eq.${v}`;
      const rows = await req("PATCH", `/rest/v1/tasks?${q(filt)}`, fields, { Prefer: "return=representation" });
      return copy(keep(rows[0])) || null;
    },
    async get(id) {
      const stamps = await req("GET", `/rest/v1/tasks?${q({ select: "id,updated_at", id: `eq.${id}` })}`);
      return (await hydrate(stamps))[0] || null;
    },
    async list(filter = {}, order = "urgency.asc,created_at.asc") {
      const f = {};
      for (const [k, v] of Object.entries(filter)) if (k !== "select") f[k] = v;
      const stamps = await req("GET", `/rest/v1/tasks?${q({ select: "id,updated_at", ...f, order })}`);
      return hydrate(stamps);
    },
    async listStale(minutes) {
      const cut = new Date(Date.now() - minutes * 60000).toISOString();
      return req("GET", `/rest/v1/tasks?${q({ status: "eq.dang-lam", locked_at: `lt.${cut}` })}`);
    },
    async event(task_id, kind, room, message) {
      try { await req("POST", "/rest/v1/task_events", { task_id, kind, room, message: String(message || "").slice(0, 2000) }); } catch { /* nhật ký không quan trọng */ }
    },
    async insert(row) {
      // named(): tên việc theo quy chuẩn (ngắn, không lặp brand); tên dài chuyển vào dòng đầu brief.
      const rows = await req("POST", "/rest/v1/tasks", WF.fit(WF.named(row)), { Prefer: "return=representation" });
      return copy(keep(rows[0]));
    },
    // Tạo việc đúng MỘT lần theo khóa (outputs._k): chạy lại / hai lượt cùng lúc / worker dừng giữa chừng không tạo trùng.
    // Có chỉ mục unique của supabase/chong-trung.sql thì chặn được cả hai lượt chạy song song; chưa có thì vẫn kiểm tra trước khi tạo.
    async insertOnce(row, key) {
      const find = async () => (await req("GET", `/rest/v1/tasks?outputs->>_k=eq.${encodeURIComponent(key)}&limit=1`))[0] || null;
      const had = await find();
      if (had) return { row: had, created: false };
      try {
        const rows = await req("POST", "/rest/v1/tasks", WF.fit(WF.named({ ...row, outputs: { ...(row.outputs || {}), _k: key } })), { Prefer: "return=representation" });
        return { row: rows[0], created: true };
      } catch (e) {
        if (/23505|duplicate key/i.test(e.message)) { const again = await find(); if (again) return { row: again, created: false }; }
        throw e;
      }
    },
    // Việc định kỳ đang bật mà tới giờ giao, hoặc chưa tính lần tới.
    async listRecurring() {
      const stamps = await req("GET", `/rest/v1/viec_dinh_ky?${q({ select: "id,updated_at", bat: "eq.true", order: "id.asc" })}`);
      return hydrate(stamps, "viec_dinh_ky");
    },
    // Chỉ sửa khi lan_toi vẫn như lúc đọc: hai lần quét không giao trùng.
    async patchRecurring(id, fields, lanToi) {
      const filt = { id: `eq.${id}` };
      filt.lan_toi = lanToi ? `eq.${lanToi}` : "is.null";
      const rows = await req("PATCH", `/rest/v1/viec_dinh_ky?${q(filt)}`, fields, { Prefer: "return=representation" });
      return copy(keep(rows[0], "viec_dinh_ky")) || null;
    },
    // Khung chat Tony trong app.
    async chatPending() {
      // Tin Sếp nhắn trong app (ai = sep) và tin Duet nhờ gửi Telegram (ai = duet), cùng một lần quét.
      return req("GET", `/rest/v1/tony_chat?${q({ ai: "in.(sep,duet)", xu_ly: "eq.false", order: "id.asc", limit: 10 })}`);
    },
    // Gửi Telegram lỗi ngay từ phần đầu: trả tin về chưa xử lý để lần quét sau gửi lại.
    async chatRelease(id) {
      await req("PATCH", `/rest/v1/tony_chat?${q({ id: `eq.${id}`, xu_ly: "eq.true" })}`, { xu_ly: false });
    },
    async chatClaim(id) {
      const rows = await req("PATCH", `/rest/v1/tony_chat?${q({ id: `eq.${id}`, xu_ly: "eq.false" })}`, { xu_ly: true }, { Prefer: "return=representation" });
      return rows[0] || null;
    },
    async chatInsert(row) {
      await req("POST", "/rest/v1/tony_chat", row);
    },
    async insertDoc(row) {
      const rows = await req("POST", "/rest/v1/tu_lieu", row, { Prefer: "return=representation" });
      return rows[0];
    },
    async listDocs(brands) {
      return req("GET", `/rest/v1/tu_lieu?${q({ brand: `in.(${brands.join(",")})`, order: "id.asc" })}`);
    },
    async download(objectPath) {
      gate();
      const res = await fetch(`${url}/storage/v1/object/thu-vien/${objectPath.split("/").map(encodeURIComponent).join("/")}`, { headers: base });
      if (!res.ok) { trip(res.status); throw new Error(`Tải file thư viện lỗi ${res.status}`); }
      const buf = Buffer.from(await res.arrayBuffer());
      if (meter) meter.add(buf.length + 400);
      return buf;
    },
    // Thử lại tối đa 3 lần khi mạng / Supabase chập chờn (10/12/2026: preview #37 6,7 MB tải lên thất bại một lần,
    // thử lại thì được → app không có video để duyệt). Lỗi 4xx khác 408 / 429 là lỗi thật, không thử lại.
    async upload(objectPath, buf, contentType, { tries = 3, waitMs = 3000 } = {}) {
      let last;
      for (let i = 1; i <= tries; i++) {
        try {
          const res = await fetch(`${url}/storage/v1/object/ket-qua/${objectPath.split("/").map(encodeURIComponent).join("/")}`, {
            method: "POST", headers: { ...base, "Content-Type": contentType, "x-upsert": "true" }, body: buf,
          });
          if (res.ok) return objectPath;
          last = new Error(`Tải file lên lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`);
          if (res.status < 500 && res.status !== 408 && res.status !== 429) throw last;
        } catch (e) {
          if (e === last && !/lỗi (5\d\d|408|429)/.test(e.message)) throw e;
          last = e;
        }
        if (i < tries) await new Promise((r) => setTimeout(r, waitMs * i));
      }
      throw last;
    },
    // Liệt kê một tầng trong bucket ket-qua: { folders: ["12", …], files: ["12/x/a.png", …] }.
    async listFolder(prefix = "") {
      const folders = [], files = [];
      for (let offset = 0; ; offset += 1000) {
        const res = await fetch(`${url}/storage/v1/object/list/ket-qua`, {
          method: "POST", headers: { ...base, "Content-Type": "application/json" },
          body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } }),
        });
        if (!res.ok) throw new Error(`Liệt kê kho lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`);
        const raw = await res.text();
        if (meter) meter.add(Buffer.byteLength(raw) + 400);
        const rows = JSON.parse(raw);
        for (const r of rows) (r.id ? files : folders).push(prefix ? `${prefix}/${r.name}` : r.name);
        if (rows.length < 1000) break;
      }
      return { folders, files };
    },
    // Trạng thái gọn của các việc (không kéo nội dung): để biết thư mục kho nào đã hết hạn giữ.
    async taskStates(ids) {
      const out = [];
      for (let i = 0; i < ids.length; i += 100) {
        out.push(...await req("GET", `/rest/v1/tasks?${q({ select: "id,status,updated_at", id: `in.(${ids.slice(i, i + 100).join(",")})` })}`));
      }
      return out;
    },
    // Xóa file trong bucket ket-qua (preview video sau khi Sếp duyệt) để không đầy 1 GB của gói Free.
    async remove(paths) {
      if (!paths.length) return;
      const res = await fetch(`${url}/storage/v1/object/ket-qua`, {
        method: "DELETE", headers: { ...base, "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: paths }),
      });
      if (!res.ok) throw new Error(`Xóa file lỗi ${res.status}: ${(await res.text()).slice(0, 200)}`);
    },
  };
}

module.exports = { createStore };
