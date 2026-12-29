-- 0011: old practice sets are removed automatically.
--
-- The backend has no scheduler (pg_cron is not on the extension allowlist), so the
-- cleanup runs where new data is made: create_simulation() first deletes every practice
-- set unused for 24 hours (cleanup_old_simulations, 0003), then keeps the cap of 500
-- (least recently used first), then creates the new set. While nobody opens the app,
-- nothing is deleted, but nothing grows either.
--
-- touch_simulation() marks a set as used when a viewer opens the page again, so a set
-- that is only being looked at is not treated as unused.
--
-- Size: one practice set is 15 hospitals and 154 doctor slots plus its requests;
-- 500 sets stay around 100 MB, well under the 1 GB database limit.
-- Note: the 500 cap can push out a set that is in use if more than 500 are created
-- within 24 hours. A request limit on /api/sim (tasks.md 7a) prevents that and must be
-- in place before the production release.

create or replace function public.create_simulation(p_max_simulations int default 500)
returns uuid
language plpgsql
as $$
declare
  v_sim uuid;
  v_n   int;
begin
  perform public.cleanup_old_simulations(interval '24 hours');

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

-- Returns false when the set no longer exists (it expired and was removed).
create or replace function public.touch_simulation(p_sim uuid)
returns boolean
language plpgsql
as $$
begin
  update public.simulations set last_used_at = now() where sim_id = p_sim;
  return found;
end
$$;
