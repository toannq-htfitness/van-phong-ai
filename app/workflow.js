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
  // Đường dẫn file trên PC để Sếp dán vào hộp thoại Mở của Windows (23/12/2026: "G:/Drive của tôi/…" dán vào bị báo
  // "Tên tệp không tồn tại"): dấu "\" của Windows, chữ có dấu dạng NFC. Đường dẫn không có ổ đĩa (thử nghiệm) giữ nguyên.
  const winPath = (p) => {
    if (typeof p !== "string" || !p) return p || null;
    const s = p.normalize("NFC");
    return /^[A-Za-z]:[\\/]/.test(s) ? s.replace(/\//g, "\\").replace(/\\{2,}/g, "\\") : s;
  };
  const dirOf = (p) => (typeof p === "string" && /[\\/]/.test(p) ? p.replace(/[\\/][^\\/]*$/, "") : null);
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
  // Bàn giao video (Sếp 19/12/2026): edit xong, Sếp tự đăng. Việc dừng ở ô Nhà Sếp có outputs._ban_giao
  // (buoc = vị trí ô bàn giao trong quy trình, kèm nguyên liệu đăng). Sếp đăng xong bấm Hoàn thành → bước sau chạy tiếp.
  const handoff = (t) => { const b = t.outputs?._ban_giao; return !!b && t.room === "nha-sep" && Number(b.buoc) === (t.step || 0); };
  function kind(t) {
    if (initial(t)) return "lam";
    if (selfDo(t)) return "tulam";
    if (handoff(t)) return "bangiao";
    // Câu hỏi chỉ của phòng đang giữ việc. Ở ô Nhà Sếp (bước duyệt) mà còn ask là câu cũ sót lại: bỏ qua,
    // nếu không lời nhắn của Sếp bị coi là trả lời câu cũ và việc đứng yên (#23 15/12/2026).
    if (liveAsk(t)) return "hoi";
    const a = pipe(t), prev = a[t.step - 1];
    if (t.room === "nha-sep" && prev && prev !== "nha-sep" && t.outputs?.[prev]) return a[t.step + 1] === "dang-bai-lich" ? "dang" : "duyet";
    return t.step === sourceAt(t) ? "source" : "nhap";
  }
  const readyApproval = (t, now) => t.status === "cho-sep" && !deferred(t, now) && ["lam", "duyet", "dang", "bangiao"].includes(kind(t));
  // Sếp bấm Hoàn thành ở ô bàn giao: ghi giờ Sếp xác nhận đã đăng (và link bài nếu Sếp gửi), việc đi tiếp bước sau.
  const posted = (t, now, link) => ({ ...t.outputs, _ban_giao: { ...t.outputs._ban_giao, da_dang_at: iso(now), ...(link ? { link: short(link, 2000) } : {}) } });
  // Phòng Edit video dừng ở điểm duyệt giữa chừng (long-to-shorts: bảng clip + hook, chưa có video .mp4; #147, #148
  // 23/12/2026): Sếp bấm Duyệt = cho dựng tiếp. Việc quay lại phòng Edit video kèm lời Sếp, không sang bước sau (Tách video
  // không có gì để tách). Cách đếm video giống phòng Tách video (bỏ bản _preview).
  const MAIN_VID = /\.(mp4|mov)$/i, PREVIEW_VID = /_preview\.(mp4|mov)$/i;
  const hasMainVideo = (o) => ((o && o.files) || []).some((f) => f && MAIN_VID.test(f.name || "") && !PREVIEW_VID.test(f.name || ""));
  function midway(t) {
    const prev = pipe(t)[t.step - 1];
    return t.room === "nha-sep" && prev === "edit-video" && !!t.outputs?.[prev] && kind(t) === "duyet" && !hasMainVideo(t.outputs[prev]);
  }
  const midwayNote = (note, now) => [
    `Sếp đã duyệt điểm duyệt giữa chừng (${stamp(iso(now))}). Điểm duyệt này đã xong: dựng tiếp theo bảng đã duyệt tới video .mp4 + .srt.`,
    "Dùng lại file đã có (digest, danh sách clip, tiến độ), không chép lời lại. Câu nào Sếp không ghi thì theo phương án em đề xuất.",
    ...(String(note || "").trim() ? [`Sếp chốt: ${String(note).trim()}`] : []),
  ].join("\n");
  function approve(t, now, note) {
    if (!readyApproval(t, now)) return null;
    if (kind(t) === "bangiao") return { status: "cho", boss_note: null, step: t.step + 1, outputs: posted(t, now) };
    if (midway(t)) return { status: "cho", step: t.step - 1, boss_note: midwayNote(note, now), outputs: { ...t.outputs, _reuse: true } };
    return initial(t) ? { status: "cho", boss_note: null, outputs: { ...t.outputs, _approval: "approved", _paused: null } }
      : { status: "cho", boss_note: null, step: t.step + 1 };
  }
  // Nút cũ không được duyệt nhầm bước mới; token thay khi nội dung, phiếu hoặc lịch thay đổi.
  function answer(t, text, now = Date.now()) {
    const k = kind(t);
    if (t.status !== "cho-sep" || !["hoi", "nhap", "source", "bangiao"].includes(k) || !String(text || "").trim()) return null;
    // Ô bàn giao: Sếp gửi link bài (hoặc ghi chú) = đã đăng xong; link đi tiếp cho phòng Phiếu base.
    if (k === "bangiao") return { status: "cho", step: t.step + 1, boss_note: text, outputs: posted(t, now, text) };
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
  const words = { bangiao: "Anh tự đăng · đăng xong bấm Hoàn thành", tulam: "Anh tự làm (hạn mức thấp) · bấm Hoàn thiện", lam: "Duyệt để làm", duyet: "Duyệt đầu ra", dang: "Duyệt phiếu đăng", hoi: "Trả lời", nhap: "Gửi dữ liệu", source: "Chờ gửi source" };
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
    if (r.kind === "bangiao") return [{ action: "approve", label: "Đã đăng · Hoàn thành", primary: true }, { action: "note", label: "Gửi link bài" }, { action: "defer", label: "Dời nhắc" }];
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
    if (k === "duyet" && t.status === "cho-sep" && midway(t)) action = "Duyệt điểm duyệt giữa chừng · duyệt xong phòng Edit video dựng tiếp";
    else if (k === "duyet" && t.status === "cho-sep") {
      const nextRoom = pipe(t)[t.step + 1], prevRoom = pipe(t)[t.step - 1];
      if (nextRoom === "tach-viec") action += " · Tạo các việc chờ duyệt";
      if (nextRoom === "tach-video") action += " · duyệt xong mỗi video thành một việc bàn giao anh tự đăng";
      if (nextRoom === "luu-thu-vien") action += " · Lưu " + ({"nghien-cuu-thang":"Nghiên cứu khách hàng", "ke-hoach-thang":"Kế hoạch tháng", "quet-doi-thu":"Đối thủ"}[prevRoom] || "vào Thư viện");
    }
    if (sourceNeeded && t.status === "cho-sep") action = (date.waitingShoot ? "Chờ quay" : "Chờ gửi source") + ": " + short(prep.source || "link thư mục footage", 75) + (date.owner ? " · " + date.owner : "");
    else if (k === "hoi" && t.status === "cho-sep") action += ": " + short(liveAsk(t), 88);
    else if (k === "nhap" && t.status === "cho-sep" && prep.source) action += ": " + short(prep.source, 88);
    if (deferred(t, now)) action = "Xem lại " + stamp(t.outputs._defer_until);
    const alert = date.noTime && t.status !== "dang-lam" ? "Nguy cơ lỡ mốc: chọn dời lịch đăng hoặc chỉnh đầu ra." : "";
    const early = (date.post && ts(date.post) >= now + DAY && (stage === "kich-ban" || k === "source" || sourceAt(t) >= t.step && sourceAt(t) >= 0 || ts(date.next) <= now + 2 * DAY)) || alert;
    const priority = priorityOf(t, date, now, alert);
    return { ...date, priority, priorityLabel: priorities[priority], deferred: deferred(t, now), urgency: t.urgency, status: t.status, id: t.id, code: "#" + t.id, brand: t.brand, title: shortName(t.title, t.brand).title, name: label(t), action, alert, early: !!early, kind: k, midway: midway(t), gate: gate(t), canApprove: readyApproval(t, now), paused: paused(t), pinned: !!pinned(t), rush: rush(t), waitingOn: wait };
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
  // Video Sếp tự đăng (19/12/2026): quy trình cũ "dựng → duyệt → Đăng bài → … " đổi đuôi thành "dựng → duyệt → tách video"
  // (mỗi video một việc bàn giao, Sếp tự đăng, bấm Hoàn thành rồi mới tới phiếu Base). Chỉ đổi khi việc chưa qua ô duyệt video.
  const VIDEO_KEEP = new Set(["edit-video", "design-anh", "viet-web", "viet-content"]);
  function videoTail(row) {
    const a = row && Array.isArray(row.pipeline) ? row.pipeline : null;
    if (!a) return row;
    const i = a.indexOf("edit-video");
    if (i < 0 || a[i + 1] !== "nha-sep" || (row.step || 0) > i + 1) return row;
    const rest = a.slice(i + 2);
    if (!rest.includes("dang-bai") || rest.some((r) => VIDEO_KEEP.has(r))) return row;
    const out = { ...row, pipeline: [...a.slice(0, i + 2), "tach-video"] };
    const hb = row.outputs?._prep?.han_buoc;
    if (hb && typeof hb === "object") out.outputs = { ...row.outputs, _prep: { ...row.outputs._prep, han_buoc: Object.fromEntries(Object.entries(hb).filter(([k]) => +k <= i + 1)) } };
    return out;
  }
  function fit(input) {
    const row = videoTail(input);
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
    const bg = row.outputs?._ban_giao;
    if (bg && bg.buoc in map) out.outputs = { ...(out.outputs || row.outputs), _ban_giao: { ...bg, buoc: map[bg.buoc] } };
    return out;
  }

  // ---- Trạng thái phòng cho sơ đồ văn phòng (Sếp 19/12/2026: căng tin hiện 8 người nghỉ trong khi việc đang xếp hàng) ----
  // Một phòng (hoặc nhóm phòng cùng một ngôi nhà) chỉ "trống" khi không có việc nào đang làm, xếp hàng, giữ vì hạn mức
  // hay đang hỏi anh. Việc mới chưa duyệt để làm không giữ phòng (phòng chưa được phép làm).
  //   lam: đang làm · han-muc: có việc bị giữ vì hạn mức (outputs._giu_han_muc.reset còn hạn) · cho-luot: xếp hàng chờ lượt
  //   hoi: đang chờ anh trả lời · loi: việc lỗi chờ giao lại · trong: vào căng tin.
  function roomState(codes, tasks, now = Date.now()) {
    const set = new Set(codes || []), here = (tasks || []).filter((t) => set.has(t.room) && open(t) && t.room !== "nha-sep");
    const doing = here.filter((t) => t.status === "dang-lam").length;
    const queue = here.filter((t) => t.status === "cho" && approved(t) && !deferred(t, now));
    const held = queue.filter((t) => ts(t.outputs?._giu_han_muc?.reset) > now);
    const asking = here.filter((t) => t.status === "cho-sep" && liveAsk(t)).length;
    const errs = here.filter((t) => t.status === "loi").length;
    const until = held.length ? Math.min(...held.map((t) => ts(t.outputs._giu_han_muc.reset))) : NaN;
    const state = doing ? "lam" : held.length && held.length === queue.length ? "han-muc" : queue.length ? "cho-luot" : asking ? "hoi" : errs ? "loi" : "trong";
    return { state, doing, queued: queue.length - held.length, held: held.length, asking, errs, until: iso(until) };
  }

  // ---- Quy chuẩn tên việc & báo cáo (Sếp duyệt 19/12/2026) ----
  // Tên việc: "Loại: chủ đề", tối đa khoảng 8 từ. Brand là cột riêng nên KHÔNG lặp brand trong tên,
  // không ghi thời lượng / người dẫn / chi tiết. Tên dài giữ ở dòng đầu brief:
  // "Tên đầy đủ (dùng làm tiêu đề đầu ra): …" — phòng dùng dòng đó làm tiêu đề file, tài liệu, phiếu.
  const FULL_PREFIX = "Tên đầy đủ (dùng làm tiêu đề đầu ra):";
  const FULL_RE = /^\s*Tên đầy đủ \(dùng làm tiêu đề đầu ra\):[ \t]*(.+)$/m;
  const NAME_WORDS = 8, NAME_CHARS = 60;
  const BRAND_CODES = ["HFP", "HPF", "HFA", "HFI", "TLG", "TNGG", "STEPUP", "STEP UP", "HTVN"];
  const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Bỏ mã brand lặp trong tên ("HFP · HFP · …", "[HFA] …", "… · TLG · …").
  function cleanTitle(title, brand) {
    const raw = String(title || "").replace(/\s+/g, " ").trim();
    const codes = [...new Set([brand, ...BRAND_CODES].filter(Boolean).map((b) => String(b).toUpperCase()))].map(reEsc).join("|");
    const core = `(?:${codes})(?:\\s*[x&+]\\s*(?:${codes}))*`, tag = `\\[?${core}\\]?`;
    const s = raw.replace(new RegExp(`^(?:\\[${core}\\]\\s*(?:[·:|\\-–—]\\s*)?|${core}\\s*[·:|\\-–—]\\s*)+`, "i"), "")
      .replace(new RegExp(`\\s[·|]\\s${tag}(?=\\s[·|]\\s|$)`, "gi"), "").trim();
    return s || raw;
  }
  // Tên ngắn theo quy chuẩn + tên đầy đủ (null nếu không cần giữ). Bỏ phần trong ngoặc (thời lượng, người dẫn…),
  // trừ số thứ tự dạng (1/6); quá 8 từ / 60 ký tự thì cắt ở ranh giới từ.
  function shortName(title, brand) {
    const clean = cleanTitle(title, brand);
    let s = clean.replace(/\s*\((?!\d+\/\d+\))[^)]*\)/g, "").replace(/\s+/g, " ").trim() || clean;
    const words = s.split(" ");
    if (words.length > NAME_WORDS || s.length > NAME_CHARS) {
      let out = "";
      for (const w of words) {
        const next = out ? `${out} ${w}` : w;
        if (next.split(" ").length > NAME_WORDS || next.length > NAME_CHARS - 1) break;
        out = next;
      }
      s = (out || s.slice(0, NAME_CHARS - 1)).replace(/[\s·:,;|\-–—]+$/, "") + "…";
    }
    return { title: s, full: s === clean ? null : clean };
  }
  // Tên dùng làm tiêu đề đầu ra: dòng "Tên đầy đủ" trong brief, không có thì tên việc.
  const fullTitle = (t) => { const m = FULL_RE.exec((t && t.brief) || ""); return m ? m[1].trim() : cleanTitle(t && t.title, t && t.brand); };
  // Chuẩn hóa một việc sắp tạo: tên ngắn, tên dài chuyển vào dòng đầu brief (không mất thông tin).
  function named(row) {
    if (!row || !row.title) return row;
    const { title, full } = shortName(row.title, row.brand);
    const out = { ...row, title };
    if (full && !FULL_RE.test(row.brief || "")) out.brief = `${FULL_PREFIX} ${full}\n\n${row.brief || ""}`.trim();
    return out;
  }
  // "#87 HFP · Video: VJ nữ gói 12 buổi" — brand hiện đúng một lần.
  const label = (t) => `${t.id ? "#" + t.id + " " : ""}${t.brand ? t.brand + " · " : ""}${shortName(t.title, t.brand).title}`;
  const TODO = { bangiao: "anh tự đăng, xong bấm Hoàn thành", lam: "duyệt để làm", duyet: "duyệt đầu ra", dang: "duyệt phiếu đăng", nhap: "gửi dữ liệu", tulam: "anh tự làm, xong bấm Hoàn thiện" };
  // Anh cần làm gì / lý do kẹt, một cụm ngắn.
  function todo(t, r, roomName = (k) => k) {
    if (t.status === "loi") return "lỗi: " + short(t.last_error || "không rõ", 60);
    if (t.status === "dang-lam") return "đang ở " + roomName(t.room);
    if (t.status === "cho") return "xếp hàng ở " + roomName(t.room) + (r.waitingOn && r.waitingOn.length ? ` sau ${r.waitingOn.map((x) => "#" + x).join(", ")}` : "");
    if (r.deferred) return "đã dời nhắc tới " + stamp(t.outputs._defer_until);
    if (r.paused) return "đang tạm dừng, bấm Chạy tiếp";
    if (r.kind === "source") return r.waitingShoot ? "chờ buổi quay" : "gửi source";
    if (r.kind === "hoi") return "trả lời phòng: " + short(liveAsk(t), 50);
    return TODO[r.kind] || "xem";
  }
  // Báo cáo theo quy chuẩn: 3 nhóm Cần anh duyệt / Đang làm / Kẹt, mỗi việc 1 dòng, tối đa `max` dòng.
  // Khi phải cắt: lấy Kẹt trước, rồi Cần anh duyệt, rồi Đang làm (thứ tự hiển thị vẫn theo quy chuẩn).
  function report(tasks, now, { config, roomName, max = 10 } = {}) {
    const all = rows(tasks, now, config), byId = new Map(tasks.map((t) => [t.id, t]));
    const names = ["Cần anh duyệt", "Đang làm", "Kẹt"], bucket = [[], [], []];
    for (const r of all) {
      const t = byId.get(r.id);
      const g = t.status === "loi" || (r.alert && t.status !== "cho-sep") ? 2 : t.status === "cho-sep" ? 0 : 1;
      const why = t.status !== "loi" && r.alert && t.status !== "cho-sep" ? "nguy cơ lỡ mốc, cần dời lịch hoặc chỉnh đầu ra" : todo(t, r, roomName);
      const soon = g === 0 && r.next && ts(r.next) - now <= 2 * DAY ? ` · hạn ${stamp(r.next)}` : "";
      bucket[g].push({ id: r.id, row: r, text: `${label(t)} — ${why}${soon}${g === 0 && r.alert ? " · ⚠ sắp lỡ mốc" : ""}` });
    }
    let left = max;
    const take = [2, 0, 1].reduce((m, g) => { const n = Math.max(0, Math.min(left, bucket[g].length)); left -= n; m[g] = n; return m; }, {});
    const groups = names.map((name, g) => ({ name, total: bucket[g].length, lines: bucket[g].slice(0, take[g]) }));
    const shown = groups.reduce((n, g) => n + g.lines.length, 0);
    return { groups, rows: all, total: all.length, shown, rest: all.length - shown };
  }
  // Bảng việc trong ngày (Telegram, Sếp 19/12/2026): MỘT tin dạng checklist, cập nhật tại chỗ. Việc còn mở "☐" theo 3 nhóm
  // của report(); việc Xong trong ngày (giờ Việt Nam) "☑" ở nhóm cuối. Tổng tối đa `max` dòng (quy chuẩn 10): chừa tối đa
  // 2 dòng cho việc xong, phần dư ghi "còn N việc".
  const vnDay = (ms) => new Date(ms + 7 * HR).toISOString().slice(0, 10);
  function checklist(tasks, now, { config, roomName, max = 10 } = {}) {
    const done = (tasks || []).filter((t) => t.status === "xong" && Number.isFinite(ts(t.updated_at)) && vnDay(ts(t.updated_at)) === vnDay(now))
      .sort((a, b) => ts(b.updated_at) - ts(a.updated_at));
    const live = (tasks || []).filter(open);
    const keep = Math.min(done.length, 2);
    const rep = report(live, now, { config, roomName, max: max - keep });
    const groups = rep.groups.map((g) => ({ ...g, lines: g.lines.map((x) => ({ ...x, text: "☐ " + x.text })) }));
    const doneLines = done.slice(0, keep).map((t) => ({ id: t.id, text: `☑ ${label(t)} — xong ${stamp(t.updated_at).slice(0, 5)}` }));
    groups.push({ name: "Xong hôm nay", total: done.length, lines: doneLines, done: true });
    return { groups, rest: rep.rest, doneRest: done.length - doneLines.length, open: rep.total, done: done.length, day: vnDay(now) };
  }
  // Thẻ việc 3 dòng: Mục tiêu, Đầu ra, Hạn. Chi tiết dài nằm ở phần Yêu cầu.
  function brief3(t, flowName = () => "") {
    const lines = String(t.brief || "").split(/\r?\n/).map((x) => x.replace(/^[#>*\-•\s]+/, "").trim())
      .filter((x) => x && !FULL_RE.test(x) && !/^—/.test(x));
    const goal = short(lines[0] || fullTitle(t), 140);
    const out = cleanTitle(fullTitle(t), t.brand), flow = flowName(t.pipeline || []);
    const l = t.lich_dang || {};
    const han = [t.due_at ? "xong " + stamp(t.due_at) : "", l.gio ? "đăng " + stamp(l.gio) : ""].filter(Boolean).join(" · ") || "chưa đặt";
    return { goal, output: short(out, 120) + (flow ? ` (${flow})` : ""), due: han };
  }
  return { hold, initial, kind, liveAsk, approve, answer, midway, hasMainVideo, winPath, dirOf, gate, row, rows, stamp, short, open, deferred, sourceAt, words, rowActions,
    started, approved, needsApproval, paused, pinned, rush, roomHolders, waitingOn, queueAction, queueOrder, stage, matches, runProgress, fit, skipsBase, isBase,
    cleanTitle, shortName, fullTitle, named, label, todo, report, brief3, FULL_PREFIX, handoff, videoTail, roomState, checklist };
});
