// Checks the 15 fictional hospital positions against Amazon Location Places
// (signed with your AWS credentials, not the browser map key).
//
//   node scripts/check-positions.mjs [radius_m=500]
//
// For each point:
//   - ReverseGeocode: the nearest address and its distance. A point in water has no
//     address nearby (large distance) or only a water feature.
//   - SearchNearby with the hospital categories: real hospitals within radius_m.
// Writes db/tests/results/positions.json. Positions are read from the database
// (public.hospitals of one practice set), so this checks what the app really shows.
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cloudPgConfig } from './cloud-config.mjs';

const RADIUS = Number(process.argv[2] ?? 500);
const REGION = 'us-east-1';

const aws = (args) =>
  JSON.parse(execFileSync('aws', [...args, '--region', REGION, '--output', 'json'], { encoding: 'utf8' }));

const client = new pg.Client(cloudPgConfig(process.env.CLOUD_ENV ?? 'preview'));
await client.connect();
// One representative practice set; every set has the same 15 positions.
const { rows } = await client.query(`
  select h.name, st_x(h.location::geometry) as lon, st_y(h.location::geometry) as lat
  from public.hospitals h
  where h.sim_id = (select sim_id from public.hospitals limit 1)
  order by h.name`);
await client.end();

const results = [];
for (const h of rows) {
  const rev = aws(['geo-places', 'reverse-geocode', '--query-position', String(h.lon), String(h.lat), '--max-results', '1']);
  const top = rev.ResultItems?.[0];
  const near = aws([
    'geo-places', 'search-nearby',
    '--query-position', String(h.lon), String(h.lat),
    '--query-radius', String(RADIUS),
    '--filter', JSON.stringify({ IncludeCategories: ['hospital', 'hospital_or_health_care_facility'] }),
    '--max-results', '10',
  ]);
  const hospitals = (near.ResultItems ?? [])
    .filter((p) => (p.Categories ?? []).some((c) => c.Id === 'hospital'))
    .map((p) => ({ title: p.Title, distance_m: p.Distance }));
  // Clinics and doctors' offices are real businesses and people: keep only distance and category.
  const healthcare = (near.ResultItems ?? []).map((p) => ({
    distance_m: p.Distance, categories: (p.Categories ?? []).map((c) => c.Id),
  }));
  results.push({
    name: h.name, lon: h.lon, lat: h.lat,
    nearest_address: top ? { type: top.PlaceType, distance_m: top.Distance } : null,
    hospitals_within_radius: hospitals,
    healthcare_within_radius: healthcare,
  });
  console.log(
    `${h.name.padEnd(30)} addr ${String(top?.Distance ?? '-').padStart(4)} m (${top?.PlaceType ?? 'none'})  ` +
    `hospitals<=${RADIUS}m: ${hospitals.length}  healthcare: ${healthcare.length}`,
  );
}

writeFileSync('db/tests/results/positions.json', JSON.stringify({ radius_m: RADIUS, checked_at: new Date().toISOString(), results }, null, 2) + '\n');
console.log('written db/tests/results/positions.json');
