# Toon's Office — Bản 1

Giao việc trên điện thoại → các phòng (AI agent chạy skill của anh trên PC) làm lần lượt từng khâu → dừng ở **Nhà Sếp** chờ anh duyệt / trả lời → Telegram nhắc theo mức khẩn.

Các phòng tự động và việc của từng phòng: xem mục "Các phòng đang chạy". Phòng chưa mở ghi "Sắp mở" trên sơ đồ.

| Phần | Chạy ở đâu | Chi phí |
|---|---|---|
| App (`app/`) | GitHub Pages, mở trên điện thoại như app | 0 đ |
| Dữ liệu việc (`supabase/schema.sql`) | Supabase gói Free | 0 đ |
| Worker (`worker/`) | PC của anh, gọi Claude Code | gói Claude anh đang trả |
| Nhắc việc | Bot Telegram | 0 đ |

---

## Cài đặt một lần (khoảng 20 phút)

### Bước 1. Supabase (nơi lưu việc)
1. Vào https://supabase.com → **Start your project** → đăng nhập bằng GitHub.
2. **New project**: tên `van-phong-ai`, Region **Southeast Asia (Singapore)**, tự đặt mật khẩu database (ghi lại, ít dùng).
3. Menu trái **SQL Editor** → **New query** → dán toàn bộ file `supabase/schema.sql` → **Run**. Làm tiếp như vậy với `supabase/thu-vien.sql` (nhà Thư viện) và `supabase/viec-dinh-ky.sql` (việc định kỳ), rồi `supabase/tony-chat.sql` (khung chat Tony trong app), `supabase/chong-trung.sql` (tùy chọn, chặn tạo trùng việc), `supabase/dinh-ky-nhip.sql` (8 việc định kỳ theo nhịp: họp T6, xu hướng CN, kế hoạch ngày 25, học kiến thức T2).
4. Cũng trong SQL Editor, chạy dòng sau (thay bằng email của anh):
   ```sql
   insert into public.owners (email) values ('email-cua-anh@gmail.com');
   ```
5. **Authentication → Users → Add user → Create new user**: nhập email trên + mật khẩu đăng nhập app, tích **Auto Confirm User**.
6. **Authentication → Sign In / Providers**: tắt **Allow new users to sign up** (để người lạ không tự tạo tài khoản).
7. **Project Settings → API** (hoặc **API Keys**), lấy 3 thứ:
   - **Project URL**
   - **anon / publishable key**: dán vào `app/config.js`
   - **service_role / secret key**: chỉ dán vào `worker/config.json`, không đưa ai, không đưa lên mạng.

### Bước 2. Bot Telegram (nhắc việc)
1. Trong Telegram tìm **@BotFather** → gõ `/newbot` → đặt tên, ví dụ `Văn phòng AI HT` → nhận **token**.
2. Mở bot vừa tạo, bấm **Start**, nhắn một chữ bất kỳ.

### Bước 3. Cấu hình worker
1. Chép `worker/config.example.json` thành `worker/config.json`, điền:
   - `supabaseUrl`, `supabaseServiceKey` (Bước 1)
   - `telegramToken` (Bước 2)
2. Mở PowerShell trong thư mục `worker`, chạy:
   ```
   node worker.js --tim-chat-id
   ```
   Chép số `chat id` vào `telegramChatId`.

### Bước 4. Claude Code dòng lệnh (để các phòng tự làm)
Worker cần lệnh `claude` đã đăng nhập bằng gói Claude của anh.
1. Cài:
   ```
   npm install -g @anthropic-ai/claude-code
   ```
2. Mở PowerShell, gõ `claude`, rồi gõ `/login` và đăng nhập tài khoản Claude của anh trên trình duyệt. Xong thì gõ `/exit`.
3. Kiểm tra tất cả:
   ```
   node worker.js --kiem-tra
   ```
   Đủ 3 dấu ✓ (Supabase, Telegram, Claude Code) là xong. Telegram sẽ nhận tin "kết nối thành công".

