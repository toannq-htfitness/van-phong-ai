-- Khung chat Tony trong app: Sếp nhắn, Tony (worker) trả lời. Tin Sếp nhắn Tony qua Telegram cũng được ghi vào đây để xem lại.
-- Chạy SAU schema.sql. Chạy lại nhiều lần không sao.

create table if not exists public.tony_chat (
  id          bigint generated always as identity primary key,
  ai          text not null check (ai in ('sep', 'tony', 'duet')), -- ai nhắn (duet: Claude Duet nhờ worker gửi Telegram)
  noi_dung    text not null default '' check (length(noi_dung) <= 8000),
  lenh        text check (lenh is null or length(lenh) <= 100), -- Sếp bấm nút trong tin Tony (vd. tg:abc)
  nut         jsonb,                                            -- nút Tony đưa ra: [{ text, lenh }]
  kenh        text not null default 'app' check (kenh in ('app', 'telegram')),
  xu_ly       boolean not null default false,                   -- worker đã nhận tin Sếp chưa
  created_at  timestamptz not null default now()
);
-- Bảng tạo trước 24/12/2026 chỉ nhận ai = sep / tony: mở thêm 'duet'.
alter table public.tony_chat drop constraint if exists tony_chat_ai_check;
alter table public.tony_chat add constraint tony_chat_ai_check check (ai in ('sep', 'tony', 'duet'));
create index if not exists tony_chat_cho_idx on public.tony_chat (ai, xu_ly, id);
create index if not exists tony_chat_ngay_idx on public.tony_chat (created_at desc);

alter table public.tony_chat enable row level security;
drop policy if exists "chu xem chat" on public.tony_chat;
drop policy if exists "chu nhan chat" on public.tony_chat;
create policy "chu xem chat" on public.tony_chat for select to authenticated using (public.is_owner());
-- App chỉ được thêm tin của Sếp, chưa xử lý; tin của Tony do worker (service role) ghi.
create policy "chu nhan chat" on public.tony_chat for insert to authenticated
  with check (public.is_owner() and ai = 'sep' and kenh = 'app' and xu_ly = false);

grant select, insert on public.tony_chat to authenticated;
grant all on public.tony_chat to service_role;

-- Cho app nhận tin Tony trả lời ngay (realtime).
do $$ begin
  alter publication supabase_realtime add table public.tony_chat;
exception when duplicate_object then null; end $$;
