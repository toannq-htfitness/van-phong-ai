"use strict";
// Đọc worker/config.json (riêng máy này, không đưa lên GitHub) + giá trị mặc định.
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DEFAULTS = {
  supabaseUrl: "",            // https://xxxx.supabase.co
  supabaseServiceKey: "",     // khóa service_role (bí mật, chỉ để trên máy này)
  telegramToken: "",          // token bot từ @BotFather
  telegramChatId: "",         // chat id của anh (chạy: node worker.js --tim-chat-id)
  appUrl: "",                 // link app trên điện thoại, ví dụ https://ten.github.io/van-phong-ai/
  claudeBin: "",              // để trống = tự tìm lệnh claude
  outputRoot: path.join(ROOT, "..", "ket-qua"),
  libraryRoot: path.join(ROOT, "..", "thu-vien"), // bản sao Thư viện trên máy để phòng đọc
  videoExportRoot: path.join(ROOT, "..", "..", "Video xuất ra"), // thành phẩm video: <YYYY-MM-DD>_<BRAND>_<chủ-đề>/
  imageExportRoot: path.join(require("os").homedir(), "Pictures", "CLAUDE DESIGN", "Ảnh final"), // thành phẩm ảnh: <YYMMDD>-<BRAND>-<chủ-đề>/
  agentDocsRoot: path.join(require("os").homedir(), "Documents", "AI Agent"), // sổ tay agent từng brand (rooms.json → so_tay)
  driveRoot: "G:/Drive của tôi", // ổ Google Drive for desktop: phòng video / đăng bài chỉ nhận việc khi ổ này có
  skillDriveDir: "",          // MỘT thư mục Drive chứa skill (.skill), bản mới ghi đè bản cũ; trống = tự tìm "Skill Claude (đầy đủ)" trên ổ Drive của toannq
  // Thư mục skill dùng chung bên Drive vp (bản đã lọc Step Up): worker dọn bản .skill trùng tên, giữ bản mới nhất.
  skillVpDir: "G:/Drive của tôi/[HT Fitness] Marketing/HT FITNESS VIỆT NAM/CONTENT/SKILL",
  driveLauncher: "C:/Program Files/Google/Drive File Stream/launch.bat", // tự mở Google Drive khi ổ chưa có
  // Thư mục Drive chứa brief quay tháng: HT (HFP / HFA / TLG / HFI) và Step Up (tài khoản riêng).
  briefFolders: { HT: "18uvVXW1XJFO-yXIdNHVXopXw8OZwyRKH", STEPUP: "12ItmHQ4tO8YMRWrCAK2OGdqSyqDVeM-3" },
  planDriveFolderId: "",      // ID thư mục PLAN trên Google Drive (PLAN/<năm>/T<tháng>/PLAN <BRAND> MM.YY)
  thuKy: { gio: ["08:00", "17:30"], brands: ["HFA", "HFP", "TLG"], trendBrand: "HFP", danhGia: "10:00", danhGiaThu: 6, danhGiaTuDong: true, model: "sonnet", baoCaoTuan: { thu: 5, gio: "07:00" } }, // Tony: giờ bản tin, brand nhắc nhịp, giờ + thứ đánh giá nội dung (6 = Thứ 7, 1 lần / tuần), model khi đọc tin Sếp; báo cáo content tuần qua Telegram (5 = Thứ 6, { tat: true } để tắt)
  // Model theo độ khó (Sếp chốt 04/12/2026): phòng thao tác trình duyệt theo phiếu đã duyệt, đọc số liệu, tổng hợp → sonnet;
  // phòng viết / sáng tạo / lập kế hoạch / dựng → model mặc định (mạnh nhất). Ghi đè trong config.json bằng "roomModels".
  roomModels: {
    "dang-bai-lich": "sonnet", "phieu-base": "sonnet", "phieu-base-xong": "sonnet", "bao-cao": "sonnet", "danh-gia": "sonnet",
    "quet-doi-thu": "sonnet", "xu-huong": "sonnet", "cap-nhat-skill": "sonnet", "brief-thang": "sonnet",
    // 19/12/2026 (Sếp duyệt): sổ 02–16/12 cho thấy hai phòng này chạy Opus mặc định, chiếm ~13% hạn mức → chuyển Sonnet.
    "dang-bai": "sonnet", "lap-ke-hoach": "sonnet",
  },
  pollSeconds: 20,
  watchSeconds: 30,           // việc đang làm: bao lâu kiểm tra Sếp có hủy / sửa yêu cầu
  maxParallel: 1,             // tương thích config cũ; các phòng một làn Claude, Tony làn riêng
  ticketFileMaxMb: 45,        // file phiếu nhỏ dùng bucket kết quả riêng tư; 0 = chỉ lưu đường dẫn PC
  maxAttempts: 2,
  staleMinutes: 120,          // việc "đang làm" quá lâu (máy tắt giữa chừng) thì trả lại hàng chờ
  remindMinutes: { "1": 60, "2": 180, "3": 360, "4": 720 },
  quietHours: [22, 7],        // từ 22h tới 7h: nhắc lại thì không kêu chuông
  timezone: "Asia/Ho_Chi_Minh",
  model: "",                  // để trống = model mặc định của Claude Code
  // 22/12/2026: không tải video lên Supabase nữa (vượt 5,5 GB lưu lượng gói Free). Video chính chép vào thư mục Drive
  // (videoDriveRoot), app phát thẳng từ Drive. Đặt số > 0 chỉ khi muốn tải lại preview lên app như trước.
  previewUploadMaxMb: 0,
  // Thư mục trên ổ Drive đồng bộ nhận video chính của phòng Edit video: <videoDriveRoot>/<YYYY-MM-DD>_<BRAND>_<chủ-đề>/.
  // Trống = "<driveRoot>/Toon's Office/Video". Ổ Drive chưa có thì quay về videoExportRoot trên máy như trước.
  videoDriveRoot: "",
  // Thư mục video theo brand (Sếp chốt 22/12/2026, lib/video-drive.js): <o>/<thuMuc>/<con>/<YYYY-MM-DD>_<chủ-đề>/.
  // o = ổ Drive (trống = driveRoot). {nam}, {thang} theo ngày tạo việc (giờ VN); {bo_source} = bo-source.txt (TLG chia theo
  // bộ source). Step Up chia theo loại video (loai-video.txt: tre | vj | kien-thuc) trên ổ Drive của tài khoản Step Up.
  // Thư mục brand chưa đồng bộ về máy, chưa rõ loại, hoặc brand khác (HFI, TNGG…) thì dùng videoDriveRoot.
  videoDriveBrands: {
    HFP: { thuMuc: "[HT Fitness] Marketing/HFP/VIDEO/EDITED", con: "{nam}/THÁNG {thang}" },
    HFA: { thuMuc: "[HT Fitness] Marketing/HFA/VIDEO/EDITED", con: "{nam}/{thang}-{nam}" },
    TLG: { thuMuc: "[HT Fitness] Marketing/THE LEGEND GYM/VIDEO/EDITED", con: "{nam}/{bo_source}" },
    STEPUP: { o: "I:/Drive của tôi", con: "{nam}/THÁNG {thang}", loai: {
      vj: { thuMuc: "MARKETING/VIDEO/BRANDING/EDITED" },
      "kien-thuc": { thuMuc: "MARKETING/VIDEO/KIẾN THỨC" },
      tre: { thuMuc: "MARKETING/VIDEO/THÀNH QUẢ/EDITED" },
    } },
  },
  // Tra mã file Drive của video để app nhúng trình phát: một lượt Claude rất ngắn (model haiku, chỉ công cụ tìm file
  // Google Drive) khi file đã đồng bộ lên Drive, thử tối đa 8 lần, 5 phút một lần. false = tắt, app chỉ hiện nút mở Drive.
  driveIdLookup: true,
  driveIdModel: "haiku",
  // Đếm lưu lượng worker tải từ Supabase (lib/luu-luong.js): canhBaoGb = ngưỡng báo Telegram + chạy tiết kiệm,
  // ngayChuKy = ngày bắt đầu chu kỳ tính phí hằng tháng (xem trang Billing của Supabase), tat: true = không đếm.
  luuLuong: { canhBaoGb: 3.5, ngayChuKy: 1 },
  // Dọn dung lượng PC khi việc xong (lib/don-du-an.js): false = tắt. donDuAnDrive: thư mục Drive để dò bản sao thành phẩm
  // (mặc định "<driveRoot>/[HT Fitness] Marketing"); chưa thấy bản trên Drive thì chỉ ghi vào nhật ký việc, vẫn xóa.
  // donDuAnGiuO: ổ / thư mục không bao giờ xóa (ổ Drive đồng bộ), mặc định ["G:/", "H:/", "I:/"] + driveRoot.
  donDuAn: true,
  storageKeepDays: 14,        // dọn ảnh / preview trên Supabase của việc Xong / Hủy quá N ngày; 0 = tắt
  // Hạn mức 5 giờ dùng chung (máy văn phòng + Claude Duet + chat), xem lib/han-muc.js. Mặc định: chừa 5%,
  // việc cần X% thì phải còn ≥ 1,2X% mới bắt đầu, còn dưới 25% thì đăng bài / phiếu base để Sếp tự làm.
  // tat: true = không đo /usage (chỉ ước từ sổ). budgetTokens: tự đặt sức chứa cửa sổ nếu muốn.
  hanMuc: { reservePct: 5, safety: 1.2, lightBelowPct: 25, probeMinutes: 10 },
};