### Bước 5. Đưa app lên mạng
Đưa repo này lên GitHub (công khai, vì GitHub Pages miễn phí cần repo công khai), bật **Settings → Pages → Source: Deploy from a branch → main / (root)**. Link app có dạng `https://<tên-github>.github.io/van-phong-ai/app/`.
- Repo công khai **không lộ dữ liệu**: `worker/config.json` và `ket-qua/` đã bị chặn trong `.gitignore`; khóa anon trong `app/config.js` là khóa công khai, dữ liệu được khóa bằng tài khoản của anh.
- Điền link app vào `appUrl` trong `worker/config.json` để tin Telegram có nút "Mở văn phòng".
- Trên điện thoại mở link → đăng nhập → **Thêm vào màn hình chính** (iPhone: nút Chia sẻ; Android: menu ⋮).

---

## Dùng hằng ngày
1. Bật worker: bấm đúp `chay-worker.cmd` (để cửa sổ chạy; đóng cửa sổ = các phòng nghỉ).
2. Giao việc trên app: tên việc, brand, quy trình, mức khẩn, hạn, yêu cầu chi tiết.
3. Phòng làm xong → Telegram gửi danh sách ngắn. Mở chi tiết ở Nhà Sếp để xem bài, tài liệu và duyệt; phiếu đăng có nút duyệt riêng.
4. Phòng thiếu thông tin → nó hỏi anh (Telegram + mục Nhà Sếp), anh trả lời là nó làm tiếp.
5. Gõ `/ds` cho bot để xem việc đang chờ anh.

**Kết quả** nằm ở `ket-qua/<ngày>_<BRAND>_<tên-việc>_<số>/<phòng>/` trên PC. Ảnh cũng được đưa lên Supabase để xem trên điện thoại. Video (từ 22/12/2026): phòng Edit video chỉ xuất **một bản chính**, worker chép vào thư mục Drive theo brand (`videoDriveBrands`): HFP `[HT Fitness] Marketing/HFP/VIDEO/EDITED/<năm>/THÁNG <tháng>/`, HFA `…/HFA/VIDEO/EDITED/<năm>/<tháng>-<năm>/`, TLG `…/THE LEGEND GYM/VIDEO/EDITED/<năm>/<bộ source>/` (tên bộ source do phòng Edit video ghi vào `bo-source.txt`), mỗi việc một thư mục con `<ngày>_<chủ-đề>`. Step Up vào Drive của tài khoản Step Up (ổ `I:`) theo loại video do phòng Edit video ghi vào `loai-video.txt`: `tre` → `MARKETING/VIDEO/THÀNH QUẢ/EDITED`, `vj` → `MARKETING/VIDEO/BRANDING/EDITED`, `kien-thuc` → `MARKETING/VIDEO/KIẾN THỨC`, rồi `<năm>/THÁNG <tháng>/`. Brand khác, hoặc chưa rõ loại, vào `G:/Drive của tôi/Toon's Office/Video/` (đổi bằng `videoDriveRoot`). App phát video bằng trình phát Google Drive (cần đăng nhập tài khoản Google có quyền xem thư mục đó), Telegram có nút mở Drive; không tải video lên Supabase nữa. Mã file Drive được tra bằng một lượt Claude rất ngắn (model haiku) khi file đã đồng bộ, tắt bằng `"driveIdLookup": false` (khi đó app chỉ có nút mở Drive tìm theo tên). Việc còn mở có video dựng trước khi có tính năng này (chỉ nằm ở "Video xuất ra" trên máy) được worker chép bù lên đúng thư mục Drive brand 15 phút một lần, tối đa 3 bộ mỗi lượt; chép chứ không di chuyển, đường dẫn bàn giao trên máy giữ nguyên. Worker tự đếm lưu lượng tải từ Supabase theo chu kỳ (`luuLuong.ngayChuKy`, mặc định ngày 1); chạm `luuLuong.canhBaoGb` (mặc định 3,5 GB) thì báo Telegram một lần và chạy tiết kiệm tới hết chu kỳ. Ảnh, preview và tệp phiếu trên Supabase của việc Xong / Hủy quá 14 ngày được worker tự dọn 6 giờ một lần (`storageKeepDays`, `0` = tắt); bản trên PC và Drive giữ nguyên.

