-- 0003_seed.sql
-- Fictional practice data and per-viewer simulation management.
-- Every hospital, place and schedule below is invented. Any resemblance to a real
-- facility is a coincidence. Do not use this for real emergencies.
--
-- The fictional city "Northbridge" is laid out on a 5x3 grid around (-122.33, 47.60).
-- Times are UTC. Default sim clock: 2027-01-11 14:00 (day shifts only).
--
-- Day shift   08:00-20:00: hospital i has specialty k unless (i + k) % 5 = 0.
-- Night shift 20:00-08:00: hospital i has specialty k only if (i + 2k) % 3 = 0.
-- So at 23:00 most hospitals turn yellow. One doctor per specialty per shift.

create or replace function public.seed_simulation(p_sim uuid)
returns void
language plpgsql
as $$
declare
  c_lon   constant double precision := -122.33;
  c_lat   constant double precision := 47.60;
  v_names constant text[] := array[
    'Northbridge General Hospital', 'Lantern Bay Medical Center', 'Kestrel Ridge Hospital',
    'Mossgate Memorial Hospital',   'Alder Point Clinic Hospital', 'Saltmarsh Regional Hospital',
    'Copperfield Medical Center',   'Willowmere Hospital',        'Foxglove Heights Hospital',
    'Driftwood Community Hospital', 'Brindle Hill Medical Center','Ironwood Bay Hospital',
    'Quillstone Hospital',          'Marrow Creek Medical Center','Tidewater Park Hospital'];
  v_codes constant text[] := array[
    'neurosurgery', 'oral_surgery', 'plastic_surgery', 'obstetrics',
    'emergency', 'pediatrics', 'ent'];
  v_base  constant timestamp := timestamp '2027-01-11 00:00:00';
  v_hosp  uuid;
  i int;
  k int;
begin
  for i in 1 .. 15 loop
    insert into public.hospitals (sim_id, name, location)
    values (
      p_sim, v_names[i],
      st_setsrid(st_makepoint(
        c_lon + (((i - 1) % 5) - 2) * 0.03,
        c_lat + (((i - 1) / 5) - 1) * 0.02), 4326)::geography)
    returning hospital_id into v_hosp;

    for k in 1 .. 7 loop
      if (i + k) % 5 <> 0 then
        insert into public.doctor_shifts (sim_id, hospital_id, specialty_code, starts_at, ends_at)
        values (p_sim, v_hosp, v_codes[k],
                (v_base + interval '8 hours')  at time zone 'UTC',
                (v_base + interval '20 hours') at time zone 'UTC');
      end if;
      if (i + 2 * k) % 3 = 0 then
        insert into public.doctor_shifts (sim_id, hospital_id, specialty_code, starts_at, ends_at)
        values
          (p_sim, v_hosp, v_codes[k],
           (v_base - interval '4 hours')  at time zone 'UTC',
           (v_base + interval '8 hours')  at time zone 'UTC'),
          (p_sim, v_hosp, v_codes[k],
           (v_base + interval '20 hours') at time zone 'UTC',
           (v_base + interval '32 hours') at time zone 'UTC');
      end if;
    end loop;
  end loop;
end
$$;

-- Evict the least recently used simulations when over the cap (keeps the DB small).
create or replace function public.create_simulation(p_max_simulations int default 500)
returns uuid
language plpgsql
as $$
declare
  v_sim uuid;
  v_n   int;
begin
  select count(*) into v_n from public.simulations;
  if v_n >= p_max_simulations then
    delete from public.simulations s
    where s.sim_id in (
      select o.sim_id from public.simulations o
      order by o.last_used_at limit greatest(v_n - p_max_simulations + 50, 1));
  end if;

  insert into public.simulations default values returning sim_id into v_sim;
  perform public.seed_simulation(v_sim);
  return v_sim;
end
$$;

-- Back to the initial state: requests and slots are rebuilt, clock goes back to default.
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
     set sim_time = timestamptz '2027-01-11 14:00:00+00', last_used_at = now()
   where sim_id = p_sim;
  perform public.seed_simulation(p_sim);
end
$$;

-- Schedule this (cron / EventBridge / GitHub Actions). Returns the number removed.
create or replace function public.cleanup_old_simulations(p_max_age interval default interval '24 hours')
returns int
language plpgsql
as $$
declare
  v_n int;
begin
  delete from public.simulations s where s.last_used_at < now() - p_max_age;
  get diagnostics v_n = row_count;
  return v_n;
end
$$;
