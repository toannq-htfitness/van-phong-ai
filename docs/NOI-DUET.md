# Nối Claude Duet với Toon's Office

Toon's Office (bảng `tasks` trên Supabase, app Nhà Sếp) là **bảng chính**. Claude Duet làm việc chữ bằng tín dụng riêng,
nhưng mọi kết quả đều ghi vào bảng này, đi qua Nhà Sếp duyệt và chạy tiếp dây chuyền như phòng thường.

## Chia việc
| Duet làm | Toon's Office (worker trên máy TOON) làm |
|---|---|
| Kịch bản (`kich-ban`), biên bản họp (`ghi-hop`), học kiến thức mới (`hoc-kien-thuc`, cả việc định kỳ thứ Hai) | Dựng video, xuất ảnh/POSM, đẩy Drive G:, phiếu duyệt Telegram |
| Insight/nghiên cứu khi anh giao lẻ | `cap-nhat-skill` (sửa skill trên máy, đẩy bản mới lên Drive), việc cần Chrome/Business Suite trên TOON |

## Phòng `ngoai: "duet"` (app/rooms.json)
- Worker không nhận việc ở phòng này; phòng vẫn **mở** nên lập kế hoạch, tách việc và việc định kỳ vẫn tạo việc vào đó.
- Duet nhận việc: `room` thuộc phòng Duet, `status = 'cho'`, đã duyệt (`step > 0` hoặc `outputs._approval = 'approved'`), không `_paused`.
- Duet nộp bằng `duet_nop_ket_qua(id, phòng, text, tóm tắt[, ke_hoach])` → việc sang bước kế (thường là Nhà Sếp).
- Anh bấm "Yêu cầu sửa": việc quay lại phòng Duet với `boss_note`, Duet làm lại theo ghi chú.

## Việc Duet làm lẻ (ngoài dây chuyền)
Dùng `duet_tao_viec(...)`: việc đặt sẵn ở bước Nhà Sếp với `outputs[phòng]` đúng định dạng phòng đó, nên các bước sau chạy như cũ.

| Loại | Dây chuyền | Sau khi anh duyệt |
|---|---|---|
| Học kiến thức | `hoc-kien-thuc → nha-sep → luu-thu-vien → cap-nhat-skill` | Lưu Thư viện (Bài học), máy TOON cập nhật skill |
| Insight / nghiên cứu | `nghien-cuu-thang → nha-sep → luu-thu-vien` | Lưu Thư viện (Nghiên cứu) |
| Biên bản họp | `ghi-hop → nha-sep → luu-thu-vien → tach-viec` | Lưu Thư viện (Quyết định & biên bản họp), tạo việc từ `ke_hoach` |
| Kịch bản lẻ | `kich-ban → nha-sep → edit-video → nha-sep` | Phòng dựng nhận nguyên văn kịch bản |

- Định dạng `text` theo đúng prompt của phòng (vd. học kiến thức: Tóm tắt, Bài học, Đề xuất cập nhật skill, Đề xuất khác, Giả định).
- `ke_hoach` (biên bản họp) có dạng `{ "viec": [{ "title", "brand", "quy_trinh" }] }` giống `ke-hoach.json` của phòng lập kế hoạch.
- Khóa chống trùng `_k = duet:<loại>:<yyyy-mm-dd>:<slug>`; gọi lại cùng khóa trả về việc cũ.
- Mọi kết quả Duet có `nguon: "duet"` và nhật ký `task_events.kind = 'duet'`.

## Bàn giao video anh tự đăng (19/12/2026)

Edit video xong, Sếp duyệt → mỗi video một việc dừng ở ô Nhà Sếp **bàn giao** (không còn phòng Đăng bài cho video).
Nhận biết: `status = 'cho-sep'`, `room = 'nha-sep'`, `outputs ? '_ban_giao'` và `step = (outputs->'_ban_giao'->>'buoc')::int`.

```sql
select id, brand, title, outputs->'_ban_giao' as ban_giao
from public.tasks
where status = 'cho-sep' and room = 'nha-sep' and outputs ? '_ban_giao'
  and step = (outputs->'_ban_giao'->>'buoc')::int
order by id;
```