**Bảng việc Telegram** (19/12/2026): mỗi ngày MỘT tin checklist (☐ Cần anh duyệt / Đang làm / Kẹt, ☑ Xong hôm nay, tối đa 10 dòng). Tin gửi lúc bản tin sáng (hoặc khi anh gõ /ds, /tony); cả ngày chỉ sửa ngay trên tin đó khi tiến độ đổi (sửa tin không kêu chuông). Việc gấp hoặc có nguy cơ lỡ mốc vẫn được nhắc riêng; từ 22h–7h nhắc không kêu chuông (đổi trong `worker/config.json`).

**Video anh tự đăng** (19/12/2026): video duyệt xong, mỗi video một việc dừng ở ô **bàn giao** trong Nhà Sếp, có sẵn đường dẫn .mp4, ảnh bìa, .srt, caption, trang và giờ đề xuất. Đường dẫn nguyên liệu trỏ bản trên Drive đã đồng bộ về PC (ổ `G:`…), kèm link mở trên Drive khi đã tra được mã file; video chép bù lên Drive sau khi tạo việc bàn giao cũng được đổi sang đường dẫn Drive. Anh đăng xong bấm **Đã đăng · Hoàn thành** (hoặc gửi link bài); văn phòng làm tiếp phiếu Base (Step Up: xong luôn). Phòng Edit video dừng ở **điểm duyệt giữa chừng** (vd. long-to-shorts trình bảng clip + hook, chưa có .mp4) thì nút là **Duyệt, dựng tiếp**: câu chốt gõ trong ô đi kèm (để trống = theo đề xuất), việc quay lại phòng Edit video dựng tiếp, không sang Tách video. Tách video gặp việc chưa có .mp4 cũng trả về phòng Edit video thay vì báo lỗi.

**Dọn dung lượng PC** (19/12/2026): khi một việc và mọi việc tách từ nó đều Xong, worker xóa thư mục làm việc `ket-qua/…_<mã>` và thư mục thành phẩm trong "Video xuất ra" / "Ảnh final" của việc đó (30 phút quét một lần). Footage đã tải về máy (nằm trong thư mục việc) xóa cùng việc; footage dùng thẳng từ ổ Drive đồng bộ (G:, H:, I:) không bao giờ bị xóa (worker chỉ xóa file có vị trí thật nằm trong thư mục việc, bỏ qua liên kết sang ổ khác); nhóm có việc bị Hủy hoặc đang dở thì không xóa. Trước khi xóa ghi nhật ký việc (đường dẫn, dung lượng, file nào chưa thấy bản trên Drive). Chỉ áp dụng cho việc xong sau khi cập nhật bản này. Tắt: `"donDuAn": false`.

## Các phòng đang chạy

