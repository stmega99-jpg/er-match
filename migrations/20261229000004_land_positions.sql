-- Hospital positions on land, spread out instead of a 5x3 grid.
-- The old grid put some hospitals in Elliott Bay and Lake Washington on the base map.
-- The city "Northbridge" and its hospitals stay fictional; the base map is only a backdrop.
-- Points were picked in residential and commercial areas, away from real hospital sites.
-- Shift rules (by hospital index i) are unchanged, so every expected count in
-- db/tests stays the same.

create or replace function public.seed_simulation(p_sim uuid)
returns void
language plpgsql
as $$
declare
  v_names constant text[] := array[
    'Northbridge General Hospital', 'Lantern Bay Medical Center', 'Kestrel Ridge Hospital',
    'Mossgate Memorial Hospital',   'Alder Point Clinic Hospital', 'Saltmarsh Regional Hospital',
    'Copperfield Medical Center',   'Willowmere Hospital',        'Foxglove Heights Hospital',
    'Driftwood Community Hospital', 'Brindle Hill Medical Center','Ironwood Bay Hospital',
    'Quillstone Hospital',          'Marrow Creek Medical Center','Tidewater Park Hospital'];
  v_lon constant double precision[] := array[
    -122.3440, -122.3570, -122.3150, -122.3000, -122.3100,
    -122.3330, -122.3215, -122.3860, -122.3610, -122.3480,
    -122.3350, -122.2880, -122.2980, -122.3050, -122.3990];
  v_lat constant double precision[] := array[
      47.6150,   47.6370,   47.6250,   47.6000,   47.5680,
      47.5790,   47.5475,   47.5610,   47.5450,   47.6520,
      47.6600,   47.5600,   47.5780,   47.6750,   47.6400];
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
    values (p_sim, v_names[i], st_setsrid(st_makepoint(v_lon[i], v_lat[i]), 4326)::geography)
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

-- Move the hospitals of practice sets that already exist. Only the position changes;
-- no rows are added or removed.
update public.hospitals h
   set location = st_setsrid(st_makepoint(p.lon, p.lat), 4326)::geography
  from (values
    ('Northbridge General Hospital', -122.3440, 47.6150),
    ('Lantern Bay Medical Center',   -122.3570, 47.6370),
    ('Kestrel Ridge Hospital',       -122.3150, 47.6250),
    ('Mossgate Memorial Hospital',   -122.3000, 47.6000),
    ('Alder Point Clinic Hospital',  -122.3100, 47.5680),
    ('Saltmarsh Regional Hospital',  -122.3330, 47.5790),
    ('Copperfield Medical Center',   -122.3215, 47.5475),
    ('Willowmere Hospital',          -122.3860, 47.5610),
    ('Foxglove Heights Hospital',    -122.3610, 47.5450),
    ('Driftwood Community Hospital', -122.3480, 47.6520),
    ('Brindle Hill Medical Center',  -122.3350, 47.6600),
    ('Ironwood Bay Hospital',        -122.2880, 47.5600),
    ('Quillstone Hospital',          -122.2980, 47.5780),
    ('Marrow Creek Medical Center',  -122.3050, 47.6750),
    ('Tidewater Park Hospital',      -122.3990, 47.6400)
  ) as p(name, lon, lat)
 where h.name = p.name;
