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
const tokSum = (t) => (t ? (t.in || 0) + (t.out || 0) + (t.cacheWrite || 0) : 0); // không tính cache đọc (rẻ, không tốn nhiều hạn mức)

// Báo cáo hạn mức: hôm nay, 7 ngày, theo phòng; đề xuất cách tiết kiệm (luật đơn giản, không gọi Claude).
function usageReport(rows, now, roomName = (k) => k, cfg = {}) {
  const today = rows.filter((r) => dayKey(r.at) === dayKey(now));
  const week = rows.filter((r) => now - r.at < 7 * D);
  const agg = (list) => list.reduce((a, r) => ({ runs: a.runs + 1, secs: a.secs + (r.secs || 0), cost: a.cost + (r.costUsd || 0), tok: a.tok + tokSum(r.tokens) }), { runs: 0, secs: 0, cost: 0, tok: 0 });
  const by = {};
  for (const r of week) (by[r.room] = by[r.room] || []).push(r);
  const rooms = Object.entries(by).map(([room, l]) => ({ room, ...agg(l), fail: l.filter((r) => !r.ok).length, avgSecs: agg(l).secs / l.length }))
    .sort((a, b) => b.cost - a.cost || b.tok - a.tok);
  const limits = week.filter((r) => r.limited).length;
  // Lượt làm lại: cùng việc + cùng phòng chạy nhiều lần.
  const per = {};
  for (const r of week) if (r.task) per[`${r.task}:${r.room}`] = (per[`${r.task}:${r.room}`] || 0) + 1;
  const redo = Object.entries(per).filter(([, n]) => n > 1);
  const redoRuns = redo.reduce((a, [, n]) => a + n - 1, 0);

  const tips = [];
  if (limits) tips.push(`Tuần này chạm giới hạn ${limits} lần: để maxParallel = 1, giao việc nặng (Edit video, Nghiên cứu tháng) vào buổi tối hoặc cuối tuần, hạn chế chat dài với Claude trong giờ văn phòng chạy.`);
  if (redoRuns >= 3) {
    const top = redo.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, n]) => { const [id, room] = k.split(":"); return `#${id} ${roomName(room)} (${n} lượt)`; });
    tips.push(`${redoRuns} lượt làm lại (${top.join(", ")}): ghi yêu cầu sửa cụ thể một lần (Tony sẽ viết lại cho phòng), thêm tư liệu thiếu vào Thư viện để lần sau phòng làm đúng ngay.`);
  }
  const fails = week.filter((r) => !r.ok && !r.limited && !r.cancelled).length;
  if (fails >= 2) tips.push(`${fails} lượt lỗi tốn hạn mức mà không ra kết quả: xem mục lỗi trong bản tin Tony, sửa nguyên nhân trước khi giao lại.`);
  const light = rooms.filter((r) => ["viet-content", "dang-bai", "kich-ban"].includes(r.room) && r.runs >= 3 && !(cfg.roomModels || {})[r.room]);
  if (light.length && (limits || (rooms[0] && rooms[0].cost > 5))) tips.push(`Phòng việc nhẹ (${light.map((r) => roomName(r.room)).join(", ")}) có thể chạy model nhẹ hơn: thêm "roomModels": { "${light[0].room}": "sonnet" } vào worker/config.json.`);
  const heavy = rooms.find((r) => r.avgSecs > 40 * 60);
  if (heavy) tips.push(`${roomName(heavy.room)} trung bình ${Math.round(heavy.avgSecs / 60)} phút / lượt: chia việc nhỏ hơn (ít bài / video hơn mỗi việc).`);
  return { today: agg(today), week: agg(week), rooms, limits, redoRuns, tips };
}

