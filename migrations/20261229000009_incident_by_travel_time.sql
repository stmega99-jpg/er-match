-- 0009: the "Accident" button tries hospitals fastest arrival first.
--
-- run_incident() (0002) asked the waiting hospitals in order of straight-line distance.
-- The hospital list now shows green hospitals by precomputed travel time (0008), so the
-- incident uses the same order: travel_times.duration_s, then straight-line distance
-- for a hospital without a travel time, then hospital_id. Everything else is unchanged.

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
      left join public.travel_times tt on tt.hospital_name = h.name
      where t.request_id = v_req and t.status = 'pending'
      order by tt.duration_s nulls last, st_distance(h.location, v_center), h.hospital_id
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
