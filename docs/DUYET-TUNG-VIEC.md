# Toon’s Office: duyệt và xử lý từng việc

Áp dụng cùng một luồng cho mọi thương hiệu. Không có cờ thử theo brand.

## Cách dùng

1. **Tony / Nhà Sếp:** mặc định xem tất cả việc từ Gấp đến Đã dời; trong cùng mức, xem việc chờ anh và hạn bước gần trước. Có thể lọc Cần xử lý sớm hoặc Có thể hoàn thành hôm nay. Bấm nút ngay trên từng dòng; phiếu đăng vẫn mở chi tiết trước khi duyệt. Một dòng là một đầu ra độc lập. Video đăng nhiều Page theo cùng phiếu vẫn là một việc; brief, quay, dựng và duyệt nằm cùng quy trình.
2. **Duyệt để làm (từ 07/12/2026, áp dụng cho MỌI việc mới):** giao trên app, Tony, việc định kỳ, Thư ký, tách từ kế hoạch, biến thể… đều vào trạng thái chờ duyệt. Worker nhắn Telegram “🆕 Việc mới chờ anh duyệt” kèm nút ✅ Duyệt để làm · ⚡ Duyệt, chạy ngay · Dời nhắc 24h · ✖ Hủy. Chưa duyệt thì không phòng nào nhận. Việc đã qua bước đầu thì chạy tiếp các bước của nó, không phải duyệt lại.
   - **Phòng làm lần lượt:** phòng chỉ nhận việc MỚI khi việc trước nó đã làm ở phòng đó xong hết các bước (xong hoặc hủy). Việc Sếp tạm dừng không giữ phòng. **⚡ Chạy ngay** bỏ qua luật này cho riêng việc đó. Phòng nội bộ (tách việc, lưu Thư viện) không tính.
   - **Điều phối hàng chờ:** mỗi việc đang xếp hàng có nút ⬆ Ưu tiên (lên đầu hàng; bấm lần nữa để bỏ) · ⚡ Chạy ngay · ⏸ Tạm dừng (về chờ duyệt, bấm Chạy tiếp để làm lại) · ✖ Hủy. Có trên bảng Nhà Sếp, chi tiết việc, Telegram và lệnh /hang (xem cả hàng theo thứ tự phòng sẽ nhận).
3. **Chờ dữ liệu không chiếm hàng:** quy trình kịch bản → quay → dựng dùng cổng gửi source hiện có. Điền mốc quay, hạn source, vật liệu và người gửi trong Mốc chuẩn bị. Đến cổng này gửi link/source để chuyển sang dựng. Mốc tính lùi có nhãn đề xuất; không tự sửa lịch quay/lịch đăng. Nếu không đủ thời gian, chọn đổi giờ đăng trong chi tiết hoặc chỉnh yêu cầu đầu ra.
4. **Duyệt đầu ra** xác nhận kết quả của một phòng. **Duyệt phiếu đăng** là nút riêng trong chi tiết. Bảng và Telegram không lặp nguyên văn caption/media. Mở chi tiết để xem toàn văn. Telegram chưa có URL app có thể mở nội dung đầy đủ theo từng phần.
5. **Dời nhắc 24h** không đổi giờ quay hay giờ đăng. Ở chi tiết trên app có thể bấm Hiện lại ngay để bỏ dời. Nếu đổi chính giờ đăng trước bước đăng, phải lập và duyệt phiếu mới.
6. Mốc mặc định lấy từ mục thoi_gian_chuan_bi_gio trong app/rooms.json. Trong JSON của kế hoạch có thể ghi chuan_bi với quay_at, source_at, source, source_owner và han_buoc (mốc ISO +07:00; chỉ số bước bắt đầu từ 0). Khi biết lịch quay thật, nhập mốc đó thay vì ghi ngày quay chỉ ở phần brief.
7. File phiếu đã bàn giao có thể mở qua bản lưu riêng tư theo phiên bản nếu tải được và nằm dưới giới hạn ticketFileMaxMb (mặc định 45 MiB). File lớn hoặc không tải được vẫn hiện đường dẫn trên PC hoặc link nguồn nếu có. Không sửa bucket hoặc đặt file ở chế độ công khai.

## Áp dụng sau khi duyệt bản sửa

- Bản này không push, deploy, khởi động worker thật hay sửa Supabase. Metadata mới nằm trong outputs; không có migration. Nếu hệ thống đã có chỉ mục supabase/chong-trung.sql thì tiếp tục dùng. Dùng đúng một worker trên PC, không chạy bản cũ song song bản mới.
- Tại bản sao repo của anh, kiểm tra git status và dùng git apply --check toon-office.patch. Nếu không có xung đột, dùng git apply toon-office.patch. Bản sửa lấy từ commit 9becbe4; nếu repo đã tiến thêm, đọc diff trước khi áp dụng.
- Khi quyết định bật, dừng worker cũ, giữ nguyên worker/config.json và dữ liệu đầu ra, chạy npm test trong worker rồi khởi động bằng chay-worker.cmd hoặc npm start. App và worker nên dùng cùng bản. Không dùng --kiem-tra để thử offline vì lệnh cũ có gửi thử Telegram.
- Việc đang chờ, việc đang chạy và phiếu đã duyệt không bị chuyển trạng thái hàng loạt. Nút Telegram cũ không có mã phiên bản sẽ mở chi tiết thay vì duyệt bước khác. Thay đổi mốc mới làm nút duyệt cũ mất hiệu lực.
- Các phòng gọi Claude qua một làn chung; Tony có làn riêng để Sếp được trả lời ngay cả khi phòng đang làm. Giữ model đã cấu hình theo từng phòng. Không thêm API trả phí; CLI con không kế thừa khóa hoặc endpoint Anthropic API hay lựa chọn Bedrock/Vertex/Foundry do môi trường cấp. Dùng phiên đăng nhập Claude Code Pro và kiểm tra phần chi trả bổ sung của tài khoản khi bật.
- Bản tin, tóm tắt, tính mốc, duyệt và nhập hàng chờ đều bằng code. Bản sửa chỉ chuyển bàn giao trực tiếp, theo đúng phòng, và có thể giữ đầu ra biên tập khi đầu vào không đổi. Không tái sử dụng để bỏ bước đăng thật hay báo cáo số liệu cập nhật. Lập phiếu bằng code khi đủ dữ liệu và gửi nguyên văn yêu cầu sửa qua nút Telegram là hai cơ chế cũ được giữ lại. Chưa đo phần trăm token.
