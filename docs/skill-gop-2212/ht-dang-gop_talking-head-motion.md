# edit-talking-head-motion: dạng video gộp từ talking-head-edit (Sếp chốt 22/12/2026)

Skill này là skill duy nhất cho người nói vào camera, mọi brand HT và video cá nhân. Khung hình giữ theo mẫu designer
(chữ sau lưng, cảnh trời đỏ). Phần dưới là những gì skill cũ làm mà mẫu chưa có. Đọc cùng references/ht-quy-tac.md.

## 1. Talking head kiến thức (mặc định)
- Bố cục: Hook → bổ trợ → 3–5 mục đánh số → tổng kết → hành động → chốt. Kit có content_skill thì theo mạch skill đó.
- Hook: chữ sau lưng = từ khóa hook (T = D + I + C + K); dòng chữ trước người trên ngực, sans, viền tối dày, ≤ 5 từ dòng chính, ≤ 6 từ dòng phụ. Không serif, không tấm nền màu.
- Độ dài ~60 s (50–70 s gồm end card). Thiếu nội dung thì lấy thêm từ source: câu giải thích vì sao, cảm giác đúng ở cơ nào, lỗi hay gặp, biến thể; rồi gộp nhiều clip cùng chủ đề. Source không đủ 45 s vẫn dựng, ghi phiếu.
- Nhạc vui 115–130 BPM; không lo-fi chậm trừ khi nội dung cần trầm.
- Tên người nói lấy từ brief hoặc lời tự giới thiệu; không chắc thì ghi can-sep.md.

## 2. Video hướng dẫn bài tập
- Thêm GIF động tác cắt từ cảnh thật.
- Thẻ "NHÓM CƠ TÁC ĐỘNG" theo giao diện app HT Coach: thẻ trắng, hình người trước + sau, cơ chính #3987E5, cơ phụ #9FC5F3, cơ không tập xám nhạt. Tạo bằng scripts/anatomy.py, hiện đúng lúc người nói nhắc nhóm cơ.
- Chú thích bám khớp hiện đúng lúc người nói nhắc ý đó.
- Video lẻ trong series bỏ cụm "Bài tập thứ N là" để đứng độc lập; video tổng hợp thì giữ.
- Đoạn đếm có lời chỉ giữ 1 chu kỳ; cảnh minh họa không lời ≤ 3,5 s.

## 3. Cảnh trám từ app HT Coach (kit HT, chủ động, không chờ yêu cầu)
Ý nào nói về thực đơn, lịch tập, bài tập, nhóm cơ, số đo, biểu đồ tiến độ, nhắc khách: chụp hoặc quay màn hình app làm cảnh trám.
Cách làm và quy tắc riêng tư (cắt thanh trên / dưới, làm mờ tên khách): references/ht-coach-app.md.

## 4. Kho cảnh trám
scripts/broll_lib.py: scan thư mục → ảnh sheet; tag mô tả; find theo từ khóa, ưu tiên đoạn chưa dùng; use ghi lại đoạn đã dùng.
Clip trùng tag "trùng", clip lỗi tag "lỗi". Nguồn HT: Drive HFA, HFP (thêm Feedback, VIDEO TRANS); TLG thêm CSVC TLG.
Video coaching đang chỉnh động tác: không phủ cảnh trám lên câu coach chỉ vào người tập, không phủ khi nhãn tên bài đang hiện.

## 5. Lỗi đã gặp (giữ để không lặp)
- Whisper lặp chữ ở ranh giới đoạn ("15 15 LẦN"): sửa tay trước khi xuất.
- Cụt chữ cuối câu: mép cắt theo VAD, chờ giọng tắt ≥ 0,12 s rồi thêm 0,1 s; không chọn đoạn chỉ một chữ trước khoảng nghỉ dài.
- Phụ đề trôi chậm dần so với lời: giải mã tiếng bằng aresample=async=1:first_pts=0; lệch trung vị ≤ 0,1 s.
- Có tăng tốc thì mọi mốc thời gian nguồn chia cho tốc độ.
- Chính tả hay sai: "lặng" → "nặng", "rằn" → "dàn", "dây ben" → "dây band", "chép" → "chest".
