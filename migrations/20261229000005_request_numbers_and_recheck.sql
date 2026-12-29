-- 0005: numbered requests, and pending targets re-checked against the current duty roster.
--
-- Correction to the header of 20261229000004_land_positions.sql (that file is applied
-- and cannot be edited). It says the points were "picked in residential and commercial
-- areas, away from real hospital sites". The second half was checked afterwards:
-- scripts/check-positions.mjs finds no place in the Amazon Location `hospital` category
-- within 500 m of any point (db/tests/results/positions.json, with its limits in README).
-- The first half, "residential and commercial areas", was not checked; read it only as
-- "every point has an address within 65 m".
--
-- Changes:
-- 1. requests.request_no: 1, 2, 3 ... per practice set, shown as "Ambulance #n".
--    The counter lives in simulations.next_request_no and goes back to 1 on reset.
-- 2. request_targets.missing: the specialties that were missing when a hospital
--    became 'unavailable' (shown as the reason).
-- 3. recheck_pending_targets(): every 'pending' target of a 'sending' request is checked
--    against the doctors on duty now. A hospital that no longer meets the request's
--    condition becomes 'unavailable' with the missing specialties. It runs inside
--    set_sim_time() and doctor_leaves(), so moving the clock or a doctor leaving
--    updates the targets in the same transaction. A target never goes back to
--    'pending' (moving the clock back does not reopen it).
--
-- Lock order, to avoid deadlocks with accept_request():
--   simulations row -> requests rows (by request_id) -> request_targets -> doctor_shifts.
-- accept_request() takes request -> target -> shifts and never the simulations row.

-- 1. Request numbers -----------------------------------------------------------
alter table public.simulations
  add column next_request_no int not null default 1;

alter table public.requests
  add column request_no int;

-- Number the requests that already exist, oldest first.
update public.requests r
   set request_no = n.no
  from (
    select request_id,
           row_number() over (partition by sim_id order by created_at, request_id) as no
    from public.requests
  ) n
 where n.request_id = r.request_id;

update public.simulations s
   set next_request_no = coalesce(
         (select max(r.request_no) + 1 from public.requests r where r.sim_id = s.sim_id), 1);

alter table public.requests
  alter column request_no set not null,
  add constraint requests_sim_no_key unique (sim_id, request_no);

-- 2. Reason for 'unavailable' -----------------------------------------------------
alter table public.request_targets
  add column missing text[];

create index if not exists request_targets_sim_status_idx
  on public.request_targets (sim_id, status);

-- 3. Re-check pending targets ------------------------------------------------------
-- Specialties of p_required that have no open slot on duty at p_hospital now.
create or replace function public.missing_specialties(
  p_sim uuid, p_hospital uuid, p_required text[]
)
returns text[]
language sql stable
as $$
  select coalesce(array_agg(u order by u), '{}')
  from unnest(p_required) u
  where not exists (
    select 1
    from public.doctor_shifts d
    where d.sim_id = p_sim
      and d.hospital_id = p_hospital
      and d.specialty_code = u
      and d.status = 'open'
      and d.starts_at <= public.sim_now(p_sim) and public.sim_now(p_sim) < d.ends_at
  )
$$;

-- Returns the number of targets that became 'unavailable'.
create or replace function public.recheck_pending_targets(p_sim uuid)
returns int
language plpgsql
as $$
declare
  v_n int;
begin
  -- Lock the open requests first (same order everywhere), then their targets.
  perform 1 from public.requests r
   where r.sim_id = p_sim and r.status = 'sending'
   order by r.request_id
   for update;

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

-- send_request: same checks as before, plus the request number. The simulations row
-- is locked first, which also serializes numbering within one practice set.
create or replace function public.send_request(
  p_sim       uuid,
  p_required  text[],
  p_condition text,
  p_lon       double precision,
  p_lat       double precision,
  p_radius_m  double precision default 20000
)
returns jsonb
language plpgsql
as $$
declare
  v_required text[];
  v_req      uuid;
  v_no       int;
  v_count    int;
begin
  if p_condition not in ('all_required', 'at_least_2') then
    raise exception 'invalid condition: %', p_condition;
  end if;

  select coalesce(array_agg(distinct u order by u), '{}') into v_required
  from unnest(p_required) u;

  if cardinality(v_required) < 1 or cardinality(v_required) > 5 then
    raise exception 'between 1 and 5 specialties are required';
  end if;
  if p_condition = 'at_least_2' and cardinality(v_required) < 2 then
    raise exception 'at_least_2 needs at least 2 required specialties';
  end if;
  if exists (
    select 1 from unnest(v_required) u
    where not exists (select 1 from public.specialties s where s.code = u)
  ) then
    raise exception 'unknown specialty in %', v_required;
  end if;

  update public.simulations
     set next_request_no = next_request_no + 1, last_used_at = now()
   where sim_id = p_sim
  returning next_request_no - 1 into v_no;
  if not found then
    raise exception 'unknown simulation %', p_sim;
  end if;

  insert into public.requests (sim_id, request_no, required_specialties, condition)
  values (p_sim, v_no, v_required, p_condition)
  returning request_id into v_req;

  insert into public.request_targets (request_id, sim_id, hospital_id, status)
  select v_req, p_sim, c.hospital_id, 'pending'
  from public.hospital_coverage(p_sim, v_required, p_lon, p_lat, p_radius_m) c
  where (p_condition = 'all_required' and cardinality(c.missing) = 0)
     or (p_condition = 'at_least_2'   and cardinality(c.present) >= 2);
  get diagnostics v_count = row_count;

  return jsonb_build_object('request_id', v_req, 'request_no', v_no, 'target_count', v_count,
                            'required_specialties', to_jsonb(v_required));
