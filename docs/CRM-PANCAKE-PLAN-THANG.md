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
    "pipelines": { "Tư vấn Thẻ tập": "member", "Tư vấn Huấn luyện viên": "coach", "Tư vấn Khoá học": "course", "Tái ký thẻ tập": "renew", "Tái ký Huấn luyện viên": "renew", "Chăm sóc học viên": "renew" },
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

## Chân dung, phễu, lý do lost (từ 10/12/2026)

File **Base CRM - HT Fitness** là bản đồng bộ tự động từ Base, cập nhật mỗi giờ, cộng dồn theo thời gian (tab Deals). Các dòng xếp theo pipeline, không theo ngày.

**Cách giữ token thấp mà vẫn đúng**
- Mọi việc đọc và đếm chạy bằng Node trong worker, qua Google Sheets API: **0 token Claude**, dù file lớn tới đâu. Mỗi lượt chỉ đọc 3 cột ngày để tìm dòng mới hoặc vừa đổi, rồi đọc đúng các ô cần của những dòng đó. Đọc chồng 7 ngày; mỗi tuần đối soát lại 95 ngày.
- Claude chỉ nhận gói số đã gom: ≤14 KB mỗi brand cho phòng Nghiên cứu / Kế hoạch tháng, và ≈1–2 KB chữ cho Tony. Chi phí này cố định, không tăng theo kích thước file. File càng dài thì số càng chính xác, nhưng token không đổi.
- Tony chỉ đính kèm số khách khi câu hỏi nói về khách, lead, insight, phễu hay lý do lost. Lệnh `/insight [brand]` trả số bằng code, không gọi Claude.

**Thêm vào gói** (chỉ nhóm từ 5 trở lên, tối đa 8 nhóm mỗi trường)
- `pheu_theo_dich_vu`: theo Pipeline Base, deal tạo trong kỳ → won / lost / đang mở; lost dừng ở giai đoạn nào; deal mở đang ở đâu.
- `ly_do_lost_trong_ky`: mã "Lý do lost (ID)" của Base, nhóm từ khóa trong "Ghi chú lost" (giá/ngân sách, không liên lạc được, xa, bận, chọn nơi khác, chỉ tham khảo, lead rác) và nguồn của deal lost.
- `chan_dung_deal_tao`: Nguồn, Độ tuổi, Giới tính, Mức độ quan tâm, Đối tượng hội viên, Ngân sách dự kiến, Kinh nghiệm tập luyện, nhu cầu (từ khóa ghi chú).
- Không đọc: Tên deal, SĐT, 9 số cuối, link, Link Facebook khách, QR Zalo, "Vấn đề bệnh lý, sức khoẻ". Ô danh mục trông giống dữ liệu cá nhân (dãy số dài, link, email) bị gom vào "khac".

**Chân dung đã duyệt**: mục "Khách hàng tháng này" của Nghiên cứu tháng (sau khi Sếp duyệt và lưu vào Thư viện) là chân dung chính thức. Tony đọc kèm bản mới nhất khi trả lời. Không cần thêm phòng Claude riêng cho dữ liệu: "phòng dữ liệu" chính là tác vụ Node này.
