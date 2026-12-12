// Xếp việc ở Nhà Sếp: chia nhóm theo việc anh cần làm, chấm điểm ưu tiên trong nhóm.
// Điểm = 40% hạn + 40% KPI tháng + 20% mức khẩn anh đặt tay. Chỉ dùng để hiển thị; không đổi thứ tự hàng chờ của worker.
(function (root, f) {
  if (typeof module === "object" && module.exports) module.exports = f();
  else root.VPUuTien = f();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const HR = 3600000;
  const fold = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase();
  // Từ khóa khớp nguyên từ, để "ntt" không khớp nhầm giữa một từ khác.
  const has = (text, word) => {
    const w = fold(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return w && new RegExp(`(^|[^a-z0-9])${w}($|[^a-z0-9])`).test(text);
  };
  const GROUPS = [
    { id: "lam", label: "Duyệt để làm", hint: "Việc mới chờ anh cho chạy" },
    { id: "go", label: "Trả lời và gỡ vướng", hint: "Phòng đang hỏi anh hoặc gặp lỗi" },
    { id: "du-lieu", label: "Gửi dữ liệu", hint: "Phòng cần anh gửi source, link hoặc số liệu" },
    { id: "dau-ra", label: "Duyệt đầu ra", hint: "Bài, ảnh, video, kế hoạch đã làm xong chờ anh duyệt" },
    { id: "phieu", label: "Duyệt phiếu đăng", hint: "Phiếu đăng chờ anh duyệt trước khi hẹn giờ" },
    { id: "chay", label: "Đang chạy", hint: "Các phòng đang làm hoặc đang xếp hàng, anh chưa cần làm gì" },
    { id: "hoan", label: "Đã hoãn", hint: "Việc anh dời nhắc hoặc tạm dừng" },
  ];
  // r: một dòng của VPWorkflow.row (có kind, deferred, paused, status).
  function group(r) {
    if (r.deferred || r.paused) return "hoan";
    if (r.status === "loi") return "go";
    if (r.status === "cho-sep") return ({ lam: "lam", hoi: "go", nhap: "du-lieu", source: "du-lieu", duyet: "dau-ra", dang: "phieu" })[r.kind] || "go";
    return "chay";
  }
  const metricMap = (cfg) => new Map((cfg?.chi_tieu || []).map((m) => [m.ma, m]));
  // Chỉ tiêu của một việc: anh chọn tay (outputs._kpi, "" hoặc [] = không gắn) trước, sau đó mới tự đoán theo quy tắc trong kpi-thang.json.
  function metricsFor(t, cfg) {
    const all = metricMap(cfg), set = t.outputs?._kpi;
    if (set !== undefined && set !== null) return [].concat(set).filter((ma) => all.has(ma)).map((ma) => ({ ...all.get(ma), tay: true }));
    const text = fold([t.title, t.brief].join(" ")), pages = (t.lich_dang?.trang || []).map(fold), brand = String(t.brand || "").toUpperCase();
    const out = new Map();
    for (const g of cfg?.gan || []) {
      if (!all.has(g.kpi) || out.has(g.kpi)) continue;
      if (g.brand && !g.brand.includes(brand)) continue;
      if (g.trang && !pages.some((p) => g.trang.some((x) => p.includes(fold(x))))) continue;
      if (g.tu_khoa && !g.tu_khoa.some((w) => has(text, w))) continue;
      if (g.tru && g.tru.some((w) => has(text, w) || pages.some((p) => p.includes(fold(w))))) continue;
      out.set(g.kpi, { ...all.get(g.kpi), tay: false });
    }
    return [...out.values()];
  }
  // Ngày trong tháng theo giờ Việt Nam.
  function monthPace(now) {
    const d = new Date(now + 7 * HR), y = d.getUTCFullYear(), m = d.getUTCMonth();
    const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return { ky: `${y}-${String(m + 1).padStart(2, "0")}`, pct: 100 * d.getUTCDate() / days };
  }
  // Hệ số theo tiến độ: chậm nhịp 1,5 · đúng nhịp hoặc chưa có số 1 · đã đạt 0,5 · vượt 130% 0,2.
  function pace(metric, progress, now) {
    const dat = Number(progress?.dat?.[metric.ma]);
    const p = monthPace(now);
    if (!Number.isFinite(dat) || (progress?.ky && progress.ky !== p.ky)) return { f: 1, note: "chưa có số tiến độ" };
    if (dat >= 130) return { f: 0.2, note: `đã đạt ${Math.round(dat)}%` };
    if (dat >= 100) return { f: 0.5, note: `đã đạt ${Math.round(dat)}%` };
    const target = metric.kieu === "cong_don" ? p.pct : 100;
    if (dat < target * (metric.kieu === "cong_don" ? 0.9 : 0.95)) return { f: 1.5, note: `đang chậm: ${Math.round(dat)}%` };
    return { f: 1, note: `đúng nhịp: ${Math.round(dat)}%` };
  }
  function kpiPart(t, cfg, progress, now) {
    const list = metricsFor(t, cfg);
    if (!list.length) return { pts: 0, metric: null, list };
    const top = Math.max(...(cfg.chi_tieu || []).map((m) => +m.trong_so || 0), 1);
    const scored = list.map((m) => { const p = pace(m, progress, now); return { m, p, pts: Math.min(100, Math.round(100 * (+m.trong_so || 0) / top * p.f)) }; })
      .sort((a, b) => b.pts - a.pts);
    return { pts: scored[0].pts, metric: scored[0].m, note: scored[0].p.note, list };
  }
  // Hạn: quá hạn hoặc có cảnh báo lỡ mốc 100 · trong 24 giờ 80 · trong 3 ngày 50 · xa hơn 20 · chưa có hạn 10.
  function deadlinePart(r, now) {
    if (r.alert) return 100;
    const h = (Date.parse(r.next || "") - now) / HR;
    if (!Number.isFinite(h)) return 10;
    return h <= 0 ? 100 : h <= 24 ? 80 : h <= 72 ? 50 : 20;
  }
  const MANUAL = { 1: 100, 2: 70, 3: 40, 4: 10 };
  function score(t, r, cfg, progress, now) {
    const d = deadlinePart(r, now), k = kpiPart(t, cfg, progress, now), m = MANUAL[Math.max(1, Math.min(4, Number(t.urgency) || 3))];
    return { score: Math.round(0.4 * d + 0.4 * k.pts + 0.2 * m), han: d, kpi: k.pts, khan: m, metric: k.metric, note: k.note, metrics: k.list };
  }
  // Chia nhóm và xếp trong nhóm: điểm cao trước; bằng điểm thì giữ thứ tự sẵn có của bảng.
  function arrange(rows, byId, cfg, progress, now) {
    const scored = rows.map((r, i) => ({ ...r, i, group: group(r), uu: score(byId.get(r.id) || r, r, cfg, progress, now) }));
    return GROUPS.map((g) => ({ ...g, rows: scored.filter((r) => r.group === g.id).sort((a, b) => b.uu.score - a.uu.score || a.i - b.i) }));
  }
  // Trọng số, mục tiêu (tư liệu "KPI tháng") và tiến độ (tư liệu "Tiến độ KPI") nằm trong Thư viện, không nằm trong kho công khai.
  // Nội dung tư liệu là một khối JSON: KPI tháng = { ky, bo, trang_thai, trong_so: {ma: %}, muc_tieu: {ma: "…"} };
  // Tiến độ KPI = { ky, cap_nhat, dat: {ma: % đạt so với mục tiêu} }.
  function readDoc(docs, re) {
    const d = (docs || []).filter((x) => re.test(fold(x.title).trim())).sort((a, b) => (Date.parse(b.updated_at || "") || 0) - (Date.parse(a.updated_at || "") || 0))[0];
    if (!d) return null;
    const m = String(d.content || "").match(/\{[\s\S]*\}/);
    try { return m ? { ...JSON.parse(m[0]), _at: d.updated_at || null } : { _loi: true }; } catch { return { _loi: true }; }
  }
  function config(base, docs) {
    const set = readDoc(docs, /^kpi thang/), dat = readDoc(docs, /^tien do kpi/);
    if (!base || !set || set._loi) return { cfg: null, dat: dat?._loi ? null : dat, set };
    const w = set.trong_so || {}, goal = set.muc_tieu || {};
    const chi_tieu = (base.chi_tieu || []).map((m) => ({ ...m, trong_so: +w[m.ma] || 0, muc_tieu: goal[m.ma] || "" })).filter((m) => m.trong_so > 0);
    return { cfg: { ...base, chi_tieu, ky: set.ky || null, bo: set.bo || "", trang_thai: set.trang_thai || "" }, dat: dat?._loi ? null : dat, set };
  }
  return { config, GROUPS, group, metricsFor, pace, score, arrange, deadlinePart, monthPace };
});
