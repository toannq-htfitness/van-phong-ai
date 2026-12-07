# CRM + Pancake cho nghiên cứu và plan tháng

Hai phòng dùng chung gói tổng hợp của đúng brand, không mở CRM hoặc hộp thư thô. Thống kê chạy bằng Node trên worker, không gọi thêm Claude. Kỳ là tháng hiện tại đến lúc chốt, so với cùng phần kỳ trước (giờ Việt Nam). Tách deal **tạo trong kỳ** và deal **đóng trong kỳ**, không đánh đồng mẫu số, không cộng số hội thoại vào số deal. Chỉ công bố nhóm từ 5; chủ đề được gắn bằng bộ từ khóa nên là dấu hiệu chứ không xác nhận nguyên nhân. Mỗi đề xuất đi vào Khách hàng, Tuyến nội dung và Chuyển đổi theo cấu trúc có sẵn của PLAN.

## Bật CRM (chỉ đọc)
- Worker dùng tab **Deals**, một Deal ID một bản ghi. Dò cột theo tên. Không tải Contacts, SĐT, tên, link cá nhân, ghi chú sức khỏe được nhận diện theo người hay tải file CRM vào Claude. Ghi chú MKT/mục tiêu chỉ được phân loại ngay trên worker; cache lưu mã đã băm có khóa và nhãn, không lưu câu nguyên văn. Nếu hồ sơ chỉ có ghi chú ở Leads/Contacts, báo thiếu, không suy từ dòng khác.
- Khi chạy, chỉ đọc ba cột ngày để xác định phần thay đổi; Google Sheets không có lọc bản ghi theo ngày ở máy chủ. Chi tiết chỉ tải các hàng trong vùng cần, theo danh sách cột tối thiểu. Có 7 ngày đọc chồng để cập nhật deal thay đổi và đối soát lại 95 ngày mỗi tuần; không coi file là append-only. Với cập nhật CRM bị lỗi, ghi log, giữ bản gần nhất tối đa 7 ngày, không đoán số.
- Tạo/chọn tài khoản dịch vụ Google của worker, cấp **Viewer** cho file CRM, bật Google Sheets API. Kiểm tra chính sách chia sẻ của tổ chức trước khi cấp. Giữ khóa JSON ngoài repo và không gửi qua chat. Không dùng API Claude trả phí.
- Dùng Page quảng cáo map đúng brand và cơ sở map sang mã ổn định. Cơ sở dùng chung nhiều brand không tự gán brand. Cột dịch vụ được map đúng tên đã dùng; có thể thêm biến thể viết tay. Khóa học phải tách HFI; không gộp vào khách mua thẻ/HLV.

Ví dụ trong `worker/config.json` (bổ sung vào phần đã có, không ghi đè cấu hình khác):

```json
"customerInsights": {
  "enabled": true,
  "bundleFile": "C:/HT-riêng/insights-monthly.json",
  "cacheFile": "C:/HT-riêng/insights-cache.json",
  "crm": {
    "spreadsheetId": "ID CRM",
    "credentialsFile": "C:/HT-riêng/google-reader.json",
    "branches": {
      "Nguyễn Trọng Tuyển": { "key": "NTT" },
      "Ngoại Giao Đoàn": { "key": "NGD", "brand": "HFP" }
    },
    "pages": { "TÊN PAGE ĐÃ XÁC NHẬN": "HFA" },
    "services": { "Thẻ hội viên": "member", "HLV": "coach", "Khoá học": "course" },
    "courseBrand": "HFI"
  },
  "pancake": {
    "deltaFile": "C:/HT-riêng/pancake-delta.json",
    "pages": { "PAGE_ID_ĐÃ_XÁC_NHẬN": { "key": "HFA-NTT", "brand": "HFA" } }
  }
}
```

## Nguồn Pancake

Ưu tiên [đồng bộ trực tiếp qua API](PANCAKE-API.md) khi có token đúng Page. Link dashboard không cấp quyền cho worker. Chỉ dùng cách xuất tệp dưới đây nếu chưa dùng API.
- Mỗi lần export từ nguồn được cấp quyền, chỉ xuất phần mới/sửa, rồi chuyển về JSON chuẩn dưới đây. Người có quyền Pancake cần xác nhận Page và cách export/API trong gói đang dùng. Không dùng cookie, không đọc Page ngoài danh sách, không đánh dấu đã đọc, không trả lời khách.
- `as_of`: mốc dữ liệu thực, không phải giờ đọc file; `conversations` gồm `page_id`, `conversation_id`, `first_customer_at`, `updated_at`, `first_human_reply_at` (bỏ trống nếu chưa xác minh), `customer_text` (chỉ phần khách nói cần phân loại hoặc bản tóm tắt đã làm sạch). Không nhét toàn bộ transcript. Mốc thời gian phải nhất quán UTC+7 hoặc có offset. Tệp xuất chứa dữ liệu riêng: lưu ngoài repo, chỉ trên máy worker; xóa theo quy định lưu giữ của HT. Chỉ cache nhãn và số, không cache văn bản. Gộp bản sửa mới nhất theo Page + ID hội thoại; chưa ghép hội thoại với deal nếu không có khóa được phép và đối chiếu chính xác.
- Khi chưa có export, gói Pancake hiển thị thiếu dữ liệu. Khi dùng export một phần, số chỉ đại diện cho mẫu đã có, không khẳng định phủ toàn bộ inbox. Không lấy bot trả lời làm nhân viên phản hồi. Hai nguồn có thể chốt ở ngày khác nhau; đọc mốc từng nguồn.

## Kiểm tra
Cập nhật và khởi động lại worker; kiểm tra log `[insight]`, so đối chiếu một nhóm hoặc một kỳ với nguồn gốc trước khi dùng để ra quyết định. Gói tổng hợp không thay thế sổ tay/USP; khi thiếu, để **Chờ dữ liệu** thay vì gom toàn bộ lịch sử. Lần sau chỉ đổi danh bạ Page, từ điển dịch vụ hoặc nhãn sau khi kiểm tra mẫu; thay đổi ánh xạ CRM tự yêu cầu đối soát lại. Không vào Supabase migration, không sửa file nguồn.
