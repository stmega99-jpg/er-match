-- 0002_functions.sql
-- Core logic. Each function runs as one transaction, so it is callable as a single RPC.
--
-- A doctor slot is "available" at time t when
--   status = 'open' and starts_at <= t and t < ends_at.
-- t is the simulation clock (simulations.sim_time), not wall-clock time.
--
-- Conditions:
--   all_required : the hospital needs every required specialty.
--   at_least_2   : the hospital needs at least 2 of the required specialties
--                  (it books the ones available at the moment of accepting).

create or replace function public.sim_now(p_sim uuid)
returns timestamptz
language sql stable
as $$
  select s.sim_time from public.simulations s where s.sim_id = p_sim
$$;

-- Hospitals within a radius, with the required specialties present and missing.
-- No hospital is ever dropped for missing a specialty: it is just 'yellow'.
create or replace function public.hospital_coverage(
  p_sim uuid,
  p_required text[],
  p_lon double precision,
  p_lat double precision,
  p_radius_m double precision default 20000
)
returns table (
  hospital_id uuid,
  name        text,
  lon         double precision,
  lat         double precision,
  distance_m  double precision,
  present     text[],
  missing     text[],
  status      text
)
language sql stable
as $$
  with clock as (
    select public.sim_now(p_sim) as t
  ),
  center as (
    select st_setsrid(st_makepoint(p_lon, p_lat), 4326)::geography as g
  ),
  near as (
    select h.hospital_id, h.name, h.location,
           st_distance(h.location, c.g) as dist
    from public.hospitals h, center c
    where h.sim_id = p_sim
      and st_dwithin(h.location, c.g, p_radius_m)
  ),
  per_spec as (
    select n.hospital_id, s.code,
           exists (
             select 1
             from public.doctor_shifts d, clock k
             where d.sim_id = p_sim
               and d.hospital_id = n.hospital_id
               and d.specialty_code = s.code
               and d.status = 'open'
               and d.starts_at <= k.t and k.t < d.ends_at
           ) as is_present
    from near n
    cross join (select distinct u as code from unnest(p_required) u) s
  ),
  agg as (
    select p.hospital_id,
           coalesce(array_agg(p.code order by p.code) filter (where p.is_present), '{}') as present,
           coalesce(array_agg(p.code order by p.code) filter (where not p.is_present), '{}') as missing
    from per_spec p
    group by p.hospital_id
  )
  select n.hospital_id, n.name,
         st_x(n.location::geometry), st_y(n.location::geometry),
         n.dist,
         coalesce(a.present, '{}'::text[]),
         coalesce(a.missing, '{}'::text[]),
         case when coalesce(cardinality(a.missing), 0) = 0 then 'green' else 'yellow' end
  from near n
  left join agg a on a.hospital_id = n.hospital_id
  order by n.dist, n.hospital_id
$$;

-- Create a request and fan it out to every hospital that meets the condition.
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
  if not exists (select 1 from public.simulations s where s.sim_id = p_sim) then
    raise exception 'unknown simulation %', p_sim;
  end if;

  insert into public.requests (sim_id, required_specialties, condition)
  values (p_sim, v_required, p_condition)
  returning request_id into v_req;

  insert into public.request_targets (request_id, sim_id, hospital_id, status)
  select v_req, p_sim, c.hospital_id, 'pending'
  from public.hospital_coverage(p_sim, v_required, p_lon, p_lat, p_radius_m) c
  where (p_condition = 'all_required' and cardinality(c.missing) = 0)
     or (p_condition = 'at_least_2'   and cardinality(c.present) >= 2);
  get diagnostics v_count = row_count;

  update public.simulations set last_used_at = now() where sim_id = p_sim;

  return jsonb_build_object('request_id', v_req, 'target_count', v_count,
                            'required_specialties', to_jsonb(v_required));
end
$$;

-- A hospital presses "Accept". All needed slots are booked together, or nothing is.
-- result: accepted | unavailable | already_decided | not_target | not_found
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
  v_target_status text;
  v_now           timestamptz;
  v_code          text;
  v_shift         uuid;
  v_shifts        uuid[] := '{}';
  v_codes         text[] := '{}';
  v_needed        int;
