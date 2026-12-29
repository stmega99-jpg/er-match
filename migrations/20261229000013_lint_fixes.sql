-- 0013: fixes for `aws amplifygen3 db lint` warnings (tasks.md 3a, run 2026-12-29).
--
-- 1. function_search_path_mutable (18 functions): every function in public now runs with a
--    fixed search_path, so a caller cannot redirect the names it resolves. The path is
--    "public, extensions, pg_temp" rather than '' because the functions call PostGIS
--    (in the extensions schema) unqualified. pg_temp goes last so a temporary object can
--    never shadow a real one.
--    NOTE: `create or replace function` drops this setting. A later migration that
--    replaces one of these functions must repeat `set search_path = public, extensions, pg_temp`.
-- 2. unindexed_foreign_keys (6): an index for each foreign key the lint named, so the
--    cascades of the 24-hour cleanup and the joins stay fast.
-- Not changed: no_api_grant (10 tables). On purpose: the browser never reads the tables;
-- the route handlers call the functions as service_role.

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prokind = 'f'
      -- skip anything an extension owns
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter function %s set search_path = public, extensions, pg_temp', r.sig);
  end loop;
end
$$;

create index if not exists assignments_hospital_idx       on public.assignments (hospital_id);
create index if not exists assignments_sim_idx            on public.assignments (sim_id);
create index if not exists doctor_shifts_hospital_idx     on public.doctor_shifts (hospital_id);
create index if not exists doctor_shifts_specialty_idx    on public.doctor_shifts (specialty_code);
create index if not exists request_targets_hospital_idx   on public.request_targets (hospital_id);
create index if not exists requests_confirmed_hosp_idx    on public.requests (confirmed_hospital_id);
