# er-match

Fictional ER acceptance-matching demo for the AWS "Amplify Your Ideas" hackathon.

> **This is a demo with fictional data. It cannot be used for real emergencies.**
> All hospitals, doctors and places are invented. The specialty combinations in the sample
> scenarios only show how the system works. They are not medical advice.

## Status

This branch holds the **database layer only**: schema, seed data, matching functions and tests.
The single-screen simulator (map, requests, clock, incident and reset buttons, browser-only demo)
is not here. It must be built with the `aws-amplify` skill of the Agent Toolkit for AWS, as the
contest rules require. See `.kiro/specs/er-match/` for requirements, design and tasks.

**The SQL and tests have not been run yet.** The environment that wrote them had no PostgreSQL.
Run the steps below before relying on any of it, and fix whatever fails.

## What is in here

| Path | Content |
|---|---|
| `.kiro/specs/er-match/` | `requirements.md`, `design.md`, `tasks.md` |
| `migrations/20261229000001_schema.sql` | Tables (every table has `sim_id`), PostGIS, unique slot assignment |
| `migrations/20261229000002_functions.sql` | `hospital_coverage`, `send_request`, `accept_request`, `doctor_leaves`, `set_sim_time`, `run_incident`, `double_assignment_count` |
| `migrations/20261229000003_seed.sql` | 15 fictional hospitals and shifts, `create_simulation`, `reset_simulation`, `cleanup_old_simulations` |
| `db/tests/functional.sql` | Assertions for colors, all-or-nothing booking, leave, clock, incident, cleanup |
| `db/tests/concurrency.mjs` | Parallel accept test (default 50 rounds x 20 calls), writes `db/tests/results/concurrency.json` |

## Run locally

Needs PostgreSQL 15+ with PostGIS, `psql`, and Node.js 24+.

```bash
createdb er_match_test
export DATABASE_URL=postgres://localhost/er_match_test
npm install
npm run db:migrate
npm run test:sql          # prints "functional tests passed"
npm run test:concurrency  # prints counts, exits 1 on any double assignment
```

Run the tests on a throwaway database: `functional.sql` calls `cleanup_old_simulations`,
which deletes every simulation unused for 24 hours.

## How matching works

- A slot is available at time `t` when `status = 'open'` and `starts_at <= t < ends_at`. `t` is
  the simulation clock (`simulations.sim_time`).
- `hospital_coverage` returns every hospital within the radius (PostGIS `ST_DWithin`) with the
  required specialties present and missing. All present is `green`, otherwise `yellow`. No hospital is dropped.
- `send_request` creates a request and one target per hospital that meets the condition.
  - `all_required`: every required specialty is on duty.
  - `at_least_2`: at least 2 are on duty.
- `accept_request` locks the request row, then locks one open slot per specialty with
  `SELECT ... FOR UPDATE`, in a fixed order. It books everything or nothing:
  - Enough slots: slots become `reserved`, rows go into `assignments`, other targets are withdrawn.
  - Not enough: nothing is booked, that hospital's target becomes `unavailable`.
  - Already confirmed: nothing changes, returns `already_decided`.
  - For `at_least_2` the hospital books the specialties available at that moment, and needs at least 2.
- `assignments.shift_id` is `UNIQUE`, so the database refuses a double assignment even if the logic had a bug.
- `run_incident` sends 10 requests, then lets hospitals answer nearest first, in one call.
  With the default seed and clock it returns 6 confirmed, 4 unmatched, 0 double assignments.

## Choices to confirm

- Row-level security is not set up. How to grant access to signed-out visitors in Amplify Gen 3 is
  marked unconfirmed in the design. The functions run with the caller's rights.
- Migrations are plain SQL files. Move them into the folder format Amplify expects when the backend is created.
- `cleanup_old_simulations` has to be scheduled. Pick a scheduler once the backend exists.
- The seed uses map coordinates near (-122.33, 47.60) for the invented city "Northbridge".
  Change `c_lon` and `c_lat` in `seed_simulation` and the defaults in `run_incident` together.

## License

MIT, see `LICENSE`.

To run SQL on a deployed backend without psql or Docker: `node scripts/cloud-sql.mjs --env preview --file db/tests/functional.sql` (uses `aws amplifygen3 db token`; the token is never printed).

Concurrency test on a deployed backend: `CLOUD_ENV=preview node db/tests/concurrency.mjs 50 20` (result in `db/tests/results/concurrency.json`).

## Hospital positions: how they were checked

The 15 fictional hospitals sit on a real base map (Seattle area). `node scripts/check-positions.mjs 500`
reads the positions from the database (`public.hospitals`) and asks Amazon Location Places, signed with
AWS credentials, two things per point. The result is in `db/tests/results/positions.json`.

- On land: `ReverseGeocode` returns the nearest address and its distance. All 15 points have an
  address, street or place within 2 to 65 m. The ambulance origin (-122.33, 47.60) has one 7 m away.
- Not on a real hospital: `SearchNearby` with the `hospital` category returns 0 hospitals within
  500 m of every point and of the ambulance origin. As a control, the same call at a point near a
  real hospital (Harborview Medical Center) returns it at 80 m.

Limits: this checks against Places data only, which can miss a facility. Clinics, doctors' offices
and one urgent-care center are within 500 m of some points (listed under `healthcare_within_radius`).

Offline demo parity: `CLOUD_ENV=preview node db/tests/demo-parity.mjs` runs the same steps on the database and on `lib/demo-engine.mjs` (result in `db/tests/results/demo-parity.json`). Open `?demo=1` to see the offline demo while the server is up.
