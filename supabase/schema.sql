-- Văn phòng AI — cấu trúc dữ liệu trên Supabase (gói miễn phí).
-- Cách dùng: Supabase → SQL Editor → New query → dán toàn bộ file này → Run.
-- Chạy lại nhiều lần vẫn an toàn.
-- Sau khi chạy: thêm email của anh vào bảng owners (lệnh ở cuối file).

-- 1. Chủ văn phòng: chỉ email trong bảng này mới đọc/ghi được việc ---------------
create table if not exists public.owners (
  email text primary key
);
alter table public.owners enable row level security;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.owners o where lower(o.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;

-- 2. Việc ----------------------------------------------------------------------
create table if not exists public.tasks (
  id               bigint generated always as identity primary key,
  title            text not null check (length(title) between 1 and 200),
  brand            text not null default 'HFP',
  brief            text not null default '',
  urgency          smallint not null default 3 check (urgency between 1 and 4), -- 1 gấp · 2 cao · 3 thường · 4 thấp
  pipeline         text[] not null check (array_length(pipeline, 1) between 1 and 12),
  step             int not null default 0,            -- vị trí hiện tại trong pipeline (0 = khâu đầu)
  room             text,                              -- phòng hiện tại (tự tính từ pipeline + step)
  status           text not null default 'cho'
                   check (status in ('cho', 'dang-lam', 'cho-sep', 'xong', 'loi', 'huy')),
  due_at           timestamptz,
  outputs          jsonb not null default '{}'::jsonb, -- { "<phòng>": { text, summary, files: [...], at } }
  boss_note        text,                              -- ghi chú sửa / câu trả lời của Sếp cho lượt tới
  ask              text,                              -- câu hỏi agent cần Sếp trả lời
  attempts         int not null default 0,
  last_error       text,
  locked_at        timestamptz,
  last_reminded_at timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists tasks_queue_idx on public.tasks (status, room, urgency, due_at, created_at);

-- Tự tính phòng hiện tại và trạng thái theo bước, dùng chung cho app và worker.
create or replace function public.tasks_normalize() returns trigger
language plpgsql as $$
declare n int := coalesce(array_length(new.pipeline, 1), 0);
begin
  if new.step < 0 then new.step := 0; end if;
  if new.step >= n then
    new.room := 'xong';
    if new.status <> 'huy' then new.status := 'xong'; end if;
    new.ask := null;
  else
    new.room := new.pipeline[new.step + 1];
    if new.room = 'nha-sep' and new.status = 'cho' then new.status := 'cho-sep'; end if;
  end if;
  if new.status <> 'dang-lam' then new.locked_at := null; end if;
  if tg_op = 'UPDATE' then
    if new.status = 'cho-sep' and old.status is distinct from 'cho-sep' then new.last_reminded_at := null; end if;
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists tasks_normalize on public.tasks;
create trigger tasks_normalize before insert or update on public.tasks
  for each row execute function public.tasks_normalize();

-- 3. Nhật ký: ai làm gì, lúc nào (dùng cho robot đi lại ở Bản 2) -----------------
create table if not exists public.task_events (
  id      bigint generated always as identity primary key,
  task_id bigint not null references public.tasks (id) on delete cascade,
  at      timestamptz not null default now(),
  kind    text not null,
  room    text,
  message text
);
create index if not exists task_events_task_idx on public.task_events (task_id, at);

-- 4. Quyền: chỉ chủ văn phòng (đăng nhập) mới xem/sửa; worker dùng service key ----
-- Lịch đăng chọn lúc giao việc: { trang: [tên Page / kênh], gio: thời điểm ISO hoặc null }
alter table public.tasks add column if not exists lich_dang jsonb;

alter table public.tasks enable row level security;
alter table public.task_events enable row level security;

drop policy if exists "chu xem viec" on public.tasks;
drop policy if exists "chu tao viec" on public.tasks;
drop policy if exists "chu sua viec" on public.tasks;
drop policy if exists "chu xoa viec" on public.tasks;
create policy "chu xem viec" on public.tasks for select to authenticated using (public.is_owner());
create policy "chu tao viec" on public.tasks for insert to authenticated with check (public.is_owner());
create policy "chu sua viec" on public.tasks for update to authenticated using (public.is_owner()) with check (public.is_owner());
create policy "chu xoa viec" on public.tasks for delete to authenticated using (public.is_owner());

drop policy if exists "chu xem nhat ky" on public.task_events;
drop policy if exists "chu ghi nhat ky" on public.task_events;
create policy "chu xem nhat ky" on public.task_events for select to authenticated using (public.is_owner());
create policy "chu ghi nhat ky" on public.task_events for insert to authenticated with check (public.is_owner());

-- Cấp quyền gọi qua API (dự án mới có thể tắt "Grant API access to new tables").
-- RLS ở trên vẫn quyết định ai thấy dòng nào; service_role là khóa của worker.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on public.tasks, public.task_events to authenticated, service_role;
grant select, insert, update, delete on public.owners to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on function public.is_owner() to authenticated, service_role;

-- 5. Cập nhật tức thì lên điện thoại -------------------------------------------------
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'tasks') then
    alter publication supabase_realtime add table public.tasks;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'task_events') then
    alter publication supabase_realtime add table public.task_events;
  end if;
end $$;

-- 6. Kho ảnh kết quả (riêng tư, xem qua link có hạn) ---------------------------------
insert into storage.buckets (id, name, public) values ('ket-qua', 'ket-qua', false)
  on conflict (id) do nothing;
drop policy if exists "chu xem anh ket qua" on storage.objects;
create policy "chu xem anh ket qua" on storage.objects for select to authenticated
  using (bucket_id = 'ket-qua' and public.is_owner());

-- 7. THÊM EMAIL CỦA ANH (sửa email rồi chạy dòng này) -------------------------------
-- insert into public.owners (email) values ('email-cua-anh@gmail.com') on conflict do nothing;