end
$$;

-- accept_request: unchanged booking logic; the reason is now stored on the target
-- and returned again when an 'unavailable' hospital presses Accept.
create or replace function public.accept_request(
  p_sim      uuid,
  p_request  uuid,
  p_hospital uuid
)
returns jsonb
language plpgsql
as $$
declare
  v_req           public.requests%rowtype;
  v_target        public.request_targets%rowtype;
  v_now           timestamptz;
  v_code          text;
  v_shift         uuid;
  v_shifts        uuid[] := '{}';
  v_codes         text[] := '{}';
  v_needed        int;
  v_missing       text[];
begin
  select * into v_req
  from public.requests r
  where r.request_id = p_request and r.sim_id = p_sim
  for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;

  if v_req.status <> 'sending' then
    return jsonb_build_object('result', 'already_decided',
                              'confirmed_hospital_id', v_req.confirmed_hospital_id);
  end if;

  select * into v_target
  from public.request_targets t
  where t.request_id = p_request and t.hospital_id = p_hospital and t.sim_id = p_sim
  for update;
  if not found then
    return jsonb_build_object('result', 'not_target');
  end if;
  if v_target.status = 'unavailable' then
    return jsonb_build_object('result', 'unavailable', 'missing', to_jsonb(coalesce(v_target.missing, '{}')));
  end if;
  if v_target.status <> 'pending' then
    return jsonb_build_object('result', 'not_target');
  end if;

  v_now := public.sim_now(p_sim);
  v_needed := case v_req.condition
                when 'all_required' then cardinality(v_req.required_specialties)
                else 2
              end;

  foreach v_code in array v_req.required_specialties loop
    v_shift := null;
    select d.shift_id into v_shift
    from public.doctor_shifts d
    where d.sim_id = p_sim
      and d.hospital_id = p_hospital
      and d.specialty_code = v_code
      and d.status = 'open'
      and d.starts_at <= v_now and v_now < d.ends_at
    order by d.shift_id
    limit 1
    for update;

    if v_shift is not null then
      v_shifts := v_shifts || v_shift;
      v_codes  := v_codes  || v_code;
    end if;
  end loop;

  if cardinality(v_shifts) < v_needed then
    v_missing := array(
      select u from unnest(v_req.required_specialties) u where u <> all (v_codes) order by u);
    update public.request_targets t
       set status = 'unavailable', missing = v_missing
     where t.request_id = p_request and t.hospital_id = p_hospital;
    return jsonb_build_object('result', 'unavailable', 'missing', to_jsonb(v_missing));
  end if;

  update public.doctor_shifts d set status = 'reserved' where d.shift_id = any (v_shifts);

  insert into public.assignments (sim_id, request_id, hospital_id, shift_id)
  select p_sim, p_request, p_hospital, x from unnest(v_shifts) x;

  update public.requests r
     set status = 'confirmed', confirmed_hospital_id = p_hospital
   where r.request_id = p_request;

  update public.request_targets t
     set status = case when t.hospital_id = p_hospital then 'accepted' else 'withdrawn' end
   where t.request_id = p_request and t.status = 'pending';

  return jsonb_build_object('result', 'accepted',
                            'reserved_specialties', to_jsonb(v_codes),
                            'shift_ids', to_jsonb(v_shifts));
end
$$;

-- doctor_leaves: same signature and return value (slots removed), then re-check.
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
  perform 1 from public.simulations s where s.sim_id = p_sim for update;
  perform 1 from public.requests r
   where r.sim_id = p_sim and r.status = 'sending'
   order by r.request_id
   for update;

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

-- set_sim_time: same signature (returns void), then re-check. Was language sql.
create or replace function public.set_sim_time(p_sim uuid, p_time timestamptz)
returns void
language plpgsql
as $$
begin
  update public.simulations
     set sim_time = p_time, last_used_at = now()
   where sim_id = p_sim;
  perform public.recheck_pending_targets(p_sim);
end
$$;

-- reset_simulation: also restarts the request numbers at 1.
create or replace function public.reset_simulation(p_sim uuid)
returns void
language plpgsql
as $$
begin
  if not exists (select 1 from public.simulations s where s.sim_id = p_sim) then
    raise exception 'unknown simulation %', p_sim;
  end if;
  delete from public.requests    where sim_id = p_sim;   -- cascades to targets, assignments
  delete from public.hospitals   where sim_id = p_sim;   -- cascades to doctor_shifts
  update public.simulations
     set sim_time = timestamptz '2027-01-11 14:00:00+00', last_used_at = now(), next_request_no = 1
   where sim_id = p_sim;
  perform public.seed_simulation(p_sim);
end
$$;
