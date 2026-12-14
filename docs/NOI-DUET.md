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

## Quy tắc
- Duet chỉ ghi qua 2 hàm trong `supabase/duet.sql`, không sửa bảng trực tiếp, không xóa việc.
- Không ghi số KPI, tên/số điện thoại khách vào repo (repo công khai).
- Chưa chạy `duet.sql` và chưa cho Duet ghi tự động khi anh chưa đồng ý.

## Skill trên Drive
- Phòng `cap-nhat-skill` ghi `skill-da-sua.json` (mảng tên skill). Worker đóng gói từng skill thành `<tên>.skill` và đẩy vào **một** thư mục:
  `skillDriveDir` trong config.json, để trống thì worker tự tìm thư mục `Skill Claude (đầy đủ)` trong `Drive của tôi` (hoặc `My Drive`) trên mọi ổ Google Drive for desktop; thư mục này nằm ở Drive toannq, đăng nhập thêm vào Drive for desktop trên TOON thành một ổ riêng cạnh G:. Khi khởi động, worker đẩy các skill tự xây chưa có trên thư mục này (danh sách `skillDongBo`, mặc định 11 skill của repo edit-video-skill); image-design kèm brand kit của talking-head-edit (bỏ outro/popup).
- Bản mới ghi đè bản cũ cùng tên; không tạo bản trùng. Đường dẫn ghi ở `outputs['cap-nhat-skill'].skill_drive`.
- Các file `.skill` cũ rải ở thư mục khác trên Drive không bị đụng tới; anh tự gom hoặc xóa nếu muốn.

## Ghép việc trùng (14/12/2026)

File `supabase/duet-ghep-viec.sql`, đã chạy trên Supabase. Sếp thả source hoặc biên bản họp trong Claude Duet,
Duet đọc cả bảng, liệt kê việc khớp, Sếp xác nhận một lần, rồi Duet mới gọi hàm.

- `duet_cho_source(t)`: đúng / sai, việc đang chờ Sếp gửi source (giống `WF.kind(t) === "source"`).
- `duet_gui_source(ids[], text)`: gắn một source cho nhiều việc, như Sếp bấm 📥 Gửi source. Việc không đang chờ
  source thì bỏ qua, trả về trong `bo_qua` kèm lý do.
- `duet_bo_sung(id, note, ca_dang_lam = false)`: nối "Bổ sung ngày… (Sếp qua Claude Duet)" vào cuối yêu cầu.
  Việc phòng đang làm mặc định trả `dang-lam` để Duet áp lại sau; `ca_dang_lam = true` thì ghi luôn và worker
  làm lại bước đang chạy theo yêu cầu mới. Việc đang chờ Sếp đổi yêu cầu thì nút Telegram cũ hết hiệu lực.

Tony không đổi: vẫn chỉ gửi phòng cho việc đang chờ Sếp, tối đa 12 việc mỗi tin.
