-- 0006: fix a deadlock between doctor_leaves() and accept_request() found by
-- db/tests/concurrency.mjs scenario C (2 of 50 rounds failed with "deadlock detected").
--
-- Cause: doctor_leaves() (0005) locked the simulations row with FOR UPDATE, then waited
-- for the request row. accept_request() holds the request row and, when it inserts into
-- assignments, its foreign key to simulations takes FOR KEY SHARE on the same
-- simulations row. FOR UPDATE blocks FOR KEY SHARE, so each waited for the other.
--
-- Fix: take FOR NO KEY UPDATE instead. It still serializes doctor_leaves(),
-- set_sim_time() and send_request() on one practice set (they conflict with each other),
-- but it does not block the foreign-key lock accept_request() needs.
-- recheck_pending_targets() uses FOR NO KEY UPDATE on the request rows for the same
-- reason; it still waits for an accept_request() that holds FOR UPDATE on that request.
-- Behavior is otherwise unchanged.

create or replace function public.recheck_pending_targets(p_sim uuid)
returns int
language plpgsql
as $$
declare
  v_n int;
begin
  perform 1 from public.requests r
   where r.sim_id = p_sim and r.status = 'sending'
   order by r.request_id
   for no key update;

  with checked as (
    select t.request_id, t.hospital_id,
           public.missing_specialties(p_sim, t.hospital_id, r.required_specialties) as missing,
           r.condition, cardinality(r.required_specialties) as needed
    from public.request_targets t
    join public.requests r on r.request_id = t.request_id
    where t.sim_id = p_sim and t.status = 'pending' and r.status = 'sending'
  )
  update public.request_targets t
     set status = 'unavailable', missing = c.missing
    from checked c
   where t.request_id = c.request_id and t.hospital_id = c.hospital_id
     and (
       (c.condition = 'all_required' and cardinality(c.missing) > 0)
       or (c.condition = 'at_least_2' and c.needed - cardinality(c.missing) < 2)
     );
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

create or replace function public.doctor_leaves(
  p_sim       uuid,
  p_hospital  uuid,
  p_specialty text
)
returns int
language plpgsql
as $$
declare
  v_now timestamptz;
  v_n   int;
begin
  perform 1 from public.simulations s where s.sim_id = p_sim for no key update;
  perform 1 from public.requests r
   where r.sim_id = p_sim and r.status = 'sending'
   order by r.request_id
   for no key update;

  v_now := public.sim_now(p_sim);
  update public.doctor_shifts d
     set status = 'absent'
   where d.sim_id = p_sim
     and d.hospital_id = p_hospital
     and d.specialty_code = p_specialty
     and d.status = 'open'
     and d.starts_at <= v_now and v_now < d.ends_at;
  get diagnostics v_n = row_count;

  perform public.recheck_pending_targets(p_sim);
  return v_n;
end
$$;