begin
  -- Locking the request row serializes concurrent accepts for the same request.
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

  select t.status into v_target_status
  from public.request_targets t
  where t.request_id = p_request and t.hospital_id = p_hospital and t.sim_id = p_sim
  for update;
  if not found then
    return jsonb_build_object('result', 'not_target');
  end if;
  if v_target_status = 'unavailable' then
    return jsonb_build_object('result', 'unavailable');
  end if;
  if v_target_status <> 'pending' then
    return jsonb_build_object('result', 'not_target');
  end if;

  v_now := public.sim_now(p_sim);
  v_needed := case v_req.condition
                when 'all_required' then cardinality(v_req.required_specialties)
                else 2
              end;

  -- required_specialties is stored sorted, so every transaction locks in the same
  -- order. FOR UPDATE waits for a competing transaction; once it commits, the
  -- status filter no longer matches and the next open slot (if any) is returned.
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
    -- Nothing is booked. Only this hospital's answer is recorded.
    update public.request_targets t
       set status = 'unavailable'
     where t.request_id = p_request and t.hospital_id = p_hospital;
    return jsonb_build_object(
      'result', 'unavailable',
      'missing', to_jsonb(array(
        select u from unnest(v_req.required_specialties) u where u <> all (v_codes) order by u))
    );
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

-- "The doctor is leaving": remove the open slot for that specialty right away.
create or replace function public.doctor_leaves(
  p_sim       uuid,
  p_hospital  uuid,
  p_specialty text
)
returns int
language plpgsql
as $$
declare
  v_now timestamptz := public.sim_now(p_sim);
  v_n   int;
begin
  update public.doctor_shifts d
     set status = 'absent'
   where d.sim_id = p_sim
     and d.hospital_id = p_hospital
     and d.specialty_code = p_specialty
     and d.status = 'open'
     and d.starts_at <= v_now and v_now < d.ends_at;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;

create or replace function public.set_sim_time(p_sim uuid, p_time timestamptz)
returns void
language sql
as $$
  update public.simulations
     set sim_time = p_time, last_used_at = now()
   where sim_id = p_sim
$$;

-- Number of doctor slots assigned more than once. Must always be 0.
create or replace function public.double_assignment_count(p_sim uuid)
returns int
language sql stable
as $$
  select count(*)::int from (
    select a.shift_id
    from public.assignments a
    where a.sim_id = p_sim
    group by a.shift_id
    having count(*) > 1
  ) dup
$$;

-- "Accident" button: p_ambulances requests go out at once, then hospitals answer
-- nearest first. One call, one result; the client does not poll.
create or replace function public.run_incident(
  p_sim        uuid,
  p_ambulances int default 10,
  p_required   text[] default array['neurosurgery', 'oral_surgery', 'plastic_surgery'],
  p_lon        double precision default -122.33,
  p_lat        double precision default 47.60,
  p_radius_m   double precision default 20000
)
returns jsonb
language plpgsql
as $$
declare
  v_requests uuid[] := '{}';
  v_req      uuid;
  v_sent     jsonb;
  v_target   uuid;
  v_answer   jsonb;
  v_steps    jsonb := '[]'::jsonb;
  v_confirmed int := 0;
  v_unmatched int := 0;
  v_green    int;
  v_i        int;
  v_center   geography := st_setsrid(st_makepoint(p_lon, p_lat), 4326)::geography;
begin
  if p_ambulances < 1 or p_ambulances > 50 then
    raise exception 'p_ambulances must be between 1 and 50';
  end if;

  for v_i in 1 .. p_ambulances loop
    v_sent := public.send_request(p_sim, p_required, 'all_required', p_lon, p_lat, p_radius_m);
    v_requests := v_requests || (v_sent->>'request_id')::uuid;
  end loop;

  v_i := 0;
  foreach v_req in array v_requests loop
    v_i := v_i + 1;
    v_answer := jsonb_build_object('result', 'no_hospital');

    for v_target in
      select t.hospital_id
      from public.request_targets t
      join public.hospitals h on h.hospital_id = t.hospital_id
      where t.request_id = v_req and t.status = 'pending'
      order by st_distance(h.location, v_center), h.hospital_id
    loop
      v_answer := public.accept_request(p_sim, v_req, v_target) || jsonb_build_object('hospital_id', v_target);
      exit when v_answer->>'result' = 'accepted';
    end loop;

    if v_answer->>'result' = 'accepted' then
      v_confirmed := v_confirmed + 1;
    else
      v_unmatched := v_unmatched + 1;
      update public.requests r set status = 'withdrawn' where r.request_id = v_req;
      update public.request_targets t set status = 'withdrawn'
       where t.request_id = v_req and t.status = 'pending';
    end if;

    select count(*) into v_green
    from public.hospital_coverage(p_sim, p_required, p_lon, p_lat, p_radius_m) c
    where c.status = 'green';

    v_steps := v_steps || jsonb_build_object(
      'step', v_i, 'request_id', v_req,
      'result', v_answer->>'result',
      'hospital_id', v_answer->'hospital_id',
      'green_hospitals_after', v_green);
  end loop;

  update public.simulations set last_used_at = now() where sim_id = p_sim;

  return jsonb_build_object(
    'ambulances', p_ambulances,
    'confirmed', v_confirmed,
    'unmatched', v_unmatched,
    'double_assignments', public.double_assignment_count(p_sim),
    'steps', v_steps);
end
$$;
