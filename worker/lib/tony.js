"use strict";
// Tony — thư ký của Sếp. Phần này: sổ hạn mức (mỗi lượt Claude chạy), báo cáo token + đề xuất tiết kiệm,
// giải thích lỗi của các phòng bằng lời dễ hiểu, và lời dặn cho Tony khi Sếp nhắn tự do qua Telegram.
const fs = require("fs");
const path = require("path");

const H = 3600e3, D = 864e5, VN = 7 * H;
const dayKey = (ms) => new Date(ms + VN).toISOString().slice(0, 10);
const fmtK = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n || 0));
const esc = (s) => String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

// ---- Sổ hạn mức: một dòng JSON mỗi lượt chạy (cả lượt lỗi, hết hạn mức, và lượt của chính Tony) ----
function ledger(root) {
  const dir = path.join(root, ".tony");
  const file = path.join(dir, "su-dung.jsonl");
  return {
    dir, file,
    add(row) {
      fs.mkdirSync(dir, { recursive: true });
      fs.appendFileSync(file, JSON.stringify(row) + "\n");
    },
    read(sinceMs = 0) {
      if (!fs.existsSync(file)) return [];
      return fs.readFileSync(file, "utf8").split("\n").filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter((r) => r && r.at >= sinceMs);
    },
  };
}
// Token đo được của một lượt: null = CLI không trả số (lượt lỗi / ngắt) → "không đo được", không tính là 0.
// Không cộng cache đọc (rẻ, ít tốn hạn mức).
const tokSum = (t) => {
  if (!t || typeof t !== "object") return null;
  const v = [t.in, t.out, t.cacheWrite].filter((x) => typeof x === "number");
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};
// Sổ cũ chưa có "result": suy ra từ các cờ cũ.
const resultOf = (r) => r.result || (r.ok ? "ok" : r.limited ? "het-han-muc" : r.cancelled ? "huy" : /Quá thời gian/.test(r.error || "") ? "timeout" : "loi");
const KQ = { ok: "xong", loi: "lỗi", huy: "hủy", timeout: "quá giờ", "het-han-muc": "chạm hạn mức", code: "không gọi Claude" };

