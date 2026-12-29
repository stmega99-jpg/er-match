// Forces the deadlock between the automatic cleanup (create_simulation, 0011) and an
// "Accept" on the practice set being removed, against the deployed /api/sim.
//
//   CLOUD_ENV=preview node db/tests/deadlock-cleanup.mjs [site_url] [delay_ms]
//
// Steps:
//   1. Make a practice set S with one sending request R, then mark S unused for 25 hours.
//   2. Connection X takes the lock an Accept takes first: SELECT ... FOR UPDATE on R.
//   3. A new viewer opens the page (POST /api/sim init). Its create_simulation() starts
//      deleting S, and the cascade waits for R.
//   4. X inserts an assignment for S, as Accept does next. Its foreign keys need a lock
//      on rows the delete already holds, so each waits for the other: deadlock.
//   5. X rolls back. The script prints the HTTP status and body the viewer got.
// Expected after the fix: 200 with a new practice set (the server retried once).
import pg from 'pg';
import { cloudPgConfig } from '../../scripts/cloud-config.mjs';

const SITE = process.argv[2] ?? 'https://preview-i4gu--er-match.amplify.app';
const TRIO = ['neurosurgery', 'oral_surgery', 'plastic_surgery'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const cfg = cloudPgConfig(process.env.CLOUD_ENV ?? 'preview');
const setup = new pg.Client(cfg);
const x = new pg.Client(cfg);
await setup.connect();
await x.connect();

const one = async (c, sql, params) => (await c.query(sql, params)).rows[0];
const sim = (await one(setup, 'select public.create_simulation() as s')).s;
const req = (await one(setup, 'select public.send_request($1,$2,$3,$4,$5) as r', [sim, TRIO, 'all_required', -122.33, 47.6])).r.request_id;
const { hospital_id: hosp } = await one(setup, `select hospital_id from request_targets where request_id = $1 order by hospital_id limit 1`, [req]);
const { shift_id: shift } = await one(setup,
  `select shift_id from doctor_shifts where sim_id = $1 and hospital_id = $2 and status = 'open' limit 1`, [sim, hosp]);
await setup.query(`update simulations set last_used_at = now() - interval '25 hours' where sim_id = $1`, [sim]);
console.log(`old practice set ${sim} with request ${req}`);

const deadlocks = async () => (await one(setup, 'select deadlocks::int as n from pg_stat_database where datname = current_database()')).n;
const deadlocksBefore = await deadlocks();
let xResult = 'not run';
await x.query('begin');
await x.query('select 1 from requests where request_id = $1 for update', [req]);

const started = Date.now();
const viewer = fetch(`${SITE}/api/sim`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ action: 'init' }),
}).then(async (r) => ({ status: r.status, body: await r.json(), ms: Date.now() - started }));

// Give the viewer's request time to reach the database and wait on our lock.
// pg_stat_activity does not show other roles' sessions here, so this is a fixed delay.
// Which side Postgres stops depends on it: the one whose deadlock check runs first
// after both are waiting.
// Default: poll pg_locks until a lock request that is not granted appears (the viewer's
// delete waiting on R), then take the second lock at once. Then the viewer is the first
// waiter, its deadlock check runs first, and Postgres stops the viewer's transaction.
// A number instead waits that many ms (then connection X is usually the one stopped).
const arg = process.argv[3] ?? 'auto';
if (arg === 'auto') {
  let seen = false;
  for (let i = 0; i < 300 && !seen; i++) {
    await sleep(50);
    const w = await one(setup, 'select count(*)::int as n from pg_locks where not granted');
    seen = w.n > 0;
  }
  console.log(`viewer waiting on the lock: ${seen} after ${Date.now() - started} ms`);
} else {
  await sleep(Number(arg));
  console.log(`waited ${arg} ms before connection X takes its second lock`);
}

try {
  await x.query(`insert into assignments (sim_id, request_id, hospital_id, shift_id) values ($1,$2,$3,$4)`,
    [sim, req, hosp, shift]);
  xResult = 'insert went through';
} catch (e) {
  xResult = `stopped: ${e.code} ${e.message}`;
}
await sleep(500);
await x.query('rollback');

const v = await viewer;
console.log(`connection X: ${xResult}`);
console.log(`deadlocks detected by Postgres during the run: ${(await deadlocks()) - deadlocksBefore}`);
console.log(`viewer: HTTP ${v.status} after ${v.ms} ms`, JSON.stringify({
  error: v.body.error, new_set: v.body.sim_id && v.body.sim_id !== sim, hospitals: v.body.coverage?.length,
}));
const left = await one(setup, 'select count(*)::int as n from simulations where sim_id = $1', [sim]);
console.log(`old set still there: ${left.n === 1}`);
if (left.n === 1) await setup.query('delete from simulations where sim_id = $1', [sim]);
if (v.body.sim_id && v.body.sim_id !== sim) await setup.query('delete from simulations where sim_id = $1', [v.body.sim_id]);
await setup.end();
await x.end();
process.exit(v.status === 200 ? 0 : 1);
