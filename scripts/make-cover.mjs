// Makes docs/cover.png (1200x675) for Builder Center: the map with the 15 fictional hospitals
// (green and yellow as at 14:00 for Neurosurgery + Oral surgery + Plastic surgery) and the
// ambulance. Map labels are hidden; only the map data attribution stays, as Amazon Location
// requires.
//
//   1. npm run dev -- -p 3100      (localhost:3100 is on the map key's referrer list)
//   2. node scripts/make-cover.mjs
//
// It writes a temporary page under public/_cover/, renders it with headless Edge at 2x, scales
// it to 1200x675 with ffmpeg, and deletes the temporary files. The map key is read from
// .env.local and never printed.
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DEMO_DATA } from '../lib/demo-data.mjs';

const EDGE = process.env.EDGE ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const FFMPEG = process.env.FFMPEG ?? 'C:\\Users\\funwa\\tools\\ffmpeg\\bin\\ffmpeg.exe';
const W = 1200, H = 675, SCALE = 2;
const ORIGIN = [-122.33, 47.6];
// Green at 14:00 for the three specialties (db/tests/functional.sql, demo-parity).
const GREEN = new Set(['Northbridge General Hospital', 'Saltmarsh Regional Hospital', 'Alder Point Clinic Hospital',
  'Brindle Hill Medical Center', 'Driftwood Community Hospital', 'Tidewater Park Hospital']);

const env = Object.fromEntries(readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => l.includes('='))
  .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const key = env.NEXT_PUBLIC_LOCATION_API_KEY;
const region = env.NEXT_PUBLIC_LOCATION_REGION ?? 'us-east-1';
if (!key) throw new Error('NEXT_PUBLIC_LOCATION_API_KEY is not in .env.local');

const dir = join('public', '_cover');
mkdirSync(dir, { recursive: true });
copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl.js', join(dir, 'maplibre-gl.js'));
copyFileSync('node_modules/maplibre-gl/dist/maplibre-gl.css', join(dir, 'maplibre-gl.css'));
const pins = DEMO_DATA.hospitals.map((h) => ({ lon: h.lon, lat: h.lat, green: GREEN.has(h.name) }));
writeFileSync(join(dir, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="maplibre-gl.css"><script src="maplibre-gl.js"></script>
<style>html,body,#m{margin:0;width:${W}px;height:${H}px;overflow:hidden}
.pin{width:26px;height:26px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 1.5px rgba(0,0,0,.35)}
.ems{padding:3px 9px;border-radius:6px;background:#c0392b;color:#fff;font:700 17px system-ui,Segoe UI,sans-serif;border:3px solid #fff;box-shadow:0 0 0 1.5px rgba(0,0,0,.4)}
.maplibregl-ctrl-attrib{font-size:11px}</style></head><body><div id="m"></div><script>
const pins = ${JSON.stringify(pins)};
const map = new maplibregl.Map({ container: 'm', interactive: false, fadeDuration: 0,
  style: 'https://maps.geo.${region}.amazonaws.com/v2/styles/Standard/descriptor?key=' + ${JSON.stringify(key)},
  bounds: [[-122.415, 47.538], [-122.272, 47.682]], fitBoundsOptions: { padding: 40 },
  attributionControl: { compact: false } });
map.on('load', () => {
  for (const l of map.getStyle().layers) if (l.type === 'symbol') map.setLayoutProperty(l.id, 'visibility', 'none');
  for (const p of pins) { const e = document.createElement('div'); e.className = 'pin'; e.style.background = p.green ? '#1f9d55' : '#d69e2e'; new maplibregl.Marker({ element: e }).setLngLat([p.lon, p.lat]).addTo(map); }
  const e = document.createElement('div'); e.className = 'ems'; e.textContent = 'EMS'; new maplibregl.Marker({ element: e }).setLngLat(${JSON.stringify(ORIGIN)}).addTo(map);
  map.once('idle', () => { setTimeout(() => { window.__ready = true; }, 800); });
});
</script></body></html>`);

const profile = join(tmpdir(), `erm-cover-${Date.now()}`);
const port = 9335;
const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--hide-scrollbars', `--window-size=${W},${H}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const raw = join(tmpdir(), `erm-cover-${Date.now()}.png`);
try {
  let target;
  for (let i = 0; i < 40 && !target; i++) { await sleep(500); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const send = (method, params = {}) => new Promise((r) => { const n = ++id; pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: false });
  await send('Page.navigate', { url: 'http://localhost:3100/_cover/index.html' });
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) { await sleep(500); ready = (await send('Runtime.evaluate', { expression: '!!window.__ready', returnByValue: true })).result?.result?.value; }
  if (!ready) throw new Error('map did not finish loading');
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(raw, Buffer.from(shot.result.data, 'base64'));
  ws.close();
  execFileSync(FFMPEG, ['-y', '-hide_banner', '-loglevel', 'error', '-i', raw, '-vf', `scale=${W}:${H}:flags=lanczos`, '-compression_level', '9', 'docs/cover.png']);
  console.log(`docs/cover.png ${W}x${H}, ${(statSync('docs/cover.png').size / 1e6).toFixed(2)} MB`);
} finally {
  edge.kill();
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true });
  rmSync(raw, { force: true });
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
