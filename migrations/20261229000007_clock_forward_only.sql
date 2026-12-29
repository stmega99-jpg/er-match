-- 0007: the simulation clock only moves forward.
--
-- Moving the clock back used to be allowed, but targets already marked 'unavailable'
-- by the re-check (0005) did not reopen, so going back to daytime showed a state that
-- matched neither time. Now set_sim_time() refuses an earlier time. To return to
-- daytime, reset_simulation() ("Reset") starts the practice set over, requests included.
-- Setting the same time again is allowed and changes nothing but last_used_at.

create or replace function public.set_sim_time(p_sim uuid, p_time timestamptz)
returns void
language plpgsql
as $$
declare
  v_now timestamptz;
begin
  -- Same lock as doctor_leaves() and send_request(): FOR NO KEY UPDATE (see 0006).
  select s.sim_time into v_now
  from public.simulations s
  where s.sim_id = p_sim
  for no key update;
  if not found then
    raise exception 'unknown simulation %', p_sim;
  end if;
  if p_time < v_now then
    raise exception 'clock can only move forward (now %, requested %). Reset to start over.', v_now, p_time;
  end if;

  update public.simulations
     set sim_time = p_time, last_used_at = now()
   where sim_id = p_sim;
  perform public.recheck_pending_targets(p_sim);
end
$$;
