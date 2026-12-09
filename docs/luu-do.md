# Lưu đồ làm việc tự động — Toon's Office

Bản thống nhất 03/12/2026. Nguồn sự thật: `app/rooms.json` (phòng, quy trình) và `worker/lib/prompts.js` (lời dặn từng phòng).
Mọi việc đi qua các bước của quy trình; bước **Nhà Sếp** là cổng duyệt / gửi dữ liệu. Phòng chỉ đăng, sửa skill, tạo việc **sau** khi Sếp duyệt.

## 1. Tổng thể

```mermaid
flowchart TD
  subgraph IN[Đầu vào]
    TG[Sếp nhắn Tony qua Telegram] -->|Tony đề xuất, Sếp bấm ✅| GIAO
    DK[Việc định kỳ · 8 lịch] --> GIAO
    APP[App · Giao việc] --> GIAO
  end
  GIAO((Việc mới)) --> CL

  subgraph CL[Chiến lược theo nhịp]
    HKT[Học kiến thức · T2 08:00] --> D1{Sếp duyệt} --> TV1[Lưu Thư viện] --> SK[Sửa skill + push]
    NC[Nghiên cứu tháng · ngày 25] --> D2{Sếp duyệt} --> TV2[Lưu Thư viện] --> KHT[Kế hoạch tháng → Google Sheet PLAN] --> D3{Sếp duyệt} --> TV3[Lưu Thư viện]
    BC[Báo cáo tuần · T5 chiều] --> KHW[Kế hoạch tuần] --> D4{Sếp duyệt} --> TACH
    XH[Săn xu hướng · CN 08:00] --> D5{Sếp duyệt} --> TACH
  end
  TV3 --> BRQ[Brief quay tháng → Google Docs thư mục Brief] --> D6{Sếp duyệt}
  TV3 -. khung tháng .-> KHW
  TACH[Tách việc tự động · tối đa 40] --> SX

  subgraph SX[Sản xuất]
    VC[Viết content] --> DA[Design ảnh]
    VW[Viết bài web SEO]
    KB[Kịch bản] --> DQ{Sếp duyệt} --> FT[/Quay T3 · T5 → Sếp gửi link footage/] --> EV[Edit video + caption theo skill content]
  end
  SX --> DS{Sếp duyệt bản làm · video duyệt kèm caption}
  DS --> PH[Đăng bài · lập phiếu] --> DP{Sếp duyệt phiếu} --> LL[Đăng bài · lên lịch] --> PB[Phiếu Base]
  PB --> DG[Tony đánh giá · Thứ 7 hằng tuần]
  DG -->|WIN| BT[Nút Làm biến thể → việc mới]
  DG -->|FLOP / bài học| BC
  BT --> GIAO
```

## 2. Các quy trình (mã trong rooms.json)

| Nhóm | Mã | Các bước |
|---|---|---|
| Chiến lược | `hoc-kien-thuc` | Học kiến thức → Sếp → Lưu Thư viện → Cập nhật skill |
| | `ke-hoach-thang` | Nghiên cứu tháng → Sếp → Lưu Thư viện → Kế hoạch tháng (Sheet) → Sếp → Lưu Thư viện → Brief quay tháng (Google Doc) → Sếp |
| | `brief-thang` | Brief quay tháng → Sếp (giao lẻ) |
| | `hop-tuan` | Báo cáo → Kế hoạch tuần → Sếp → Tách việc |
| | `xu-huong` | Săn xu hướng → Sếp → Tách việc |
| | `ke-hoach`, `bao-cao`, `quet-doi-thu`, `danh-gia` | Dùng lẻ khi cần |
| Sản xuất (không đăng) | `bai-viet`, `anh-in` | Viết content / Design ảnh → Sếp (chỉ khi Sếp nói rõ không đăng, vd. POSM in ấn) |
| | `bai-web-nhap` | Viết web → Sếp |
| | `kich-ban` | Kịch bản → Sếp |
| | `video` | Edit video (dựng + caption theo skill content của brand) → Sếp duyệt cả hai |
| Sản xuất + đăng | `bai-viet-anh`, `anh`, `bai-web`, `video-dang`, `dang-co-san` | … → Đăng bài (phiếu) → Sếp → Lên lịch → Phiếu Base |
| | `quay-dung-dang` | Kịch bản → Sếp duyệt → **Sếp gửi footage sau buổi quay** → Edit video → Sếp → Đăng bài → Sếp → Lên lịch → Phiếu Base |
| Base | `phieu-base-anh`, `phieu-base-video`, `phieu-base-tao` | Đọc order → … → Phiếu Base |

## 3. Nhịp và ai kích hoạt

| Khi nào | Việc | Kích hoạt |
|---|---|---|
| Hằng ngày 08:00, 17:30 | Bản tin Tony (việc chờ Sếp, quá hạn, nhịp) | Worker |
| Thứ 7 10:00 | Tony đánh giá WIN / FLOP các bài đủ 48 giờ trong tuần (1 lần / tuần) | Worker |
| T2 08:00 | Học kiến thức mới | Việc định kỳ #8 |
| T3, T5 | Buổi quay (Tony nhắc số kịch bản đã duyệt) | Bản tin |
| T5 13:00–14:00 | Họp thứ 6 · HFA / HFP / TLG | Việc định kỳ #1–3 |
| CN 08:00 | Săn xu hướng cho tuần sau | Việc định kỳ #4 |
| Ngày 25 08:00–09:00 | Kế hoạch tháng sau · HFA / HFP / TLG | Việc định kỳ #5–7 |

## 4. Vòng phản hồi

- **Thư viện** là trí nhớ chung: nghiên cứu, kế hoạch tháng, bài học nghề content, đối thủ — mọi phòng đọc trước khi làm.
- **Kế hoạch tháng** là khung; **kế hoạch tuần** chọn việc từ khung, chừa 4–6 slot cho **xu hướng** Chủ nhật.
- **Tony đánh giá** → WIN có nút làm biến thể; bài học WIN / FLOP vào báo cáo + kế hoạch tuần, và nghiên cứu tháng sau.
- **Mỗi bài một ticket Base**: một bài = cùng nội dung / video / bộ ảnh; đăng 3 video → 3 ticket Base riêng, không gộp (cùng video nhiều Page vẫn 1 ticket).
- **Video** luôn gửi duyệt kèm caption (skill content đúng brand / nhánh theo sổ tay); phòng Đăng bài dùng nguyên văn caption đã duyệt.
- **Học kiến thức** → sửa skill → mọi phòng làm tốt hơn từ lượt sau.
- **Chống làm trùng**: đánh giá tự động 1 lần / tuần (Thứ 7) và chỉ khi có bài vừa đủ 48 giờ (giờ đăng thật); tách việc, lên lịch, phiếu Base ghi tiến độ từng mục theo phiên bản phiếu đã duyệt, chạy lại không làm lại mục đã xong; đổi Page / giờ sau duyệt → duyệt lại.
