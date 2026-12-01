// Lấy ở Supabase → Project Settings → API Keys.
// Publishable key (sb_publishable_…) là khóa công khai: an toàn khi đưa lên web vì dữ liệu được khóa bằng RLS + bảng owners.
// TUYỆT ĐỐI không dán Secret key (sb_secret_…) vào đây.
// Để trống supabaseAnonKey = chế độ Demo (dữ liệu mẫu, chỉ nằm trên trình duyệt này).
window.VP_CONFIG = {
  supabaseUrl: "https://eqexapbqvqupvkfaswon.supabase.co",
  supabaseAnonKey: "sb_publishable_UYfJvOYNXPLagLqTDDuVnA_1Z53GBDc", // ← dán Publishable key vào giữa hai dấu ngoặc kép
};
