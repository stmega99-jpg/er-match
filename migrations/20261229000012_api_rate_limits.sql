-- 0012: request limits for /api/sim (tasks.md 7a), counted in the database.
--
-- The free plan's managed firewall has no rate-based rules, and client IP addresses
-- are not used (it is unclear which header carries a trustworthy one, and storing them
-- is avoidable), so the limits are per practice set and for the whole app:
--   - new practice sets: at most 400 created in the last 24 hours. The cap of 500 in
--     create_simulation (0011) is then never reached by new sets, so a set in use is
--     not pushed out.
--   - actions on one practice set: at most 60 per minute
--   - actions for the whole app: at most 2000 per hour
-- Over a limit, /api/sim answers 429 and the page switches to the offline demo, except
-- for the per-set limit, where it asks the viewer to wait a minute.
-- Only counts are stored.

create index if not exists simulations_created_idx on public.simulations (created_at);

create table public.api_usage (
  bucket timestamptz not null,   -- start of the minute (per set) or hour (global)
  scope  text not null,          -- 'global', or a sim_id as text
  calls  int  not null check (calls >= 0),
  primary key (bucket, scope)
);

alter table public.api_usage enable row level security;

-- p_sim null: count only toward the global limit (opening the page for the first time).
create or replace function public.claim_api_call(
  p_sim         uuid,
  p_per_minute  int default 60,
  p_global_hour int default 2000
)
returns jsonb
language plpgsql
as $$
declare
  v_minute timestamptz := date_trunc('minute', now());
  v_hour   timestamptz := date_trunc('hour', now());
  v_all_n  int;
  v_sim_n  int;
begin
  -- An unknown set gets no counter row: it answers like an expired set.
  if p_sim is not null and not exists (select 1 from public.simulations s where s.sim_id = p_sim) then
    return jsonb_build_object('allowed', false, 'reason', 'unknown_simulation');
  end if;

  delete from public.api_usage u where u.bucket < v_hour - interval '2 hours';

  insert into public.api_usage as u (bucket, scope, calls) values (v_hour, 'global', 1)
  on conflict (bucket, scope) do update set calls = u.calls + 1 where u.calls < p_global_hour
  returning u.calls into v_all_n;
  if v_all_n is null then
    return jsonb_build_object('allowed', false, 'reason', 'global_limit', 'limit', p_global_hour);
  end if;

  if p_sim is not null then
    insert into public.api_usage as u (bucket, scope, calls) values (v_minute, p_sim::text, 1)
    on conflict (bucket, scope) do update set calls = u.calls + 1 where u.calls < p_per_minute
    returning u.calls into v_sim_n;
    if v_sim_n is null then
      update public.api_usage u set calls = u.calls - 1 where u.bucket = v_hour and u.scope = 'global';
      return jsonb_build_object('allowed', false, 'reason', 'per_sim_limit', 'limit', p_per_minute);
    end if;
  end if;

  return jsonb_build_object('allowed', true);
end
$$;

-- Checked before create_simulation(). Two calls at the same moment can both pass at
-- 399; the cap of 500 leaves room for that.
create or replace function public.claim_new_simulation(p_max_24h int default 400)
returns jsonb
language plpgsql
as $$
declare
  v_n int;
begin
  select count(*) into v_n from public.simulations s where s.created_at > now() - interval '24 hours';
  if v_n >= p_max_24h then
    return jsonb_build_object('allowed', false, 'reason', 'new_set_limit', 'limit', p_max_24h);
  end if;
  return jsonb_build_object('allowed', true, 'created_24h', v_n);
end
$$;
