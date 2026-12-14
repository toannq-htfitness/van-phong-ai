-- Duet ghép việc trùng (14/12/2026, Sếp duyệt): gắn một source cho nhiều việc đang chờ source,
-- và ghi bổ sung vào yêu cầu của việc đang chạy. Chạy SAU duet.sql. Chạy lại nhiều lần không sao.
-- Duet chỉ gọi 2 hàm này sau khi Sếp xác nhận danh sách việc khớp trong Claude Duet.

-- Việc đang chờ Sếp gửi source: giống WF.kind(t) === "source" trong app/workflow.js.
create or replace function public.duet_cho_source(t public.tasks)
returns boolean language sql stable set search_path = public as $$
  with a as (
    select t.pipeline p,
      array_position(t.pipeline, 'edit-video') n,
      array_position(t.pipeline, 'kich-ban') k,
      array_position(t.pipeline, 'design-anh') d
  ), s as (
    select p, case
      when n >= 2 and p[n - 1] = 'nha-sep' and (k is null or n - k >= 3) then n - 2
      when d = 2 and p[1] = 'nha-sep' then 0
      else -1 end src
    from a
  )
  select t.status = 'cho-sep'
    and coalesce(t.outputs->>'_approval', '') <> 'todo'
    and coalesce(t.ask, '') = ''
    and not (t.room = 'nha-sep' and t.step >= 1 and p[t.step] is not null and p[t.step] <> 'nha-sep'
             and coalesce(t.outputs, '{}'::jsonb) ? p[t.step])
    and t.step = src
  from s
$$;

-- 1) Gắn một source cho nhiều việc: như Sếp bấm 📥 Gửi source trên Telegram (WF.answer).
--    Việc không đang chờ source thì bỏ qua và trả lý do, không báo lỗi cả lô.
create or replace function public.duet_gui_source(p_ids bigint[], p_text text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.tasks; v_id bigint; da jsonb := '[]'; bo jsonb := '[]';
begin
  if coalesce(trim(p_text), '') = '' then raise exception 'Chưa có source'; end if;
  foreach v_id in array coalesce(p_ids, '{}') loop
    select * into t from public.tasks where id = v_id for update;
    if t.id is null then bo := bo || jsonb_build_object('id', v_id, 'ly_do', 'không có việc này'); continue; end if;
    if not public.duet_cho_source(t) then
      bo := bo || jsonb_build_object('id', v_id, 'ly_do', 'không đang chờ source (' || t.status || ')'); continue; end if;
    update public.tasks set status = 'cho', step = t.step + 1, boss_note = p_text,
      outputs = coalesce(outputs, '{}'::jsonb) || jsonb_build_object('_sources',
        coalesce(outputs->'_sources', '{}'::jsonb) || jsonb_build_object((t.step + 1)::text, p_text))
    where id = v_id;
    insert into public.task_events (task_id, kind, room, message)
    values (v_id, 'sep-tra-loi', t.room, 'Sếp gửi source qua Claude Duet: ' || left(p_text, 500));
    da := da || to_jsonb(v_id);
  end loop;
  return jsonb_build_object('da_gan', da, 'bo_qua', bo);
end $$;

-- 2) Bổ sung yêu cầu (biên bản họp, ý mới) cho việc chưa xong: nối vào cuối brief, giữ nguyên phần cũ.
--    Việc phòng đang làm thì mặc định bỏ qua (trả 'dang-lam') để Duet áp lại sau; p_ca_dang_lam = true
--    thì ghi luôn, worker thấy brief đổi sẽ dừng lượt đang chạy và làm lại bước đó theo yêu cầu mới.
create or replace function public.duet_bo_sung(p_id bigint, p_note text, p_ca_dang_lam boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.tasks;
begin
  if coalesce(trim(p_note), '') = '' then raise exception 'Chưa có nội dung bổ sung'; end if;
  select * into t from public.tasks where id = p_id for update;
  if t.id is null then return jsonb_build_object('id', p_id, 'ket_qua', 'khong-co'); end if;
  if t.status in ('xong', 'huy') then return jsonb_build_object('id', p_id, 'ket_qua', 'da-dong'); end if;
  if t.status = 'dang-lam' and not p_ca_dang_lam then return jsonb_build_object('id', p_id, 'ket_qua', 'dang-lam'); end if;
  update public.tasks set brief = trim(coalesce(brief, '') || E'\n\nBổ sung '
    || to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'DD/MM HH24:MI') || ' (Sếp qua Claude Duet):' || E'\n' || trim(p_note))
  where id = p_id;
  insert into public.task_events (task_id, kind, room, message)
  values (p_id, 'sep', t.room, 'Sếp bổ sung yêu cầu qua Claude Duet: ' || left(p_note, 500));
  return jsonb_build_object('id', p_id, 'ket_qua', 'da-ghi', 'trang_thai', t.status);
end $$;

revoke all on function public.duet_gui_source(bigint[], text) from public, anon, authenticated;
revoke all on function public.duet_bo_sung(bigint, text, boolean) from public, anon, authenticated;
grant execute on function public.duet_gui_source(bigint[], text) to service_role;
grant execute on function public.duet_bo_sung(bigint, text, boolean) to service_role;
