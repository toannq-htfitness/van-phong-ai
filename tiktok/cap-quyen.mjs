// Đổi mã cấp quyền (code) lấy token cho một kênh, lưu vào Supabase. Chạy tay một lần mỗi kênh
// (workflow "TikTok - cap quyen"). Mã chỉ dùng được một lần và hết hạn nhanh, nên chạy ngay sau khi cho phép.
import { readFileSync } from 'node:fs';
import { KENH, REDIRECT_URI, can, che, layToken, hangToken, goiTikTok, ghi, doc, tomTat } from './chung.mjs';

const kenh = can('KENH').trim().toUpperCase();
if (!KENH.includes(kenh)) throw new Error(`Kênh phải là một trong ${KENH.join(', ')}`);

// Nhận cả địa chỉ đầy đủ (https://htfitness.vn/?code=...&state=...) lẫn riêng mã.
const suKien = process.env.GITHUB_EVENT_PATH ? JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8')) : {};
const nhap = String(suKien.inputs?.dia_chi || process.env.DIA_CHI || '').trim();
che(nhap);
if (!nhap) throw new Error('Chưa dán địa chỉ sau khi cho phép.');
let code = nhap;
let loi = null;
if (/code=|error=/.test(nhap)) {
  const q = new URLSearchParams(nhap.includes('?') ? nhap.slice(nhap.indexOf('?') + 1) : nhap);
  code = q.get('code') || '';
  loi = q.get('error');
} else {
  try { code = decodeURIComponent(nhap); } catch { /* giữ nguyên */ }
}
che(code);
if (loi) throw new Error(`TikTok báo lỗi khi cho phép: ${loi}. Làm lại bước mở link cho phép.`);
if (!code) throw new Error('Không thấy mã code trong địa chỉ đã dán.');

const j = await layToken({ code, grant_type: 'authorization_code', redirect_uri: REDIRECT_URI });
const hang = hangToken(kenh, j);

const user = (await goiTikTok(j.access_token, '/user/info/?fields=open_id,display_name,follower_count,video_count')).user || {};
hang.ten_hien_thi = user.display_name || null;

const trung = await doc('tiktok_tai_khoan', `select=kenh&open_id=eq.${encodeURIComponent(j.open_id)}&kenh=neq.${kenh}`);
if (trung.length) {
  throw new Error(`Tài khoản "${hang.ten_hien_thi}" đã gắn với kênh ${trung[0].kenh}. Đăng xuất TikTok, đăng nhập đúng tài khoản ${kenh} rồi làm lại.`);
}

await ghi('tiktok_tai_khoan', [hang], 'kenh');
const thieu = ['user.info.basic', 'user.info.stats', 'video.list'].filter((s) => !(j.scope || '').includes(s));
const dong = `Đã cấp quyền kênh ${kenh}: "${hang.ten_hien_thi}" (${user.follower_count ?? '?'} follower, ${user.video_count ?? '?'} video).`
  + (thieu.length ? ` Thiếu quyền: ${thieu.join(', ')}.` : '');
console.log(dong);
await tomTat(dong);
