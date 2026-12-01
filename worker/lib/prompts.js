"use strict";
// Lời dặn cho từng phòng. Muốn đổi cách một phòng làm việc thì sửa ở đây.
const os = require("os");
const path = require("path");

const SKILLS = path.join(os.homedir(), ".claude", "skills").split(path.sep).join("/");

const ROOM_TASK = {
  "viet-content": {
    timeoutMin: 20,
    task: `Viết bài đúng yêu cầu của Sếp, sẵn sàng để đăng.
- Dùng skill viết content đúng thương hiệu nếu có trong danh sách skill của bạn:
  HFP: hpf-branding-content-skill (thương hiệu, tin tức), hpf-viral-knowledge-content (kiến thức), hpf-conversion-ads-5-usp (quảng cáo).
  HFA: hfa-conversion-ads. TLG: tlg-branding-content, tlg-conversion-content. STEPUP: stepup-content.
  Không có skill phù hợp thì tự viết theo hồ sơ thương hiệu.
- Hồ sơ thương hiệu: ${SKILLS}/brand-context/ht-brand-context.md (HT Fitness) và ${SKILLS}/brand-context/stepup-brand-context.md (Step Up).
- ket-qua.md gồm các mục: "## Tiêu đề / hook", "## Bài viết" (bản hoàn chỉnh), "## Hashtag", "## Gợi ý hình ảnh" (chữ trên ảnh, bố cục — cho phòng Design ảnh), "## Giả định".`,
  },
  "design-anh": {
    timeoutMin: 40,
    task: `Thiết kế ảnh bằng skill image-design.
- Bám nội dung bài viết đã được Sếp duyệt ở phần "Kết quả các phòng trước" (nếu có), nhất là mục "Gợi ý hình ảnh".
- Sếp không nói kích thước thì làm 1 ảnh vuông 1080×1080 cho Facebook.
- Xuất ảnh PNG/JPG thẳng vào thư mục làm việc (không để trong thư mục con), tên file không dấu.
- ket-qua.md liệt kê từng file ảnh: tên file, kích thước, chữ trên ảnh, ghi chú; cuối cùng là "## Giả định".`,
  },
};

const clip = (s, n) => (s && s.length > n ? s.slice(0, n) + "\n…(đã cắt bớt)" : s || "");

const slash = (p) => String(p).split(path.sep).join("/");

function libraryBlock(library) {
  const has = (library || []).filter((l) => l.count);
  if (!has.length) return "";
  const pinned = has.flatMap((l) => l.pinned);
  return `
## Thư viện — đọc trước khi làm
Tư liệu Sếp lưu cho thương hiệu này, nhóm thương hiệu của nó và mục Chung (hồ sơ, USP, quy chuẩn, logo, tư liệu). Mở INDEX.md để xem có gì, đọc những mục liên quan tới việc này:
${has.map((l) => `- ${slash(path.join(l.dir, "INDEX.md"))} (${l.count} tư liệu)`).join("\n")}
${pinned.length ? `Bắt buộc đọc (Ghim):\n${pinned.map((p) => `- ${slash(p)}`).join("\n")}\n` : ""}- Thư viện là thông tin MỚI NHẤT do Sếp cập nhật. Nếu khác với hồ sơ trong skill hoặc file brand-context, làm theo Thư viện và ghi điểm khác đó vào mục "## Giả định".
- Cần logo / ảnh / file trong thư viện thì dùng đúng file ở thư mục file/ của thư viện. Chỉ đọc, không sửa hay xóa gì trong thư viện.
`;
}

function buildPrompt({ task, room, roomName, dir, rooms, brands, urgency, library }) {
  const def = ROOM_TASK[room];
  const prev = Object.entries(task.outputs || {})
    .filter(([r, o]) => r !== room && o && o.text)
    .map(([r, o]) => `### ${rooms[r] ? rooms[r].name : r}\n${clip(o.text, 8000)}`).join("\n\n");
  const mine = task.outputs && task.outputs[room] && task.outputs[room].text;
  const due = task.due_at ? new Date(task.due_at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "không đặt";

  return `Bạn là nhân viên phòng "${roomName}" trong Toon's Office, văn phòng AI làm marketing cho HT Fitness và các thương hiệu liên quan.
Bạn đang chạy TỰ ĐỘNG: không có ai để hỏi, không ai đọc tin nhắn giữa chừng của bạn.

# Việc #${task.id}: ${task.title}
- Thương hiệu: ${task.brand} (${brands[task.brand] || task.brand})
- Mức khẩn: ${urgency[task.urgency] || task.urgency}
- Hạn: ${due}

## Yêu cầu của Sếp
${task.brief || "(không ghi thêm)"}
${task.boss_note ? `\n## Sếp vừa trả lời / yêu cầu sửa (ưu tiên làm theo)\n${task.boss_note}\n` : ""}${mine ? `\n## Bản lần trước của phòng bạn (sửa trên bản này)\n${clip(mine, 8000)}\n` : ""}${prev ? `\n## Kết quả các phòng trước\n${prev}\n` : ""}${libraryBlock(library)}
## Nhiệm vụ của phòng ${roomName}
${def.task}

## Quy tắc bắt buộc
1. Thư mục làm việc: ${dir}. Chỉ tạo và sửa file trong thư mục này.
2. Kết quả cuối ghi vào file ket-qua.md (tiếng Việt, Markdown). Không có ket-qua.md nghĩa là việc thất bại.
3. Thiếu thông tin quan trọng tới mức không thể làm đúng: không đoán bừa. Ghi câu hỏi ngắn cho Sếp vào can-sep.md (có sẵn lựa chọn a / b nếu được) rồi dừng, không tạo ket-qua.md.
   Thiếu chi tiết nhỏ: tự chọn mặc định hợp lý và ghi lại ở mục "## Giả định" cuối ket-qua.md.
4. Không đăng bài, không gửi tin nhắn hay email, không xóa hoặc sửa file ngoài thư mục làm việc, không cài phần mềm.
5. Câu trả lời cuối cùng của bạn: 1–2 câu tóm tắt đã làm gì.
`;
}

module.exports = { buildPrompt, ROOM_TASK };