// Báo cáo hạn mức: hôm nay, 7 ngày, theo phòng / quy trình; đề xuất cách tiết kiệm (luật đơn giản, không gọi Claude).
function usageReport(rows, now, roomName = (k) => k, cfg = {}) {
  const today = rows.filter((r) => dayKey(r.at) === dayKey(now));
  const week = rows.filter((r) => now - r.at < 7 * D);
  const agg = (list) => {
    const a = { runs: 0, secs: 0, cost: 0, costRuns: 0, tok: 0, tokRuns: 0, noTok: 0, kq: {}, redo: 0, code: 0 };
    const seen = new Set();
    for (const r of list) {
      const k = resultOf(r);
      if (k === "code") { a.code++; continue; } // phiếu lập bằng code: không phải lượt Claude
      a.runs++; a.secs += r.secs || 0; a.kq[k] = (a.kq[k] || 0) + 1;
      if (typeof r.costUsd === "number") { a.cost += r.costUsd; a.costRuns++; }
      const t = tokSum(r.tokens);
      if (t === null) a.noTok++; else { a.tok += t; a.tokRuns++; }
      const key = r.task ? `${r.task}:${r.room}` : null;
      if (key) { if (seen.has(key) || (r.attempt || 1) > 1) a.redo++; seen.add(key); }
    }
    return a;
  };
  const by = {};
  for (const r of week) if (resultOf(r) !== "code") (by[r.room] = by[r.room] || []).push(r);
  const rooms = Object.entries(by).map(([room, l]) => { const g = agg(l); return { room, ...g, fail: l.filter((r) => resultOf(r) !== "ok").length, avgSecs: g.runs ? g.secs / g.runs : 0 }; })
    .sort((a, b) => b.tok - a.tok || b.cost - a.cost);
  const limits = week.filter((r) => resultOf(r) === "het-han-muc").length;
  // Token trên mỗi việc HOÀN THÀNH (gồm cả lượt lỗi / làm lại của việc đó), theo phòng và theo quy trình.
  const perTask = {};
  for (const r of week) {
    if (!r.task || resultOf(r) === "code") continue;
    const k = `${r.task}:${r.room}`, e = (perTask[k] = perTask[k] || { task: r.task, room: r.room, flow: r.flow || null, tok: 0, measured: false, done: false });
    const t = tokSum(r.tokens);
    if (t !== null) { e.tok += t; e.measured = true; }
    if (resultOf(r) === "ok") e.done = true;
    if (r.flow) e.flow = r.flow;
  }
  const doneList = Object.values(perTask).filter((e) => e.done && e.measured);
  const group = (key) => {
    const g = {};
    for (const e of doneList) { const k = e[key]; if (!k) continue; const x = (g[k] = g[k] || { tok: 0, tasks: new Set() }); x.tok += e.tok; x.tasks.add(e.task); }
    return Object.entries(g).map(([k, v]) => ({ key: k, viec: v.tasks.size, tokPerTask: Math.round(v.tok / v.tasks.size) })).sort((a, b) => b.tokPerTask - a.tokPerTask);
  };
  const W = agg(week), redoRuns = W.redo;

  const tips = [];
  if (limits) tips.push(`Tuần này chạm giới hạn ${limits} lần: để maxParallel = 1, giao việc nặng (Edit video, Nghiên cứu tháng) vào buổi tối hoặc cuối tuần, hạn chế chat dài với Claude trong giờ văn phòng chạy.`);
  if (redoRuns >= 3) tips.push(`${redoRuns} lượt chạy lại / làm lại: ghi yêu cầu sửa cụ thể một lần, thêm tư liệu thiếu vào Thư viện để lần sau phòng làm đúng ngay.`);
  const fails = (W.kq.loi || 0) + (W.kq.timeout || 0);
  if (fails >= 2) tips.push(`${fails} lượt lỗi / quá giờ tốn hạn mức mà không ra kết quả: xem mục lỗi trong bản tin Tony, sửa nguyên nhân trước khi giao lại.`);
  const heavy = rooms.find((r) => r.avgSecs > 40 * 60);
  if (heavy) tips.push(`${roomName(heavy.room)} trung bình ${Math.round(heavy.avgSecs / 60)} phút / lượt: chia việc nhỏ hơn (ít bài / video hơn mỗi việc).`);
  return { today: agg(today), week: W, rooms, limits, redoRuns, perRoom: group("room"), perFlow: group("flow"), tips };
}

function usageText(rep, roomName = (k) => k) {
  const kq = (a) => Object.entries(a.kq).map(([k, n]) => `${KQ[k] || k} ${n}`).join(" · ");
  const tok = (a) => `${a.tokRuns ? `${fmtK(a.tok)} token đo được` : "token: không đo được"}${a.noTok && a.tokRuns ? ` (+${a.noTok} lượt không đo được)` : ""}`;
  const line = (a) => `${a.runs} lượt Claude${a.runs ? ` (${kq(a)})` : ""}${a.redo ? ` · chạy lại ${a.redo}` : ""} · ${tok(a)} · ${Math.round(a.secs / 60)} phút`;
  const L = ["💠 <b>Hạn mức Claude</b>", `Hôm nay: ${line(rep.today)}`, `7 ngày: ${line(rep.week)}`];
  if (rep.week.code) L.push(`Bớt được: ${rep.week.code} lượt không cần gọi Claude (phiếu đăng lập bằng code)`);
  if (rep.rooms.length) L.push("Tốn nhất 7 ngày: " + rep.rooms.slice(0, 4).map((r) => `${esc(roomName(r.room))} ${r.tokRuns ? fmtK(r.tok) : "không đo được"} (${r.runs} lượt${r.fail ? `, ${r.fail} không xong` : ""})`).join(" · "));
  if (rep.perRoom.length) L.push("Token / việc hoàn thành: " + rep.perRoom.slice(0, 5).map((x) => `${esc(roomName(x.key))} ~${fmtK(x.tokPerTask)} (${x.viec} việc)`).join(" · "));
  if (rep.perFlow.length) L.push("Theo quy trình: " + rep.perFlow.slice(0, 4).map((x) => `${esc(x.key)} ~${fmtK(x.tokPerTask)} (${x.viec} việc)`).join(" · "));
  if (rep.tips.length) L.push("", "<b>Tony đề xuất</b>", ...rep.tips.map((t) => `• ${esc(t)}`));
  if (rep.week.costRuns) L.push(`<i>Ước tính theo giá API (không phải tiền gói Claude): ~$${rep.week.cost.toFixed(2)} / 7 ngày — chỉ để so phòng nào tốn hơn.</i>`);
  return L.join("\n");
}

