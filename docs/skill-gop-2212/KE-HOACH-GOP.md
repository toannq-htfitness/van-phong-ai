# Gộp skill edit và dọn thư mục skill trên TOON (Sếp yêu cầu 22/12/2026 08:03)

Chỉ làm sau khi Sếp duyệt. Một thư mục skill duy nhất trên máy: `C:\Users\PC\.claude\skills` (nơi Claude Code và worker đọc, có git).
Mọi bản sửa sau này chỉ sửa ở đây; bản mới thay bản cũ.

## 0. Sao lưu tạm
`git -C ~/.claude/skills add -A && git commit -m "truoc khi gop skill edit 22/12"` (lịch sử git thay cho file nén sao lưu).

## 1. Chuyển phần dùng chung trước khi xóa
| Từ | Sang | Ghi chú |
|---|---|---|
| talking-head-edit/brands/ | image-design/brands/ | sửa đường dẫn trong image-design/SKILL.md, scripts/brand.py |
| hybrid-explainer/scripts/vo_tts.py, voices/, references/voice.md | edit-voice-off-giai-thich/scripts/, voices/, references/ | chạy thử 1 câu giọng bac, 1 câu nam |
| hybrid-explainer/scripts/stock.py, drive_find.py, references/sources.md | edit-voice-off-giai-thich/ | |
| talking-head-edit/references/bo-cuc.md | references/ của cả 4 skill mới | thay đường dẫn talking-head-edit trong file |
| talking-head-edit/scripts/anatomy.py, broll_lib.py, references/ht-coach-app.md | edit-talking-head-motion/ | anatomy.py cần chạy độc lập (thử một thẻ) |
| vlog-review-edit/references/coaching.md, scripts/batch.py, pose_report.py | edit-video-vlog-review/ | |
| talking-head-edit/scripts/ingest.py, transcribe_vi.py, align_window.py | long-to-shorts/scripts/ | digest.py đọc words.json của transcribe_vi |
| talking-head-edit/scripts/* (bộ dựng) + style.css + models/ | kid-showcase-edit/scripts/ | $TH trong SKILL.md trỏ về chính skill |

## 2. Chép file đã soạn (docs/skill-gop-2212 trong repo van-phong-ai)
- ht-quy-tac.md (bản 2) → references/ của cả 4 skill mới (ghi đè bản 1).
- ht-dang-gop_talking-head-motion.md → edit-talking-head-motion/references/ht-dang-gop.md; tương tự _vlog-review, _voice-off.
- Thêm vào SKILL.md mỗi skill mới, dưới tiêu đề: "Đọc references/ht-quy-tac.md và references/ht-dang-gop.md trước (quy tắc HT thắng)."
- Mở rộng description mỗi skill (≤ 1024 ký tự) theo dạng đã gộp: talking head + bài tập; vlog + tour + coaching + sự kiện + chẻ series; voice off + quảng cáo ghép footage + stock.
- long-to-shorts_SKILL.md → long-to-shorts/SKILL.md; xóa scripts/make_edls.py, batch.py của long-to-shorts (dựng theo EDL cũ).
- kid-showcase-edit_bo-sung.md → chèn vào kid-showcase-edit/SKILL.md, sửa đường dẫn brand kit, vo_tts. Video Step Up VJ / kiến thức: chép thêm mục "Chuẩn dựng chung" và "Bước 0 chọn kit" của talking-head-edit (phần Step Up) vào kid-showcase-edit/references/stepup-vj-kien-thuc.md.
- Soát cả thư mục skills: `grep -rl "talking-head-edit\|vlog-review-edit\|hybrid-explainer"` (trừ .git) phải trống.

## 3. Chạy thử (bắt buộc trước khi xóa)
Mỗi skill một video ngắn từ footage cũ trên Drive: talking-head-motion (có thẻ nhóm cơ), vlog-review (2 video từ một bộ source),
voice-off (giọng Linh), feedback, kid-showcase (một video bé cũ), long-to-shorts (2 clip từ một video dài). Lỗi thì sửa, chưa xóa.

## 4. Xóa (sau khi bước 3 ổn)
| Xóa | Lý do |
|---|---|
| ~/.claude/skills/talking-head-edit, vlog-review-edit, hybrid-explainer | đã gộp vào 4 skill mới |
| ~/.claude/skills/ghost-editor | skill dựng cũ hơn, trùng tác vụ: đọc SKILL.md, đúng là skill dựng video thì xóa, khác thì báo |
| Mọi file *.bak* trong ~/.claude/skills; thư mục .trash | bản cũ |
| ~/skills-bak-20261222.zip | git đã giữ lịch sử |
| C:\Users\PC\Documents\Skill (bản chép 33 skill ngày 25/11) | thay bằng lối tắt: `cmd /c mklink /J "%USERPROFILE%\Documents\Skill" "%USERPROFILE%\.claude\skills"` để mở ở Documents vẫn là đúng một thư mục |
| C:\Users\PC\Videos\VIDEO CLAUDE\Skill (gói .skill) nếu có | gói đóng sẵn chỉ để trên Drive |
| Bản giải nén skill khác trên ổ C (tìm thư mục có SKILL.md ngoài ~/.claude/skills, trừ OpenMontage, node_modules, ổ Drive) | liệt kê, xóa bản trùng tên skill |
Giữ: ~/.claude/skills/synced (Claude Code tự đồng bộ skill từ claude.ai, xóa sẽ tự tạo lại). Không đụng ổ Drive G:, H:, I:.

## 5. Sau khi xóa
- `git -C ~/.claude/skills add -A && git commit -m "gop skill edit 22/12"` rồi push.
- Worker: `git pull` trong van-phong-ai (PR gộp skill), bật lại worker. Worker tự xóa gói .skill của 3 skill đã bỏ trên Drive H: và G:, đẩy lại các skill đã sửa.
- Báo lại: danh sách đã chuyển, đã xóa, dung lượng giải phóng, kết quả chạy thử từng skill.
