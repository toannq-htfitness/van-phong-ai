# Lấy số TikTok qua API (HFP, HFA, TLG)

Script chạy trên GitHub Actions, lấy lượt xem, like, bình luận, chia sẻ từng video và số kênh của 3 tài khoản
TikTok, ghi vào Supabase, rồi tính ER theo cách của sếp. Không phải chuyển tài khoản trong TikTok Studio.
Thời gian xem, follower tăng thêm và nguồn traffic API không trả, vẫn đọc ở TikTok Studio khi làm báo cáo.

## Thành phần
| Phần | Việc |
|---|---|
| `supabase/tiktok.sql` | 4 bảng (`tiktok_tai_khoan`, `tiktok_video`, `tiktok_video_so`, `tiktok_kenh_so`) + 2 view (`tiktok_video_moi_nhat`, `tiktok_er_thang`). RLS bật, app không đọc được token. |
| `.github/workflows/tiktok-cap-quyen.yml` | Chạy tay mỗi kênh một lần: đổi mã cấp quyền lấy token, lưu Supabase. |
| `.github/workflows/tiktok-lay-so.yml` | Hằng ngày 8:15 sáng (giờ VN) + chạy tay: làm mới token, lấy số video đăng trong 75 ngày gần nhất. |
| `tiktok/*.mjs` | Script Node 20, không cần cài thêm gì. |

## Cài một lần
1. Chạy `supabase/tiktok.sql` trong SQL Editor của Supabase (chỉ thêm bảng mới).
2. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**, tạo 4 secret:
   `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET` (TikTok for Developers → app → sandbox),
   `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` (giống trong `worker/config.json`).
3. Với từng kênh (đăng nhập đúng tài khoản TikTok đó trên trình duyệt, nên dùng cửa sổ ẩn danh mỗi kênh):
   mở link dưới (thay `CLIENT_KEY`), bấm cho phép, trang chuyển về htfitness.vn.
   ```
   https://www.tiktok.com/v2/auth/authorize/?client_key=CLIENT_KEY&scope=user.info.basic,user.info.stats,video.list&response_type=code&redirect_uri=https%3A%2F%2Fhtfitness.vn%2F&state=ht-tiktok&disable_auto_auth=1
   ```
   Chép cả địa chỉ trên thanh trình duyệt, vào **Actions → TikTok - cap quyen → Run workflow**, chọn kênh, dán vào ô
   địa chỉ, bấm Run. Mã chỉ dùng một lần và hết hạn nhanh, nên chạy ngay.
4. **Actions → TikTok - lay so → Run workflow** để lấy số lần đầu. Từ đó chạy tự động mỗi sáng.

## Đọc số
```sql
select * from public.tiktok_er_thang order by thang_dang desc, kenh;
```
ER = (Like + 2×bình luận + 4×chia sẻ) ÷ lượt xem, video đăng trong tháng, số mới nhất của từng video
(`/channel_private/kpi-cach-tinh.md`). % đạt KPI tối đa 130% tính ở báo cáo, không trong view.

## Lưu ý
- Repo công khai, log Actions ai cũng xem được: script không in token, mã hay khóa; giá trị nhạy cảm được che (`::add-mask::`).
- Token truy cập sống 24 giờ, làm mới mỗi lần chạy. Quyền (refresh token) sống 365 ngày: log cảnh báo khi còn dưới 30 ngày,
  lúc đó làm lại bước 3.
- GitHub tự tắt lịch chạy của repo công khai sau 60 ngày repo không có commit; khi đó bật lại trong tab Actions.
- API chỉ trả video công khai.
