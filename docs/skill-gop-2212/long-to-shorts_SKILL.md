---
name: long-to-shorts
description: Skill tổng hợp cho video dài (webinar, livestream, podcast, phỏng vấn, workshop, lớp học, buổi quay dài 10 phút–3 giờ) của HT Fitness. Chép lời toàn bộ, lọc và tách thành các clip ngắn đứng độc lập theo quy chuẩn content từng brand (hook Giá trị / Cảm xúc / Nhân văn, T = D + I + C + K), chấm điểm, rồi tự chọn concept edit phù hợp cho từng clip và dựng bằng đúng skill đó (edit-talking-head-motion, edit-feedback, edit-video-vlog-review, edit-voice-off-giai-thich). Ra bảng xếp hạng clip, video dọc 1080×1920 và caption gợi ý từng clip. Dùng khi người dùng đưa video hoặc link dài và muốn "cắt thành clip ngắn", "cắt highlight", "chẻ ra nhiều video", "lấy các đoạn hay", "repurpose", "làm short từ livestream/podcast/webinar", kể cả khi không nói số lượng. Footage nhiều clip ngắn của một buổi quay thì dùng thẳng skill dựng tương ứng. Step Up dùng kid-showcase-edit.
---

# Video dài → nhiều clip ngắn (skill điều phối)

Skill này không tự dựng hình. Nó làm 3 việc: **lọc**, **tách**, **chọn concept edit**; phần dựng giao cho 4 skill mẫu designer.
Đọc trước: `~/.claude/skills/edit-talking-head-motion/references/ht-quy-tac.md` (quy tắc HT chung, tư duy content, giọng máy).

- `$SKILL` = thư mục skill này: `scripts/ingest.py`, `transcribe_vi.py`, `align_window.py` (chuyển từ talking-head-edit), `digest.py`.
- Chạy Python với `-X utf8`, đường dẫn dạng `C:\...`.

## 1. Nhận source, chép lời, digest
```
python -X utf8 $SKILL/scripts/ingest.py <project> <video dài>
python -X utf8 $SKILL/scripts/transcribe_vi.py <project>\source\<clip>.wav
python -X utf8 $SKILL/scripts/digest.py <project>
```
Đọc `shorts\<clip>.digest.md` từ đầu đến cuối. Link YouTube / Facebook chỉ tải khi là video của HT hoặc có quyền dùng.

## 2. Lọc theo quy chuẩn content (trước khi chấm)
Đọc skill content đúng brand (bảng "Tư duy content" trong ht-quy-tac.md) và 2 "Bài học nghề content" mới nhất. Loại đoạn:
- sai định vị brand hoặc vi phạm compliance (hứa kết quả cụ thể, chê đối thủ, giá / ưu đãi chưa xác nhận);
- họp nội bộ, đào tạo: lương / phạt, giá nội bộ, so sánh với PT bên ngoài, sự cố của khách nhận ra được;
- giảng viên HFI trong content khách tập HFP / HFA: giữ danh xưng "Giảng viên HFI", bỏ đoạn mời học HLV;
- Whisper tự bịa trong đoạn nhạc chờ, im lặng ("Hãy subscribe…"); nhạc nền to đè giọng.

## 3. Tách thành clip đứng độc lập
- Mỗi clip là một video, người xem lạnh phải hiểu và được "trả công". Loại hoặc nới clip có đại từ không rõ, nhắc phần trước, dẫn dài, kết trước phần đáng tiền.
- Được nối hai đoạn xa nhau thành một ý trọn (câu hỏi phút 12 + trả lời phút 14), không ghép làm đổi nghĩa.
- Mỗi clip phải dựng được bố cục Hook (Giá trị / Cảm xúc / Nhân văn) → bổ trợ → nội dung chia mục → chốt (references/bo-cuc.md của skill dựng).
- Chấm 5 tiêu chí 1–5: hook, mạch lạc, giá trị, năng lượng, hợp khung dọc. Trộn nhóm (insight, story, proof, howto, qa), rải đều video gốc, nhiều người nói thì chia đều.
- Số clip thực tế: 10–15 phút 2–3; 15–30 phút 3–6; 30–60 phút 5–10; > 60 phút 8–15. Không độn. Người dùng ghi số thì lấy đúng số đó.
- Độ dài theo chuẩn của skill dựng được chọn (talking head ~60 s). Ý dài 2–3 phút thì cắt gọn hoặc tách P1 / P2.
- Ghi `shorts\candidates.json` (references/candidates.md): span theo mốc digest, đầu / cuối ở ranh giới câu, lý do cả clip bị loại. Căn mép: `align_window.py`.

## 4. Chọn concept edit cho từng clip
| Clip là | Skill dựng |
|---|---|
| Một người nói vào máy: kiến thức, hướng dẫn, quan điểm | edit-talking-head-motion |
| Khách hàng, học viên kể trải nghiệm, kết quả | edit-feedback |
| Có người đi trải nghiệm, review máy / phòng / dịch vụ, khoảnh khắc sự kiện, coaching trên sàn | edit-video-vlog-review |
| Hình không dùng được (slide, quay màn hình, khung ngang nhiều người) nhưng ý hay | edit-voice-off-giai-thich: lời gốc làm sound bite hoặc viết lại lời đọc giọng Linh / Nhi, hình từ kho brand |
Ghi skill đã chọn và lý do vào bảng ứng viên. Cả lô cùng brand, cùng nhóm nhạc; khác skill vẫn giữ một bộ nhận diện.

## 5. ⏸ Duyệt danh sách clip
Gửi bảng xếp hạng: thứ hạng, tiêu đề, nhóm, mốc gốc, độ dài, điểm, hook đề xuất (D · I · C · K), skill dựng, lý do; kèm ứng viên bị loại.
Trong Toon's Office không có người trả lời: ghi bảng vào "## Chi tiết dựng" và dựng tiếp các clip điểm cao nhất (theo số yêu cầu), không dừng.

## 6. Dựng từng clip bằng skill đã chọn
- Cắt đoạn nguồn của clip ra file riêng (ffmpeg, giữ âm gốc, nối các span nếu ghép) vào `shorts\NN-<slug>\source\`.
- Chạy skill dựng đã chọn trên file đó như một video bình thường, với hook và bố cục đã chốt ở bước 3–4 làm đầu vào.
- Đặt tên `<BRAND>_<ChuDe>_<YYYYMMDD>_NN`, thứ tự NN theo điểm (clip 01 nên đăng đầu tiên). Mỗi clip một bản chính.

## 7. Phiếu lô
Nguồn, brand; bảng lô (thứ tự đăng, file, mốc gốc, độ dài, điểm, hook, skill dựng); caption gợi ý từng clip theo skill content brand;
ứng viên bị loại và lý do; QA âm thanh; điểm còn yếu.

## Lỗi hay gặp
- Mốc digest là mốc Whisper, lệch 0,1–0,3 s: luôn căn mép trước khi cắt.
- Hai clip trùng lời: không đăng cùng một lô.
- Footage quay dọc lưu ngang không có metadata xoay: thử transpose 1 / 2 trên một khung trước.
