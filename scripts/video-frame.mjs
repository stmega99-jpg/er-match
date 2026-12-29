// Prints the frame shown at a given moment of the recording.
//   node scripts/video-frame.mjs <scene 1-9> <seconds into the scene>
import { readFileSync } from 'node:fs';
const tl = JSON.parse(readFileSync('video/frames/timeline.json', 'utf8'));
const [scene, sec] = process.argv.slice(2).map(Number);
const t = tl.starts[scene - 1] + sec;
let pick = tl.frames[0];
for (const f of tl.frames) { if (f.t <= t) pick = f; else break; }
console.log(pick.file);
