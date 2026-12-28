-- 0001_schema.sql
-- Tables for the ER acceptance-matching demo. All data is fictional.
-- Every table carries sim_id so each viewer gets an isolated practice data set.

create extension if not exists "postgis" with schema extensions cascade;

create table if not exists public.simulations (
  sim_id       uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  -- The simulated clock. Shifts are evaluated against this, not now().
  sim_time     timestamptz not null default timestamptz '2027-01-11 14:00:00+00'
);
create index if not exists simulations_last_used_idx on public.simulations (last_used_at);

create table if not exists public.specialties (
  code         text primary key,
  display_name text not null
);

insert into public.specialties (code, display_name) values
  ('neurosurgery',    'Neurosurgery'),
  ('oral_surgery',    'Oral surgery'),
  ('plastic_surgery', 'Plastic surgery'),
  ('obstetrics',      'Obstetrics'),
  ('emergency',       'Emergency/critical care'),
  ('pediatrics',      'Pediatrics'),
  ('ent',             'ENT')
on conflict (code) do nothing;

create table if not exists public.hospitals (
  hospital_id uuid primary key default gen_random_uuid(),
  sim_id      uuid not null references public.simulations (sim_id) on delete cascade,
  name        text not null,
  location    geography(Point, 4326) not null
);
create index if not exists hospitals_sim_idx on public.hospitals (sim_id);
create index if not exists hospitals_location_gix on public.hospitals using gist (location);

create table if not exists public.doctor_shifts (
  shift_id       uuid primary key default gen_random_uuid(),
  sim_id         uuid not null references public.simulations (sim_id) on delete cascade,
  hospital_id    uuid not null references public.hospitals (hospital_id) on delete cascade,
  specialty_code text not null references public.specialties (code),
  starts_at      timestamptz not null,
  ends_at        timestamptz not null,
  status         text not null default 'open'
                 check (status in ('open', 'reserved', 'absent')),
  check (ends_at > starts_at)
);
create index if not exists doctor_shifts_lookup_idx
  on public.doctor_shifts (sim_id, hospital_id, specialty_code, status);

create table if not exists public.requests (
  request_id          uuid primary key default gen_random_uuid(),
  sim_id              uuid not null references public.simulations (sim_id) on delete cascade,
  required_specialties text[] not null,
  condition           text not null check (condition in ('all_required', 'at_least_2')),
  status              text not null default 'sending'
                      check (status in ('sending', 'confirmed', 'withdrawn')),
  confirmed_hospital_id uuid references public.hospitals (hospital_id) on delete set null,
  created_at          timestamptz not null default now()
);
create index if not exists requests_sim_idx on public.requests (sim_id);

create table if not exists public.request_targets (
  request_id  uuid not null references public.requests (request_id) on delete cascade,
  sim_id      uuid not null references public.simulations (sim_id) on delete cascade,
  hospital_id uuid not null references public.hospitals (hospital_id) on delete cascade,
  status      text not null default 'pending'
              check (status in ('pending', 'accepted', 'withdrawn', 'unavailable')),
  primary key (request_id, hospital_id)
);

create table if not exists public.assignments (
  assignment_id uuid primary key default gen_random_uuid(),
  sim_id        uuid not null references public.simulations (sim_id) on delete cascade,
  request_id    uuid not null references public.requests (request_id) on delete cascade,
  hospital_id   uuid not null references public.hospitals (hospital_id) on delete cascade,
  -- A doctor slot can be assigned at most once, whatever the application does.
  shift_id      uuid not null unique references public.doctor_shifts (shift_id) on delete cascade
);
create index if not exists assignments_request_idx on public.assignments (request_id);

-- Row level security on every table. No grants go to anon or authenticated on purpose:
-- the browser never reads these tables directly. Server code (route handlers) calls the
-- functions in 0002/0003 with the server admin client, which bypasses RLS.
alter table public.simulations     enable row level security;
alter table public.specialties     enable row level security;
alter table public.hospitals       enable row level security;
alter table public.doctor_shifts   enable row level security;
alter table public.requests        enable row level security;
alter table public.request_targets enable row level security;
alter table public.assignments     enable row level security;
