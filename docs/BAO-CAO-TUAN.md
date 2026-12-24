# Báo cáo hiệu quả content tuần qua Telegram

Sếp chốt 24/12/2026: báo cáo hiệu quả content HFA, HFP, TLG gửi thẳng Telegram **sáng thứ 6** (trước họp MKT), không tạo việc trên bảng Toon's Office. Việc định kỳ "Họp thứ 6" chỉ còn phần kế hoạch tuần.

## Chạy thế nào
- Worker (thư ký Tony) tới **thứ 6 từ 07:00** thì chạy một lượt nền. Đổi giờ / thứ trong `worker/config.json`: `"thuKy": { "baoCaoTuan": { "thu": 5, "gio": "07:00" } }`; tắt bằng `{ "tat": true }`.
- Kỳ báo cáo: 7 ngày kết thúc hôm qua (chạy thứ 6 → thứ 6 tuần trước tới hết thứ 5), giờ Việt Nam, tính theo giờ đăng.
- Claude (làn các phòng, model của phòng Báo cáo, Chrome, **chỉ đọc**) mở Meta Business Suite và TikTok Studio, đọc từng bài trong kỳ của các Page cụm HFA, HFP, TLG, ghi `so-lieu-tuan.json`. Claude không nhận xét, không tính chỉ số.
- Worker tự tính và gửi một tin: KPI engagement, KPI lượt xem (nhịp 7 ngày), rồi từng brand (số bài, lượt xem, so tuần trước, ER, bài nổi bật, bài kém), cuối cùng Page chưa đọc được.
- Hết hạn mức hoặc lỗi: tự thử lại sau 1 giờ, tối đa 3 lần trong ngày, rồi báo lỗi. Lệnh Telegram `/baocao` chạy lại bất kỳ lúc nào.
- Thư mục làm việc: `<outputRoot>/_bao-cao-tuan/<ngày chạy>/`. 8 tuần gần nhất lưu trong sổ của Tony (`bao-cao-tuan.json`), phòng Lập kế hoạch / Kế hoạch tháng / Nghiên cứu tháng đọc lại qua `bao_cao_tuan` trong `du-lieu-van-phong.json`.
- Máy TOON phải bật và Chrome của Sếp đang đăng nhập Business Suite / TikTok Studio. Không có API Meta, không tốn tiền ngoài hạn mức Claude Pro (một lượt đọc số / tuần, thay cho 3 lượt phòng Báo cáo của "Họp thứ 6").

## Mục tiêu KPI: tư liệu "KPI content tuần" trong Thư viện
Kho này công khai nên mục tiêu không nằm ở đây. Thêm một tư liệu trong Thư viện (brand HT), tiêu đề bắt đầu bằng **KPI content tuần**, nội dung là một khối JSON. Đổi tháng / đổi bộ KPI thì sửa tư liệu này, không cần sửa code.

```json
{
  "ky": "2026-12",
  "cong_thuc_er": { "thich": 1, "binh_luan": 2, "chia_se": 4, "luu": 0 },
  "er": [
    { "ten": "HN · FB HFP, HFA, Times City", "nen_tang": "facebook", "trang": ["…tên Page…"], "tru": ["…từ loại trừ…"], "muc_tieu": 0.6 }
  ],
  "luot_xem": [
    { "ten": "HFA · lượt xem FB", "brand": "HFA", "nen_tang": "facebook", "trang": ["…"], "muc_tieu_thang": 500000 }
  ]
}
```

- `cong_thuc_er`: hệ số từng loại tương tác; ER = tổng (hệ số × số) ÷ lượt xem × 100, cộng các Page trong nhóm, bỏ story. Không ghi thì dùng (thích + 2 × bình luận + 4 × chia sẻ) ÷ lượt xem (cách chấm T11).
- `er[].muc_tieu`: % (0.6 = 0,60%). `luot_xem[].muc_tieu_thang`: mục tiêu cả tháng, worker chia theo số ngày của kỳ.
- `trang` / `tru`: Page thuộc nhóm khi tên Page (bỏ dấu) chứa một từ trong `trang` và không chứa từ nào trong `tru`.
- Thiếu tư liệu: báo cáo vẫn gửi số liệu từng brand, ghi chưa so với mục tiêu.
