// Records the demo screen: headless Edge on the live site, driven over the DevTools
// protocol, scene by scene as in docs/demo-video-script.md. Each scene lasts at least as
// long as its narration (video/audio/scenes.json from scripts/video-audio.mjs).
//
//   node scripts/video-record.mjs
//
// Writes video/frames/*.jpg and video/frames/timeline.json (frame times and scene starts).
// Uses a fresh browser profile, so the site creates a new practice set at 14:00.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const EDGE = process.env.EDGE ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const SITE = 'https://er-match.amplify.app/';
const REPO = 'https://github.com/stmega99-jpg/er-match';
const W = 1600, H = 900;
const scenes = JSON.parse(readFileSync('video/audio/scenes.json', 'utf8'));
// Extra time per scene for the on-screen actions (seconds), on top of the narration.
const EXTRA = [2.0, 1.5, 2.5, 4.5, 3.0, 5.0, 5.5, 2.5, 2.5];
const LEAD = 0.5; // narration starts this long after the scene starts

rmSync('video/frames', { recursive: true, force: true });
mkdirSync('video/frames', { recursive: true });
const profile = join(tmpdir(), `erm-rec-${Date.now()}`);
const port = 9334;
const edge = spawn(EDGE, [
  '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  '--ignore-gpu-blocklist', '--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--hide-scrollbars', `--window-size=${W},${H}`, '--lang=en-US', 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0;
const pending = new Map();
const frames = [];
const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(`page script failed: ${r.result.exceptionDetails.text} :: ${expression.slice(0, 80)}`);
  return r.result?.result?.value;
};
const go = async (url, settle = 1500) => { await send('Page.navigate', { url }); await sleep(settle); };

// Page helpers (run inside the page).
const helpers = `
  window.__q = (sel, text) => [...document.querySelectorAll(sel)].find((e) => !text || e.textContent.trim().startsWith(text));
  window.__click = (sel, text) => { const e = window.__q(sel, text); if (!e) throw new Error('not found: ' + sel + ' ' + (text||'')); e.click(); return true; };
  window.__scrollTo = (sel, text, offset = 20) => { const e = window.__q(sel, text); if (!e) throw new Error('not found: ' + sel); window.scrollTo({ top: e.getBoundingClientRect().top + window.scrollY - offset, behavior: 'smooth' }); return true; };
  window.__mark = (sel, text, ms = 1800) => { const e = window.__q(sel, text); if (!e) return false; const o = e.style.outline, oo = e.style.outlineOffset; e.style.outline = '3px solid #2455c3'; e.style.outlineOffset = '4px'; setTimeout(() => { e.style.outline = o; e.style.outlineOffset = oo; }, ms); return true; };
  true;`;
const ready = async () => { for (let i = 0; i < 60; i++) { if (await js(`!!document.querySelector('.map-pin') && document.body.innerText.includes('green of')`)) return; await sleep(250); } throw new Error('page did not load'); };
const typeText = async (text) => { for (const ch of text) { await send('Input.insertText', { text: ch }); await sleep(28); } };

const TITLE = 'data:text/html,' + encodeURIComponent(`<html><body style="margin:0;background:#111;color:#fff;font-family:system-ui,Segoe UI,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh">
  <div style="text-align:center"><div style="font-size:72px;font-weight:700">ER Match</div>
  <div style="font-size:28px;margin-top:16px;color:#ccc">Matching an ambulance with an ER that has every needed doctor on duty</div>
  <div style="font-size:20px;margin-top:40px;color:#e0b050">Fictional demo with made-up data. Not for real emergencies.</div>
  <div style="font-size:18px;margin-top:12px;color:#888">Amplify Your Ideas</div></div></body></html>`);

// One function per scene; each gets the time it may take.
const SCENES = [
  async () => { await go(TITLE, 3500); await go(SITE, 500); await ready(); await js(helpers); },
  async () => { await js(`__mark('.banner', null, 2500)`); await sleep(2500); await js(`__mark('h1', 'ER Match', 2500)`); },
  async () => { for (const n of [0, 1, 2]) { await js(`(() => { const f = document.querySelectorAll('.how-figure')[${n}]; f.style.outline = '3px solid #2455c3'; f.style.outlineOffset = '4px'; setTimeout(() => { f.style.outline = ''; }, 3000); return true; })()`); await sleep(3200); } },
  async () => {
    await js(`__scrollTo('.card h2', 'Paramedic request')`); await sleep(1200);
    await js(`document.getElementById('symptom').focus()`);
    await typeText('Fell from a bicycle. Deep cut on the cheek, broken front teeth, hit the head.');
    await sleep(500); await js(`__click('button', 'Suggest specialties')`);
    for (let i = 0; i < 40; i++) { if (await js(`document.body.innerText.includes('Check and edit before sending')`)) break; await sleep(250); }
    await sleep(1200);
    // The paramedic edits: keep exactly the three specialties of this case.
    const want = ['Neurosurgery', 'Oral surgery', 'Plastic surgery'];
    await js(`(() => { const want = ${JSON.stringify(want)}; for (const l of document.querySelectorAll('.checks label')) { const box = l.querySelector('input'); const on = want.includes(l.textContent.trim()); if (box.checked !== on) box.click(); } return true; })()`);
  },
  async () => {
    await js(`__scrollTo('.card h2', 'Hospitals')`); await sleep(1500);
    await js(`(() => { const p = document.querySelector('.map-pin.yellow'); if (p) p.click(); return !!p; })()`);
    await sleep(3500);
    await js(`__mark('.hospital.green .muted', null, 3000)`); await sleep(1000);
    await js(`window.scrollBy({ top: 380, behavior: 'smooth' })`);
  },
  async () => {
    await js(`__scrollTo('.card h2', 'Paramedic request')`); await sleep(1200);
    await js(`__click('button', 'Send request to all')`); await sleep(2200);
    await js(`__scrollTo('.card h2', 'Hospital responses')`); await sleep(1500);
    // Two hospitals press Accept at the same moment; the database lets one through.
    await js(`(() => { const b = [...document.querySelectorAll('.target button')].filter((x) => x.textContent.trim() === 'Accept'); b[0].click(); b[1].click(); return b.length; })()`);
    await sleep(2500);
    await js(`window.scrollTo({ top: 0, behavior: 'smooth' })`); await sleep(400);
    await js(`__mark('[role=status]', null, 3500)`);
  },
  async () => {
    await js(`__scrollTo('.card h2', 'Accident and reset')`); await sleep(1000);
    await js(`__click('button', 'Reset')`); await sleep(1800);
    await js(`__click('button', 'Accident')`);
    for (let i = 0; i < 40; i++) { if (await js(`!!document.querySelector('.incident-steps')`)) break; await sleep(250); }
    await sleep(300); await js(`__scrollTo('.card h2', 'Accident and reset', 200)`); await sleep(800);
    await js(`__mark('.counter', null, 3000)`); await sleep(4200);
    await js(`__click('button', 'Reset')`); await sleep(1500);
    await js(`window.scrollTo({ top: 300, behavior: 'smooth' })`); await sleep(1500);
    await js(`__click('button', 'Go to 23:00')`);
  },
  async () => {
    await go(`${REPO}#tests-and-evidence`, 3000);
    await js(`(() => { const h = [...document.querySelectorAll('h2, .markdown-heading')].find((e) => e.textContent.includes('Tests and evidence')); if (h) window.scrollTo({ top: h.getBoundingClientRect().top + window.scrollY - 60, behavior: 'smooth' }); return !!h; })()`);
    await sleep(6500);
    await go(`${REPO}/blob/main/db/tests/results/concurrency.json`, 2500);
  },
  async () => {
    await go(`${REPO}/blob/main/docs/agent-toolkit-proof.txt`, 6000);
    await go(REPO, 1000);
    await sleep(2000);
    await js(`(() => { const h = [...document.querySelectorAll('h2, .markdown-heading')].find((e) => e.textContent.trim().startsWith('Try it')); if (h) window.scrollTo({ top: h.getBoundingClientRect().top + window.scrollY - 60, behavior: 'smooth' }); return !!h; })()`);
  },
];

try {
  let target;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(500);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {}
  }
  if (!target) throw new Error('no DevTools target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); return; }
    if (d.method === 'Page.screencastFrame') {
      const n = frames.length;
      const file = join('video', 'frames', `${String(n).padStart(5, '0')}.jpg`);
      writeFileSync(file, Buffer.from(d.params.data, 'base64'));
      frames.push({ file, t: Date.now() / 1000 });
      ws.send(JSON.stringify({ id: ++seq, method: 'Page.screencastFrameAck', params: { sessionId: d.params.sessionId } }));
    }
  };
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: W, maxHeight: H, everyNthFrame: 1 });

  const starts = [];
  for (let i = 0; i < SCENES.length; i++) {
    const start = Date.now() / 1000;
    starts.push(start);
    const budget = scenes[i].duration + LEAD + EXTRA[i];
    await SCENES[i]();
    const left = start + budget - Date.now() / 1000;
    console.log(`scene ${i + 1}: actions ${(budget - left).toFixed(1)} s of ${budget.toFixed(1)} s`);
    if (left > 0) await sleep(left * 1000);
  }
  const end = Date.now() / 1000;
  await send('Page.stopScreencast');
  const status = await js(`document.title`).catch(() => '');
  writeFileSync('video/frames/timeline.json', JSON.stringify({ starts, end, lead: LEAD, frames, last_title: status }, null, 2));
  console.log(`recorded ${frames.length} frames, ${(end - starts[0]).toFixed(1)} s`);
  ws.close();
} catch (e) {
  console.error('ERROR', e.message);
  process.exitCode = 1;
} finally {
  edge.kill();
  await sleep(1000);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