function loadConfig(file = path.join(ROOT, "config.json")) {
  if (!fs.existsSync(file)) return null;
  const user = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));
  const cfg = { ...DEFAULTS, ...user, remindMinutes: { ...DEFAULTS.remindMinutes, ...(user.remindMinutes || {}) }, thuKy: { ...DEFAULTS.thuKy, ...(user.thuKy || {}) }, roomModels: { ...DEFAULTS.roomModels, ...(user.roomModels || {}) }, briefFolders: { ...DEFAULTS.briefFolders, ...(user.briefFolders || {}) }, hanMuc: { ...DEFAULTS.hanMuc, ...(user.hanMuc || {}) }, luuLuong: { ...DEFAULTS.luuLuong, ...(user.luuLuong || {}) }, videoDriveBrands: { ...DEFAULTS.videoDriveBrands, ...(user.videoDriveBrands || {}) } };
  cfg.outputRoot = path.resolve(ROOT, cfg.outputRoot);
  cfg.libraryRoot = path.resolve(ROOT, cfg.libraryRoot);
  if (cfg.videoExportRoot) cfg.videoExportRoot = path.resolve(ROOT, cfg.videoExportRoot);
  if (!cfg.videoDriveRoot && cfg.driveRoot) cfg.videoDriveRoot = path.join(cfg.driveRoot, "Toon's Office", "Video");
  if (cfg.agentDocsRoot) cfg.agentDocsRoot = path.resolve(ROOT, cfg.agentDocsRoot);
  if (cfg.imageExportRoot) cfg.imageExportRoot = path.resolve(ROOT, cfg.imageExportRoot);
  cfg.supabaseUrl = String(cfg.supabaseUrl || "").replace(/\/+$/, "");
  return cfg;
}

function loadRooms() {
  const j = JSON.parse(fs.readFileSync(path.join(ROOT, "..", "app", "rooms.json"), "utf8"));
  const rooms = {};
  for (const r of j.phong) rooms[r.ma] = { name: r.ten, enabled: !!r.bat, human: !!r.nguoi, internal: !!r.noi_bo, external: r.ngoai || null };
  const brands = Object.fromEntries(j.thuong_hieu.map((b) => [b.ma, b.ten]));
  const urgency = Object.fromEntries(j.muc_khan.map((m) => [m.so, m.ten]));
  const docTypes = j.loai_tu_lieu || [];
  const brandGroup = Object.fromEntries(j.thuong_hieu.filter((b) => b.nhom).map((b) => [b.ma, b.nhom]));
  const pipelines = j.quy_trinh || [];
  const pages = j.trang_dang || [];
  const soTay = j.so_tay || {};
  return { rooms, brands, urgency, docTypes, brandGroup, pipelines, pages, soTay, prepHours: j.thoi_gian_chuan_bi_gio || {} };
}

module.exports = { loadConfig, loadRooms, DEFAULTS, ROOT };
