# edit-voice-off-giai-thich: dạng video gộp từ hybrid-explainer (Sếp chốt 22/12/2026)

Skill này là skill duy nhất cho video lời đọc là xương sống (không người nói vào camera là chính) và là nơi giữ giọng máy
Linh / Nhi cho mọi skill. Hình giữ theo mẫu designer. Đọc cùng references/ht-quy-tac.md.

## 1. Giọng máy (dùng chung mọi skill)
scripts/vo_tts.py + voices/voices.json + references/voice.md (chuyển từ hybrid-explainer).
`python -X utf8 ~/.claude/skills/edit-voice-off-giai-thich/scripts/vo_tts.py --sample "<câu>" --out <job>/vo/<id>.wav --voice <bac|nam>`
bac = Linh (mặc định HT), nam = Nhi. Không TTS nào khác. Model chỉ VoxCPM2 (cho phép thương mại); OmniVoice phi thương mại, không dùng cho bản đăng.

## 2. Các kiểu
| Kiểu | Dùng khi |
|---|---|
| Giải thích có source quay sẵn (mẫu designer HFI) | mặc định |
| Quảng cáo ghép footage + voice off + thẻ từ khóa | quảng cáo dịch vụ HT; mẫu đã duyệt: HFA "Phòng gym cho người mới" 19/11/2026 |
| Chữ kể chuyện không lời + checklist | khi yêu cầu không có lời đọc |
| Motion / đồ họa dựng dần | khái niệm không quay được |

Quảng cáo HT: không phụ đề karaoke; mỗi câu một thẻ từ khóa; nỗi lo / giải pháp dạng checklist hiện dần; bảo chứng + CTA một hành động.

## 3. Nguồn hình (ưu tiên từ trên xuống)
1. Footage trong yêu cầu. Câu nói thật hay thì giữ làm sound bite thay vì đọc lại.
2. Kho Drive Marketing của brand (scripts/drive_find.py, chỉ đọc, chép vào thư mục làm việc).
3. Stock miễn phí cho phép thương mại (scripts/stock.py: Pexels, Pixabay, CC0, CC BY / BY-SA có ghi công; không NC / ND). Chỉ lấp chỗ không quay được; ghi nguồn + giấy phép từng file vào phiếu (references/sources.md).
4. Motion tự dựng theo mẫu designer.

## 4. Mạch và nhịp
- Hook → vì sao quan tâm → từng ý (nối "vì vậy / nhưng") → điểm chốt trả lời hook → tóm 1 câu + CTA.
- Lời đọc 4,3–5 chữ/s; 60 s ≈ 250–290 chữ. Viết dư quá 10 % thì cắt chữ, không tăng tốc đọc quá 1,15.
- Cảnh cắt ngay trước chữ được nhắc. Cứ 8–10 s có một lớp thông tin mới; lớp hỗ trợ chỉ nói điều hình không tự nói được, mỗi khung tối đa 1 thẻ.
- Không mở bằng "Xin chào", "Trong video này…".
