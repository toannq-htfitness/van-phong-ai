-- Báo cáo hiệu quả content tuần chuyển sang Telegram sáng thứ 6 (Sếp chốt 24/12/2026), không tạo việc trên bảng.
-- Bỏ bước Báo cáo khỏi việc định kỳ "Họp thứ 6 · HFA / HFP / TLG": phần kế hoạch tuần giữ nguyên lịch và quy trình còn lại.
-- Chạy SAU khi gộp PR và worker đã chạy bản mới. Chạy lại không sao (chỉ đổi dòng còn bước bao-cao).
update public.viec_dinh_ky
set pipeline = array_remove(pipeline, 'bao-cao'),
    brief = 'Kế hoạch tuần tới cho buổi họp MKT thứ 6 (báo cáo hiệu quả content gửi Telegram sáng thứ 6). Tạo tự động theo nhịp làm việc.'
where title like 'Họp thứ 6 ·%' and 'bao-cao' = any(pipeline);
