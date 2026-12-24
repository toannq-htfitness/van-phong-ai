// Làm mới token và lấy số video + số kênh của các kênh đã cấp quyền, ghi vào Supabase.
// Chạy hằng ngày (workflow "TikTok - lay so") hoặc chạy tay.
// Chỉ lấy video đăng trong SO_NGAY ngày gần nhất (mặc định 75) để bảng gọn.
import { layToken, hangToken, goiTikTok, ghi, doc, tomTat } from './chung.mjs';

const SO_NGAY = Number(process.env.SO_NGAY || 75);
const chiKenh = (process.env.KENH || '').trim().toUpperCase();
const homNay = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10); // ngày theo giờ Việt Nam
const moc = Date.now() / 1000 - SO_NGAY * 86400;
const truong = 'id,create_time,title,share_url,view_count,like_count,comment_count,share_count';

let taiKhoan = await doc('tiktok_tai_khoan', 'select=kenh,refresh_token,refresh_het_han');
if (chiKenh && chiKenh !== 'TAT CA') taiKhoan = taiKhoan.filter((t) => t.kenh === chiKenh);
if (!taiKhoan.length) throw new Error('Chưa có kênh nào được cấp quyền. Chạy workflow "TikTok - cap quyen" trước.');

await tomTat(`| Kênh | Video (${SO_NGAY} ngày) | Lượt xem | ER (sếp) | Follower |\n|---|---|---|---|---|`);
let coLoi = false;

for (const tk of taiKhoan) {
  try {
    const conNgay = Math.round((new Date(tk.refresh_het_han) - Date.now()) / 86400000);
    if (conNgay < 30) console.log(`⚠ Kênh ${tk.kenh}: quyền hết hạn sau ${conNgay} ngày, cần cấp quyền lại.`);

    // Token truy cập sống 24 giờ; làm mới mỗi lần chạy. Refresh token có thể đổi, luôn lưu bản mới.
    const j = await layToken({ grant_type: 'refresh_token', refresh_token: tk.refresh_token });
    const hang = hangToken(tk.kenh, j);
    await ghi('tiktok_tai_khoan', [hang], 'kenh');
    const token = j.access_token;

    const user = (await goiTikTok(token, '/user/info/?fields=open_id,display_name,follower_count,likes_count,video_count')).user || {};
    await ghi('tiktok_kenh_so', [{
      kenh: tk.kenh, ngay_lay: homNay,
      follower: user.follower_count ?? null, tong_like: user.likes_count ?? null, so_video: user.video_count ?? null,
    }], 'kenh,ngay_lay');

    const video = [];
    let cursor;
    for (let trang = 0; trang < 50; trang++) {
      const d = await goiTikTok(token, `/video/list/?fields=${truong}`, {
        method: 'POST', body: { max_count: 20, ...(cursor ? { cursor } : {}) },
      });
      const ds = d.videos || [];
      video.push(...ds.filter((v) => v.create_time >= moc));
      if (!d.has_more || !ds.length || ds[ds.length - 1].create_time < moc) break;
      cursor = d.cursor;
    }

    await ghi('tiktok_video', video.map((v) => ({
      video_id: v.id, kenh: tk.kenh, dang_luc: new Date(v.create_time * 1000).toISOString(),
      tieu_de: (v.title || '').slice(0, 120) || null, link: v.share_url || null,
    })), 'video_id');
    await ghi('tiktok_video_so', video.map((v) => ({
      video_id: v.id, ngay_lay: homNay,
      luot_xem: v.view_count || 0, luot_like: v.like_count || 0, binh_luan: v.comment_count || 0, chia_se: v.share_count || 0,
    })), 'video_id,ngay_lay');

    const xem = video.reduce((s, v) => s + (v.view_count || 0), 0);
    const tt = video.reduce((s, v) => s + (v.like_count || 0) + 2 * (v.comment_count || 0) + 4 * (v.share_count || 0), 0);
    const er = xem ? ((100 * tt) / xem).toFixed(2) + '%' : '-';
    console.log(`Kênh ${tk.kenh}: ${video.length} video, ${xem} lượt xem, ER ${er}`);
    await tomTat(`| ${tk.kenh} | ${video.length} | ${xem} | ${er} | ${user.follower_count ?? '-'} |`);
  } catch (e) {
    coLoi = true;
    console.log(`✗ Kênh ${tk.kenh}: ${e.message}`);
    await tomTat(`| ${tk.kenh} | lỗi: ${e.message.slice(0, 120)} | | | |`);
  }
}
if (coLoi) process.exit(1);
