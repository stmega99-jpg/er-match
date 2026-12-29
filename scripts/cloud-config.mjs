// Connection settings for a deployed backend's database, from a short-lived
// `aws amplifygen3 db token`. The token stays in memory: never print or store it.
import { execFileSync } from 'node:child_process';

export function cloudPgConfig(env = 'preview') {
  const out = execFileSync('aws', ['amplifygen3', 'db', 'token', '--env', env, '--output', 'json'], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const t = JSON.parse(out.slice(out.indexOf('{')));
  return {
    host: t.host,
    port: Number(t.port),
    user: t.user,
    password: t.token,
    database: t.database,
    ssl: true,
  };
}
