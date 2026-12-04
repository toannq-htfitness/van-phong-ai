-- Chống tạo trùng việc (04/12/2026). Chạy SAU schema.sql, chạy lại nhiều lần không sao. KHÔNG bắt buộc: chưa chạy thì
-- worker vẫn kiểm tra trước khi tạo (chống trùng khi chạy lại / worker dừng giữa chừng); chạy rồi thì chặn được cả
-- trường hợp hai lượt kiểm tra cùng lúc (Postgres từ chối bản thứ hai, worker lấy lại việc đã có).
--
-- Khóa nằm trong outputs._k (không thêm cột mới, app và việc cũ không bị ảnh hưởng):
--   tach:<id kế hoạch>:<thứ tự>   — việc tách từ kế hoạch đã duyệt
--   danh-gia:tu-dong:<YYYY-MM-DD> — việc đánh giá WIN/FLOP tự động mỗi ngày (giờ Việt Nam)
--
-- Cách áp dụng: Supabase → SQL Editor → New query → dán file này → Run.

create unique index if not exists tasks_khoa_chong_trung
  on public.tasks ((outputs->>'_k'))
  where outputs ? '_k';
