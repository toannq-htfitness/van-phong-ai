# Đồng bộ hội thoại Pancake qua API

Worker chỉ gọi GET danh sách INBOX và GET tin nhắn của Page đã cấu hình. Không gửi tin, đánh dấu đã đọc, lấy media, hay lấy cookie. Không chỉnh cấu hình Botcake/Pancake. API trả giờ UTC; đổi sang GMT+7 để tổng hợp kỳ. Dùng mốc cập nhật theo từng Page; đọc chồng 48 giờ và bỏ qua bản hội thoại đã xử lý. Đồng bộ lần đầu mặc định 62 ngày và giới hạn 120 yêu cầu logic mỗi Page mỗi lượt worker; phần chưa xong được tiếp tục lần sau. Không khẳng định phủ toàn bộ nếu còn Page thiếu hoặc đang kéo bù. Mỗi hội thoại đọc tối đa hai trang tin; chỉ tính thời gian phản hồi của người thật nếu lấy đủ lịch sử và xác nhận được người gửi. Nhóm chủ đề dựa trên phần khách gửi được đọc, không phải toàn bộ lịch sử.

## Cấp đúng token, không đổi token đang chạy

1. Chủ Page mở Pancake → Page cần đọc → **Settings / Cài đặt → Tools / Công cụ → Public API access token → Sao chép**. Token bị che trên màn hình là bình thường. Dùng token hiện có nếu đã có, không bấm **Tạo Token** hoặc **Xóa token** nếu có kết nối đang dùng. API tài liệu hóa token theo Page nhưng **không cam kết token chỉ đọc**; giới hạn chỉ đọc do worker thực thi. Không dùng User Access Token toàn tài khoản.
2. Trên chính máy Windows chạy worker, lưu tệp JSON ngoài repo, ví dụ `C:/Users/PC/toon-pancake-tokens.json`. Không dán vào chat, GitHub, log, Supabase hay chia sẻ file trên Drive. Token thật chỉ nằm trong tệp riêng (thay ví dụ bằng ID và token):

   ```json
   { "PAGE_ID_A": "TOKEN_PAGE_A", "PAGE_ID_B": "TOKEN_PAGE_B" }
   ```

3. Trong `worker/config.json`, giữ phần `customerInsights` hiện có, đổi mục `pancake` thành:

   ```json
   "pancake": {
     "mode": "api",
     "tokenFile": "C:/Users/PC/toon-pancake-tokens.json",
     "pages": { "PAGE_ID_A": { "key": "HFA-NTT", "brand": "HFA" } },
     "lookbackDays": 62,
     "requestsPerPagePerRun": 120
   }
   ```

   Bật `customerInsights.enabled` và điền `cacheFile`, `bundleFile` theo [hướng dẫn plan tháng](CRM-PANCAKE-PLAN-THANG.md). Hai tệp này lưu ngoài repo. Cache giữ cursor và ID hội thoại của phần phân trang đang chạy trên máy, số liệu đã chốt chỉ lưu mã băm và thống kê. Nếu token hoặc Page chưa sẵn sàng, có thể tắt chế độ API để quay về nhập tệp xuất đã được cấp quyền. Không chạy hai nguồn cho cùng một Page cùng lúc.
4. Khởi động lại worker sau khi cập nhật code. Kiểm tra log `[insight Pancake]`; nếu 401/403, xác minh đúng Page và token của nó, không tự tạo lại. Đối chiếu một kỳ và Page thực tế trước khi dùng số liệu. Nếu bị giới hạn yêu cầu, worker giãn nhịp; mốc Page không tiến lên khi chưa kéo hết lượt. Không gọi Claude để kéo/tóm tắt tin.

Tham chiếu: [Pancake API](https://developer.pancake.biz/).