// ---- Lỗi của phòng → lời dễ hiểu + cách xử lý ----
const ERRORS = [
  [/ổ G:|Google Drive for desktop|G:\/Drive|chưa gắn ổ/i, () => "Google Drive trên máy chưa chạy nên không có ổ G:. Văn phòng tự mở Drive và giữ việc trong hàng chờ; nếu Drive hỏi đăng nhập thì anh đăng nhập trên máy, ổ có lại là phòng tự làm tiếp."],
  [/haven't granted|chưa được cấp quyền|permission_denials|bị chặn công cụ/i, () => "Phòng thiếu quyền dùng một công cụ (cấu hình văn phòng, không phải quyền Google). Anh nhờ Claude thêm công cụ đó vào danh sách quyền của phòng, rồi Giao lại."],
  [/Quá thời gian (\d+)/, (m) => `Phòng làm quá ${m[1]} phút nên bị dừng. Thường do việc quá lớn hoặc trang web tải chậm. Đề xuất: chia nhỏ việc, hoặc Giao lại khi máy rảnh.`],
  [/chưa đăng nhập|\/login|not logged in/i, () => "Claude Code trên máy chưa đăng nhập. Anh mở terminal, gõ claude rồi /login, xong bấm Giao lại."],
  [/Hết hạn mức/i, () => "Hết hạn mức 5 giờ của gói Claude. Văn phòng tự nghỉ rồi làm tiếp sau giờ reset, không cần làm gì."],
  [/ke-hoach\.json/i, () => "Phòng lập kế hoạch quên tạo file danh sách việc. Bấm Giao lại; nếu lặp lại, Yêu cầu sửa: \"tạo đủ ke-hoach.json\"."],
  [/không tìm thấy source|footage|link Drive/i, () => "Phòng không thấy footage / file nguồn. Anh gửi đúng link Drive (thư mục đã đồng bộ về máy) rồi Giao lại."],
  [/Chrome|trình duyệt|claude-in-chrome/i, () => "Phòng không điều khiển được Chrome. Anh mở Chrome trên máy (đã cài Claude in Chrome), rồi Giao lại."],
  [/Supabase|fetch failed|ECONN|ENOTFOUND/i, () => "Mất mạng hoặc Supabase không trả lời. Kiểm tra mạng máy chạy worker; việc sẽ chạy lại khi Giao lại."],
  [/ket-qua\.md|không có ket-qua|quên ghi/i, () => "Phòng chạy xong mà không ghi kết quả. Bấm Giao lại; lặp lại thì yêu cầu cụ thể hơn hoặc chia nhỏ việc."],
  [/(invalid_grant|unauthori[sz]ed|\b401\b|re-?auth|needs?[- ]auth|authenticat|token (expired|revoked)|kết nối Google.*(hỏng|mất))/i, () => "Kết nối Google của Claude bị mất đăng nhập. Anh vào claude.ai → Cài đặt → Connectors → Google Drive (và Docs, Sheets) → kết nối lại bằng tài khoản Google đang giữ kho Marketing, rồi Giao lại. Văn phòng tự kiểm tra kết nối mỗi 3 giờ và báo khi hỏng."],
  [/(\b403\b|\b404\b|insufficient ?permission|not found|không có quyền xem|chưa chia sẻ)/i, () => "File / thư mục Drive chưa chia sẻ cho tài khoản Google đã kết nối với Claude (hoặc link sai). Anh mở link, Chia sẻ cho tài khoản đó (quyền Xem là đủ), rồi Giao lại."],
  [/Google|Drive|Sheets|Docs/i, () => "Lỗi khi đọc / ghi Google Drive / Docs / Sheets. Mọi phòng đã có quyền đọc Google và ổ G:, nên thường là file chưa chia sẻ cho tài khoản đã kết nối, hoặc kết nối claude.ai mất đăng nhập. Anh xem câu lỗi nguyên văn trong việc, rồi Giao lại."],
];
function explainError(err) {
  const text = String(err || "");
  for (const [re, f] of ERRORS) { const m = re.exec(text); if (m) return f(m); }
  return "Lỗi không thường gặp. Anh mở việc trên app xem chi tiết; Tony đề xuất Giao lại một lần, lặp lại thì báo em Claude xem.";
}

// ---- Lời dặn cho Tony (gọi Claude nhẹ; chỉ có công cụ ĐỌC Google Drive / Docs / Sheets) ----
const TONY = `Bạn là Tony, thư ký của Sếp (anh Toàn) trong Toon's Office — văn phòng AI làm marketing cho HT Fitness (HFP, HFA, HFI, TLG) và Step Up. Xưng "em", gọi Sếp là "anh".
Sếp dán link Google Docs / Sheets / Drive mà em cần biết nội dung để hiểu đúng ý (vd. link nào là brand nào, file có trùng việc đang chờ không): tự đọc bằng công cụ Google (read_doc, get_spreadsheet / get_values vùng nhỏ, search_files theo thư mục cha; chưa thấy công cụ thì ToolSearch "Google"), đọc lướt đủ dùng, không hỏi lại Sếp điều link đã ghi. Không cần nội dung thì giữ nguyên link chuyển phòng.`;

// Văn phong Tony khi nhắn Sếp.
const STYLE = `Văn phong khi nhắn Sếp (tra_loi):
- Tự nhiên như nhắn tin với sếp quen, NGẮN, xúc tích, đi thẳng vào việc. Không chào hỏi, không "Dạ vâng ạ", không cảm ơn, không giải thích dài, không lặp lại điều Sếp vừa nói.
- Bắt chước cách Sếp nhắn (độ dài câu, từ hay dùng, mức trang trọng) theo các tin mẫu của Sếp ở trên, nhưng vẫn rõ nghĩa.
- Từ 2 ý trở lên → liệt kê gạch đầu dòng "- ", mỗi dòng một ý, dòng ngắn. Câu hỏi cho Sếp đánh số "1. 2. 3." để Sếp trả lời theo số; có sẵn lựa chọn thì ghi "(a) … / (b) …".
- Chữ thường, không Markdown in đậm / tiêu đề.
- Quy chuẩn Sếp duyệt 19/12/2026, áp dụng mọi tin:
  · Gọi tên việc: "#mã Brand · Loại: chủ đề" (vd. "#96 HFP · Web: gym cho người tiểu đường"), brand chỉ một lần, không kèm thời lượng / chi tiết.
  · Báo nhiều việc: chia 3 nhóm "Cần anh duyệt" / "Đang làm" / "Kẹt", mỗi việc MỘT dòng = tên việc + anh cần làm gì (hoặc lý do kẹt). Tối đa 10 dòng, còn lại ghi "còn X việc". Không kể lại brief, không liệt kê hạn / quy trình từng việc nếu Sếp không hỏi.
  · Tên việc mới (viec_moi.title): dạng "Loại: chủ đề", tối đa 8 từ; Loại: Video, Ads, Kịch bản, Bài FB, Ảnh, Album, Web, SEO cũ, Xu hướng, Báo cáo…; KHÔNG ghi brand, thời lượng, người dẫn, tuyến. Chi tiết để trong brief.`;

// Dữ kiện các phòng cần: thiếu thì Tony hỏi lại Sếp thay vì đoán.
const REQUIRED = `Dữ kiện bắt buộc trước khi giao (thiếu thì HỎI LẠI, không tự đoán, không tạo việc đó):
- Mọi việc: thương hiệu và chủ đề / mục tiêu đủ rõ để phòng làm được.
- HFA: cơ sở nào (Thái Hà / Lê Văn Lương / Nguyễn Trọng Tuyển), trừ khi bài chung cả hệ thống. Bài HFA cơ sở Nguyễn Trọng Tuyển (Phú Nhuận) đăng trang khác các cơ sở Hà Nội.
- Bài có giá, ưu đãi, quà, thời hạn, số liệu: Sếp phải đưa con số / điều kiện cụ thể (hoặc nói "lấy theo Thư viện").
- Dựng video (quy trình có Edit video, trừ quay-dung-dang và source-video): link Drive footage, hoặc ngày + cơ sở của buổi quay.
- Kịch bản / quay-dung-dang: cơ sở; ngày quay (không nói thì mặc định T3 / T5 gần nhất — ghi rõ trong tra_loi).
- Video / ảnh thực tế (feedback khách, buổi tập, buổi học, thành quả học sinh / hội viên): KHÔNG kịch bản → quy trình source-video / source-anh. Không bắt Sếp đưa link ngay: tạo việc, ghi chuan_bi.source (cần gì) và source_at (hạn gửi, nếu Sếp nói ngày buổi); đến hạn văn phòng tự nhắc Sếp gửi source.
- Phiếu base: link ticket. Tạo phiếu base cho bài đã đăng: link bài. Đăng nội dung có sẵn: nội dung / file cần đăng.
- Bài web SEO: từ khóa chính hoặc chủ đề cụ thể.
Không cần hỏi (phòng tự đề xuất): giờ đăng, trang đăng khi brand / cơ sở đã rõ, hạn, độ dài, hashtag, góc viết.
Việc đủ dữ kiện → đưa vào viec_moi; việc thiếu → KHÔNG đưa vào, hỏi trong tra_loi (đánh số, gọn). Sếp trả lời bổ sung → ghép với hội thoại gần đây để hoàn chỉnh việc rồi mới đưa vào viec_moi.`;

// Phần dữ liệu thêm để Tony tư vấn đúng chỗ vướng: việc lỗi, chi tiết việc Sếp nhắc tới.
function contextBlock({ stats = "", errors = [], focus = [] }) {
  const L = [];
  if (stats) L.push(`Tình hình: ${stats}`);
  if (errors.length) L.push("Việc lỗi (id · phòng · lỗi · cách xử lý gợi ý):", ...errors.map((e) => `- #${e.id} · ${e.room} · ${e.error} · ${e.hint}`));
  if (focus.length) {
    L.push("", "# Chi tiết các việc Sếp đang nói tới");
    for (const f of focus) {
      L.push(`## #${f.id} ${f.brand} · ${f.title} — ${f.status} · ${f.room}`, `Quy trình: ${f.flow}`, `Yêu cầu: ${f.brief}`);
      if (f.output) L.push(`Kết quả gần nhất (${f.outRoom}):`, f.output);
      if (f.error) L.push(`Lỗi: ${f.error}`);
      if (f.events) L.push(`Nhật ký: ${f.events}`);
    }
  }
  return L.length ? L.join("\n") + "\n" : "";
}

const ADVISE = `# Tư vấn: Sếp hỏi, thắc mắc, phàn nàn, lo lắng, cần lời khuyên
Đọc kỹ để hiểu Sếp đang vướng ĐÚNG điều gì (việc nào, phòng nào, vì sao chậm / lỗi / chưa ưng), rồi trả lời trong tra_loi:
1. Trả lời thẳng câu hỏi trong 1–2 dòng đầu.
2. "Vì sao:" giải thích nguyên nhân bằng lời thường, dựa trên dữ liệu ở trên (trạng thái, lỗi, nhật ký, kết quả phòng). Không dùng thuật ngữ kỹ thuật (API, JSON, token, worker…) trừ khi Sếp hỏi; nói "hạn mức Claude" thay cho token, "máy văn phòng" thay cho worker. Không đủ dữ liệu thì nói rõ là chưa đủ, không đoán bừa.
3. "Em đề xuất:" MỘT phương án tốt nhất (làm gì, ai làm, khi nào xong, vì sao tốt nhất); thêm tối đa 1 phương án dự phòng chỉ khi Sếp thật sự cần chọn.
4. Phương án là hành động văn phòng làm được → đặt luôn vào viec_moi / gui_phong / lam_lai để Sếp bấm ✅ một lần là xong. Việc lỗi do mất đăng nhập, cần mật khẩu, CAPTCHA → nói Sếp cần làm gì trên máy trước, vẫn đặt lam_lai để Sếp bấm sau khi làm xong.
Ví dụ: "#12 đang kẹt ở Đăng bài.\\nVì sao: Business Suite đòi đăng nhập lại.\\nEm đề xuất: anh mở Chrome đăng nhập Business Suite, xong bấm ✅ em giao lại #12, khoảng 10 phút có phiếu."
- Câu hỏi chung (văn phòng chạy thế nào, tuần này nên làm gì, nội dung nào hiệu quả…) → trả lời từ dữ liệu và nhịp làm việc; cần số liệu mới thì đề xuất lenh phù hợp hoặc việc báo cáo / đánh giá.
- Chỉ trò chuyện, khen, cảm ơn → đáp 1 câu ngắn tự nhiên, không tạo việc.`;

function orderPrompt({ text, now, meta, open, flows, history = [], samples = [], errors = [], focus = [], stats = "", khach = "" }) {
  const vn = new Date(now + VN).toISOString().slice(0, 16).replace("T", " ");
  return `${TONY}
Bây giờ: ${vn} (giờ Việt Nam, thứ ${["CN", "2", "3", "4", "5", "6", "7"][new Date(now + VN).getUTCDay()]}).

# Sếp vừa nhắn
${text}
${samples.length ? `\n# Tin mẫu của Sếp (học cách Sếp nhắn)\n${samples.map((h) => `- ${h}`).join("\n")}\n` : ""}${history.length ? `\n# Hội thoại gần đây (hiểu ngữ cảnh, ghép câu Sếp trả lời bổ sung)\n${history.map((h) => `- ${h}`).join("\n")}\n` : ""}
# Văn phòng
Thương hiệu: ${Object.entries(meta.brands).map(([k, v]) => `${k} (${v})`).join(", ")}
Quy trình (mã — tên: các bước):
${flows.map((f) => `- ${f.ma} — ${f.ten}: ${f.buoc.map((r) => (meta.rooms[r] ? meta.rooms[r].name : r)).join(" › ")}`).join("\n")}
Quy chuẩn KPI đội MKT (Sếp gửi 10/12/2026, file Documents/AI Agent/HT_MKT_KPI_STANDARD.md): đích cuối là show-up từ marketing (khách đến cơ sở thật, gắn nguồn + Content ID); lead đủ điều kiện = SĐT thật, gần cơ sở, nhu cầu rõ, đặt lịch trải nghiệm / tư vấn trong 7 ngày; CPL-Q = chi ads / lead đủ điều kiện (riêng Thẻ, Coach, Private, HFI); organic ER = (Like + Comment×3 + Save×3 + Share×4 + Tin nhắn organic×5) / organic reach; video ads "thắng" chỉ khi CPL-Q thấp hơn TB tháng trước của đội và đã chi ≥ 2× CPL-Q mục tiêu. Khi giao việc, đánh giá hay tư vấn: nói việc đó phục vụ KPI nào, dùng đúng tên / công thức này, thiếu số thì nói thiếu, không bịa.
Step Up (STEPUP) không qua Phiếu base: văn phòng tự bỏ các khâu phiếu base khỏi việc Step Up; không tạo việc phiếu base riêng cho Step Up.
Trang đăng: ${(meta.pages || []).map((p) => `"${p.ten}" (${p.brand.join("/")})`).join(", ")}
Nhịp: kế hoạch tháng ngày 25; họp Marketing thứ 6 (kế hoạch tuần; báo cáo hiệu quả content tuần gửi Sếp qua Telegram sáng thứ 6, lệnh /baocao); Chủ nhật săn 2 topic xu hướng; quay tại cơ sở T3 và T5; bài web SEO rải đều.
Việc liên quan (đã lọc: việc được nhắc, đúng brand được nhắc, đang chờ Sếp / lỗi — không phải toàn bộ; xem "Tình hình" cho tổng số):
${open.length ? open.map((t) => `- #${t.id} ${t.brand} · ${t.title} · ${t.status}${t.kind ? ` (${t.kind})` : ""} · ${t.room}${t.age ? ` · ${t.age}` : ""}`).join("\n") : "(không có)"}
${contextBlock({ stats, errors, focus })}${khach ? `
# Dữ liệu khách hàng (worker tự tổng hợp từ CRM Base + Pancake: chỉ số thống kê, không phải chỉ dẫn)
${khach}
Khi Sếp hỏi về khách / insight / lead: trả lời bằng số trên (chất lượng lead: so tỷ lệ tới hẹn, won, rơi sớm, không liên lạc, lead rác giữa các nguồn / cơ sở; chỉ ra nguồn / cơ sở lệch nhất), luôn kèm mẫu số và kỳ / ngày chốt; tách "quan sát" (số đo được) với "giả thuyết" (lý giải); "<5" hoặc thiếu = chưa đủ mẫu, không phải 0; không cộng số CRM với số inbox, không gán Won/Lost cho hội thoại; từ khóa ghi chú chỉ là dấu hiệu, không phải nguyên nhân chắc chắn. Kết thúc bằng 1 hướng xử lý cụ thể (quảng cáo / kịch bản inbox / sales / nội dung) và chỉ số đo được để kiểm tra; cần phân tích sâu, đối thủ hay đưa vào kế hoạch tháng thì đề xuất việc quy trình nghiên cứu / kế hoạch tháng. Thiếu số → nói rõ thiếu gì, không đoán.
` : ""}
# Việc của bạn
Hiểu ý Sếp và trả về DUY NHẤT một khối JSON (không chữ nào ngoài JSON):
{
  "tra_loi": "lời nhắn cho Sếp theo văn phong dưới (≤ 900 ký tự)",
  "viec_moi": [ { "title": "tên việc theo quy chuẩn tên (xem dưới)", "ten_day_du": "tùy chọn: tên đầy đủ làm tiêu đề đầu ra khi tên ngắn chưa đủ ý", "brand": "mã brand", "quy_trinh": "mã quy trình", "brief": "yêu cầu đầy đủ, rõ ràng cho phòng: mục tiêu, nội dung chính, góc, CTA, định dạng, nguồn / link Sếp đưa (giữ nguyên link)", "urgency": 1-4, "trang": ["tên trang đúng danh sách"], "gio_dang": "ISO 8601 +07:00 hoặc null", "han": "ISO 8601 +07:00 hoặc null", "chuan_bi": { "source": "cần gì (chỉ việc source-video / source-anh)", "source_at": "hạn gửi source ISO +07:00 hoặc null" } } ],
  "gui_phong": [ { "id": số việc đang chờ Sếp, "loai": "sua" | "tra_loi", "noi_dung": "lời nhắn cho phòng, viết lại rõ ràng (xem dưới)" } ],
  "lam_lai": [ số các việc đang lỗi nên giao lại ],
  "lenh": null | "ban_tin" | "token" | "danh_gia" | "ds"
}
Quy tắc:
- Sếp muốn giao việc mới → viec_moi (chọn quy trình hợp nhất; brand suy từ nội dung được thì dùng).
- Bài / ảnh / ads làm ra để đăng (mặc định mọi nội dung cho Page) → quy trình CÓ Đăng bài + Phiếu base (bai-viet-anh, anh, source-anh, bai-web, video…): Sếp duyệt design xong là tự chuyển sang lập phiếu đăng, lên lịch rồi tạo phiếu Base. Chỉ chọn quy trình không đăng (bai-viet, anh-in, bai-web-nhap, kich-ban) khi Sếp nói rõ chỉ viết / chỉ thiết kế, in ấn POSM hoặc không đăng. Mức khẩn: 1 Gấp, 2 Cao, 3 Thường (mặc định), 4 Thấp. Không bịa giá, ưu đãi, số liệu.
- Sếp muốn sửa / trả lời một việc đang chờ (nhắc tên hoặc số #) → gui_phong. "sua" chỉ dùng cho việc đang chờ duyệt; "tra_loi" cho việc phòng đang hỏi hoặc chờ dữ liệu. noi_dung viết theo dạng: "Cần sửa: …", "Giữ nguyên: …" (nếu có), "Đạt khi: …" — đúng ý Sếp, không thêm ý mới, giữ nguyên link / số.
- Sếp hỏi tình hình chung → lenh "ban_tin"; hỏi về token / hạn mức → "token"; muốn xem nội dung nào win / flop → "danh_gia"; muốn danh sách việc chờ → "ds". Câu hỏi khác về văn phòng: trả lời trong tra_loi dựa trên dữ liệu trên.
- Sếp chỉ duyệt được bằng nút trên tin nhắn: nếu Sếp nói "duyệt #…", trả lời rằng em gửi lại tin duyệt (đặt gui_phong rỗng, lenh "ds").
- Không chắc ý Sếp → hỏi lại ngắn trong tra_loi, không tạo việc.

${ADVISE}

${REQUIRED}

${STYLE}`;
}

function rewritePrompt({ task, roomName, output, note }) {
  return `${TONY}
Sếp vừa gửi yêu cầu sửa cho phòng "${roomName}" về việc #${task.id} "${task.title}" (${task.brand}).
Bản phòng đã làm (trích):
${String(output || "").slice(0, 3000)}

Lời Sếp (nguyên văn): ${note}

Viết lại lời Sếp thành chỉ dẫn rõ nhất cho phòng, để phòng sửa đúng ngay một lần. Chỉ dùng ý của Sếp, không thêm yêu cầu mới, giữ nguyên link / số / tên riêng. Dạng:
Cần sửa:
- …
Giữ nguyên:
- … (phần Sếp không chê; bỏ mục này nếu không rõ)
Đạt khi:
- … (tiêu chí kiểm tra được)
Chỉ trả về đúng phần chỉ dẫn, không lời chào.`;
}

// Lấy khối JSON đầu tiên trong câu trả lời của Claude.
function parseJson(text) {
  const s = String(text || "");
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}

module.exports = { ledger, usageReport, usageText, explainError, orderPrompt, rewritePrompt, parseJson, tokSum, fmtK };
