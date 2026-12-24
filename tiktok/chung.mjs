// Dùng chung cho các script TikTok (chạy trong GitHub Actions, Node 20+, không cần thư viện ngoài).
// Không bao giờ in token, mã cấp quyền hay khóa ra log: repo công khai, log Actions ai cũng xem được.

export const KENH = ['HFP', 'HFA', 'TLG'];
export const REDIRECT_URI = 'https://htfitness.vn/';
const TIKTOK = 'https://open.tiktokapis.com/v2';

export function can(ten) {
  // Bỏ khoảng trắng/xuống dòng thừa khi dán khóa vào GitHub Secrets.
  const v = (process.env[ten] || '').trim();
  if (!v) throw new Error(`Thiếu biến ${ten} (GitHub Secrets)`);
  return v;
}

// Che giá trị trong log GitHub Actions (dòng lệnh ::add-mask:: không hiện ra log).
export function che(giaTri) {
  if (giaTri && process.env.GITHUB_ACTIONS) console.log(`::add-mask::${giaTri}`);
}

export function tomTat(dong) {
  if (process.env.GITHUB_STEP_SUMMARY) {
    return import('node:fs').then((fs) => fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, dong + '\n'));
  }
}

// ---------- TikTok ----------
export async function layToken(params) {
  const r = await fetch(`${TIKTOK}/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Cache-Control': 'no-cache' },
    body: new URLSearchParams({
      client_key: can('TIKTOK_CLIENT_KEY'),
      client_secret: can('TIKTOK_CLIENT_SECRET'),
      ...params,
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (j.access_token) che(j.access_token);
  if (j.refresh_token) che(j.refresh_token);
  if (!r.ok || !j.access_token) {
    throw new Error(`TikTok từ chối cấp token: ${j.error || r.status} ${j.error_description || ''}`.trim());
  }
  return j;
}

export function hangToken(kenh, j) {
  const now = Date.now();
  return {
    kenh,
    open_id: j.open_id,
    scope: j.scope,
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    access_het_han: new Date(now + (j.expires_in || 86400) * 1000).toISOString(),
    refresh_het_han: new Date(now + (j.refresh_expires_in || 31536000) * 1000).toISOString(),
    cap_nhat: new Date(now).toISOString(),
  };
}

export async function goiTikTok(token, duongDan, { method = 'GET', body } = {}) {
  const r = await fetch(`${TIKTOK}${duongDan}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.error && j.error.code && j.error.code !== 'ok')) {
    throw new Error(`TikTok ${duongDan}: ${j.error?.code || r.status} ${j.error?.message || ''}`.trim());
  }
  return j.data || {};
}

// ---------- Supabase (REST, quyền service_role) ----------
function sb(duongDan, init = {}) {
  const url = can('SUPABASE_URL').replace(/\/$/, '');
  const key = can('SUPABASE_SERVICE_KEY');
  return fetch(`${url}/rest/v1/${duongDan}`, {
    ...init,
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
}

export async function ghi(bang, hang, khoa) {
  if (!hang.length) return;
  const r = await sb(`${bang}?on_conflict=${khoa}`, {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify(hang),
  });
  if (!r.ok) throw new Error(`Supabase ghi ${bang}: ${r.status} ${(await r.text()).slice(0, 300)}`);
}

export async function doc(bang, truyVan) {
  const r = await sb(`${bang}?${truyVan}`);
  if (!r.ok) throw new Error(`Supabase đọc ${bang}: ${r.status} ${(await r.text()).slice(0, 300)}`);
  return r.json();
}
