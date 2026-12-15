// Dữ liệu quyết định dùng chung cho Nhà Sếp và worker; không gọi model.
(function (root, f) {
  if (typeof module === "object" && module.exports) module.exports = f();
  else root.VPWorkflow = f();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const HR = 3600000, DAY = 24 * HR;
  const ts = (s) => typeof s === "string" && s ? Date.parse(s) : NaN;
  const first = (...xs) => xs.find(Number.isFinite) ?? NaN;
  const min = (...xs) => first(...xs.filter(Number.isFinite).sort((a, b) => a - b));
  const iso = (n) => Number.isFinite(n) ? new Date(n).toISOString() : null;
  const short = (s, max = 100) => {
    const x = String(s || "").replace(/\s+/g, " ").trim();
    return x.length > max ? x.slice(0, max - 1) + "…" : x;
  };
  const stamp = (v) => v ? new Date(v).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : "—";
  const open = (t) => !["xong", "huy"].includes(t.status);
  // Chờ Sếp duyệt để làm: việc mới (bước 0) hoặc việc Sếp bấm Tạm dừng giữa chừng (bước bất kỳ).
  const initial = (t) => t.status === "cho-sep" && t.outputs?._approval === "todo";
  const deferred = (t, now) => ts(t.outputs?._defer_until) > now;
  // Việc mở đầu bằng bước gửi source (video / ảnh thực tế, không có kịch bản): không hỏi "duyệt để làm";
  // đến hạn thì nhắc Sếp gửi source, gửi xong là phòng làm luôn.
  const hold = (t) => sourceAt(t) === 0 && !(t.step > 0)
    ? { ...t, step: 0, status: "cho-sep", outputs: { ...t.outputs, _approval: "source" } }
    : { ...t, status: "cho-sep", outputs: { ...t.outputs, _approval: "todo" } };
  // ---- Hàng chờ (07/12/2026): KHÔNG việc nào tự chạy khi Sếp chưa duyệt ----
  // Việc đã bắt đầu (qua bước đầu, hoặc Sếp yêu cầu sửa) thì chạy tiếp các bước của nó; việc mới phải có _approval = approved.
  const started = (t) => (t.step || 0) > 0 || !!t.outputs?._reuse;
  const approved = (t) => started(t) || t.outputs?._approval === "approved";
  const needsApproval = (t) => t.status === "cho" && t.room !== "nha-sep" && !approved(t);
  const paused = (t) => initial(t) && started(t);
  const pinned = (t) => ts(t.outputs?._pin);
  const rush = (t) => !!t.outputs?._rush;
  // Phòng chỉ nhận việc MỚI khi việc trước nó đã làm ở phòng đó xong hết các bước (xong / hủy).
  // Việc đang giữa quy trình luôn được làm tiếp (không kẹt chéo). Sếp bấm "Chạy ngay" thì bỏ qua luật này.
  // Việc Sếp tạm dừng không giữ phòng. Phòng nội bộ (code) và Nhà Sếp không tính.
  const FREE_ROOMS = new Set(["nha-sep", "tach-viec", "tach-video", "luu-thu-vien"]);
  function roomHolders(tasks) {
    const m = new Map();
    for (const t of tasks) {
      if (!open(t) || paused(t) || (t.status === "cho-sep" && initial(t))) continue;
      const a = pipe(t), used = a.slice(0, t.step || 0);
      if (["dang-lam", "loi"].includes(t.status) || (t.status === "cho-sep" && liveAsk(t))) used.push(a[t.step || 0]);
      for (const r of new Set(used)) if (r && !FREE_ROOMS.has(r)) m.set(r, [...(m.get(r) || []), t.id]);
    }
    return m;
  }
  function waitingOn(t, tasks, holders = roomHolders(tasks)) {
    if (started(t) || rush(t) || FREE_ROOMS.has(t.room)) return [];
    return (holders.get(t.room) || []).filter((id) => id !== t.id).sort((a, b) => a - b);
  }
  // Nút điều phối của Sếp. Trả về các trường cần ghi; null = không áp dụng ở trạng thái này.
  function queueAction(t, action, now) {
    const o = t.outputs || {};
    if (action === "cancel") return open(t) && t.status !== "dang-lam" ? { status: "huy" } : null;
    if (action === "approverush") { const f = approve(t, now); return f && initial(t) ? { ...f, outputs: { ...f.outputs, _rush: true, _pin: iso(now) } } : null; }
    // Hoàn thiện (15/12/2026): Sếp tự xử lý phần còn lại (tự đăng, tự tạo phiếu base…) → bỏ qua các bước còn lại, việc Xong.
    if (action === "finish") return open(t) ? { step: pipe(t).length, ask: null, outputs: { ...o, _tu_lam: null, _sep_hoan_thien: { at: iso(now), buoc: t.room } } } : null;
    // Việc để Sếp tự làm vì hạn mức thấp → trả lại máy, đợi tới giờ reset hạn mức rồi mới làm.
    if (action === "tomachine") {
      if (kind(t) !== "tulam") return null;
      const reset = ts(o._tu_lam.reset);
      return { status: "cho", outputs: { ...o, _tu_lam: null, _defer_until: reset > now ? iso(reset) : null } };
    }
    // Tạm dừng: việc đang xếp hàng hoặc ĐANG LÀM (phòng dừng lượt hiện tại trong khoảng 30 giây).
    if (action === "pause") return ["cho", "dang-lam"].includes(t.status) && t.room !== "nha-sep"
      ? { status: "cho-sep", outputs: { ...o, _approval: "todo", _rush: null, _pin: null, _paused: iso(now), _tu_lam: null } } : null;
    if (t.status !== "cho") return null;
    if (action === "top") return { outputs: { ...o, _pin: pinned(t) ? null : iso(now) } };
    if (action === "rush") return { outputs: { ...o, _rush: true, _pin: iso(now) } };
    return null;
  }
  const pipe = (t) => t.pipeline || [];
  // Bước Sếp gửi source: ô Nhà Sếp ngay trước Edit video (không phải ô duyệt kịch bản),
  // hoặc ô Nhà Sếp mở đầu quy trình ảnh thực tế (source-anh: feedback, buổi tập, thành quả…).
  const sourceAt = (t) => {
    const a = pipe(t), n = a.indexOf("edit-video"), k = a.indexOf("kich-ban"), d = a.indexOf("design-anh");
    if (n >= 1 && a[n - 1] === "nha-sep" && (k < 0 || n - k >= 3)) return n - 1;
    return d === 1 && a[0] === "nha-sep" ? 0 : -1;
  };
  const liveAsk = (t) => (t.ask && t.room !== "nha-sep" ? t.ask : null);
  // Hạn mức thấp: worker để bước đăng bài / phiếu base cho Sếp tự làm (outputs._tu_lam, worker/lib/han-muc.js).
  const selfDo = (t) => t.status === "cho-sep" && !!t.outputs?._tu_lam && t.outputs._tu_lam.room === t.room;
  function kind(t) {
    if (initial(t)) return "lam";
    if (selfDo(t)) return "tulam";
    // Câu hỏi chỉ của phòng đang giữ việc. Ở ô Nhà Sếp (bước duyệt) mà còn ask là câu cũ sót lại: bỏ qua,
    // nếu không lời nhắn của Sếp bị coi là trả lời câu cũ và việc đứng yên (#23 15/12/2026).
    if (liveAsk(t)) return "hoi";
    const a = pipe(t), prev = a[t.step - 1];
    if (t.room === "nha-sep" && prev && prev !== "nha-sep" && t.outputs?.[prev]) return a[t.step + 1] === "dang-bai-lich" ? "dang" : "duyet";
    return t.step === sourceAt(t) ? "source" : "nhap";
  }
  const readyApproval = (t, now) => t.status === "cho-sep" && !deferred(t, now) && ["lam", "duyet", "dang"].includes(kind(t));
  function approve(t, now) {
    if (!readyApproval(t, now)) return null;
    return initial(t) ? { status: "cho", boss_note: null, outputs: { ...t.outputs, _approval: "approved", _paused: null } }
      : { status: "cho", boss_note: null, step: t.step + 1 };
  }
  // Nút cũ không được duyệt nhầm bước mới; token thay khi nội dung, phiếu hoặc lịch thay đổi.
  function answer(t, text) {
    const k = kind(t);
    if (t.status !== "cho-sep" || !["hoi", "nhap", "source"].includes(k) || !String(text || "").trim()) return null;
    if (liveAsk(t)) return { status: "cho", ask: null, boss_note: text, outputs: { ...t.outputs, _approval: "approved" } };
    const fields = { status: "cho", step: t.step + 1, boss_note: text };
    if (k === "source") fields.outputs = { ...t.outputs, _sources: { ...t.outputs?._sources, [t.step + 1]: text } };
    return fields;
  }
  function gate(t) {
    const prev = t.outputs?.[pipe(t)[t.step - 1]];
    const s = JSON.stringify([t.step, kind(t), t.brief, t.ask, t.due_at, t.lich_dang, t.outputs?._prep, t.outputs?._defer_until, prev?.at, prev?.text, prev?.phieu]);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }
  const limits = { default: 4, buffer: 4, "kich-ban": 8, "nha-sep": 4, "quay-source": 16, "edit-video": 12, "dang-bai": 4, "dang-bai-lich": 1, "design-anh": 8 };
  function timeline(t, now, config = {}) {
    const a = pipe(t), p = t.outputs?._prep || {}, l = t.lich_dang || {}, limitsByRoom = { ...limits, ...config };
    const hrs = (r) => Number.isFinite(+limitsByRoom[r]) && +limitsByRoom[r] >= 0 ? +limitsByRoom[r] : limits.default;
    const post = ts(l.gio), due = ts(t.due_at), shoot = ts(p.quay_at || l.quay_at);
    const finish = min(due, post - hrs("buffer") * HR);
    const step = Math.max(0, t.step || 0), source = sourceAt(t);
    let latest = finish;
    let next = NaN, noTime = Number.isFinite(due) && Number.isFinite(post) && due > post;
    for (let i = a.length - 1; i >= step; i--) {
      const room = a[i], specific = ts(p.han_buoc?.[i]);
      let end = min(latest, specific, i === source ? ts(p.source_at) : NaN);
      let begin;
      if (i === source && Number.isFinite(shoot)) {
        // Quay là mốc cố định, không dời để hợp với đề xuất của thuật toán.
        end = first(min(end, shoot + hrs("quay-source") * HR), shoot + hrs("quay-source") * HR);
        if (end < shoot) noTime = true;
        begin = shoot;
      } else {
        begin = end - hrs(i === source ? "quay-source" : room) * HR;
      }
      if (i === step) next = initial(t) ? begin : end;
      latest = begin;
    }
    const owner = p.source_owner ? short(p.source_owner, 50) : "";
    const k = kind(t);
    const explicit = first(ts(p.han_buoc?.[step]), k === "source" ? ts(p.source_at) : NaN);
    if (Number.isFinite(explicit)) next = min(explicit, next);
    const waitingShoot = k === "source" && !liveAsk(t) && Number.isFinite(shoot) && now < shoot;
    if (Number.isFinite(latest) && latest < now && !waitingShoot && t.status !== "dang-lam") noTime = true;
    const proposed = Number.isFinite(next) && next !== explicit && next !== due;
    return { post: iso(post), due: iso(due), next: iso(next), shoot: iso(shoot), proposed, noTime, waitingShoot, owner };
  }
  const words = { tulam: "Anh tự làm (hạn mức thấp) · bấm Hoàn thiện", lam: "Duyệt để làm", duyet: "Duyệt đầu ra", dang: "Duyệt phiếu đăng", hoi: "Trả lời", nhap: "Gửi dữ liệu", source: "Chờ gửi source" };
  const priorities = { 1: "Gấp", 2: "Cao", 3: "Thường", 4: "Thấp", 5: "Đã dời" };
  function priorityOf(t, date, now, alert) {
    if (deferred(t, now)) return 5;
    const manual = Math.max(1, Math.min(4, Number(t.urgency) || 3));
    const hours = (ts(date.next) - now) / HR;
    if (alert || manual === 1 || hours <= 6) return 1;
    if (manual === 2 || hours <= 24) return 2;
    return manual;
  }
  // Hành động ở bảng chỉ đi thẳng đối với duyệt để làm hoặc đầu ra thông thường.
  // Phiếu đăng và kế hoạch mở bản đầy đủ; không cho duyệt nhầm khi chưa thấy phiếu.
  function rowActions(t, r) {
    if (t.status === "loi") return [{ action: "open", label: "Xem lỗi" }];
    if (t.status === "cho" && t.room !== "nha-sep") return [
      { action: "top", label: pinned(t) ? "Bỏ ưu tiên" : "Ưu tiên lên đầu" },
      ...(rush(t) ? [] : [{ action: "rush", label: "Chạy ngay" }]),
      { action: "pause", label: "Tạm dừng" }, { action: "cancel", label: "Hủy" }];
    if (t.status === "dang-lam" && t.room !== "nha-sep") return [{ action: "pause", label: "Tạm dừng" }];
    if (t.status !== "cho-sep") return [];
    if (r.deferred) return [{ action: "undodefer", label: "Hiện lại" }];
    if (r.kind === "tulam") return [{ action: "finish", label: "Hoàn thiện", primary: true }, { action: "tomachine", label: "Để máy làm" }];
    if (r.kind === "dang") return [{ action: "open", label: "Xem phiếu để duyệt", primary: true }];
    const defer = { action: "defer", label: "Dời nhắc" };
    if (r.kind === "lam") return [{ action: "approve", label: paused(t) ? "Chạy tiếp" : "Duyệt để làm", primary: true },
      { action: "approverush", label: paused(t) ? "Chạy tiếp ngay" : "Duyệt, chạy ngay" }, defer, { action: "cancel", label: "Hủy" }];
    if (r.kind === "duyet") {
      const plan = ["tach-viec", "luu-thu-vien"].includes(pipe(t)[t.step + 1]);
      return [{ action: plan ? "open" : "approve", label: plan ? "Xem để duyệt" : "Duyệt đầu ra", primary: true },
        { action: "note", label: "Yêu cầu sửa" }, defer];
    }
    return [{ action: "note", label: ({ hoi: "Trả lời", source: "Gửi source", nhap: "Gửi dữ liệu" })[r.kind], primary: true }, defer];
  }
  function row(t, now, config, holders) {
    const date = timeline(t, now, config), k = kind(t), prep = t.outputs?._prep || {}, stage = pipe(t)[t.step] || "";
    const sourceNeeded = k === "source" || (k === "hoi" && stage === "edit-video");
    const wait = t.status === "cho" && holders ? waitingOn(t, null, holders) : [];
    let action = t.status === "cho-sep" ? (paused(t) ? "Đã tạm dừng · bấm Chạy tiếp" : words[k]) : ({ cho: "Đã xếp hàng", "dang-lam": "Đang làm", loi: "Xem lỗi" }[t.status] || "");
    if (t.status === "cho") action += (pinned(t) ? " · ưu tiên" : "") + (rush(t) ? " · chạy ngay" : "") + (wait.length ? ` · phòng chờ ${wait.map((x) => "#" + x).join(", ")} xong` : "");
    if (k === "duyet" && t.status === "cho-sep") {
      const nextRoom = pipe(t)[t.step + 1], prevRoom = pipe(t)[t.step - 1];
      if (nextRoom === "tach-viec") action += " · Tạo các việc chờ duyệt";
      if (nextRoom === "tach-video") action += " · duyệt xong mỗi video thành một việc đăng";
      if (nextRoom === "luu-thu-vien") action += " · Lưu " + ({"nghien-cuu-thang":"Nghiên cứu khách hàng", "ke-hoach-thang":"Kế hoạch tháng", "quet-doi-thu":"Đối thủ"}[prevRoom] || "vào Thư viện");
    }
    if (sourceNeeded && t.status === "cho-sep") action = (date.waitingShoot ? "Chờ quay" : "Chờ gửi source") + ": " + short(prep.source || "link thư mục footage", 75) + (date.owner ? " · " + date.owner : "");
    else if (k === "hoi" && t.status === "cho-sep") action += ": " + short(liveAsk(t), 88);
    else if (k === "nhap" && t.status === "cho-sep" && prep.source) action += ": " + short(prep.source, 88);
    if (deferred(t, now)) action = "Xem lại " + stamp(t.outputs._defer_until);
    const alert = date.noTime && t.status !== "dang-lam" ? "Nguy cơ lỡ mốc: chọn dời lịch đăng hoặc chỉnh đầu ra." : "";
    const early = (date.post && ts(date.post) >= now + DAY && (stage === "kich-ban" || k === "source" || sourceAt(t) >= t.step && sourceAt(t) >= 0 || ts(date.next) <= now + 2 * DAY)) || alert;
    const priority = priorityOf(t, date, now, alert);
    return { ...date, priority, priorityLabel: priorities[priority], deferred: deferred(t, now), urgency: t.urgency, status: t.status, id: t.id, code: "#" + t.id, brand: t.brand, title: short(t.title, 115), action, alert, early: !!early, kind: k, gate: gate(t), canApprove: readyApproval(t, now), paused: paused(t), pinned: !!pinned(t), rush: rush(t), waitingOn: wait };
  }
  // Việc đang giữa quy trình (đã qua bước đầu): gom một chỗ ở Nhà Sếp. rank nhỏ = cần anh trước.
  function stage(t) {
    if (!open(t) || !started(t)) return null;
    const a = pipe(t), k = kind(t), n = a.length, i = Math.min((t.step || 0) + 1, n);
    if (t.status === "cho-sep" && paused(t)) return { rank: 3, label: "Đã tạm dừng" };
    if (k === "tulam") return { rank: 0, label: "Anh tự làm (hạn mức thấp)" };
    if (t.status === "cho-sep" && k === "duyet") return { rank: 0, label: "Cần duyệt đầu ra" };
    if (t.status === "cho-sep" && k === "dang") return { rank: 0, label: "Cần duyệt phiếu đăng" };
    if (t.status === "cho-sep") return { rank: 1, label: "Chờ anh trả lời / gửi dữ liệu" };
    if (t.status === "loi") return { rank: 1, label: "Lỗi, cần xem" };
    if (t.boss_note) return { rank: 2, label: `Đang sửa theo ý anh · bước ${i}/${n}` };
    return { rank: 2, label: `Đang hoàn thiện · bước ${i}/${n}` };
  }
  // Tìm việc: mã (#18 / 18), tên, brand, yêu cầu, phòng hiện tại, ghi chú. Không phân biệt dấu / hoa thường.
  const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();
  function matches(t, query, roomName = (r) => r) {
    const words = fold(query).trim().split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const hay = fold([`#${t.id}`, t.title, t.brand, t.brief, roomName(t.room), t.boss_note, t.ask].join(" "));
    return words.every((w) => /^#?\d+$/.test(w) ? t.id === +w.replace("#", "") || hay.includes(w) : hay.includes(w));
  }
  // Thứ tự phòng nhận việc: việc Sếp bấm "Ưu tiên lên đầu" / "Chạy ngay" (bấm sau cùng lên trước) → thứ tự thường.
  function queueOrder(tasks, now, config) {
    const order = rows(tasks, now, config).map((r) => r.id);
    return [...tasks].sort((a, b) => (pinned(b) || 0) - (pinned(a) || 0) || order.indexOf(a.id) - order.indexOf(b.id));
  }
  function rows(tasks, now, config) {
    const holders = roomHolders(tasks);
    return tasks.filter(open).map((t) => row(t, now, config, holders)).sort((a, b) =>
      a.priority - b.priority ||
      Number(!a.alert) - Number(!b.alert) || Number(a.status !== "cho-sep") - Number(b.status !== "cho-sep") || (ts(a.next) || Infinity) - (ts(b.next) || Infinity) ||
      (ts(a.post) || Infinity) - (ts(b.post) || Infinity) || (a.urgency || 3) - (b.urgency || 3) || a.id - b.id);
  }
  // Tiến độ lượt đang chạy của một phòng (không có số thật từ Claude): ước theo thời gian.
  // Thời gian dự kiến = trung vị thời gian các lượt trước của CÙNG phòng (outputs[phòng].secs, tối đa 15 lượt gần nhất);
  // chưa có lịch sử → 10 phút. Tới 90% dự kiến thì chạy đều; quá đó chậm dần, không bao giờ tự lên 100% khi chưa xong.
  function runProgress(t, all, now) {
    const start = ts(t.locked_at) || ts(t.updated_at) || now;
    const runs = (all || []).map((x) => x.outputs?.[t.room]).filter((o) => o && Number(o.secs) > 5 && !o.lap_bang)
      .sort((a, b) => (ts(b.at) || 0) - (ts(a.at) || 0)).slice(0, 15).map((o) => Number(o.secs)).sort((a, b) => a - b);
    const mid = runs.length ? (runs.length % 2 ? runs[(runs.length - 1) / 2] : (runs[runs.length / 2 - 1] + runs[runs.length / 2]) / 2) : 600;
    const expected = Math.max(30, mid), e = Math.max(0, (now - start) / 1000), knee = 0.9 * expected;
    const pct = e <= knee ? 100 * e / expected : 90 + 9 * (1 - Math.exp(-(e - knee) / expected));
    const left = Math.round((expected - e) / 60);
    const note = e < expected ? (left <= 0 ? "sắp xong" : `còn khoảng ${left} phút`) : "lâu hơn thường lệ, đang hoàn tất";
    return { pct: Math.min(99, Math.max(1, Math.round(pct))), expected: Math.round(expected), elapsed: Math.round(e), note, samples: runs.length };
  }
  // Brand không qua Phiếu base (Sếp chốt 10/12/2026: mọi việc Step Up bỏ khâu tạo / cập nhật phiếu base).
  // fit(row) bỏ các phòng phieu-base* khỏi quy trình, dời step và hạn từng bước (_prep.han_buoc) cho khớp vị trí mới.
  const NO_BASE = new Set(["STEPUP"]);
  const isBase = (r) => /^phieu-base/.test(String(r || ""));
  const skipsBase = (brand) => NO_BASE.has(String(brand || "").toUpperCase());
  function fit(row) {
    if (!row || !skipsBase(row.brand) || !Array.isArray(row.pipeline)) return row;
    const keep = [], map = {};
    row.pipeline.forEach((r, i) => { if (!isBase(r)) { map[i] = keep.length; keep.push(r); } });
    if (keep.length === row.pipeline.length || !keep.length) return row;
    const out = { ...row, pipeline: keep };
    if (Number.isFinite(row.step)) out.step = row.pipeline.slice(0, row.step).filter((r) => !isBase(r)).length;
    const hb = row.outputs?._prep?.han_buoc;
    if (hb && typeof hb === "object") {
      const moved = Object.fromEntries(Object.entries(hb).filter(([k]) => k in map).map(([k, v]) => [String(map[k]), v]));
      out.outputs = { ...row.outputs, _prep: { ...row.outputs._prep, han_buoc: moved } };
    }
    return out;
  }
  return { hold, initial, kind, liveAsk, approve, answer, gate, row, rows, stamp, short, open, deferred, sourceAt, words, rowActions,
    started, approved, needsApproval, paused, pinned, rush, roomHolders, waitingOn, queueAction, queueOrder, stage, matches, runProgress, fit, skipsBase, isBase };
});
