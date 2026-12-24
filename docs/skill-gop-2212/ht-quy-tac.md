# Quy tắc HT Fitness áp thêm cho skill mẫu designer (Sếp Toàn chốt, bản 2 · 22/12/2026)

Skill này đóng gói từ máy designer (D:\Tuan Anh, có CapCut). Trên máy TOON (worker Toon's Office) đọc file này cùng SKILL.md.
Chỗ nào file này khác SKILL.md hoặc references/quy-tac-chung.md thì file này thắng. Yêu cầu của Sếp trong việc thắng cả hai.
Từ bản 2: 4 skill designer gánh mọi dạng video HT (talking-head-edit, vlog-review-edit, hybrid-explainer đã gộp vào và bỏ).
Dạng video thêm và quy tắc riêng của từng skill: references/ht-dang-gop.md. Bố cục chi tiết: references/bo-cuc.md.
File này giống hệt nhau ở cả 4 skill: sửa một chỗ thì chép sang 3 skill còn lại.

## Chạy trong Toon's Office (không có người trả lời)
- Không gọi AskUserQuestion. Bước "hỏi trước" lấy đáp án mặc định ở bảng dưới; yêu cầu việc ghi khác thì theo yêu cầu.
- Luôn đi nhánh KHÔNG CapCut: giao MP4 1080×1920 30 fps. Không cài project CapCut, không mở CapCut, không computer use.
- Đường dẫn D:\Tuan Anh\... là của máy gốc. Thư mục làm việc = thư mục worker giao. Model chép lời: biến WHISPER_MODEL.
- Thiếu công cụ / model (kiem_tra.py, kiem_tra_may.py báo thiếu) → ghi can-sep.md liệt kê thiếu gì + lệnh cài, không tự cài.
- Mỗi video MỘT bản chính. Bỏ bước xuất xem thử riêng (xem_thu.mp4 / --nhap chỉ dùng soát nội bộ trong _tam/, không giao).

| Skill | Phụ đề | Nhạc nền |
|---|---|---|
| edit-video-vlog-review | có | Forever Ready, −12 dB, từ ~giây 12, cả video (như bản duyệt Dual Smith) |
| edit-feedback | có | Nom - Beneath the Rain, ~1/4 âm lượng gốc (như bản mẫu) |
| edit-voice-off-giai-thich | không | không (như bản duyệt 1219) |
| edit-talking-head-motion | không (nhánh không CapCut chưa hỗ trợ phụ đề) | Nom - Beneath the Rain 0,25 |

## Tư duy content: bước bắt buộc trước khi dựng (Sếp yêu cầu 22/12/2026)
Skill designer quy định HÌNH (vị trí, font, màu, hiệu ứng, nhịp, SFX). Bước này quyết định NỘI DUNG: chọn câu nào, thứ tự nào,
hook nào, chữ highlight / card / chip ghi gì. Không đổi quy chuẩn hình của designer; chỉ đổi lựa chọn nội dung đặt vào khung đó.


1. **Đọc trước khi chọn câu:**
   - Skill content đúng brand (đọc mục hook, 40 concept, bố cục):

     | Brand | Skill content |
     |---|---|
     | HFP | hpf-video-brief (hook, concept, Proof), hpf-viral-knowledge-content (kiến thức) |
     | HFA | hfa-service-topic-video-brief (video topic dịch vụ), hfa-conversion-ads (USP, chuyển đổi) |
     | HFI | chưa có skill riêng: ~/.claude/skills/brand-context/ht-brand-context.md mục HFI + USP HFI trong Thư viện; concept theo hfa-service-topic-video-brief (phần Giảng viên HFI) |
     | TLG | tlg-branding-content (cộng đồng), tlg-conversion-content (chuyển đổi) |
     | Step Up | stepup-content |
   - Kiến thức mới: 2 tư liệu "Bài học nghề content" mới nhất trong Thư viện Toon's Office (loại kien-thuc) và mọi đề xuất skill Sếp đã duyệt từ phòng Học kiến thức mới. Lấy bài học về hook, giữ chân, bố cục áp được cho dạng video này.
   - Kịch bản / brief đã duyệt (nếu có): bám đúng thông điệp và hook đã duyệt.
   - references/bo-cuc.md (3 yếu tố hook, phần bổ trợ, nội dung liệt kê, tổng kết; tiêu chí mạch nào đáng thành video).
2. **Chọn hook:** đạt ít nhất 1 trong Giá trị / Cảm xúc / Nhân văn; chữ hook viết theo T = D + I + C + K, chỉ dùng concept được phép của brand.
   Câu nói có D + I rõ nhất nằm giữa hoặc cuối footage thì đưa lên mở đầu. Soạn 2–3 phương án, chọn 1, ghi các phương án còn lại vào phiếu.
   Chữ hook phải được chứng minh trong video; không bịa số, claim.
3. **Dựng bố cục:** Hook → bổ trợ (vì sao xem tiếp) → nội dung chính chia mục rõ → tổng kết / chốt → CTA, đặt vào khung của từng skill:

   | Skill | Hook | Bổ trợ | Nội dung chính | Chốt |
   |---|---|---|---|---|
   | edit-video-vlog-review | câu VJ nêu vấn đề người tập + highlight Barlow viết theo T = D + I + C + K | phần giới thiệu: vì sao máy / dịch vụ này đáng xem | voice off: mỗi ý (máy là gì, cách dùng, điểm hay, lưu ý lần đầu) một chip motion đánh số | Coach (USP brand) → CTA |
   | edit-feedback | câu cảm xúc / nhân văn mạnh nhất của khách (4–6 s) + highlight câu hỏi theo T = D + I + C + K | khách là ai, trước khi đến gặp vấn đề gì | card danh sách: vì sao chọn, thay đổi, chuyện với PT, cơ sở vật chất (đúng lời khách) | câu chốt của khách → CTA |
   | edit-voice-off-giai-thich | source ấn tượng + câu voice off đầu = hook (chọn theo concept) | câu "vì sao" | từng ý của kịch bản là một cảnh, highlight từ khóa đúng concept | câu chốt gõ chữ → thẻ CTA |
   | edit-talking-head-motion | mặt người + con số / ý gây sốc; chữ sau lưng = từ khóa hook | câu nâng quan điểm | mỗi mục một cảnh trời đỏ / chữ theo lời, đánh số khi là các bước | tổng kết → CTA |
   USP brand cài theo đúng ý video (HFA: thuần gym + USP liên quan), không chèn thành khối riêng.
4. **Ghi vào phiếu duyệt / "## Chi tiết dựng":** bảng bố cục (hook · yếu tố · concept số · D / I / K · bổ trợ · các mục · chốt / CTA),
   các phương án hook không chọn, skill content và bài học kiến thức mới đã áp (tên tư liệu), câu chữ mình tự viết thêm để Sếp xác nhận.

## Thương hiệu
- Mẫu designer làm cho HFA (vlog), HFP (feedback), HFI (voice off, talking head). Việc của brand khác: giữ bố cục, đổi logo đúng brand
  (logo trắng / màu trong ~/.claude/skills/image-design/brands/<hfp|hfa|hfi|tlg>/, đọc kit.json), đỏ HT giữ nguyên.
- TLG: tông tối đen đỏ, cặp logo TLG + HT Fitness Since 2017, banner "THE LEGEND GYM BY HT FITNESS VIỆT NAM" 1–2 lần, outro HT Fitness (kit tlg: parent_logo, popup, outro).
- Step Up: không dùng 4 skill này. Mọi video Step Up dựng bằng kid-showcase-edit.
- Viết HFP / HFA / HFI / TLG; tên đầy đủ HT Fitness Private / Active / Institute. Không viết HPF, "HT Private Fitness", "HT Active Fitness".
- Hồ sơ thương hiệu: ~/.claude/skills/brand-context/ht-brand-context.md mục A. Không trộn cảnh, logo, đồng phục brand khác.
- Không ghi địa chỉ cơ sở trên video HFA / HFP / TLG (video đăng nhiều Page), trừ nội dung riêng một cơ sở theo brief.
- HFA: thông điệp "phòng tập thuần gym" xuyên suốt; cài USP khéo, đúng ý video (coach trực sàn hỗ trợ, lịch tập cá nhân hóa,
  thực đơn theo mục tiêu, review tiến trình với HLV), không chèn thành một khối.
- Không bịa giá, ưu đãi, thành tích, con số khách không nói.

## Hình, tiếng
- Voice off Hoàng Bi đọc từ điện thoại: chỉ lấy tiếng, không bao giờ để lộ cảnh cầm điện thoại; phủ B-roll phù hợp.
- Phỏng vấn trẻ em: giữ câu hỏi của VJ để rõ ngữ cảnh. Người dưới 18 tuổi: không dùng cảnh khoe hình thể.
- SFX: không dùng tiếng whoosh / swoosh kéo dài (Sếp chê nghe như AI). Mỗi tiếng ≤ 0,45 s (whoosh-1/2/3 0,9 s thì cắt còn ≤ 0,45 s),
  xen kẽ nhiều loại theo từng khoảnh khắc, không lặp một tiếng ở mọi điểm cắt.
- Giọng máy / voice off (mọi chỗ cần lời đọc mà không có file giọng thật: cả bài voice off, câu dẫn, cảnh trám, intro, chốt):
  chỉ dùng giọng Sếp đã duyệt 21–22/12, đọc bằng VoiceStudio qua vo_tts.py (nằm ở edit-voice-off-giai-thich, sổ giọng voices/voices.json, cách dùng references/voice.md):
  `python -X utf8 ~/.claude/skills/edit-voice-off-giai-thich/scripts/vo_tts.py --sample "<câu>" --out <job>/vo/<id>.wav --voice <bac|nam>`
  · `bac` = giọng Linh (nữ miền Bắc), MẶC ĐỊNH mọi kit HT · `nam` = giọng Nhi (nữ miền Nam).
  Yêu cầu ghi "giọng miền Bắc / Linh" hay "miền Nam / Nhi" thì theo yêu cầu. Không thêm "instruct" trừ khi yêu cầu cách đọc khác.
  Không dùng dịch vụ hay giọng TTS nào khác (ElevenLabs, giọng mẫu trong skill designer…). Có tiếng thật của người trên hình thì ưu tiên tiếng thật; giọng máy không thay lời người đang nói trên hình.
  edit-voice-off-giai-thich: Bước 0 "chưa có file giọng thì dừng" đổi thành: tạo file giọng bằng vo_tts.py theo kịch bản trong yêu cầu, rồi dựng tiếp như có file giọng.
  VoiceStudio lỗi: chạy lại vo_tts.py một lần (tự bật lại app, chờ tối đa 25 phút); vẫn lỗi → can-sep.md kèm nguyên văn lỗi.
  Ghi giọng đã dùng (Linh / Nhi) ở "## Chi tiết dựng".
- Trên màn hình viết "ng.ự.c" / "NG.Ự.C", không viết "ngực".

## Chuẩn dựng chung HT (gộp từ skill cũ, áp cho cả 4 skill)
- Lời đầu tiên phải là nội dung. Câu chào, tự giới thiệu tên không phải hook, không đứng trước hook (ngoại lệ: HFA giữ câu tự giới thiệu của Hoàng Bi, đặt sau hook, thẻ tên hiện đúng lúc nói tên).
- Tên series, số tập, tên bài không phải hook. Không hiện số tập trên video. Không dùng hộp mục lục "TRONG VIDEO".
- Độ dài: talking head, voice off ~45–75 s; vlog, feedback theo mạch nội dung. Cắt vì thừa, không cắt vì vượt giờ. Mạch > 3 phút hoặc có 2 ý tách được thì chia P1 / P2, mỗi phần hook riêng. Order ghi độ dài thì theo order.
- Nhịp: người nói 4,5–5,2 chữ/s, lặng ≤ 0,25–0,3 s. Đổi khung bằng nội dung (cảnh trám, cận chi tiết), không zoom ra vào trong một đoạn nói liền.
- Không cụt lời: mép cắt chờ nói hết câu; giây đầu video phải là chữ có nghĩa của câu hook. Bỏ thoại vấp, câu lặp, thoại ngoài lề; cần hình thì giữ cảnh, hạ tiếng −12 dB.
- Đoạn không lời: nhạc lên 6–8 dB; nhạc tự hạ khi có lời. Lọc ồn mạnh khi quay trên sàn tập, giữ tiếng gốc, không tắt tiếng giữa câu.
- Chuẩn âm (đỉnh dBFS): thoại −6…−3, SFX −12…−6, nhạc −30…−20 (mức nhạc riêng của bản mẫu designer ở bảng đầu vẫn giữ nếu nằm trong khoảng này).
- Chữ không bao giờ che mặt người nói (chữ sau lưng kiểu motion thì được).
- Cảnh trám: chủ động chèn cho mọi ý minh họa được, ưu tiên cảnh quay cùng buổi, rồi kho Drive brand; không dùng cảnh có logo brand khác; không lặp cùng một đoạn trong một bộ video.
- Tên bài tập: tên tiếng Anh chuẩn đầy đủ là chính, tiếng Việt nhỏ bên dưới, không ghép hai thứ tiếng trong một tên. Nhận bài theo động tác thật; không chắc thì ghi can-sep.md.
- Không dùng, đồ lại ảnh / GIF của Gym visual (exercises-dataset).
- Mọi footage / ảnh Sếp cung cấp trên Drive (HT Fitness và Step Up) đã có đồng ý của hội viên / phụ huynh (Sếp xác nhận 24/12/2026): dùng thẳng, không hỏi lại, không làm mờ / che mặt người trong khung hình. Vẫn làm mờ biển số, màn hình lộ số điện thoại / dữ liệu khách.
- Drive chỉ đọc. Không mở thư mục Data khách hàng, Chứng từ thanh toán, Tài khoản & tài liệu, HT B2B.
- Mọi số liệu, nghiên cứu phải có nguồn (ghi phiếu, tên nguồn chữ nhỏ). Không bịa kết quả khách; không dùng stock giả làm khách HT.
- Quy tắc dựng 21/12/2026 trong Thư viện (tư liệu ghim CHUNG) áp cho mọi video.

## Riêng edit-voice-off-giai-thich trong Toon's Office
- Bước 1b (hỏi từng ý): không dừng chờ. Tự chọn source trong thư mục yêu cầu, rồi kho Drive của brand
  (G:/Drive của tôi/[HT Fitness] Marketing/<brand>/...). Ý mở đầu bắt buộc source theo 4 kiểu ưu tiên của skill.
  Không có source mở đầu hợp lệ → can-sep.md, không tự đổi sang motion.
- Ghi bảng "# · lời · source (đường dẫn, giây) / motion" vào "## Chi tiết dựng" để Sếp duyệt.

## Riêng edit-feedback
- Không có project CapCut thô: dùng --main <file> --cx <tâm mặt px> (xem work/luoi_main.jpg). Footage PT có thì --second.
- Card chỉ ghi đúng lời khách.
