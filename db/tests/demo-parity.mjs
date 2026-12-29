// Runs the same steps on the deployed database and on the in-browser demo
// (lib/demo-engine.mjs) and fails if any result differs.
//
//   CLOUD_ENV=preview node db/tests/demo-parity.mjs
//
// Checked: the demo data (positions, travel times), every doctor slot of the seed,
// colors (present / missing / status per hospital) for several specialty sets at
// 14:00 and at 23:00, the list order, the Accident button (which hospital each
// ambulance gets, matched / unmatched, double assignments, colors afterwards), and Reset.
// Writes db/tests/results/demo-parity.json. Exit code 1 on any difference.
import pg from 'pg';
import { mkdirSync, writeFileSync } from 'node:fs';
import { cloudPgConfig } from '../../scripts/cloud-config.mjs';
import { DEMO_DATA } from '../../lib/demo-data.mjs';
import { createDemo, _internal, DEMO_ORIGIN } from '../../lib/demo-engine.mjs';

const SETS = [
  ['neurosurgery', 'oral_surgery', 'plastic_surgery'],
  ['obstetrics', 'emergency'],
  ['pediatrics', 'ent'],
  ['neurosurgery', 'obstetrics', 'emergency', 'pediatrics', 'ent'],
];
const failures = [];
const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok });
  if (!ok) failures.push({ name, detail });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const db = new pg.Client(cloudPgConfig(process.env.CLOUD_ENV ?? 'preview'));
await db.connect();
const q = async (sql, params) => (await db.query(sql, params)).rows;
const sim = (await q('select public.create_simulation() as s'))[0].s;

// Database side, in the same shape the page gets from /api/sim.
async function dbCoverage(required) {
  const rows = await q(`
    select c.name, c.present, c.missing, c.status, c.distance_m, t.duration_s as travel_s
    from public.hospital_coverage($1, $2, $3, $4, $5) c
    left join public.travel_times t on t.hospital_name = c.name`,
    [sim, required, DEMO_ORIGIN.lon, DEMO_ORIGIN.lat, DEMO_ORIGIN.radius_m]);
  const rank = (s) => (s === 'green' ? 0 : 1);
  return rows
    .sort((a, b) => rank(a.status) - rank(b.status) || a.travel_s - b.travel_s || a.distance_m - b.distance_m)
    .map((r) => ({ name: r.name, status: r.status, present: [...r.present].sort(), missing: [...r.missing].sort() }));
}
const demoView = (rows) => rows.map((r) => ({ name: r.name, status: r.status, present: [...r.present].sort(), missing: [...r.missing].sort() }));

try {
  // 1. Demo data matches the database.
  const dbData = await q(`
    select h.name, st_x(h.location::geometry) as lon, st_y(h.location::geometry) as lat,
           t.duration_s as travel_s, t.distance_m as road_m
    from public.hospitals h join public.travel_times t on t.hospital_name = h.name
    where h.sim_id = $1 order by h.name`, [sim]);
  check('demo data: positions and travel times match the database',
    same(dbData.map((r) => ({ ...r })), DEMO_DATA.hospitals), { db: dbData, demo: DEMO_DATA.hospitals });

  // 2. Every doctor slot of the seed.
  const dbShifts = (await q(`
    select h.name, d.specialty_code as code, extract(epoch from d.starts_at)::bigint * 1000 as start,
           extract(epoch from d.ends_at)::bigint * 1000 as "end"
    from public.doctor_shifts d join public.hospitals h on h.hospital_id = d.hospital_id
    where d.sim_id = $1`, [sim])).map((r) => `${r.name}|${r.code}|${Number(r.start)}|${Number(r.end)}`).sort();
  const st = _internal.seed();
  const names = new Map(st.hospitals.map((h) => [h.hospital_id, h.name]));
  const demoShifts = st.shifts.map((s) => `${names.get(s.h)}|${s.code}|${s.start}|${s.end}`).sort();
  check(`seed: the same ${dbShifts.length} doctor slots`, same(dbShifts, demoShifts),
    { only_db: dbShifts.filter((s) => !demoShifts.includes(s)), only_demo: demoShifts.filter((s) => !dbShifts.includes(s)) });

  // 3. Colors and order at 14:00 and at 23:00.
  const demo = createDemo();
  for (const [label, time] of [['14:00', null], ['23:00', '2027-01-11T23:00:00Z']]) {
    if (time) {
      await q('select public.set_sim_time($1, $2)', [sim, time]);
      demo.handle({ action: 'clock', time });
    }
    for (const set of SETS) {
      const a = await dbCoverage(set);
      const b = demoView(demo.handle({ action: 'state', required: set }).json.coverage);
      const greens = a.filter((r) => r.status === 'green').length;
      check(`colors at ${label} for ${set.join('+')} (${greens} green)`, same(a, b), { db: a, demo: b });
    }
  }

  // 4. Reset, then the Accident button.
  await q('select public.reset_simulation($1)', [sim]);
  demo.handle({ action: 'reset' });
  check('reset: clock back to 14:00',
    (await q('select sim_time from simulations where sim_id = $1', [sim]))[0].sim_time.toISOString() ===
      new Date(demo.handle({ action: 'state' }).json.sim_time).toISOString(), null);
  const dbInc = (await q('select public.run_incident($1) as r', [sim]))[0].r;
  const hosp = new Map((await q('select hospital_id, name from hospitals where sim_id = $1', [sim])).map((r) => [r.hospital_id, r.name]));
  const dbSteps = dbInc.steps.map((s) => (s.result === 'accepted' ? hosp.get(s.hospital_id) : null));
  const demoAns = demo.handle({ action: 'incident' }).json;
  const demoNames = new Map(demoAns.hospitals.map((h) => [h.hospital_id, h.name]));
  const demoSteps = demoAns.result.steps.map((s) => (s.result === 'accepted' ? demoNames.get(s.hospital_id) : null));
  check(`accident: same hospital for each of the 10 ambulances (${dbInc.confirmed} matched, ${dbInc.unmatched} unmatched)`,
    same(dbSteps, demoSteps), { db: dbSteps, demo: demoSteps });
  check('accident: matched / unmatched / double assignments',
    same([dbInc.confirmed, dbInc.unmatched, dbInc.double_assignments],
      [demoAns.result.confirmed, demoAns.result.unmatched, demoAns.result.double_assignments]),
    { db: dbInc, demo: demoAns.result });
  check('accident: colors afterwards', same(await dbCoverage(SETS[0]), demoView(demoAns.coverage)), null);

  // 5. Reset after the accident restores the starting colors.
  await q('select public.reset_simulation($1)', [sim]);
  const afterReset = demoView(demo.handle({ action: 'reset' }).json.coverage);
  check('reset after the accident: starting colors again', same(await dbCoverage(SETS[0]), afterReset), null);
} finally {
  await q('delete from public.simulations where sim_id = $1', [sim]);
  await db.end();
}

const result = { passed: failures.length === 0, checks, failures, finished_at: new Date().toISOString() };
mkdirSync('db/tests/results', { recursive: true });
writeFileSync('db/tests/results/demo-parity.json', JSON.stringify(result, null, 2) + '\n');
console.log(result.passed ? `all ${checks.length} checks passed` : `${failures.length} of ${checks.length} checks failed`);
process.exit(result.passed ? 0 : 1);