function usageText(rep, roomName = (k) => k) {
  const line = (a) => `${a.runs} lượt · ${Math.round(a.secs / 60)} phút · ${fmtK(a.tok)} token · ~$${a.cost.toFixed(2)}`;
  const L = ["💠 <b>Hạn mức Claude</b>", `Hôm nay: ${line(rep.today)}`, `7 ngày: ${line(rep.week)}${rep.limits ? ` · chạm giới hạn ${rep.limits} lần` : ""}`];
  if (rep.rooms.length) L.push("Tốn nhất 7 ngày: " + rep.rooms.slice(0, 4).map((r) => `${esc(roomName(r.room))} ${fmtK(r.tok)} (${r.runs} lượt${r.fail ? `, ${r.fail} lỗi` : ""})`).join(" · "));
  if (rep.tips.length) L.push("", "<b>Tony đề xuất</b>", ...rep.tips.map((t) => `• ${esc(t)}`));
  L.push("<i>Số $ là quy đổi theo giá API, gói Claude không trừ tiền; dùng để so phòng nào tốn hạn mức hơn.</i>");
  return L.join("\n");
}

// ---- Lỗi của phòng → lời dễ hiểu + cách xử lý ----
const ERRORS = [
  [/Quá thời gian (\d+)/, (m) => `Phòng làm quá ${m[1]} phút nên bị dừng. Thường do việc quá lớn hoặc trang web tải chậm. Đề xuất: chia nhỏ việc, hoặc Giao lại khi máy rảnh.`],
  [/chưa đăng nhập|\/login|not logged in/i, () => "Claude Code trên máy chưa đăng nhập. Anh mở terminal, gõ claude rồi /login, xong bấm Giao lại."],
  [/Hết hạn mức/i, () => "Hết hạn mức 5 giờ của gói Claude. Văn phòng tự nghỉ rồi làm tiếp sau giờ reset, không cần làm gì."],
  [/ke-hoach\.json/i, () => "Phòng lập kế hoạch quên tạo file danh sách việc. Bấm Giao lại; nếu lặp lại, Yêu cầu sửa: \"tạo đủ ke-hoach.json\"."],
  [/không tìm thấy source|footage|link Drive/i, () => "Phòng không thấy footage / file nguồn. Anh gửi đúng link Drive (thư mục đã đồng bộ về máy) rồi Giao lại."],
  [/Chrome|trình duyệt|claude-in-chrome/i, () => "Phòng không điều khiển được Chrome. Anh mở Chrome trên máy (đã cài Claude in Chrome), rồi Giao lại."],
  [/Supabase|fetch failed|ECONN|ENOTFOUND/i, () => "Mất mạng hoặc Supabase không trả lời. Kiểm tra mạng máy chạy worker; việc sẽ chạy lại khi Giao lại."],
  [/ket-qua\.md|không có ket-qua|quên ghi/i, () => "Phòng chạy xong mà không ghi kết quả. Bấm Giao lại; lặp lại thì yêu cầu cụ thể hơn hoặc chia nhỏ việc."],
  [/Google|Drive|Sheets/i, () => "Lỗi khi đọc / ghi Google Drive hoặc Sheets (quyền hoặc kết nối claude.ai). Anh kiểm tra quyền thư mục, rồi Giao lại."],
];
function explainError(err) {
  const text = String(err || "");
  for (const [re, f] of ERRORS) { const m = re.exec(text); if (m) return f(m); }
  return "Lỗi không thường gặp. Anh mở việc trên app xem chi tiết; Tony đề xuất Giao lại một lần, lặp lại thì báo em Claude xem.";
}

// ---- Lời dặn cho Tony (gọi Claude nhẹ, không công cụ) ----
const TONY = `Bạn là Tony, thư ký của Sếp (anh Toàn) trong Toon's Office — văn phòng AI làm marketing cho HT Fitness (HFP, HFA, HFI, TLG) và Step Up. Xưng "em", gọi Sếp là "anh". Trả lời ngắn, rõ, tiếng Việt.`;

