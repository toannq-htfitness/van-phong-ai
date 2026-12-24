-- Việc định kỳ theo nhịp làm việc (từ T12/2026). Chạy SAU viec-dinh-ky.sql. Chạy lại không tạo trùng (so theo tên).
--   Họp thứ 6     : T5 13:00 / 13:30 / 14:00 (HFA / HFP / TLG) → kế hoạch tuần, kịp duyệt trước buổi họp
--                   (báo cáo hiệu quả content đi Telegram sáng thứ 6 từ 24/12/2026, không còn bước Báo cáo: xem bao-cao-tuan.sql)
--   Xu hướng      : CN 08:00 (HFP) → 2 topic, mỗi topic 2–3 bài/video tuần sau
--   Kế hoạch tháng: ngày 25 08:00 / 08:30 / 09:00 (HFA / HFP / TLG) → Google Sheet trong PLAN
--   Học kiến thức : T2 08:00 → Thư viện + tối ưu skill
-- Giờ lệch nhau 30 phút để các phòng không mở trình duyệt cùng lúc. Tắt / sửa giờ trong app, mục Việc định kỳ.

insert into public.viec_dinh_ky (title, brand, brief, urgency, pipeline, lap)
select v.title, v.brand, v.brief, 2, v.pipeline, v.lap
from (values
  ('Họp thứ 6 · HFA', 'HFA', 'Kế hoạch tuần tới cho buổi họp MKT thứ 6 (báo cáo hiệu quả content gửi Telegram sáng thứ 6). Tạo tự động theo nhịp làm việc.',
     array['lap-ke-hoach','nha-sep','tach-viec'], '{"kieu":"tuan","thu":[4],"gio":"13:00"}'::jsonb),
  ('Họp thứ 6 · HFP', 'HFP', 'Kế hoạch tuần tới cho buổi họp MKT thứ 6 (báo cáo hiệu quả content gửi Telegram sáng thứ 6). Tạo tự động theo nhịp làm việc.',
     array['lap-ke-hoach','nha-sep','tach-viec'], '{"kieu":"tuan","thu":[4],"gio":"13:30"}'::jsonb),
  ('Họp thứ 6 · TLG', 'TLG', 'Kế hoạch tuần tới cho buổi họp MKT thứ 6 (báo cáo hiệu quả content gửi Telegram sáng thứ 6). Tạo tự động theo nhịp làm việc.',
     array['lap-ke-hoach','nha-sep','tach-viec'], '{"kieu":"tuan","thu":[4],"gio":"14:00"}'::jsonb),
  ('Săn xu hướng cho tuần sau', 'HFP', 'Quét nguồn xu hướng (Threads, nhóm FB) → 2 topic, mỗi topic 2–3 bài/video tuần sau. Tạo tự động theo nhịp làm việc.',
     array['xu-huong','nha-sep','tach-viec'], '{"kieu":"tuan","thu":[7],"gio":"08:00"}'::jsonb),
  ('Kế hoạch tháng sau · HFA', 'HFA', 'Ngày 25: nghiên cứu khách (cả tin chưa đọc), đối thủ, KOL/KOC → kế hoạch tháng sau trên Google Sheet trong PLAN. Tạo tự động theo nhịp làm việc.',
     array['nghien-cuu-thang','nha-sep','luu-thu-vien','ke-hoach-thang','nha-sep','luu-thu-vien'], '{"kieu":"thang","ngay":[25],"gio":"08:00"}'::jsonb),
  ('Kế hoạch tháng sau · HFP', 'HFP', 'Ngày 25: nghiên cứu khách (cả tin chưa đọc), đối thủ, KOL/KOC → kế hoạch tháng sau trên Google Sheet trong PLAN. Tạo tự động theo nhịp làm việc.',
     array['nghien-cuu-thang','nha-sep','luu-thu-vien','ke-hoach-thang','nha-sep','luu-thu-vien'], '{"kieu":"thang","ngay":[25],"gio":"08:30"}'::jsonb),
  ('Kế hoạch tháng sau · TLG', 'TLG', 'Ngày 25: nghiên cứu khách (cả tin chưa đọc), đối thủ, KOL/KOC → kế hoạch tháng sau trên Google Sheet trong PLAN. Tạo tự động theo nhịp làm việc.',
     array['nghien-cuu-thang','nha-sep','luu-thu-vien','ke-hoach-thang','nha-sep','luu-thu-vien'], '{"kieu":"thang","ngay":[25],"gio":"09:00"}'::jsonb),
  ('Học kiến thức mới', 'HFP', 'Đọc các kênh học content → lưu Thư viện → tối ưu skill văn phòng. Tạo tự động theo nhịp làm việc.',
     array['hoc-kien-thuc','nha-sep','luu-thu-vien','cap-nhat-skill'], '{"kieu":"tuan","thu":[1],"gio":"08:00"}'::jsonb)
) as v(title, brand, brief, pipeline, lap)
where not exists (select 1 from public.viec_dinh_ky d where d.title = v.title);