| Phòng | Làm gì | Dùng Chrome |
|---|---|---|
| Viết content | Viết bài theo skill content đúng brand | Không |
| Design ảnh | Ảnh tĩnh bằng skill image-design | Không |
| Edit video | Dựng video dọc (talking head, vlog, cắt clip từ video dài, explainer); source lấy trong ổ G:/Drive của tôi; gửi bản xem trước qua Telegram | Không |
| Đăng bài · lập phiếu | Soạn phiếu đăng (trang, giờ, caption, file) để Sếp duyệt | Không |
| Đăng bài · lên lịch | Sau khi Sếp duyệt phiếu: tự điền và bấm Lên lịch trên Meta / TikTok / YouTube / WordPress, đúng phiếu. Video từ 10 MB: nhắn Sếp tự chọn file rồi làm tiếp | Có |
| Phiếu base · đọc order | Đọc ticket base.vn thành brief cho các phòng sau | Có |
| Phiếu base · tạo / cập nhật | Chưa có ticket thì tự tạo phiếu mới (tên theo quy chuẩn, danh mục Ads), có rồi thì cập nhật; điền link bài, hoàn tất các bước của toannq. Tự chạy sau mỗi lần Đăng bài | Có |
| Viết bài web (SEO) | Bài web private.htfitness.vn theo sổ tay SEO (hpf-longform-seo-writer, quy chuẩn 15b, ảnh thật 4:3); đăng qua Đăng bài sau khi Sếp duyệt | Không |
| Kịch bản quay | Kịch bản + shot list cho buổi quay tại cơ sở (mặc định T3 / T5); HFA thêm bảng brief 10 hàng | Không |
| Săn xu hướng | Chủ nhật: quét Threads / nhóm Facebook (Thư viện loại Nguồn quét), chọn 2 topic nóng, lên 2–3 bài / video mỗi topic cho tuần sau. Sếp duyệt → tự tạo việc | Có (chỉ đọc) |
| Quét đối thủ | Đọc page / web / TikTok đối thủ (chỉ đọc), so với mình, gợi ý cơ hội nội dung. Sếp duyệt → lưu Thư viện loại Đối thủ | Có (chỉ đọc) |
| Học kiến thức mới | Định kỳ đọc kênh học content (Thư viện, loại Nguồn quét), rút bài học, đề xuất sửa skill. Sếp duyệt → lưu Thư viện loại Bài học → phòng Cập nhật skill sửa skill trong `~/.claude/skills` và push; skill plugin claude.ai thì gửi Sếp đoạn cần dán | Có (chỉ đọc) |
| Nghiên cứu tháng | Ngày 25: đọc hội thoại khách trên Page (cả tin chưa đọc; không trả lời, không ghi thông tin cá nhân), kênh đối thủ / KOL / KOC → chân dung, insight, đề xuất kế hoạch. Sếp duyệt → lưu Thư viện | Có (chỉ đọc) |
| Lập kế hoạch · tháng | Khung tháng sau theo sổ tay brand: 5 mục, Content Calendar, lịch quay, lịch bài web rải đều. Ghi Google Sheet "PLAN <BRAND> MM.YY" vào PLAN / <năm> / T<tháng> trên Drive (sao chép bản tháng trước, tự tạo thư mục), gửi link. Sếp duyệt → lưu Thư viện | Có (chỉ đọc web) |
| Lập kế hoạch · tuần | Cho họp thứ 6: chọn việc tuần sau từ khung tháng + báo cáo tuần, 1–3 thử nghiệm, 2 buổi quay, chừa chỗ bài xu hướng; kèm `ke-hoach.json`. Sếp duyệt → tự tạo việc (mức khẩn thấp, tối đa 40) | Có (chỉ đọc) |
| Báo cáo | Báo cáo tuần cho họp thứ 6: việc đã làm, bài đã đăng, chi phí; số Meta Business Suite / sheet lead theo quy ước sổ tay (chỉ đọc). Xong gửi qua Telegram | Có (chỉ đọc) |

**Sổ tay agent:** các phòng đọc sổ tay Sếp viết cho từng brand (`rooms.json` → `so_tay`; file .md trong `Documents/AI Agent` của máy, đổi bằng `agentDocsRoot` trong `worker/config.json`). Sổ tay không nằm trong repo. Phòng kế hoạch / báo cáo / nghiên cứu đọc Google Drive / Sheets qua kết nối claude.ai của Claude Code; chỉ phòng Kế hoạch tháng được tạo / sửa file kế hoạch của nó (ID thư mục PLAN: `planDriveFolderId` trong `worker/config.json`). Nhịp mới (12/2026) ở `NHIP` trong `worker/lib/prompts.js`.

