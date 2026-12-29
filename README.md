# ER Match

A one-screen simulator for matching an ambulance with an emergency room that has every needed
doctor on duty right now. Built for the AWS Builder Center hackathon "Amplify Your Ideas" on
AWS Amplify Gen 3.

> **This is a demo with fictional data. It cannot be used for real emergencies.**
> All hospitals, doctors, places and cases are invented. The specialty combinations in the
> sample cases only show how the system works. They are not medical advice.

## Try it

**<https://er-match.amplify.app>** (no sign-in)

Demo video (2:26): <https://youtu.be/aY6NM4jgj4c>

In 30 seconds:

1. Look at the map and the list: green hospitals have every needed specialty on duty; yellow
   ones show what is missing ("Plastic surgery not on duty"). No hospital is removed.
2. Press **Accident: 10 ambulances at once**. Each ambulance gets the fastest green hospital
   that still has the doctors. Six are matched, four find no hospital, and
   **Double assignments: 0**.
3. Press **Reset** (six hospitals are green again), then **Go to 23:00**. The night roster
   applies and every hospital turns yellow. The clock only moves forward; Reset starts over from 14:00.

Open **[`?demo=1`](https://er-match.amplify.app/?demo=1)** to see the offline demo,
which the page also switches to by itself when the server is not available.

![The simulator: map with green and yellow hospitals and the ambulance](docs/screenshot-map.png)

## How it works

| 1. Tell | 2. Match | 3. Lock |
|---|---|---|
| ![Tell](docs/how-it-works-1-tell.png) | ![Match](docs/how-it-works-2-match.png) | ![Lock](docs/how-it-works-3-lock.png) |

1. **Tell.** The paramedic types the symptoms. Amazon Bedrock suggests specialties from a
   fixed list of seven. The paramedic edits them; nothing is sent until they press Send.
2. **Match.** PostGIS finds the hospitals within 20 km and, for each one, which needed
   specialties are on duty at the simulation time. One request goes to every hospital that
   meets the chosen condition (every specialty, or at least 2).
3. **Lock.** The first hospital to press Accept books every needed doctor in one database
   transaction, or nothing at all. The other hospitals are withdrawn automatically.

## Features

| Requirement | What the simulator does |
|---|---|
| R1 Doctors on duty now | Each hospital has doctor slots per specialty with start and end times (day 08:00-20:00, night 20:00-08:00). "Doctor leaves" removes a slot at once. Moving the clock or a doctor leaving re-checks every waiting hospital; one that no longer qualifies becomes "unavailable" with the missing specialties as the reason. |
| R2 AI suggests specialties only | Bedrock (Amazon Nova Lite) proposes specialty codes; the server keeps only codes from the fixed list. The AI never removes a hospital or picks one. Text input only. |
| R3 Colors on the map | Green: every needed specialty on duty. Yellow: shows what is missing. Hospitals never leave the map. All 15 show an arrival time; green ones are listed fastest first. |
| R4 Condition, then one request to all | "Only hospitals with every specialty" or "Hospitals with 2 or more". |
| R5 All or nothing, no double booking | `accept_request` locks the request, then one open slot per specialty in a fixed order. `assignments.shift_id` is `UNIQUE`, so the database refuses a double assignment even if the logic were wrong. |
| R6 One screen | Map, request, hospital answers, Accident, Reset, clock, three sample cases ("Facial injury", "Pregnant patient", "Child swallowed a battery") and the "How it works" figures. The sample cases fill in fixed text and specialties and do not call the AI. |
| R7 A practice set per viewer | Each browser gets its own copy of the 15 hospitals and their rosters. Reset restores it. Sets unused for 24 hours are removed. |
| R8 Stays up, does not overspend | Request limits, a scheduled keepalive, an offline demo, and a monthly AWS Budgets alert. See [Safety and limits](#safety-and-limits) and [Keeping it running](#keeping-it-running). |

The clock only moves forward. To go back to daytime, press Reset, which starts every request over.

## Architecture

```
Browser (Next.js page)
  ├─ map tiles ───────────────► Amazon Location Service (API key: geo-maps only, referrer-limited)
  ├─ /api/sim     ──┐
  ├─ /api/suggest ──┼─► Next.js route handlers on Amplify Gen 3 compute (server-side only)
  └─ /api/keepalive ┘      ├─ Amplify Gen 3 backend data API (service_role, SigV4) ─► PostgreSQL 17 + PostGIS
                           └─ Amazon Bedrock (first-party integration, pinned to Nova Lite)
```

| Part | Role |
|---|---|
| AWS Amplify Gen 3 (Basic plan) | Hosting, server-side route handlers, backend with PostgreSQL 17, data API, migrations |
| PostGIS | Hospitals within the radius and straight-line distance (`ST_DWithin`, `ST_Distance`) |
| Database functions | All matching rules: `hospital_coverage`, `send_request`, `accept_request`, `recheck_pending_targets`, `doctor_leaves`, `set_sim_time`, `run_incident`, `reset_simulation`, `create_simulation` (see `migrations/`) |
| Amazon Location Service | Map display in the browser. Arrival times were computed **once in advance** on real roads with `CalculateRouteMatrix` (car, no traffic) and stored in `travel_times`; the app makes no routing call at run time. The ambulance and hospitals do not move, so the times are the same for every viewer. |
| Amazon Bedrock | Specialty suggestions, through Amplify's `bedrock` integration pinned to `us.amazon.nova-lite-v1:0`. The environment stays in `scoped` role-permissions mode, so the server code can call only that model. |

The city of "Northbridge" and its hospitals are fictional and sit on a real base map
(Seattle area). How the positions were checked is in [Tests and evidence](#tests-and-evidence).

## Safety and limits

- **Data access.** Every table has row-level security on and no grants to `anon` or
  `authenticated`. The browser never reads tables directly; the route handlers call the
  database functions as `service_role` on the server.
- **Security lint.** `aws amplifygen3 db lint` reports no errors. Every function runs with a fixed `search_path` (migration 0013). The only warnings left are `no_api_grant` on the tables, which is intended.
- **No personal data.** Everything is fictional. The symptom text is sent to Bedrock and is
  never stored or logged. Request limits store only counts; no IP addresses are used.
- **Map key.** The Location Service API key allows only `geo-maps:*`, only from this site's
  domains, and expires on 2027-03-31. The map is limited to the city area and zoom 10-16, so one
  viewer loads a bounded number of tiles.
- **Request limits** (counted in the database, migrations 0010 and 0012):

  | What | Limit | Over the limit |
  |---|---|---|
  | New practice sets | 400 in 24 hours | 429; the page shows the offline demo |
  | Actions on one practice set | 60 per minute | 429; "Please wait a minute" |
  | Actions for the whole app | 2,000 per hour | 429; the page shows the offline demo |
  | AI suggestions per practice set | 10 per day (UTC) | keyword rules answer instead |
  | AI suggestions for the whole app | 200 per day (UTC) | keyword rules answer instead |

- **Cost alert.** An AWS Budgets budget (USD 5 per month, whole account) emails when the actual
  cost or the forecast passes it. It only notifies; it does not stop charges.
- **Offline demo.** When `/api/sim` gives no answer or a 5xx (or a 429 for the busy limits),
  the page runs a copy of the rules in the browser for four things: colors, Accident, 23:00 and
  Reset. The page says so: the real all-or-nothing booking and the protection against
  simultaneous presses run on the server; this view only reproduces the results.

## Tests and evidence

All tests run against the deployed preview backend (`--env production` targets production). They need AWS credentials for the account
(`aws login`) and Node.js; no `psql` or Docker. `scripts/cloud-sql.mjs` gets a short-lived
database token with `aws amplifygen3 db token` and never prints it.

| Command | What it checks | Last result |
|---|---|---|
| `npm run test:sql` | `db/tests/functional.sql`: colors, all-or-nothing booking, already decided, reset, doctor leaves, "at least 2", the clock (forward only, re-check of waiting hospitals), request numbers, the Accident order and counts, travel times, cleanup of old sets, AI and request limits | passed (2026-12-29) |
| `npm run test:concurrency` | `db/tests/concurrency.mjs`, 50 rounds x 20 simultaneous calls in three scenarios: (A) 20 requests accepted at one hospital at once, (B) 20 hospitals accepting one request at once, (C) accepts racing with "doctor leaves" and a clock move | 2,750 calls: exactly 1 accepted per round in A and B, 0-1 in C, no errors, **0 double assignments** ([`concurrency.json`](db/tests/results/concurrency.json)) |
| `npm run test:demo` | `db/tests/demo-parity.mjs`: runs the same steps on the database and on the offline demo (`lib/demo-engine.mjs`) and compares 15 results | 15 of 15 equal ([`demo-parity.json`](db/tests/results/demo-parity.json)) |
| `npm run test:deadlock` | `db/tests/deadlock-cleanup.mjs`: forces a deadlock between the automatic cleanup and an Accept, through the deployed `/api/sim` | the viewer still gets HTTP 200 (the data API answers 503 with `Retry-After`, and the client retries) |
| `npm run check:positions` | `scripts/check-positions.mjs`: asks Amazon Location Places whether each of the 15 points is on land and away from real hospitals | every point has an address within 2-65 m; no place in the `hospital` category within 500 m ([`positions.json`](db/tests/results/positions.json)) |

What these do not show: the concurrency test calls the database functions directly, not
through the website. The position check relies on Places data, which can miss a facility;
clinics and one urgent-care center are within 500 m of some points.

Scenario C found a real deadlock (2 of 50 rounds) between "doctor leaves" and Accept. It was fixed
in migration 0006 and passed in every run since.

## Run it yourself

Needs an AWS account, the latest AWS CLI v2 (`aws amplifygen3` is part of it) and Node.js 22.12+.

1. Sign in and create the app (it reads `amplify.jsonc`, which has the web app and the backend):

   ```bash
   aws login
   npm ci
   aws amplifygen3 create --name er-match
   aws amplifygen3 deploy            # preview; applies migrations/ and prints the URL
   ```

2. Map key: create an Amazon Location Service API key that allows only `geo-maps:*` on
   `arn:aws:geo-maps:<region>::provider/default`, limited to your site's URL, then:

   ```bash
   aws amplifygen3 var set NEXT_PUBLIC_LOCATION_API_KEY <key> -e preview
   aws amplifygen3 var set NEXT_PUBLIC_LOCATION_REGION <region> -e preview
   ```

3. AI suggestions: connect Bedrock pinned to one model, then deploy again:

   ```bash
   aws amplifygen3 integration connect bedrock --name er_match_ai --env preview \
     --arn arn:aws:bedrock:<region>:<account>:inference-profile/us.amazon.nova-lite-v1:0
   aws amplifygen3 deploy
   ```

4. Run the tests in the table above.

Without the map key the page shows the list without a map. Without Bedrock, "Suggest
specialties" falls back to keyword rules.

Generated files, if you change positions, travel times or figures:

| Command | Writes |
|---|---|
| `node scripts/calc-travel-times.mjs` | `db/tests/results/travel_times.json` and the rows for a new migration |
| `npm run export:demo-data` | `lib/demo-data.mjs` (positions and travel times for the offline demo) |
| `npm run export:figures` | `docs/how-it-works-*.svg` and `.png` from `lib/figures.mjs` |

## Keeping it running

- On the free plan, a backend that no branch has used for 7 days is paused. A GitHub Actions
  workflow (`.github/workflows/keepalive.yml`) calls `POST /api/keepalive` every 3 days; it also
  removes practice sets unused for 24 hours. A run fails, and GitHub sends an email, when the site
  does not answer 200.
- A keepalive call updates the backend's "Last used" time (`aws amplifygen3 app get`). The
  documentation does not say whether the pause uses that time, so the public URL is also checked
  by hand once a week during judging.
- If the backend is paused: `aws amplifygen3 backend resume --app er-match`. Until then, the page
  shows the offline demo.
- Usage against the free plan is on the [Amplify usage page](https://console.aws.amazon.com/amplifygen3/plan/usage).

## Repository layout

| Path | Content |
|---|---|
| `.kiro/specs/er-match/` | `requirements.md`, `design.md`, `tasks.md` |
| `amplify.jsonc` | Amplify Gen 3 app: web build and backend |
| `migrations/` | The schema and every rule, applied in order by `aws amplifygen3 deploy` (0001-0013) |
| `app/` | Next.js page and route handlers (`api/sim`, `api/suggest`, `api/keepalive`) |
| `components/` | Simulator, map, "How it works" |
| `lib/` | Server client, AI suggestions, sample cases, figures, offline demo |
| `db/tests/` | Tests and their results (`results/`) |
| `scripts/` | Database runner, position check, travel times, exports |
| `docs/` | Figures and screenshots |
| `.github/workflows/` | Keepalive schedule |

## Built with the aws-amplify skill

This app was built with the `aws-amplify` skill of the Agent Toolkit for AWS, used through Kiro,
as the contest rules require: the app, the backend and its migrations, the Bedrock integration,
deployments and checks all use `aws amplifygen3`.

Proof that the skill is installed: [`docs/agent-toolkit-proof.txt`](docs/agent-toolkit-proof.txt), the output of
`aws agent-toolkit list-installed-skills` (the Windows user name is replaced with `<user>`).

<!-- Add the AI-use declaration here once the contest rules are checked (tasks.md: submission). -->

## License

MIT, see [`LICENSE`](LICENSE).
