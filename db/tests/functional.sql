-- functional.sql
-- Run against a database that has migrations 0001-0003 applied:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f db/tests/functional.sql
-- Expected values follow the seed rules documented in 0003_seed.sql.
-- Prints "functional tests passed" on success and removes its own simulation.

do $$
declare
  c_lon constant double precision := -122.33;
  c_lat constant double precision := 47.60;
  v_trio constant text[] := array['neurosurgery', 'oral_surgery', 'plastic_surgery'];
  v_sim  uuid := public.create_simulation();
  v_n    int;
  v_res  jsonb;
  v_req  uuid;
  v_h5   uuid;
  v_h1   uuid;
begin
  select h.hospital_id into v_h1 from public.hospitals h where h.sim_id = v_sim and h.name = 'Northbridge General Hospital';
  select h.hospital_id into v_h5 from public.hospitals h where h.sim_id = v_sim and h.name = 'Alder Point Clinic Hospital';

  -- Coverage at 14:00: hospitals 1,5,6,10,11,15 have all three specialties.
  select count(*) into v_n from public.hospital_coverage(v_sim, v_trio, c_lon, c_lat) c;
  if v_n <> 15 then raise exception 'hospital_coverage must keep all 15 hospitals, got %', v_n; end if;
  select count(*) into v_n from public.hospital_coverage(v_sim, v_trio, c_lon, c_lat) c where c.status = 'green';
  if v_n <> 6 then raise exception 'expected 6 green at 14:00, got %', v_n; end if;
  if exists (select 1 from public.hospital_coverage(v_sim, v_trio, c_lon, c_lat) c
             where c.status = 'yellow' and cardinality(c.missing) = 0) then
    raise exception 'yellow hospital without a missing specialty';
  end if;

  -- All-or-nothing accept, then the second hospital is told it is already decided.
  v_res := public.send_request(v_sim, v_trio, 'all_required', c_lon, c_lat);
  v_req := (v_res->>'request_id')::uuid;
  if (v_res->>'target_count')::int <> 6 then raise exception 'expected 6 targets, got %', v_res; end if;

  v_res := public.accept_request(v_sim, v_req, v_h1);
  if v_res->>'result' <> 'accepted' then raise exception 'expected accepted, got %', v_res; end if;
  select count(*) into v_n from public.doctor_shifts d where d.sim_id = v_sim and d.status = 'reserved';
  if v_n <> 3 then raise exception 'expected 3 reserved slots, got %', v_n; end if;
  select count(*) into v_n from public.request_targets t where t.request_id = v_req and t.status = 'withdrawn';
  if v_n <> 5 then raise exception 'expected 5 withdrawn targets, got %', v_n; end if;

  v_res := public.accept_request(v_sim, v_req, v_h5);
  if v_res->>'result' <> 'already_decided' then raise exception 'expected already_decided, got %', v_res; end if;

  -- A second request to the same hospital: slots are gone, nothing changes.
  v_res := public.send_request(v_sim, v_trio, 'all_required', c_lon, c_lat);
  v_req := (v_res->>'request_id')::uuid;
  if (v_res->>'target_count')::int <> 5 then raise exception 'hospital 1 should be yellow now: %', v_res; end if;

  -- Reset restores the initial state.
  perform public.reset_simulation(v_sim);
  select count(*) into v_n from public.doctor_shifts d where d.sim_id = v_sim and d.status <> 'open';
  if v_n <> 0 then raise exception 'reset left % non-open slots', v_n; end if;
  select count(*) into v_n from public.requests r where r.sim_id = v_sim;
  if v_n <> 0 then raise exception 'reset left requests'; end if;

  -- The doctor leaves: the hospital turns yellow but stays on the list.
  select h.hospital_id into v_h5 from public.hospitals h where h.sim_id = v_sim and h.name = 'Alder Point Clinic Hospital';
  if public.doctor_leaves(v_sim, v_h5, 'plastic_surgery') <> 1 then raise exception 'doctor_leaves should remove 1 slot'; end if;
  if not exists (select 1 from public.hospital_coverage(v_sim, v_trio, c_lon, c_lat) c
                 where c.hospital_id = v_h5 and c.status = 'yellow' and c.missing = array['plastic_surgery']) then
    raise exception 'hospital 5 should be yellow, missing plastic_surgery';
  end if;

  -- "At least 2": hospital 5 still qualifies with 2 of 3 and books exactly those 2.
  v_res := public.send_request(v_sim, v_trio, 'at_least_2', c_lon, c_lat);
  v_req := (v_res->>'request_id')::uuid;
  v_res := public.accept_request(v_sim, v_req, v_h5);
  if v_res->>'result' <> 'accepted' or jsonb_array_length(v_res->'reserved_specialties') <> 2 then
    raise exception 'at_least_2 accept failed: %', v_res;
  end if;

  -- Clock to 23:00: night schedule applies, nobody has all three.
  perform public.reset_simulation(v_sim);
  perform public.set_sim_time(v_sim, timestamptz '2027-01-11 23:00:00+00');
  select count(*) into v_n from public.hospital_coverage(v_sim, v_trio, c_lon, c_lat) c where c.status = 'green';
  if v_n <> 0 then raise exception 'expected 0 green at 23:00, got %', v_n; end if;

  -- Incident: 10 ambulances, 6 green hospitals, 6 matched, 4 unmatched, 0 double assignments.
  perform public.reset_simulation(v_sim);
  v_res := public.run_incident(v_sim);
  if (v_res->>'confirmed')::int <> 6 or (v_res->>'unmatched')::int <> 4
     or (v_res->>'double_assignments')::int <> 0 then
    raise exception 'unexpected incident result: %', v_res;
  end if;
  -- Ambulances 1-6 go to the green hospitals fastest arrival first (travel_times, 0009).
  if (select string_agg(h.name, ' > ' order by (s->>'step')::int)
        from jsonb_array_elements(v_res->'steps') s
        join public.hospitals h on h.hospital_id = (s->>'hospital_id')::uuid
       where s->>'result' = 'accepted')
     <> 'Northbridge General Hospital > Saltmarsh Regional Hospital > Alder Point Clinic Hospital > '
        'Brindle Hill Medical Center > Driftwood Community Hospital > Tidewater Park Hospital' then
    raise exception 'incident should try hospitals fastest first: %', v_res->'steps';
  end if;

  -- Request numbers: 1, 2 ... per practice set, back to 1 after reset.
  perform public.reset_simulation(v_sim);
  v_res := public.send_request(v_sim, v_trio, 'all_required', c_lon, c_lat);
  if (v_res->>'request_no')::int <> 1 then raise exception 'first request should be #1: %', v_res; end if;
  v_req := (v_res->>'request_id')::uuid;
  v_res := public.send_request(v_sim, v_trio, 'all_required', c_lon, c_lat);
  if (v_res->>'request_no')::int <> 2 then raise exception 'second request should be #2: %', v_res; end if;

  -- Clock to 23:00 with a request still sending: every target is re-checked and
  -- becomes 'unavailable' with the missing specialties as the reason.
  perform public.set_sim_time(v_sim, timestamptz '2027-01-11 23:00:00+00');
  select count(*) into v_n from public.request_targets t
   where t.request_id = v_req and t.status = 'pending';
  if v_n <> 0 then raise exception 'at 23:00 no target should stay pending, got %', v_n; end if;
  select count(*) into v_n from public.request_targets t
   where t.request_id = v_req and t.status = 'unavailable' and cardinality(t.missing) > 0;
  if v_n <> 6 then raise exception 'expected 6 unavailable targets with a reason, got %', v_n; end if;
  select h.hospital_id into v_h1 from public.hospitals h where h.sim_id = v_sim and h.name = 'Northbridge General Hospital';
  v_res := public.accept_request(v_sim, v_req, v_h1);
  if v_res->>'result' <> 'unavailable' or jsonb_array_length(v_res->'missing') < 1 then
    raise exception 'accept at 23:00 should be unavailable with a reason: %', v_res;
  end if;
  select count(*) into v_n from public.doctor_shifts d where d.sim_id = v_sim and d.status = 'reserved';
  if v_n <> 0 then raise exception 'nothing may be booked at 23:00, got % slots', v_n; end if;
  -- The clock only moves forward: going back to 14:00 is refused and changes nothing.
  begin
    perform public.set_sim_time(v_sim, timestamptz '2027-01-11 14:00:00+00');
    v_n := -1;
  exception when others then
    if sqlerrm not like 'clock can only move forward%' then raise; end if;
    v_n := 0;
  end;
  if v_n <> 0 then raise exception 'moving the clock back must be refused'; end if;
  if public.sim_now(v_sim) <> timestamptz '2027-01-11 23:00:00+00' then
    raise exception 'a refused clock move must not change the clock';
  end if;
  -- The same time again is allowed.
  perform public.set_sim_time(v_sim, timestamptz '2027-01-11 23:00:00+00');
  select count(*) into v_n from public.request_targets t where t.request_id = v_req and t.status = 'pending';
  if v_n <> 0 then raise exception 'targets must stay unavailable'; end if;

  -- A doctor leaves: only that hospital's target becomes 'unavailable', with the reason.
  perform public.reset_simulation(v_sim);
  select h.hospital_id into v_h5 from public.hospitals h where h.sim_id = v_sim and h.name = 'Alder Point Clinic Hospital';
  select h.hospital_id into v_h1 from public.hospitals h where h.sim_id = v_sim and h.name = 'Northbridge General Hospital';
  v_res := public.send_request(v_sim, v_trio, 'all_required', c_lon, c_lat);
  if (v_res->>'request_no')::int <> 1 then raise exception 'reset should restart numbers at 1: %', v_res; end if;
  v_req := (v_res->>'request_id')::uuid;
  perform public.doctor_leaves(v_sim, v_h5, 'plastic_surgery');
  if not exists (select 1 from public.request_targets t
                 where t.request_id = v_req and t.hospital_id = v_h5
                   and t.status = 'unavailable' and t.missing = array['plastic_surgery']) then
    raise exception 'hospital 5 should be unavailable, missing plastic_surgery';
  end if;
  select count(*) into v_n from public.request_targets t where t.request_id = v_req and t.status = 'pending';
  if v_n <> 5 then raise exception 'the other 5 targets should stay pending, got %', v_n; end if;

  -- "At least 2": losing 1 of 3 keeps the hospital in; losing 2 of 3 takes it out.
  perform public.reset_simulation(v_sim);
  select h.hospital_id into v_h1 from public.hospitals h where h.sim_id = v_sim and h.name = 'Northbridge General Hospital';
  v_res := public.send_request(v_sim, v_trio, 'at_least_2', c_lon, c_lat);
  v_req := (v_res->>'request_id')::uuid;
  perform public.doctor_leaves(v_sim, v_h1, 'plastic_surgery');
  if not exists (select 1 from public.request_targets t
                 where t.request_id = v_req and t.hospital_id = v_h1 and t.status = 'pending') then
    raise exception 'at_least_2: hospital 1 with 2 of 3 should stay pending';
  end if;
  perform public.doctor_leaves(v_sim, v_h1, 'oral_surgery');
  if not exists (select 1 from public.request_targets t
                 where t.request_id = v_req and t.hospital_id = v_h1 and t.status = 'unavailable'
                   and t.missing = array['oral_surgery', 'plastic_surgery']) then
    raise exception 'at_least_2: hospital 1 with 1 of 3 should be unavailable';
  end if;

  -- Every hospital of a practice set has a precomputed travel time (0008).
  select count(*) into v_n from public.hospitals h
   where h.sim_id = v_sim
     and not exists (select 1 from public.travel_times tt where tt.hospital_name = h.name);
  if v_n <> 0 then raise exception '% hospital(s) have no travel time', v_n; end if;
  select count(*) into v_n from public.travel_times;
  if v_n <> 15 then raise exception 'expected 15 travel times, got %', v_n; end if;

  -- AI call limits (0010). Run inside a sub-block that is rolled back at the end,
  -- so the test does not use up the real daily counters.
  begin
    declare
      v_today date := (now() at time zone 'UTC')::date;
      v_glob  int;
      v_c     jsonb;
    begin
      select coalesce((select u.calls from public.ai_usage u where u.day = v_today and u.scope = 'global'), 0)
        into v_glob;
      -- Per practice set: limit 2 -> allowed, allowed, refused.
      v_c := public.claim_ai_call(v_sim, 2, v_glob + 100);
      if (v_c->>'allowed')::boolean is not true then raise exception 'first AI call should be allowed: %', v_c; end if;
      v_c := public.claim_ai_call(v_sim, 2, v_glob + 100);
      if (v_c->>'allowed')::boolean is not true then raise exception 'second AI call should be allowed: %', v_c; end if;
      v_c := public.claim_ai_call(v_sim, 2, v_glob + 100);
      if (v_c->>'allowed')::boolean or v_c->>'reason' <> 'per_sim_limit' then
        raise exception 'third AI call should hit the per-set limit: %', v_c;
      end if;
      -- Global: a limit equal to today's count (2 used above) refuses, and the per-set
      -- counter is given back.
      select u.calls into v_glob from public.ai_usage u where u.day = v_today and u.scope = 'global';
      v_c := public.claim_ai_call(v_sim, 100, v_glob);
      if (v_c->>'allowed')::boolean or v_c->>'reason' <> 'global_limit' then
        raise exception 'AI call should hit the global limit: %', v_c;
      end if;
      if (select u.calls from public.ai_usage u where u.day = v_today and u.scope = v_sim::text) <> 2 then
        raise exception 'a refused global claim must give back the per-set count';
      end if;
      raise exception 'rollback_ai_limit_test';
    end;
  exception when others then
    if sqlerrm <> 'rollback_ai_limit_test' then raise; end if;
  end;

  -- Automatic cleanup on create (0011): a set unused for 24 hours is removed when a new
  -- set is created; a recently used set stays. touch_simulation marks a set as used.
  declare
    v_old uuid := public.create_simulation();
    v_new uuid;
  begin
    update public.simulations set last_used_at = now() - interval '25 hours' where sim_id = v_old;
    update public.simulations set last_used_at = now() - interval '23 hours' where sim_id = v_sim;
    if not public.touch_simulation(v_sim) then raise exception 'touch_simulation should find the set'; end if;
    if (select last_used_at from public.simulations where sim_id = v_sim) < now() - interval '1 minute' then
      raise exception 'touch_simulation should update last_used_at';
    end if;
    v_new := public.create_simulation();
    if exists (select 1 from public.simulations where sim_id = v_old) then
      raise exception 'a set unused for 25 hours should be removed on create';
    end if;
    if exists (select 1 from public.hospitals where sim_id = v_old) then
      raise exception 'removing a set must remove its hospitals too';
    end if;
    if not exists (select 1 from public.simulations where sim_id = v_sim) then
      raise exception 'a recently used set must stay';
    end if;
    if public.touch_simulation(v_old) then raise exception 'touch_simulation should report a removed set'; end if;
    delete from public.simulations where sim_id = v_new;
  end;

  -- /api/sim limits (0012). Rolled back at the end so the real counters stay as they are.
  begin
    declare
      v_c    jsonb;
      v_n24  int;
      v_glob int;
    begin
      -- New practice sets in 24 hours: a limit equal to today's count refuses, one more allows.
      select count(*) into v_n24 from public.simulations where created_at > now() - interval '24 hours';
      v_c := public.claim_new_simulation(v_n24);
      if (v_c->>'allowed')::boolean or v_c->>'reason' <> 'new_set_limit' then
        raise exception 'new set limit should refuse: %', v_c;
      end if;
      v_c := public.claim_new_simulation(v_n24 + 1);
      if (v_c->>'allowed')::boolean is not true then raise exception 'new set limit should allow: %', v_c; end if;

      -- Per practice set: limit 2 per minute -> allowed, allowed, refused.
      v_c := public.claim_api_call(v_sim, 2, 1000000);
      if (v_c->>'allowed')::boolean is not true then raise exception 'first action should be allowed: %', v_c; end if;
      v_c := public.claim_api_call(v_sim, 2, 1000000);
      if (v_c->>'allowed')::boolean is not true then raise exception 'second action should be allowed: %', v_c; end if;
      v_c := public.claim_api_call(v_sim, 2, 1000000);
      if (v_c->>'allowed')::boolean or v_c->>'reason' <> 'per_sim_limit' then
        raise exception 'third action should hit the per-set limit: %', v_c;
      end if;

      -- Global: a limit equal to this hour's count refuses.
      select u.calls into v_glob from public.api_usage u
       where u.bucket = date_trunc('hour', now()) and u.scope = 'global';
      v_c := public.claim_api_call(null, 60, v_glob);
      if (v_c->>'allowed')::boolean or v_c->>'reason' <> 'global_limit' then
        raise exception 'action should hit the global limit: %', v_c;
      end if;

      -- An unknown set gets no counter row.
      v_c := public.claim_api_call('00000000-0000-4000-8000-000000000000', 60, 1000000);
      if v_c->>'reason' <> 'unknown_simulation' then raise exception 'unknown set: %', v_c; end if;
      if exists (select 1 from public.api_usage where scope = '00000000-0000-4000-8000-000000000000') then
        raise exception 'an unknown set must not get a counter row';
      end if;
      raise exception 'rollback_api_limit_test';
    end;
  exception when others then
    if sqlerrm <> 'rollback_api_limit_test' then raise; end if;
  end;

  -- Cleanup of old simulations.
  update public.simulations set last_used_at = now() - interval '2 days' where sim_id = v_sim;
  if public.cleanup_old_simulations(interval '24 hours') < 1 then raise exception 'cleanup removed nothing'; end if;
  if exists (select 1 from public.hospitals h where h.sim_id = v_sim) then raise exception 'cleanup left rows'; end if;

  raise notice 'functional tests passed';
end
$$;