**Quy trình kế hoạch:** "Nghiên cứu + kế hoạch tháng (ngày 25)" · "Họp thứ 6: kế hoạch tuần" (báo cáo hiệu quả content gửi Telegram sáng thứ 6, xem docs/BAO-CAO-TUAN.md) · "Săn xu hướng tuần" · "Kịch bản → quay → dựng → đăng" · "Bài web SEO + đăng".
**Tony — thư ký** (anh chỉ cần nhắn Tony trên Telegram):
- Nhắn tự nhiên để giao việc ("giao 2 bài HFA Thái Hà về giờ cao điểm, đăng tối thứ 6"), sửa bài ("bài #12 bỏ giá, hook ngắn lại"), hỏi tình hình. Tony đọc bằng Claude (model `thuKy.model`, mặc định sonnet), trình lại đề xuất; anh bấm ✅ thì mới giao. Duyệt vẫn bằng nút trên tin duyệt.
- Văn phong: ngắn, tự nhiên, học theo tin anh nhắn (lưu 30 tin mẫu + hội thoại 6 giờ gần nhất ở `ket-qua/.tony/hoi-thoai.json`); việc liệt kê từng dòng. Thiếu dữ kiện phòng cần (cơ sở HFA, giá / ưu đãi, footage hoặc ngày quay, link ticket, từ khóa web…) thì Tony hỏi lại theo số, anh trả lời bổ sung là Tony ghép lại.
- Yêu cầu sửa (reply "Ghi chú sửa cho việc #…"): Tony chuyển nguyên văn cho phòng, không gọi Claude để diễn giải lại.
- Bản tin 08:00 và 17:30: việc của anh xếp theo mức cần làm trước, lỗi / quá hạn / bài sắp giờ đăng, nhịp làm việc (quay T3 / T5, họp T6, xu hướng CN, kế hoạch ngày 25, học kiến thức), hạn mức hôm nay. Nhắc lại gom thành một tin; việc sắp hạn / sắp giờ đăng tự lên mức Cao.
- Hạn mức: sổ `ket-qua/.tony/su-dung.jsonl` ghi mọi lượt Claude (token, phút, lỗi, chạm giới hạn); `/token` báo hôm nay / 7 ngày / phòng tốn nhất và đề xuất (giảm làm lại, chia nhỏ việc, `roomModels` để phòng nhẹ chạy model nhẹ hơn).
- Lỗi của phòng: Tony giải thích bằng lời dễ hiểu + cách xử lý, nút Giao lại.
- Đánh giá nội dung (phòng "Tony · đánh giá nội dung", tự chạy 10:00 mỗi ngày khi có bài đăng 14 ngày qua; `/danhgia` chạy ngay): so với trung vị của Page, báo 🏆 WIN / ⚠️ FLOP, đề xuất đẩy thêm / tiếp tục test / sửa / dừng; nút "Làm biến thể" cho bài WIN. Chỉ đề xuất, việc ads do ad thủ làm.
- Lệnh: /tony, /ds, /token, /danhgia.

**Việc định kỳ** (tab Giao việc, mục "Lặp lại"): chọn hằng ngày / hằng tuần (thứ) / hằng tháng (ngày) và giờ; tới giờ worker tạo một việc mới chờ duyệt để làm (tên kèm ngày). Danh sách ở cuối tab Giao việc: tạm dừng, giao ngay 1 lần, xóa. Worker tắt lúc tới giờ thì bật lên sẽ tạo bù một đề xuất nếu đã có lần tới.

- Phòng dùng Chrome chạy trên Chrome thật của anh (đã đăng nhập sẵn), mở tab riêng; chỉ một phòng Chrome chạy một lúc. Để Chrome mở khi muốn các phòng này làm việc.
- Dữ liệu khách (CRM Base + Pancake): worker tự gom số, 0 token; Tony trả lời câu hỏi về khách bằng gói số này, `/insight [brand]` xem nhanh. Xem docs/CRM-PANCAKE-PLAN-THANG.md.
- Các phòng dùng chung một làn Claude; Tony (chat app/Telegram) có làn riêng nên vẫn trả lời khi phòng đang làm. `maxParallel` chỉ còn để tương thích cấu hình cũ.

## Chat với Tony

- Nút tròn hình Tony góc phải màn hình app: nhắn tự nhiên, không cần lệnh. Telegram cũng vậy: tin nào không phải lệnh đều tới Tony; hội thoại Telegram hiện lại trong khung chat app.
- Tony đọc dữ liệu văn phòng (việc đang mở, việc lỗi, chi tiết việc anh nhắc tới) để trả lời: câu trả lời thẳng → "Vì sao" bằng lời thường → "Em đề xuất" một phương án tốt nhất. Việc cần làm (giao việc mới, gửi lời sửa, giao lại việc lỗi) kèm nút ✅ để anh bấm một lần.
- Máy văn phòng (chay-worker.cmd) phải đang chạy thì Tony mới trả lời.

## Lưu đồ và văn phòng 3D

