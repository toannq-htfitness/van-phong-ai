-- Việc định kỳ: Sếp đặt một lần, worker tự giao việc đúng giờ (vd. thứ 2 hằng tuần viết 3 bài, thứ 6 báo cáo tuần).
-- Chạy SAU schema.sql. Chạy lại nhiều lần không sao.

create table if not exists public.viec_dinh_ky (
  id          bigint generated always as identity primary key,
  title       text not null check (length(title) between 1 and 200),
  brand       text not null default 'HFP',
  brief       text not null default '',
  urgency     smallint not null default 3 check (urgency between 1 and 4),
  pipeline    text[] not null check (array_length(pipeline, 1) between 1 and 12),
  lich_dang   jsonb,                                   -- { trang: [...] } — giờ đăng để phòng đề xuất
  lap         jsonb not null,                          -- { kieu: ngay|tuan|thang, gio: "HH:MM", thu: [1..7], ngay: [1..31] }
  bat         boolean not null default true,
  lan_toi     timestamptz,                             -- lần giao tới (app và worker cùng tính)
  lan_cuoi    timestamptz,
  viec_cuoi   bigint,                                  -- id việc giao gần nhất
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists viec_dinh_ky_due_idx on public.viec_dinh_ky (bat, lan_toi);

create or replace function public.viec_dinh_ky_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists viec_dinh_ky_touch on public.viec_dinh_ky;
create trigger viec_dinh_ky_touch before update on public.viec_dinh_ky for each row execute function public.viec_dinh_ky_touch();

alter table public.viec_dinh_ky enable row level security;
drop policy if exists "chu xem dinh ky" on public.viec_dinh_ky;
drop policy if exists "chu them dinh ky" on public.viec_dinh_ky;
drop policy if exists "chu sua dinh ky" on public.viec_dinh_ky;
drop policy if exists "chu xoa dinh ky" on public.viec_dinh_ky;
create policy "chu xem dinh ky" on public.viec_dinh_ky for select to authenticated using (public.is_owner());
create policy "chu them dinh ky" on public.viec_dinh_ky for insert to authenticated with check (public.is_owner());
create policy "chu sua dinh ky" on public.viec_dinh_ky for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "chu xoa dinh ky" on public.viec_dinh_ky for delete to authenticated using (public.is_owner());

grant select, insert, update, delete on public.viec_dinh_ky to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
