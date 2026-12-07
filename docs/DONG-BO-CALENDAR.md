# Cập nhật tiến trình vào Calendar gốc

Worker cập nhật **ghi chú của ô Trạng thái** mỗi 5 phút sau khi có bước sản xuất hoàn thành hoặc việc hoàn thành/hủy. Mở ghi chú ô để xem mã việc, bước xong và bước kế tiếp. Giữ nguyên nội dung ô, định dạng, dropdown, công thức tổng hợp, ghi chú của người dùng và lịch đăng. Không gọi Claude, không thêm API trả phí, không cần migration. **Đã lên lịch** không được coi là **Đã đăng**; worker chỉ báo theo kết quả đăng có căn cứ. Không coi ghi chú là thao tác duyệt hoặc đăng bài.

## Bật trên máy chạy worker

1. Trong Google Cloud, bật Google Sheets API và tạo một service account chỉ dùng cho Calendar. Giữ tệp JSON khóa riêng trên máy worker, ngoài repo. Chia sẻ **chính xác những file PLAN gốc cần ghi** cho email service account với quyền Editor. Không chia sẻ cả thư mục PLAN. Không gửi khóa qua chat hay GitHub. Worker mặc định không bật.
2. Thêm vào `worker/config.json` trên máy, không thay cấu hình các phần khác:

   ```json
   "calendarSync": {
     "enabled": true,
     "credentialsFile": "C:/thu-muc-rieng/calendar-worker.json",
     "workbooks": {
       "HFA": ["ID_GOOGLE_SHEET_PLAN_GOC_HFA"]
     },
     "links": {
       "123": {
         "spreadsheetId": "ID_GOOGLE_SHEET_PLAN_GOC_HFA",
         "sheet": "Content Calendar",
         "key": "ID duy nhất trong cột ID của dòng"
       }
     }
   }
   ```

3. Với các brand khác, thêm mỗi file vào `workbooks` của đúng brand. Calendar phải có cột **ID** và **Trạng thái** ở cùng hàng tiêu đề (trong 15 dòng đầu). Mặc định đọc tối đa 300 dòng, có thể cấu hình `maxRows` đến 3000. Dùng ID ổn định, không dùng số dòng. Khi thêm ID vào kế hoạch, phải tránh trùng và tránh đổi ID đang liên kết.
4. Việc do kế hoạch tuần tạo mới có thể mang liên kết `calendar` trước khi duyệt. Việc cũ và việc giao trực tiếp chưa gắn ID thì dùng `links` theo mã việc Toon’s Office (chỉ số, không dấu #). Không tự đoán dòng theo tên hoặc dùng một liên kết cho nhiều việc. Các mốc cũ đã có liên kết tự động được đối chiếu trong 30 ngày; cấu hình `links` cho việc cũ hơn nếu cần.
5. Cập nhật repo rồi khởi động lại worker. Kiểm thử trước với bản sao PLAN và một việc thử đã hoàn thành: dùng file sao trong danh sách cho phép và cấu hình đúng mã, chờ tối đa 5 phút, kiểm tra chỉ ghi chú ô Trạng thái thay đổi. Sau khi kiểm thử xong, đổi sang ID file gốc. Lỗi Google chỉ báo trong log worker và tự thử lại; không chạy lại Claude hay bước đăng bài.

Tắt bằng cách đặt `enabled: false` rồi khởi động lại worker.