- Lưu đồ thống nhất giữa các phòng: [docs/luu-do.md](docs/luu-do.md) (đầu vào → chiến lược theo nhịp → tách việc → sản xuất → Sếp duyệt → phát hành → Tony đánh giá → quay lại kế hoạch).
- Tab **Các phòng** có văn phòng 3D (Bản 2): mỗi nhà là một nhóm phòng, xếp theo lưu đồ; mỗi phòng là một ngôi nhà hở mái nhìn được bên trong; mỗi nhân sự áo hoodie là một việc (màu áo theo phòng, ba lô theo brand, đèn trên đầu: xanh đang làm, xám xếp hàng, cam chờ anh, đỏ lỗi). Đang làm thì ngồi bàn gõ máy; chuyển bước thì đi bộ sang nhà mới; xong thì ra cổng; phòng rảnh thì ngồi Căng tin. Tony (áo len đen, cốc cà phê, kẹp hồ sơ) đi tuần liên tục qua các nhà đang làm, ai tới Nhà Sếp trình duyệt thì Tony sang đứng cạnh bàn Sếp nhận bàn giao. Mỗi phòng có đồ đạc và động tác riêng: Content bàn viết + đèn bàn, Design giá vẽ, Video trường quay (phông, đèn, máy quay, bàn dựng), Nghiên cứu bảng ghim, Lập kế hoạch bảng kanban, Báo cáo biểu đồ, Học kiến thức giá sách + bàn đọc, Đăng bài đèn vòng + điện thoại, Phiếu base quầy đóng dấu + tủ hồ sơ. Chạm nhân sự để mở việc, chạm tên nhà để xem danh sách, kéo để xoay, chụm để phóng to; nút ↺ về góc gốc, "Ẩn 3D" để chỉ xem danh sách.
- Cần mạng để tải three.js lần đầu. Xem thử không cần đăng nhập: thêm `?demo` vào cuối địa chỉ app.

## Tiết kiệm lượt Claude và chống làm trùng (05/12/2026)

- **Brief quay tháng**: phòng "Brief quay tháng" (nhà Video) gom brief cả tháng của một brand thành 1 Google Doc qua connector claude.ai và đưa vào thư mục Brief trên Drive (HT: `BRIEF <BRAND> MM.YY`; Step Up: `StepUp_Brief_<n>_Video_T<m>` theo mẫu riêng, thư mục Step Up). Chạy sau kế hoạch tháng (quy trình ngày 25) hoặc giao lẻ quy trình `brief-thang`. Thư mục đổi trong `worker/config.json` → `briefFolders`.
- **Model theo độ khó**: `roomModels` mặc định cho phòng thao tác theo phiếu / đọc số liệu (Lên lịch, Phiếu base, Báo cáo, Đánh giá, Xu hướng, Quét đối thủ, Cập nhật skill, Brief tháng) = sonnet; phòng viết / sáng tạo / kế hoạch / dựng giữ model mặc định. Mọi phòng được dặn giao việc phụ đơn giản cho sub-agent model nhỏ (haiku / sonnet) và dùng connector claude.ai thay vì tự viết script.
- **Đánh giá WIN / FLOP**: tự động **1 lần / tuần vào Thứ 7 từ 10:00** (đổi bằng `thuKy.danhGiaThu` / `thuKy.danhGia` trong config.json), tối đa 1 việc kể cả khi việc đó lỗi, bị hủy, worker khởi động lại hay hai lượt kiểm tra chạy cùng lúc (khóa `danh-gia:tu-dong:<ngày>` trong `outputs._k`). Chỉ tạo khi có bài vừa đủ 48 giờ theo **giờ đăng thật** (`dang-bai.json` của phòng Lên lịch; việc cũ dùng giờ trong lịch đăng đã duyệt) và chưa đánh giá. Bài đã đánh giá ghi ở `ket-qua/.tony/danh-gia-bai.json`; trung vị theo Page + định dạng dùng lại ở `ket-qua/.tony/trung-vi.json`. Sếp gõ /danhgia (hoặc nhắn Tony) = quét toàn bộ, chạy lại được.
- **Lên lịch / phiếu Base không làm trùng**: phòng ghi `thao-tac.json` từng mục ("bat-dau" trước khi bấm nút cuối, "xong" kèm ID / link) gắn với phiên bản phiếu đã duyệt. Lượt chạy lại được văn phòng đọc sẵn: mục xong bỏ qua, mục dở phải đối chiếu trên nền tảng trước, không xác minh được thì hỏi Sếp. Đổi Page / giờ sau khi duyệt phiếu → việc tự quay về lập phiếu để duyệt lại.
- **Tách việc từ kế hoạch** dùng khóa `tach:<id kế hoạch>:<thứ tự>`: worker dừng giữa chừng vẫn không tạo trùng.
- **Tony**: nút "Yêu cầu sửa" chuyển nguyên văn cho phòng (không gọi Claude diễn giải lại). Tin "#123 sao rồi", "ds", "token", "bản tin" trả lời bằng code. Chat cần Claude chỉ gửi việc liên quan + 4 lượt hội thoại gần nhất, không kèm toàn bộ việc mở và tin mẫu.
- **Bàn giao gọn**: phòng sau chỉ nhận nguyên văn phần cần dùng (Design: tiêu đề + gợi ý hình ảnh; Lên lịch: đúng phiếu đã duyệt; Phiếu base: phiếu + kết quả lên lịch…), phần khác là tóm tắt + đường dẫn toàn văn `_dau-vao/<phòng>.md`. Caption, link, đường dẫn file không bị cắt. Tư liệu ghim bắt buộc đọc lọc theo phòng.
- **Phiếu đăng lập bằng code** khi đủ: caption đã duyệt (Viết content, hoặc mục "## Caption" của Edit video có đúng 1 caption), đúng 1 Page, giờ hợp lệ, file có thật. Nhiều Page / nhiều video / bài web / thiếu dữ liệu → phòng Đăng bài (Claude) lập như cũ. Phiếu vẫn chờ Sếp duyệt.
- **Sổ token /token**: mỗi lượt ghi phòng, việc, quy trình, lần thử, kết quả (xong / lỗi / hủy / quá giờ / chạm hạn mức / không gọi Claude), thời gian, token đo được; CLI không trả số thì ghi "không đo được" (không thành 0). Báo cáo có token / việc hoàn thành theo phòng và quy trình; số $ chỉ là ước tính theo giá API. Sổ cũ vẫn đọc được.
- **Tùy chọn — chặn trùng tuyệt đối**: chạy `supabase/chong-trung.sql` trong Supabase (SQL Editor → Run). Chưa chạy thì worker vẫn kiểm tra trước khi tạo; chạy rồi thì chặn được cả hai lượt tạo cùng lúc.

