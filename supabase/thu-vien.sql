-- Nhà Thư viện: tư liệu thương hiệu (hồ sơ, USP, quy chuẩn, logo, tư liệu…) cho các phòng tự đọc.
-- Chạy SAU schema.sql. Chạy lại nhiều lần không sao.

create table if not exists public.tu_lieu (
  id          bigint generated always as identity primary key,
  brand       text not null default 'CHUNG',          -- 'CHUNG' = dùng cho mọi brand
  loai        text not null default 'ghi-chu',
  title       text not null,
  content     text not null default '',               -- chữ (markdown)
  file_path   text,                                   -- file trong bucket thu-vien (logo, PDF, ảnh…)
  file_name   text,
  mime        text,
  size        bigint,
  ghim        boolean not null default false,         -- tư liệu quan trọng: phòng nào cũng phải đọc
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists tu_lieu_brand_idx on public.tu_lieu (brand, loai);

create or replace function public.tu_lieu_touch() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
drop trigger if exists tu_lieu_touch on public.tu_lieu;
create trigger tu_lieu_touch before update on public.tu_lieu for each row execute function public.tu_lieu_touch();

alter table public.tu_lieu enable row level security;
drop policy if exists "chu xem tu lieu" on public.tu_lieu;
drop policy if exists "chu them tu lieu" on public.tu_lieu;
drop policy if exists "chu sua tu lieu" on public.tu_lieu;
drop policy if exists "chu xoa tu lieu" on public.tu_lieu;
create policy "chu xem tu lieu" on public.tu_lieu for select to authenticated using (public.is_owner());
create policy "chu them tu lieu" on public.tu_lieu for insert to authenticated with check (public.is_owner());
create policy "chu sua tu lieu" on public.tu_lieu for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "chu xoa tu lieu" on public.tu_lieu for delete to authenticated using (public.is_owner());
grant select, insert, update, delete on public.tu_lieu to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Kho file riêng tư (tối đa 20 MB/file).
insert into storage.buckets (id, name, public, file_size_limit) values ('thu-vien', 'thu-vien', false, 20971520)
  on conflict (id) do update set file_size_limit = excluded.file_size_limit;
drop policy if exists "chu xem file thu vien" on storage.objects;
drop policy if exists "chu tai file thu vien" on storage.objects;
drop policy if exists "chu sua file thu vien" on storage.objects;
drop policy if exists "chu xoa file thu vien" on storage.objects;
create policy "chu xem file thu vien" on storage.objects for select to authenticated using (bucket_id = 'thu-vien' and public.is_owner());
create policy "chu tai file thu vien" on storage.objects for insert to authenticated with check (bucket_id = 'thu-vien' and public.is_owner());
create policy "chu sua file thu vien" on storage.objects for update to authenticated using (bucket_id = 'thu-vien' and public.is_owner());
create policy "chu xoa file thu vien" on storage.objects for delete to authenticated using (bucket_id = 'thu-vien' and public.is_owner());
