// Run a SQL file (or an inline statement) on a deployed backend's database.
//
//   node scripts/cloud-sql.mjs [--env preview] --file db/tests/functional.sql
//   node scripts/cloud-sql.mjs [--env preview] --sql "select 1"
//
// Logs in through the branch's Postgres relay with a short-lived token from
// `aws amplifygen3 db token`. The token stays in this process: it is never printed
// or written to disk. Needs no psql and no Docker.
import pg from 'pg';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const env = opt('--env') ?? 'preview';
const file = opt('--file');
const inline = opt('--sql');
if (!file && !inline) {
  console.error('usage: node scripts/cloud-sql.mjs [--env preview] (--file path | --sql "...")');
  process.exit(2);
}
const sql = file ? readFileSync(file, 'utf8') : inline;

const out = execFileSync('aws', ['amplifygen3', 'db', 'token', '--env', env, '--output', 'json'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});
const t = JSON.parse(out.slice(out.indexOf('{')));
const client = new pg.Client({
  host: t.host,
  port: Number(t.port),
  user: t.user,
  password: t.token,
  database: t.database,
  ssl: true,
});
client.on('notice', (n) => console.log(`NOTICE: ${n.message}`));
await client.connect();
try {
  const res = await client.query(sql);
  for (const r of Array.isArray(res) ? res : [res]) {
    if (r.rows?.length) console.log(JSON.stringify(r.rows));
  }
  console.log('ok');
} catch (e) {
  console.error(`ERROR: ${e.message}${e.where ? `\n  where: ${e.where}` : ''}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
