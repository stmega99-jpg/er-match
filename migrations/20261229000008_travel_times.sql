-- 0008: travel times from the ambulance to each fictional hospital, precomputed once.
--
-- The ambulance position (lib/specialties.ts CITY: -122.33, 47.60) and the 15 hospital
-- positions (0004) are fixed, so the travel time is the same for every viewer. It was
-- computed once with Amazon Location CalculateRouteMatrix on the real road network
-- (Car, traffic data ignored, because the simulation clock is fictional), by
-- scripts/calc-travel-times.mjs on 2026-12-29T03:02:08Z. The raw answer is in
-- db/tests/results/travel_times.json. The app makes no routing call at run time.
-- If a position changes, run the script again and write a new migration with the rows.
--
-- Keyed by hospital name: every practice set has the same 15 names and positions.
-- No grants to anon or authenticated: server code reads it as service_role.

create table public.travel_times (
  hospital_name text primary key,
  duration_s    int not null check (duration_s > 0),
  distance_m    int not null check (distance_m > 0),
  computed_at   timestamptz not null,
  source        text not null
);

alter table public.travel_times enable row level security;

insert into public.travel_times (hospital_name, duration_s, distance_m, computed_at, source) values
  ('Alder Point Clinic Hospital',  520,  6248, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Brindle Hill Medical Center',  623,  8457, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Copperfield Medical Center',   423,  7262, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Driftwood Community Hospital', 679,  6642, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Foxglove Heights Hospital',    693, 10637, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Ironwood Bay Hospital',        626,  7943, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Kestrel Ridge Hospital',       569,  3948, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Lantern Bay Medical Center',   717,  6661, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Marrow Creek Medical Center',  694, 10148, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Mossgate Memorial Hospital',   420,  2636, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Northbridge General Hospital', 333,  2240, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Quillstone Hospital',          410,  4692, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Saltmarsh Regional Hospital',  441,  3103, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Tidewater Park Hospital',      866,  8106, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData'),
  ('Willowmere Hospital',          618, 10009, '2026-12-29T03:02:08Z', 'Amazon Location CalculateRouteMatrix, Car, IgnoreTrafficData');
