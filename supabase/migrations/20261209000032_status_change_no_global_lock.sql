-- Status changes no longer wait on the global assignment lock (2026-12-08 incident: with the
-- confirmers' CRM, concurrent status changes queued behind lock 724300118, hit lock_timeout and
-- filled the API connection pool). See the comment inside the function.
create or replace function public.set_confirmation_status(
  p_order_id uuid,
  p_status public.confirmation_status,
  p_note text default null,
  p_expected_version integer default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_manager boolean;
  o public.orders;
  s jsonb := public.assignment_settings();
  v_final_status text := coalesce(s ->> 'final_no_answer_status', 'no_answer_9');
  v_final_level integer := public.na_level(v_final_status::public.confirmation_status);
  v_threshold integer := coalesce((s ->> 'redistribution_threshold')::integer, 3);
  v_max integer := coalesce((s ->> 'max_redistributions')::integer, 3);
  v_old_level integer;
  v_new_level integer;
  v_is_final boolean;
  v_redistributed uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if v_note is not null and length(v_note) > 4000 then
    raise exception 'note_too_long' using errcode = '22023';
  end if;
  v_manager := public.has_permission('orders.manage');

  -- No global engine lock here: a status change only locks its own order. The engine lock is
  -- taken below with a TRY only when an assignment decision is needed (redistribution, freed
  -- capacity); when busy, the 5-minute sweeps do it. This keeps confirmers from queueing behind
  -- each other (and exhausting the API pool) on the single assignment lock.
  select * into o from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;
  if not v_manager and o.assigned_to is distinct from v_uid then
    raise exception 'not_assigned' using errcode = '42501';
  end if;
  if p_expected_version is not null and o.version <> p_expected_version then
    raise exception 'stale_version' using errcode = '40001';
  end if;
  if o.delivery_status not in ('not_submitted', 'submission_failed') then
    raise exception 'order_in_delivery' using errcode = '22023';
  end if;

  v_old_level := public.na_level(o.confirmation_status);
  v_new_level := public.na_level(p_status);

  if not v_manager then
    if p_status = 'new' and o.confirmation_status <> 'new' then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
    if v_new_level > 0 and v_new_level <= v_old_level then
      raise exception 'invalid_transition' using errcode = '22023';
    end if;
  end if;

  if p_status = o.confirmation_status then
    if v_note is not null then
      insert into public.order_notes (order_id, author_id, body) values (o.id, v_uid, v_note);
    end if;
    return jsonb_build_object('order_id', o.id, 'status', o.confirmation_status, 'version', o.version, 'changed', false);
  end if;

  v_is_final := (v_new_level > 0 and v_new_level >= v_final_level);

  perform set_config('app.event_note', coalesce(v_note, ''), true);
  update public.orders set
    confirmation_status = p_status,
    contact_attempts = contact_attempts + case when v_new_level > 0 or p_status = 'unreachable' then 1 else 0 end,
    confirmed_at = case when p_status = 'confirmed' then now() else confirmed_at end,
    cancelled_at = case when p_status in ('cancelled', 'duplicate') then now() else cancelled_at end,
    needs_review = case when v_is_final and coalesce(s ->> 'final_action', 'review') = 'review' then true else needs_review end,
    review_reason = case when v_is_final then 'final_no_answer' else review_reason end
  where id = o.id
  returning * into o;
  perform set_config('app.event_note', '', true);

  if v_is_final then
    if coalesce(s ->> 'final_action', 'review') = 'cancel' then
      perform set_config('app.event_reason', 'final_no_answer_auto_cancel', true);
      update public.orders set confirmation_status = 'cancelled', cancelled_at = now() where id = o.id returning * into o;
      perform set_config('app.event_reason', '', true);
    else
      perform public.notify_permission('orders.manage', 'order_needs_review',
        jsonb_build_object('reference', o.reference, 'status', p_status), '/orders/' || o.id);
    end if;
  elsif coalesce((s ->> 'redistribution_enabled')::boolean, true)
        and v_new_level >= v_threshold
        and o.redistribution_count < v_max
        and o.last_redistributed_status is distinct from p_status
        and pg_try_advisory_xact_lock(724300118) then
    v_redistributed := public.redistribute_order(o.id, 'no_answer_threshold');
  end if;

  -- Capacity may have been freed: pull a few waiting orders (skipped when the engine is busy).
  if not (p_status = any (public.workload_statuses())) and pg_try_advisory_xact_lock(724300118) then
    perform public.assign_waiting_orders(5);
  end if;

  return jsonb_build_object(
    'order_id', o.id,
    'status', p_status,
    'version', (select version from public.orders where id = o.id),
    'changed', true,
    'redistributed_to', case when v_redistributed is distinct from v_uid then v_redistributed end);
end
$$;
