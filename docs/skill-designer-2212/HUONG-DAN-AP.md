# Áp skill mẫu designer lên TOON (phiên Claude Code trên TOON, sau khi Sếp duyệt)

Nguồn: Drive vp (ổ G:), thư mục "TEMPLATE VIDEO" (nằm trong thư mục skill của vp). Sếp đã giải nén 22/12. Bốn thư mục:
- TEMPLATE VIDEO/HFP/Vlog-review/Vlog-review/.../3_skill/edit-video-vlog-review
- .../Voice off/.../3_skill/edit-voice-off-giai-thich
- .../Feedback/3_skill/edit-feedback
- .../Talking head motion/edit-talking-head-motion   (có 2 bản lồng nhau giống hệt SKILL.md, lấy bản nông nhất)
Tìm bằng: Get-ChildItem "G:\" -Recurse -Directory -Filter "edit-*" -ErrorAction SilentlyContinue | ? FullName -like "*TEMPLATE VIDEO*"
Mỗi thư mục skill phải có SKILL.md ở gốc. Kiểm SKILL.md khớp bản đã đọc (name: edit-video-vlog-review / edit-voice-off-giai-thich / edit-feedback / edit-talking-head-motion).

## 1. Cài 4 skill
1. Sao lưu: nén ~/.claude/skills thành ~/skills-bak-20261222.zip.
2. Chép 4 thư mục vào ~/.claude/skills/ (giữ nguyên tên). KHÔNG chép edit-hfi-giai-thich ra ngoài: skill vlog tự dùng bản trong vendor/ khi cần, để ngoài sẽ tranh việc với hybrid-explainer.
3. Chép docs/skill-designer-2212/ht-quy-tac.md (trong repo) vào references/ của cả 4 skill.
4. Mỗi SKILL.md: chèn ngay dưới dòng tiêu đề "# ..." một dòng:
   `> Máy TOON / Toon's Office: đọc references/ht-quy-tac.md trước tiên và làm mục "Tư duy content" (đọc skill content brand + bài học kiến thức mới, chọn hook T = D + I + C + K, dựng bố cục) trước khi chọn câu. Chỗ nào khác file này thì ht-quy-tac.md thắng; quy chuẩn hình của file này giữ nguyên.`

5. Soát scripts/ của 4 skill: tìm gọi TTS, API giọng hay dịch vụ ngoài (rg -i "elevenlabs|tts|api_key|requests.post"). Có thì báo Sếp, không dùng; giọng máy chỉ qua vo_tts.py (Linh = bac, Nhi = nam).

## 2. Kiểm công cụ (không tự cài)
Chạy lần lượt và chép kết quả cho Sếp:
- python -X utf8 ~/.claude/skills/edit-feedback/scripts/kiem_tra.py
- python -X utf8 ~/.claude/skills/edit-talking-head-motion/scripts/kiem_tra_may.py
- ffmpeg -hide_banner -filters | findstr /i "whisper subtitles deshake unpremultiply" ; node -v ; echo %WHISPER_MODEL%
Có thể thiếu: model ggml-large-v3-turbo.bin (1,6 GB), ffmpeg 8 bản full có filter whisper, Node 22+, u2net_human_seg.onnx (176 MB, chỉ talking head motion), pip numpy pillow opencv-python-headless onnxruntime.
Thiếu thì liệt kê + lệnh cài (HUONG_DAN_CAI.md, cai-dat-may-khac.md của từng skill) và HỎI Sếp trước khi tải / cài.

## 3. Thu hẹp mô tả 3 skill cũ (để không tranh việc)
Thêm vào cuối dòng description (frontmatter) của:
- vlog-review-edit: " Video VJ giới thiệu một máy / phòng tập / dịch vụ HT Fitness (mẫu HFA Dual Smith) thì dùng edit-video-vlog-review; video feedback / phỏng vấn cảm nhận khách thì dùng edit-feedback."
- talking-head-edit: " Video HFI / HFA giảng kiến thức kiểu motion (chữ sau lưng, cảnh trời đỏ) thì dùng edit-talking-head-motion; feedback khách thì dùng edit-feedback."
- hybrid-explainer: " Video chỉ có giọng đọc giải thích (voice off, có hoặc không có source) thì dùng edit-voice-off-giai-thich; skill này vẫn dùng để tạo giọng máy (vo_tts.py) và quảng cáo ghép footage không theo mẫu đó."
Sao lưu SKILL.md.bak-20261222 trước khi sửa.

## 4. Đóng gói lên Drive (thay bản cũ cùng tên, xóa bản cũ)
- Bản đầy đủ: H: "Skill Claude (đầy đủ)" (toannq): 4 skill mới + 3 skill cũ vừa sửa. Dùng zip của worker (lib/skill-drive.js pushSkills) để ra đúng định dạng .skill:
  node -e "require('<repo>/worker/lib/skill-drive.js').pushSkills({skillsRoot: require('os').homedir()+'/.claude/skills', dest: 'H:/Drive của tôi/Skill Claude (đầy đủ)', names: ['edit-video-vlog-review','edit-voice-off-giai-thich','edit-feedback','edit-talking-head-motion','vlog-review-edit','talking-head-edit','hybrid-explainer']})"
- Bản lọc Step Up: G: thư mục SKILL (vp). 4 skill mới không có Step Up: chép nguyên. 3 skill cũ: lọc Step Up như lần trước (bỏ brands/stepup, câu Step Up). Ghi đè file cùng tên, không để bản trùng.
- File .skill trên 30 MB: báo dung lượng cho Sếp (claude.ai có thể không nhận); vẫn giữ trên Drive.

## 5. Toon's Office
- Sau khi Sếp gộp PR (prompts.js + skill-drive.js), git pull trong thư mục repo trên TOON rồi chạy lại worker.
- Báo Sếp: 4 skill đã cài, công cụ còn thiếu (nếu có), dung lượng từng file trên Drive.