`_ban_giao`: `video`, `thumb`, `srt` (đường dẫn đầy đủ trên PC TOON, từ 23/12/2026 ưu tiên bản trên Drive đã đồng bộ ổ G:, ghi kiểu Windows với dấu `\` và chữ có dấu dạng NFC để dán thẳng vào hộp thoại Mở; bản cũ còn `/` thì đổi sang `\` trước khi gửi anh), `thu_muc` (thư mục chứa video, dán vào ô địa chỉ), `caption`
(null khi phòng Viết content chưa viết xong), `dang` (mỗi trang: `trang`, `nen_tang`, `caption`), `gio_de_xuat`,
`viec_goc` (việc dựng video), `tao_luc`. Sếp đăng xong bấm **Đã đăng · Hoàn thành** (app / Telegram) hoặc gửi link bài
→ `_ban_giao.da_dang_at` (+ `link`), việc đi tiếp Phiếu base (Step Up: Xong luôn). Duet chỉ đọc, không tự bấm Hoàn thành.

## Duet gửi tin Telegram cho Sếp (24/12/2026)

Dùng khi Sếp muốn nhận báo cáo của Duet (báo cáo tuần, báo cáo hiệu quả...) trên Telegram mà không phải duyệt.

```sql
select public.duet_gui_telegram('<b>Báo cáo tuần 18–24/12</b>
- dòng 1
- dòng 2');
```

- Hàm ghi một dòng `tony_chat` (`ai = 'duet'`, `kenh = 'telegram'`, `xu_ly = false`) và trả về id. Worker quét cùng nhịp khung chat Tony
  (16 giây, 56 giây khi chạy tiết kiệm), gửi tới **đúng chat của Sếp** trong `config.json`, rồi đánh `xu_ly = true`. Không gọi Claude, không tốn hạn mức.
- Định dạng HTML của Telegram: chỉ `<b>`, `<i>`, `<a href>`, `<code>`; ký tự `&`, `<`, `>` trong chữ thường phải viết `&amp;`, `&lt;`, `&gt;`.
  HTML hỏng thì worker gửi lại dạng chữ trơn.
- Mỗi dòng tối đa 8000 ký tự; worker tự chia thành nhiều tin (mỗi tin ≤ 3900 ký tự, không cắt giữa dòng). Dài hơn thì gọi hàm nhiều lần.
- Kiểm tra đã gửi: `select id, xu_ly from tony_chat where id = <id>;` (true = đã gửi). Gửi lỗi ngay phần đầu thì worker trả về `false` để gửi lại lần sau.
  Worker tắt hoặc chưa cấu hình Telegram thì dòng nằm chờ, khi bật lên mới gửi.
- Tin cũng hiện trong khung chat Tony trên app, nhãn "Duet".

## Quy tắc
- Duet chỉ ghi qua các hàm trong `supabase/duet.sql` (`duet_nop_ket_qua`, `duet_tao_viec`, `duet_gui_telegram`), không sửa bảng trực tiếp, không xóa việc.
- Không ghi số KPI, tên/số điện thoại khách vào repo (repo công khai).
- Chưa chạy `duet.sql` và chưa cho Duet ghi tự động khi anh chưa đồng ý.

## Skill trên Drive
- Phòng `cap-nhat-skill` ghi `skill-da-sua.json` (mảng tên skill). Worker đóng gói từng skill thành `<tên>.skill` và đẩy vào **một** thư mục:
  `skillDriveDir` trong config.json, để trống thì worker tự tìm thư mục `Skill Claude (đầy đủ)` trong `Drive của tôi` (hoặc `My Drive`) trên mọi ổ Google Drive for desktop; thư mục này nằm ở Drive toannq, đăng nhập thêm vào Drive for desktop trên TOON thành một ổ riêng cạnh G:. Khi khởi động, worker đẩy các skill tự xây chưa có trên thư mục này (danh sách `skillDongBo`, mặc định 11 skill của repo edit-video-skill + 4 skill mẫu designer từ 22/12/2026: edit-feedback, edit-video-vlog-review, edit-voice-off-giai-thich, edit-talking-head-motion); image-design kèm brand kit của talking-head-edit (bỏ outro/popup).
- Bản mới ghi đè bản cũ cùng tên; không tạo bản trùng. Đường dẫn ghi ở `outputs['cap-nhat-skill'].skill_drive`.
- Các file `.skill` cũ rải ở thư mục khác trên Drive không bị đụng tới; anh tự gom hoặc xóa nếu muốn.
