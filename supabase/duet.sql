-- Nối Claude Duet với Toon's Office (docs/NOI-DUET.md). CHƯA CHẠY: anh duyệt rồi mới chạy trong SQL Editor.
-- Duet chỉ ghi qua 2 hàm dưới, không sửa bảng tasks trực tiếp, để bảng chính (Toon's Office) không lệch.
-- Hai hàm chạy bằng quyền chủ CSDL; khóa với anon/authenticated, chỉ service_role và chủ CSDL gọi được.

-- 1) Nộp kết quả cho việc đang chờ ở phòng Duet (kich-ban, ghi-hop...): ghi outputs[phòng], sang bước kế.
--    Chỉ nhận việc đúng phòng, đang 'cho', đã duyệt (hoặc đã qua bước 0) và không tạm dừng.
create or replace function public.duet_nop_ket_qua(p_id bigint, p_room text, p_text text, p_tom_tat text, p_ke_hoach jsonb default null)
returns public.tasks language plpgsql security definer set search_path = public as $$
declare t public.tasks;
begin
  update public.tasks set
    outputs = coalesce(outputs, '{}'::jsonb) || jsonb_build_object(p_room, jsonb_strip_nulls(jsonb_build_object(
      'text', p_text, 'summary', p_tom_tat, 'ke_hoach', p_ke_hoach, 'nguon', 'duet', 'at', now()))),
    step = step + 1, status = 'cho', boss_note = null, attempts = 0, last_error = null
  where id = p_id and room = p_room and status = 'cho'
    and (step > 0 or outputs->>'_approval' = 'approved')
    and coalesce(outputs->>'_paused', '') = ''
  returning * into t;
  if t.id is null then raise exception 'Việc #% không ở phòng % hoặc chưa sẵn sàng cho Duet', p_id, p_room; end if;
  insert into public.task_events (task_id, kind, room, message) values (p_id, 'duet', p_room, 'Claude Duet nộp: ' || left(coalesce(p_tom_tat, ''), 200));
  return t;
end $$;

-- 2) Tạo việc mới từ kết quả Duet làm ngoài dây chuyền (học kiến thức, insight, biên bản họp, kịch bản lẻ):
--    việc đặt sẵn ở bước p_buoc (thường là nha-sep) với outputs[p_room]; trùng khóa p_khoa thì trả việc cũ.
create or replace function public.duet_tao_viec(p_title text, p_brand text, p_pipeline text[], p_buoc int, p_room text,
  p_text text, p_tom_tat text, p_khoa text, p_ke_hoach jsonb default null, p_urgency int default 3)
returns public.tasks language plpgsql security definer set search_path = public as $$
declare t public.tasks;
begin
  if p_khoa is null or p_khoa not like 'duet:%' then raise exception 'Khóa phải bắt đầu bằng duet:'; end if;
  if p_buoc < 1 or p_buoc >= coalesce(array_length(p_pipeline, 1), 0) or p_pipeline[p_buoc] <> p_room then
    raise exception 'Phòng % phải đứng ngay trước bước %', p_room, p_buoc; end if;
  select * into t from public.tasks where outputs->>'_k' = p_khoa;
  if t.id is not null then return t; end if;
  insert into public.tasks (title, brand, urgency, pipeline, step, status, outputs)
  values (p_title, p_brand, p_urgency, p_pipeline, p_buoc, 'cho', jsonb_build_object('_k', p_khoa, '_approval', 'approved',
    p_room, jsonb_strip_nulls(jsonb_build_object('text', p_text, 'summary', p_tom_tat, 'ke_hoach', p_ke_hoach, 'nguon', 'duet', 'at', now()))))
  returning * into t;
  insert into public.task_events (task_id, kind, room, message) values (t.id, 'duet', p_room, 'Claude Duet tạo việc: ' || left(p_title, 200));
  return t;
end $$;

revoke all on function public.duet_nop_ket_qua(bigint, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.duet_tao_viec(text, text, text[], int, text, text, text, text, jsonb, int) from public, anon, authenticated;
grant execute on function public.duet_nop_ket_qua(bigint, text, text, text, jsonb) to service_role;
grant execute on function public.duet_tao_viec(text, text, text[], int, text, text, text, text, jsonb, int) to service_role;
