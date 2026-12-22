# edit-video-vlog-review: dạng video gộp từ vlog-review-edit (Sếp chốt 22/12/2026)

Skill này là skill duy nhất cho video có nhân vật đi trải nghiệm, nhiều clip, tiếng hiện trường. Khung hình, font, màu giữ theo mẫu
designer (HFA Dual Smith). Phần dưới là những gì skill cũ làm mà mẫu chưa có. Đọc cùng references/ht-quy-tac.md.

## 1. Các dạng
| Dạng | Mạch |
|---|---|
| Review máy / phòng / dịch vụ (mẫu designer) | vấn đề người tập → giới thiệu → từng ý một chip → Coach (USP) → CTA |
| Tour địa điểm | 3–5 điểm dừng, mỗi điểm một điều đáng xem: cho xem → nhận xét → cận chi tiết |
| Review sản phẩm / món | nghi vấn hoặc kỳ vọng → thử → phán quyết → giá (chỉ từ brief hoặc footage) |
| Coaching 1:1 trên sàn | một bài / một lỗi: coach chỉ ra → khách làm lại → chốt ý đúng ✅ sai ❌ (chip ≤ 6 chữ). Chi tiết: references/coaching.md |
| Hành trình / sự kiện / hậu trường | hôm nay có gì → diễn biến → khoảnh khắc đắt → hẹn lần sau |

## 2. Một bộ source → nhiều video
- Mục tiêu: số video hoàn chỉnh tối đa, mỗi video trọn ít nhất một nội dung (một bài, một máy, một nhân vật, một khoảnh khắc). Chỉ dựng mạch có giá trị hoặc cảm xúc rõ; mạch chỉ có cảnh tập không lời thì làm cảnh chen hoặc bỏ.
- Xếp source theo thứ tự ưu tiên: thời gian quay → bài tập / máy / khu vực → nhân vật / câu chuyện.
- Không trùng nội dung giữa các video trong bộ; không làm song song video tổng hợp và video từng bài từ cùng cảnh.
- Lập bản đồ source và bảng tập trước, rồi dựng lần lượt (render hàng loạt: scripts/batch.py).
- Series: mỗi phần hook riêng, kết "CÒN TIẾP…", không hiện số tập.
- TLG tour: kiểu tour riêng (intro "THE LEGEND GYM" + hộp tiêu đề phần, nhãn máy khung viền có đường chỉ, kết "Còn tiếp…", không cold open).

## 3. Mở đầu
Cold open 0–3 s lấy khoảnh khắc đắt nhất (phản ứng thật, câu hỏi đánh vào băn khoăn, hoặc khung "XEM TRƯỚC"), kèm một dòng chữ hook đặt thẳng lên hình. Sau đó 3–10 s: ở đâu, với ai, vì sao đáng xem; nhãn tên người xuất hiện lần đầu.

## 4. Tên bài tập, máy (bài dễ nhầm)
Gập hông có tì vai trên máy: Romanian Deadlift / Hip Hinge. Ngồi kéo dây về mặt: Face Pull. Máy tạ đĩa ngồi kéo, tì ngực, tay cầm thấp: Machine Low Row.
Ngồi, đệm tì bắp tay, kéo từ trên đầu xuống: Pullover Machine. Máy kéo ngang từng tay: Row Machine. Máy đẩy đùi ra hai bên: Hip Abduction ("kip ad" = Hip Ab).
Máy đẩy ngực tay cầm rộng: Wide Chest Press. Máy ép ngực: Chest Fly. Nhắc tên máy thì phải có cảnh máy được thử.

## 5. Tiếng, hình
- Không tắt tiếng cảnh có người nói. Sàn tập: giữ tiếng gốc, lọc ồn cả clip một lần, nhạc nhỏ phía dưới. File gốc có đoạn im tuyệt đối do máy tự lọc ồn (DJI Osmo Pocket) thì ghi phiếu, khuyên tắt lọc ồn lần sau.
- Không dựng cảnh đếm rep.
- Chỉ khung dọc toàn khung, không trộn cảnh ngang trên nền mờ.
- Giữ tiếng cười, phản ứng tự nhiên ≤ 0,8 s. Zoom 1,2–1,3 vào khoảnh khắc đặc biệt 2–3 lần mỗi video, không zoom trong đoạn nói liền.
- Phụ đề: cảnh rộng dải dưới; POV, selfie chữ to 1/3 trên; bỏ câu Whisper tự bịa ("Hãy subscribe…").
- Cảnh lái xe, tập nặng: thêm dòng lưu ý an toàn nhỏ. Thực phẩm chức năng, khuyến mãi: câu cảnh báo bắt buộc lấy từ brief, không tự viết.
- Kiểm dáng tập: scripts/pose_report.py.
