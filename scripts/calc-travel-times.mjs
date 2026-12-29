// Precomputes travel times from the ambulance position to the 15 fictional hospitals
// with Amazon Location CalculateRouteMatrix, signed with your AWS credentials.
//
//   node scripts/calc-travel-times.mjs
//
// Positions are read from the deployed database (public.hospitals of one practice set),
// so the result matches what the app shows. Writes db/tests/results/travel_times.json and
// prints the SQL rows for a migration. Run it again only if a position changes.
// Car, real road network, traffic data ignored (the simulation clock is fictional).
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { cloudPgConfig } from './cloud-config.mjs';

const ORIGIN = [-122.33, 47.6]; // lib/specialties.ts CITY
const REGION = 'us-east-1';

const client = new pg.Client(cloudPgConfig(process.env.CLOUD_ENV ?? 'preview'));
await client.connect();
const { rows } = await client.query(`
  select h.name, st_x(h.location::geometry) as lon, st_y(h.location::geometry) as lat
  from public.hospitals h
  where h.sim_id = (select sim_id from public.hospitals limit 1)
  order by h.name`);
await client.end();
if (rows.length !== 15) throw new Error(`expected 15 hospitals, got ${rows.length}`);

const input = {
  Origins: [{ Position: ORIGIN }],
  Destinations: rows.map((h) => ({ Position: [h.lon, h.lat] })),
  TravelMode: 'Car',
  Traffic: { Usage: 'IgnoreTrafficData' },
  RoutingBoundary: { Unbounded: true },
};
const dir = mkdtempSync(join(tmpdir(), 'erm-'));
const file = join(dir, 'matrix.json');
writeFileSync(file, JSON.stringify(input));
let out;
try {
  out = JSON.parse(execFileSync('aws', [
    'geo-routes', 'calculate-route-matrix', '--cli-input-json', `file://${file}`,
    '--region', REGION, '--output', 'json',
  ], { encoding: 'utf8' }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

const row = out.RouteMatrix[0];
const results = rows.map((h, i) => {
  const cell = row[i];
  if (cell.Error) throw new Error(`${h.name}: ${cell.Error}`);
  return { name: h.name, lon: h.lon, lat: h.lat, duration_s: cell.Duration, distance_m: cell.Distance };
});
const computedAt = new Date().toISOString();
writeFileSync('db/tests/results/travel_times.json', JSON.stringify({
  origin: ORIGIN, travel_mode: 'Car', traffic: 'IgnoreTrafficData', computed_at: computedAt,
  error_count: out.ErrorCount, results,
}, null, 2) + '\n');

for (const r of results) {
  console.log(`  ('${r.name.replaceAll("'", "''")}', ${r.duration_s}, ${r.distance_m}),`);
}
console.log(`computed_at ${computedAt}, errors ${out.ErrorCount}`);