## Đọc ít dữ liệu hơn mỗi việc (06/12/2026)

- **Dữ liệu văn phòng theo brand + kỳ** (`du-lieu-van-phong.json` của các phòng Báo cáo, Kế hoạch, Nghiên cứu, Xu hướng, Đánh giá, Brief tháng, Học kiến thức): chỉ brand của việc (nhiều brand khi quy trình cần — Xu hướng, Học kiến thức — hoặc yêu cầu ghi "tất cả" / nêu nhiều brand), chỉ kỳ phòng dùng (Báo cáo: 7 ngày + 7 ngày đối chiếu; Kế hoạch tuần: 14 ngày + lịch 15 ngày tới; Kế hoạch / Nghiên cứu tháng: 35 ngày; Brief tháng: 45 ngày…), giờ Việt Nam, bài đăng tính theo giờ đăng. Yêu cầu ghi "dd/mm–dd/mm" thì theo Sếp. File ghi rõ `ky` + `pham_vi` đã chọn; mỗi việc chỉ còn trạng thái, bài đăng (link, giờ), tóm tắt và `thu_muc` để mở toàn văn khi cần; kết quả phòng khác chỉ kèm đúng loại phòng đó cần (`ket_qua_phong`).
- **Sổ tay AI Agent theo phòng**: phòng đọc bản trích đúng các mục cần (vd. Design: thứ tự nguồn, sự thật thương mại, visual, mục Thiết kế ảnh; Lên lịch: mục Đăng và hẹn giờ), có mục lục + đường dẫn file gốc để mở thêm khi thiếu. Bản trích tự sinh trong `ket-qua/.so-tay/` và tự làm mới khi file gốc đổi — không sửa tay. Kế hoạch / Nghiên cứu tháng vẫn đọc cả sổ tay. Sổ tay SEO chỉ ở Viết bài web, Kế hoạch tháng và Đăng bài của việc có bài web. Săn xu hướng không bắt đọc sổ tay từ đầu: chọn topic xong mới mở sổ tay của brand liên quan.
- **Tư liệu ghim theo phòng** cho cả Báo cáo, Kế hoạch, Nghiên cứu, Xu hướng, Quét đối thủ, Học kiến thức, Cập nhật skill, Đánh giá; INDEX.md vẫn để tra thêm.
- **Design**: bài nguồn không có mục "Tiêu đề / hook", "Gợi ý hình ảnh", "Chữ trên ảnh" → tóm tắt + đường dẫn toàn văn `_dau-vao/viet-content.md` (có mục thì lấy nguyên văn).
- **Sổ đo đầu vào** (`ket-qua/.tony/su-dung.jsonl`, không ghi nội dung tài liệu): mỗi lượt thêm brand, `prompt_ky_tu`, `du_lieu` (kỳ, brand, số bản ghi, byte), `so_tay_goi_y` (brand:trich/full:byte), `ghim_goi_y`, và `da_mo` = file Claude THẬT SỰ mở (runner dùng `--output-format stream-json` để thấy thao tác Read). `/token` giữ nguyên.
- **Đo trên dữ liệu mẫu**: `node test/do-dau-vao.js [thư mục worker/lib khác]` in số lượt Claude, độ dài lời dặn, byte sổ tay bắt buộc, byte + số bản ghi dữ liệu cho 3 luồng (sửa caption HFA, bài Design + Lên lịch, báo cáo tuần HFA). Không gọi Claude thật.
- Tony không chạy hai lượt kiểm tra chồng nhau trong cùng worker.