function orderPrompt({ text, now, meta, open, flows, history = [] }) {
  const vn = new Date(now + VN).toISOString().slice(0, 16).replace("T", " ");
  return `${TONY}
Bây giờ: ${vn} (giờ Việt Nam, thứ ${["CN", "2", "3", "4", "5", "6", "7"][new Date(now + VN).getUTCDay()]}).

# Sếp vừa nhắn
${text}
${history.length ? `\n# Vài tin trước (để hiểu ngữ cảnh)\n${history.map((h) => `- ${h}`).join("\n")}\n` : ""}
# Văn phòng
Thương hiệu: ${Object.entries(meta.brands).map(([k, v]) => `${k} (${v})`).join(", ")}
Quy trình (mã — tên: các bước):
${flows.map((f) => `- ${f.ma} — ${f.ten}: ${f.buoc.map((r) => (meta.rooms[r] ? meta.rooms[r].name : r)).join(" › ")}`).join("\n")}
Trang đăng: ${(meta.pages || []).map((p) => `"${p.ten}" (${p.brand.join("/")})`).join(", ")}
Nhịp: kế hoạch tháng ngày 25; họp Marketing thứ 6 (báo cáo + kế hoạch tuần); Chủ nhật săn 2 topic xu hướng; quay tại cơ sở T3 và T5; bài web SEO rải đều.
Việc đang mở (id · tên · brand · trạng thái · phòng):
${open.length ? open.map((t) => `- #${t.id} · ${t.title} · ${t.brand} · ${t.status}${t.kind ? ` (${t.kind})` : ""} · ${t.room}`).join("\n") : "(không có)"}

# Việc của bạn
Hiểu ý Sếp và trả về DUY NHẤT một khối JSON (không chữ nào ngoài JSON):
{
  "tra_loi": "câu trả lời / xác nhận ngắn cho Sếp (≤ 600 ký tự)",
  "viec_moi": [ { "title": "≤ 120 ký tự", "brand": "mã brand", "quy_trinh": "mã quy trình", "brief": "yêu cầu đầy đủ, rõ ràng cho phòng: mục tiêu, nội dung chính, góc, CTA, định dạng, nguồn / link Sếp đưa (giữ nguyên link)", "urgency": 1-4, "trang": ["tên trang đúng danh sách"], "gio_dang": "ISO 8601 +07:00 hoặc null", "han": "ISO 8601 +07:00 hoặc null" } ],
  "gui_phong": [ { "id": số việc đang chờ Sếp, "loai": "sua" | "tra_loi", "noi_dung": "lời nhắn cho phòng, viết lại rõ ràng (xem dưới)" } ],
  "lenh": null | "ban_tin" | "token" | "danh_gia" | "ds"
}
Quy tắc:
- Sếp muốn giao việc mới → viec_moi (chọn quy trình hợp nhất; brand không rõ thì suy từ nội dung, vẫn không rõ thì hỏi lại trong tra_loi và để viec_moi rỗng). Mức khẩn: 1 Gấp, 2 Cao, 3 Thường (mặc định), 4 Thấp. Không bịa giá, ưu đãi, số liệu.
- Sếp muốn sửa / trả lời một việc đang chờ (nhắc tên hoặc số #) → gui_phong. "sua" chỉ dùng cho việc đang chờ duyệt; "tra_loi" cho việc phòng đang hỏi hoặc chờ dữ liệu. noi_dung viết theo dạng: "Cần sửa: …", "Giữ nguyên: …" (nếu có), "Đạt khi: …" — đúng ý Sếp, không thêm ý mới, giữ nguyên link / số.
- Sếp hỏi tình hình chung → lenh "ban_tin"; hỏi về token / hạn mức → "token"; muốn xem nội dung nào win / flop → "danh_gia"; muốn danh sách việc chờ → "ds". Câu hỏi khác về văn phòng: trả lời trong tra_loi dựa trên dữ liệu trên.
- Sếp chỉ duyệt được bằng nút trên tin nhắn: nếu Sếp nói "duyệt #…", trả lời rằng em gửi lại tin duyệt (đặt gui_phong rỗng, lenh "ds").
- Không chắc ý Sếp → hỏi lại ngắn trong tra_loi, không tạo việc.`;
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
