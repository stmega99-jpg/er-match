// Concurrency test for the double-assignment guarantee.
//
//   DATABASE_URL=postgres://... node db/tests/concurrency.mjs [rounds] [parallel]
//   CLOUD_ENV=preview node db/tests/concurrency.mjs [rounds] [parallel]   (deployed backend, no psql needed)
//
// Defaults: 50 rounds x 20 parallel calls (override with the two arguments).
// Scenario A, "one hospital, many requests": `parallel` requests are sent to the
//   same set of hospitals, then every request presses Accept at the same hospital
//   at once. The hospital has one doctor per specialty, so exactly 1 may succeed.
// Scenario B, "one request, many hospitals": one request, `parallel` simultaneous
//   Accept calls from different hospitals (cycled over the targets). Exactly 1 may succeed.
// After every round the script checks that no doctor slot appears twice in
// assignments. Writes db/tests/results/concurrency.json. Exit code 1 on any failure.
import pg from 'pg';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { cloudPgConfig } from '../../scripts/cloud-config.mjs';
import { fileURLToPath } from 'node:url';

const ROUNDS = Number(process.argv[2] ?? 50);
const PARALLEL = Number(process.argv[3] ?? 20);
const LON = -122.33, LAT = 47.6;
const TRIO = ['neurosurgery', 'oral_surgery', 'plastic_surgery'];
const url = process.env.DATABASE_URL;
const cloudEnv = process.env.CLOUD_ENV;
if (!url && !cloudEnv) { console.error('set DATABASE_URL or CLOUD_ENV'); process.exit(2); }

const pool = new pg.Pool({ ...(cloudEnv ? cloudPgConfig(cloudEnv) : { connectionString: url }), max: PARALLEL + 2 });
const q = (text, params) => pool.query(text, params).then((r) => r.rows);
const one = async (text, params) => (await q(text, params))[0];
const accept = (sim, req, hosp) =>
  one('select public.accept_request($1,$2,$3) as r', [sim, req, hosp]).then((x) => x.r.result);
const send = (sim) =>
  one('select public.send_request($1,$2,$3,$4,$5) as r', [sim, TRIO, 'all_required', LON, LAT])
    .then((x) => x.r.request_id);

const tally = (arr) => arr.reduce((m, k) => ((m[k] = (m[k] ?? 0) + 1), m), {});
const sim = (await one('select public.create_simulation() as s')).s;
const scenarios = {
  A: { rounds: 0, accepted_per_round_min: Infinity, accepted_per_round_max: 0, total_calls: 0, failures: 0 },
  B: { rounds: 0, accepted_per_round_min: Infinity, accepted_per_round_max: 0, total_calls: 0, failures: 0 },
};
let doubleAssignments = 0;

async function record(name, results, expectedAccepted) {
  const s = scenarios[name];
  const accepted = results.filter((r) => r === 'accepted').length;
  s.rounds++;
  s.total_calls += results.length;
  s.accepted_per_round_min = Math.min(s.accepted_per_round_min, accepted);
  s.accepted_per_round_max = Math.max(s.accepted_per_round_max, accepted);
  if (accepted !== expectedAccepted) {
    s.failures++;
    console.error(`FAIL scenario ${name} round ${s.rounds}:`, tally(results));
  }
  const d = (await one('select public.double_assignment_count($1) as n', [sim])).n;
  doubleAssignments += d;
  // Backstop check straight from the table, independent of the helper function.
  const dup = await one(
    'select count(*)::int as n from (select shift_id from assignments where sim_id=$1 group by 1 having count(*)>1) x', [sim]);
  doubleAssignments += dup.n;
}

try {
  for (let round = 0; round < ROUNDS; round++) {
    // Scenario A: many requests, one hospital.
    await pool.query('select public.reset_simulation($1)', [sim]);
    const reqs = [];
    for (let i = 0; i < PARALLEL; i++) reqs.push(await send(sim));
    const target = (await one(
      `select t.hospital_id from request_targets t join hospitals h using (hospital_id)
        where t.request_id = $1 order by st_distance(h.location, st_makepoint($2,$3)::geography), h.hospital_id limit 1`,
      [reqs[0], LON, LAT])).hospital_id;
    await record('A', await Promise.all(reqs.map((r) => accept(sim, r, target))), 1);

    // Scenario B: one request, many hospitals answering at once.
    await pool.query('select public.reset_simulation($1)', [sim]);
    const req = await send(sim);
    const hospitals = (await q('select hospital_id from request_targets where request_id=$1 order by hospital_id', [req]))
      .map((r) => r.hospital_id);
    const calls = Array.from({ length: PARALLEL }, (_, i) => accept(sim, req, hospitals[i % hospitals.length]));
    await record('B', await Promise.all(calls), 1);
  }
} finally {
  await pool.query('delete from public.simulations where sim_id=$1', [sim]);
}

const failures = scenarios.A.failures + scenarios.B.failures;
const result = {
  rounds: ROUNDS, parallel_calls_per_round: PARALLEL,
  scenarios, double_assignments: doubleAssignments, passed: failures === 0 && doubleAssignments === 0,
  finished_at: new Date().toISOString(),
};
const out = join(dirname(fileURLToPath(import.meta.url)), 'results', 'concurrency.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result, null, 2));
await pool.end();
process.exit(result.passed ? 0 : 1);
