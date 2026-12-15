// Tony — thư ký văn phòng: xếp việc chờ Sếp theo độ gấp thật, gom cảnh báo của các phòng, nhắc nhịp làm việc
// (buổi quay T3 / T5, họp thứ 6, săn xu hướng Chủ nhật, kế hoạch tháng ngày 25, học kiến thức hằng tuần).
// Chỉ tính toán, không gọi Claude. App và worker dùng chung file này. Giờ Việt Nam (UTC+7).
(function (root) {
  const VN = 7 * 3600e3, H = 3600e3, D = 864e5;
  const FINAL = ["xong", "huy"];
  const THU = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];

  const vn = (ms) => { const d = new Date(ms + VN); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay() || 7, h: d.getUTCHours(), mi: d.getUTCMinutes() }; };
  const p2 = (n) => String(n).padStart(2, "0");
  const dd = (ms) => { const p = vn(ms); return `${p2(p.d)}/${p2(p.m)}`; };
  const dayKey = (ms) => { const p = vn(ms); return `${p.y}-${p2(p.m)}-${p2(p.d)}`; };
  const when = (ms, now) => {
    const p = vn(ms), t = `${p2(p.h)}:${p2(p.mi)}`;
    if (dayKey(ms) === dayKey(now)) return `${t} hôm nay`;
    if (dayKey(ms) === dayKey(now + D)) return `${t} mai`;
    return `${t} ${THU[p.dow]} ${dd(ms)}`;
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  const ts = (iso) => (iso ? Date.parse(iso) : NaN);

  function kindOf(t) {
    if (t.status === "cho-sep" && t.outputs && t.outputs._tu_lam && t.outputs._tu_lam.room === t.room) return "tulam";
    if (t.ask && t.room !== "nha-sep") return "hoi"; // ask sót lại ở bước duyệt không tính (#23 15/12/2026)
    const prev = (t.pipeline || [])[t.step - 1];
    return t.room === "nha-sep" && prev && t.outputs && t.outputs[prev] ? "duyet" : "nhap";
  }
  const KIND = { tulam: "anh tự làm (hạn mức thấp)", duyet: "chờ duyệt", hoi: "chờ trả lời", nhap: "chờ dữ liệu" };

  // Bài có giờ đăng mà chưa lên lịch xong.
  function postPending(t) {
    const g = ts(t.lich_dang && t.lich_dang.gio);
    if (isNaN(g) || FINAL.includes(t.status)) return null;
    if (!(t.pipeline || []).includes("dang-bai-lich") || (t.outputs && t.outputs["dang-bai-lich"])) return null;
    return g;
  }

  // Điểm ưu tiên cho việc chờ Sếp + lý do (để Sếp biết vì sao nên làm trước).
  function score(t, now) {
    const reasons = [];
    let s = { 1: 100, 2: 60, 3: 30, 4: 10 }[t.urgency] || 20;
    const waitedH = (now - ts(t.updated_at || t.created_at)) / H;
    if (waitedH > 0) s += Math.min(waitedH, 72) / 2;
    if (waitedH >= 24) reasons.push(`chờ ${Math.floor(waitedH / 24)} ngày`);
    const g = postPending(t);
    if (g) {
      if (g < now) { s += 150; reasons.push(`lỡ giờ đăng ${when(g, now)}`); }
      else if (g - now < 24 * H) { s += 120; reasons.push(`đăng ${when(g, now)}`); }
      else if (g - now < 48 * H) { s += 70; reasons.push(`đăng ${when(g, now)}`); }
    }
    const due = ts(t.due_at);
    if (!isNaN(due)) {
      if (due < now) { s += 80; reasons.push("quá hạn"); }
      else if (due - now < 24 * H) { s += 50; reasons.push(`hạn ${when(due, now)}`); }
    }
    const nx = (t.pipeline || [])[t.step + 1];
    if (nx === "tach-viec") { s += 40; reasons.push("duyệt xong mới tạo được việc"); }
    if (nx === "dang-bai-lich") reasons.push("phiếu đăng");
    if (kindOf(t) !== "duyet") { s += 20; reasons.push("phòng đang đứng chờ"); }
    return { score: Math.round(s), reasons };
  }

  function rank(tasks, now) {
    return tasks.filter((t) => t.status === "cho-sep")
      .map((t) => ({ t, ...score(t, now) }))
      .sort((a, b) => b.score - a.score || a.t.id - b.t.id);
  }

  // Cảnh báo của các phòng.
  function alerts(tasks, now) {
    const live = tasks.filter((t) => !FINAL.includes(t.status));
    return {
      errors: live.filter((t) => t.status === "loi"),
      overdue: live.filter((t) => t.status !== "loi" && t.status !== "cho-sep" && ts(t.due_at) < now),
      stuck: live.filter((t) => t.status === "cho" && t.room !== "nha-sep" && now - ts(t.updated_at || t.created_at) > 24 * H),
      posts: live.filter((t) => t.status !== "cho-sep" && t.status !== "loi")
        .map((t) => ({ t, at: postPending(t) })).filter((x) => x.at && x.at - now < 36 * H).sort((a, b) => a.at - b.at),
    };
  }

  // Nhịp làm việc Sếp chốt: thiếu việc nào thì nhắc, kèm nút tạo nhanh.
  function cadence(tasks, now, opt = {}) {
    const brands = opt.brands || ["HFA", "HFP", "TLG"];
    const p = vn(now), out = [];
    const recent = (days, test) => tasks.filter((t) => t.status !== "huy" && now - ts(t.created_at) < days * D && test(t));
    const has = (flow) => (t) => JSON.stringify(t.pipeline) === JSON.stringify(flow);
    const flowOf = (ma) => (opt.pipelines || []).find((f) => f.ma === ma);
    const missing = (ma, days, list) => {
      const f = flowOf(ma); if (!f) return [];
      const done = new Set(recent(days, has(f.buoc)).map((t) => t.brand));
      return list.filter((b) => !done.has(b));
    };
    // Họp thứ 6: nhắc từ trưa thứ 5 tới hết thứ 6.
    if ((p.dow === 4 && p.h >= 12) || p.dow === 5) {
      const m = missing("hop-tuan", 4, brands);
      if (m.length) out.push({ flow: "hop-tuan", brands: m, text: `Họp thứ 6: chưa có báo cáo + kế hoạch tuần cho ${m.join(", ")}` });
    }
    // Săn xu hướng: trưa thứ 7 tới hết Chủ nhật.
    if ((p.dow === 6 && p.h >= 12) || p.dow === 7) {
      const b = opt.trendBrand || brands[0];
      if (missing("xu-huong", 3, [b]).length && !recent(3, (t) => (t.pipeline || [])[0] === "xu-huong").length) out.push({ flow: "xu-huong", brands: [b], text: "Chủ nhật: chưa săn 2 topic xu hướng cho tuần sau" });
    }
    // Kế hoạch tháng: trưa ngày 24 tới hết ngày 26.
    if ((p.d === 24 && p.h >= 12) || p.d === 25 || p.d === 26) {
      const m = missing("ke-hoach-thang", 6, brands);
      if (m.length) out.push({ flow: "ke-hoach-thang", brands: m, text: `Ngày 25: chưa nghiên cứu + lập kế hoạch tháng sau cho ${m.join(", ")}` });
    }
    // Học kiến thức mới: mỗi tuần một lần, nhắc từ thứ 2.
    if (p.dow <= 3 && !recent(7, (t) => (t.pipeline || [])[0] === "hoc-kien-thuc").length && flowOf("hoc-kien-thuc")) {
      out.push({ flow: "hoc-kien-thuc", brands: [opt.trendBrand || brands[0]], text: "Tuần này chưa học kiến thức mới (kênh học content → tối ưu skill)" });
    }
    // Buổi quay: hôm nay hoặc mai là T3 / T5.
    const shoot = (opt.shootDays || [2, 4]);
    for (const [off, word] of [[0, "Hôm nay"], [1, "Mai"]]) {
      const q = vn(now + off * D);
      if (!shoot.includes(q.dow) || (off === 0 && p.h >= 18)) continue;
      const kb = tasks.filter((t) => t.status !== "huy" && (t.pipeline || []).includes("kich-ban") && now - ts(t.created_at) < 14 * D && !(t.outputs && t.outputs["edit-video"]));
      const ok = kb.filter((t) => t.step > (t.pipeline || []).indexOf("kich-ban") + 1).length;
      out.push({ info: true, text: `${word} (${THU[q.dow]} ${dd(now + off * D)}) có buổi quay: ${kb.length ? `${ok}/${kb.length} kịch bản đã duyệt` : "chưa có kịch bản nào"}` });
      break;
    }
    return out;
  }

  // Tên + yêu cầu cho việc Thư ký tạo theo nhịp.
  function newTask(flow, brand, now, pipelines) {
    const f = (pipelines || []).find((x) => x.ma === flow);
    if (!f) return null;
    const p = vn(now);
    const fri = now + ((5 - p.dow + 7) % 7) * D, mon = now + ((8 - p.dow) % 7 || 7) * D;
    const nm = p.m === 12 ? `01/${p.y + 1}` : `${p2(p.m + 1)}/${p.y}`;
    const title = {
      "hop-tuan": `Họp thứ 6 ${dd(fri)} · ${brand}`,
      "xu-huong": `Săn xu hướng cho tuần ${dd(mon)}`,
      "ke-hoach-thang": `Kế hoạch tháng ${nm} · ${brand}`,
      "hoc-kien-thuc": `Học kiến thức mới · ${dd(now)}`,
    }[flow] || `${f.ten} · ${dd(now)}`;
    return { title, brand, urgency: 2, pipeline: f.buoc, brief: `Tony tạo theo nhịp làm việc (${f.ten}). Làm theo mặc định của phòng.` };
  }

  // Bản tin cho Telegram (HTML) + nút bấm.
  function digest({ tasks, now, meta = {}, slot = "" }) {
    const roomName = (k) => (meta.rooms && meta.rooms[k] ? meta.rooms[k].name : k);
    const ranked = rank(tasks, now), a = alerts(tasks, now), cad = cadence(tasks, now, meta.thuKy || {});
    const doing = tasks.filter((t) => t.status === "dang-lam"), queued = tasks.filter((t) => t.status === "cho" && t.room !== "nha-sep");
    const doneDay = tasks.filter((t) => t.status === "xong" && now - ts(t.updated_at) < 24 * H);
    const line = (t) => `#${t.id} ${esc(t.title)} · ${esc(t.brand)}`;
    const L = [`🗂 <b>Tony${slot ? " · " + esc(slot) : ""}</b> — ${dd(now)}`];
    L.push("", `<b>Việc của anh: ${ranked.length}</b>`);
    if (!ranked.length) L.push("Không có việc nào chờ anh.");
    ranked.slice(0, 6).forEach((x, i) => L.push(`${i + 1}. ${line(x.t)} — ${KIND[kindOf(x.t)]}${x.reasons.length ? ` <i>(${esc(x.reasons.join(", "))})</i>` : ""}`));
    if (ranked.length > 6) L.push(`… và ${ranked.length - 6} việc nữa`);
    const warn = [];
    a.posts.forEach((x) => warn.push(`⏰ Bài đăng ${when(x.at, now)} chưa lên lịch: ${line(x.t)} — đang ở ${esc(roomName(x.t.room))}`));
    a.errors.slice(0, 4).forEach((t) => warn.push(`❌ Lỗi ở ${esc(roomName(t.room))}: ${line(t)}`));
    a.overdue.slice(0, 4).forEach((t) => warn.push(`⌛ Quá hạn: ${line(t)} — đang ở ${esc(roomName(t.room))}`));
    if (a.stuck.length) warn.push(`🐢 ${a.stuck.length} việc xếp hàng quá 24 giờ (phòng bận hoặc văn phòng đang nghỉ)`);
    if (warn.length) L.push("", "<b>Các phòng</b>", ...warn);
    L.push("", `Đang làm ${doing.length} · xếp hàng ${queued.length} · xong 24 giờ qua ${doneDay.length}`);
    if (cad.length) L.push("", "<b>Nhịp làm việc</b>", ...cad.map((c) => `${c.info ? "📅" : "📌"} ${esc(c.text)}`));
    const buttons = [];
    const xem = ranked.slice(0, 6).map((x) => ({ text: `Xem #${x.t.id}`, callback_data: `xem:${x.t.id}` }));
    for (let i = 0; i < xem.length; i += 3) buttons.push(xem.slice(i, i + 3));
    const lai = a.errors.slice(0, 3).map((t) => ({ text: `Giao lại #${t.id}`, callback_data: `lai:${t.id}` }));
    if (lai.length) buttons.push(lai);
    const tao = cad.filter((c) => !c.info).flatMap((c) => c.brands.map((b) => ({ text: `Tạo: ${c.flow === "hop-tuan" ? "Họp T6" : c.flow === "xu-huong" ? "Xu hướng" : c.flow === "ke-hoach-thang" ? "KH tháng" : "Học KT"}${c.flow === "hop-tuan" || c.flow === "ke-hoach-thang" ? " " + b : ""}`, callback_data: `tao:${c.flow}:${b}` })));
    for (let i = 0; i < tao.length; i += 3) buttons.push(tao.slice(i, i + 3));
    return { text: L.join("\n"), buttons, ranked, alerts: a, cadence: cad };
  }

  const api = { score, rank, alerts, cadence, digest, newTask, kindOf, when, dayKey, vn };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ThuKy = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