## Nhà Thư viện

Tab **Thư viện** giữ tư liệu cho các phòng: hồ sơ thương hiệu, USP & dịch vụ, quy chuẩn (màu, font, văn phong), logo, tư liệu (ảnh, PDF…), ghi chú.
- Mỗi tư liệu thuộc một brand, nhóm **Hệ HT** (chỉ HFP, HFA, HFI, TLG đọc; Step Up và Cá nhân không đọc) hoặc **Chung** (mọi brand đọc). Có thể ghi chữ, kèm một file (tối đa 20 MB; file lớn hơn để trên Drive rồi dán link vào nội dung).
- **Ghim** = phòng nào làm việc của brand đó cũng phải đọc.
- Trước mỗi việc, worker chép tư liệu của brand đó + mục Chung về `thu-vien/<BRAND>/` trên máy (chỉ tải lại khi có sửa, xóa trên app thì xóa trên máy) rồi dặn phòng đọc `INDEX.md`.
- Thư viện là thông tin mới nhất: nếu khác hồ sơ trong skill, phòng làm theo Thư viện và ghi lại điểm khác ở mục "Giả định".

## Giới hạn cần biết
- PC tắt thì anh vẫn giao việc và duyệt được, nhưng các phòng chỉ làm khi worker chạy.
- Mỗi lượt phòng làm tốn lượt dùng của gói Claude. Giữ `maxParallel` = 1.
- Supabase Free: 500 MB dữ liệu, 1 GB ảnh; dự án tạm dừng nếu 7 ngày không ai dùng (vào dashboard bấm Restore là chạy lại).
- Worker cho Claude quyền chạy lệnh trong thư mục kết quả để dựng ảnh. Chỉ tài khoản của anh tạo được việc; đừng chia sẻ khóa `service_role`.
- Chỉ phòng Lên lịch được đăng hoặc hẹn giờ, sau khi Sếp duyệt đúng phiên bản phiếu đăng.

## Sửa / mở rộng
- Thêm phòng, quy trình, brand: `app/rooms.json` (`"bat": true` = bật).
- Cách một phòng làm việc (lời dặn cho Claude): `worker/lib/prompts.js`.
- Chạy thử không cần mạng: `cd worker` rồi `node test/engine.test.js`. App để trống `app/config.js` sẽ chạy chế độ Demo.

## Luồng duyệt từng việc

Xem [hướng dẫn vận hành và bàn giao](docs/DUYET-TUNG-VIEC.md).
