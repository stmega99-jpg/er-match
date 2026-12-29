-- 0010: limits on AI (Amazon Bedrock) calls from /api/suggest.
--
-- /api/suggest can be called without signing in, and every Bedrock call is billed to
-- the account. claim_ai_call() must succeed before the server calls the model:
--   - at most p_per_sim calls per practice set per UTC day (default 10)
--   - at most p_global calls for the whole app per UTC day (default 200)
-- Only counts are stored. The symptom text is never written to the database.
--
-- Each limit is one counter row, raised with a conditional upsert, so concurrent
-- calls cannot go over it: the row lock serializes them, and the WHERE clause stops
-- the increment at the limit. If the global limit is full, the per-set increment
-- made just before is undone in the same transaction.

create table public.ai_usage (
  day   date not null,
  scope text not null,          -- 'global', or a sim_id as text
  calls int  not null check (calls >= 0),
  primary key (day, scope)
);

alter table public.ai_usage enable row level security;

create or replace function public.claim_ai_call(
  p_sim      uuid,
  p_per_sim  int default 10,
  p_global   int default 200
)
returns jsonb
language plpgsql
as $$
declare
  v_day   date := (now() at time zone 'UTC')::date;
  v_sim_n int;
  v_all_n int;
begin
  if not exists (select 1 from public.simulations s where s.sim_id = p_sim) then
    return jsonb_build_object('allowed', false, 'reason', 'unknown_simulation');
  end if;

  -- Keep a week of counters; older rows are no longer needed.
  delete from public.ai_usage u where u.day < v_day - 7;

  insert into public.ai_usage as u (day, scope, calls) values (v_day, p_sim::text, 1)
  on conflict (day, scope) do update set calls = u.calls + 1 where u.calls < p_per_sim
  returning u.calls into v_sim_n;
  if v_sim_n is null then
    return jsonb_build_object('allowed', false, 'reason', 'per_sim_limit', 'limit', p_per_sim);
  end if;

  insert into public.ai_usage as u (day, scope, calls) values (v_day, 'global', 1)
  on conflict (day, scope) do update set calls = u.calls + 1 where u.calls < p_global
  returning u.calls into v_all_n;
  if v_all_n is null then
    update public.ai_usage u set calls = u.calls - 1 where u.day = v_day and u.scope = p_sim::text;
    return jsonb_build_object('allowed', false, 'reason', 'global_limit', 'limit', p_global);
  end if;

  return jsonb_build_object('allowed', true,
                            'sim_calls_today', v_sim_n, 'sim_limit', p_per_sim,
                            'global_calls_today', v_all_n, 'global_limit', p_global);
end
$$;
