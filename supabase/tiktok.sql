-- Số organic TikTok 3 kênh (HFP, HFA, TLG) lấy qua TikTok API v2 bằng GitHub Actions (docs/TIKTOK-API.md).
-- Chạy một lần trong SQL Editor. Chỉ thêm bảng mới, không đụng bảng cũ.
-- Ghi bằng service_role từ GitHub Actions. Bật RLS, không có policy: app (anon/authenticated) không đọc được token.

-- 1) Tài khoản đã cho phép + token (chỉ script đọc/ghi).
create table if not exists public.tiktok_tai_khoan (
  kenh text primary key check (kenh in ('HFP', 'HFA', 'TLG')),
  open_id text not null,
  ten_hien_thi text,
  scope text,
  access_token text not null,
  refresh_token text not null,
  access_het_han timestamptz not null,
  refresh_het_han timestamptz not null,
  cap_nhat timestamptz not null default now()
);

-- 2) Thông tin video (một dòng mỗi video).
create table if not exists public.tiktok_video (
  video_id text primary key,
  kenh text not null references public.tiktok_tai_khoan(kenh),
  dang_luc timestamptz not null,
  tieu_de text,
  link text
);
create index if not exists tiktok_video_kenh_dang on public.tiktok_video (kenh, dang_luc);

-- 3) Số liệu video theo ngày lấy (một dòng mỗi video mỗi ngày; chạy lại trong ngày thì ghi đè).
create table if not exists public.tiktok_video_so (
  video_id text not null references public.tiktok_video(video_id) on delete cascade,
  ngay_lay date not null,
  luot_xem bigint not null default 0,
  luot_like bigint not null default 0,
  binh_luan bigint not null default 0,
  chia_se bigint not null default 0,
  primary key (video_id, ngay_lay)
);

-- 4) Số kênh theo ngày lấy.
create table if not exists public.tiktok_kenh_so (
  kenh text not null references public.tiktok_tai_khoan(kenh),
  ngay_lay date not null,
  follower bigint,
  tong_like bigint,
  so_video bigint,
  primary key (kenh, ngay_lay)
);

alter table public.tiktok_tai_khoan enable row level security;
alter table public.tiktok_video enable row level security;
alter table public.tiktok_video_so enable row level security;
alter table public.tiktok_kenh_so enable row level security;
revoke all on public.tiktok_tai_khoan from anon, authenticated;
revoke all on public.tiktok_video, public.tiktok_video_so, public.tiktok_kenh_so from anon;

-- 5) ER TikTok theo cách tính của sếp: (Like + 2×bình luận + 4×chia sẻ) ÷ lượt xem,
--    bài đăng trong tháng (giờ Việt Nam), lấy số mới nhất của từng video.
create or replace view public.tiktok_video_moi_nhat with (security_invoker = true) as
select distinct on (s.video_id)
  v.kenh, v.video_id, v.dang_luc, v.tieu_de, v.link, s.ngay_lay,
  s.luot_xem, s.luot_like, s.binh_luan, s.chia_se
from public.tiktok_video_so s
join public.tiktok_video v using (video_id)
order by s.video_id, s.ngay_lay desc;

create or replace view public.tiktok_er_thang with (security_invoker = true) as
select
  kenh,
  to_char(dang_luc at time zone 'Asia/Ho_Chi_Minh', 'YYYY-MM') as thang_dang,
  count(*) as so_video,
  sum(luot_xem) as luot_xem,
  sum(luot_like) as luot_like,
  sum(binh_luan) as binh_luan,
  sum(chia_se) as chia_se,
  sum(luot_like + 2 * binh_luan + 4 * chia_se) as tuong_tac_quy_doi,
  round(100.0 * sum(luot_like + 2 * binh_luan + 4 * chia_se) / nullif(sum(luot_xem), 0), 2) as er_phan_tram,
  max(ngay_lay) as so_lay_ngay
from public.tiktok_video_moi_nhat
group by kenh, thang_dang;

revoke all on public.tiktok_video_moi_nhat, public.tiktok_er_thang from anon;
