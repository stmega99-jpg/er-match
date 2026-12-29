// Builds video/er-match-demo.mp4 from the recorded frames (scripts/video-record.mjs) and the
// narration (scripts/video-audio.mjs). Each scene's narration starts LEAD seconds after the
// scene starts. No music.
//
//   node scripts/video-build.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const FFMPEG = process.env.FFMPEG ?? 'C:\\Users\\funwa\\tools\\ffmpeg\\bin\\ffmpeg.exe';
const FFPROBE = process.env.FFPROBE ?? 'C:\\Users\\funwa\\tools\\ffmpeg\\bin\\ffprobe.exe';
const tl = JSON.parse(readFileSync('video/frames/timeline.json', 'utf8'));
const scenes = JSON.parse(readFileSync('video/audio/scenes.json', 'utf8'));
const t0 = tl.starts[0];
const total = tl.end - t0;

// Frames: each one is shown until the next arrives; the first one also covers the start.
const lines = ['ffconcat version 1.0'];
const fr = tl.frames.filter((f) => f.t <= tl.end);
fr.forEach((f, i) => {
  const from = i === 0 ? t0 : f.t;
  const to = i + 1 < fr.length ? fr[i + 1].t : tl.end;
  lines.push(`file '${resolve(f.file).replace(/\\/g, '/')}'`, `duration ${Math.max(0.001, to - from).toFixed(3)}`);
});
lines.push(`file '${resolve(fr[fr.length - 1].file).replace(/\\/g, '/')}'`);
writeFileSync('video/frames/frames.ffconcat', lines.join('\n') + '\n');

// Narration: one input per scene, delayed to its scene start, then mixed.
const args = ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'video/frames/frames.ffconcat'];
scenes.forEach((s) => args.push('-i', s.file));
const delays = scenes.map((s, i) => {
  const ms = Math.round((tl.starts[i] - t0 + tl.lead) * 1000);
  return `[${i + 1}:a]adelay=${ms}|${ms},aresample=48000[a${i}]`;
});
const filter = [
  '[0:v]fps=30,scale=1600:900:flags=lanczos,format=yuv420p[v]',
  ...delays,
  `${scenes.map((_, i) => `[a${i}]`).join('')}amix=inputs=${scenes.length}:normalize=0,apad[am]`,
].join(';');
args.push('-filter_complex', filter, '-map', '[v]', '-map', '[am]', '-t', total.toFixed(3),
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-c:a', 'aac', '-b:a', '160k',
  '-movflags', '+faststart', 'video/er-match-demo.mp4');
execFileSync(FFMPEG, args, { stdio: ['ignore', 'inherit', 'inherit'] });

const probe = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration,size:stream=codec_type,codec_name,width,height,r_frame_rate', '-of', 'json', 'video/er-match-demo.mp4'], { encoding: 'utf8' }));
console.log(`video/er-match-demo.mp4: ${Number(probe.format.duration).toFixed(1)} s, ${(Number(probe.format.size) / 1e6).toFixed(1)} MB`);
for (const s of probe.streams) console.log(`  ${s.codec_type} ${s.codec_name}${s.width ? ` ${s.width}x${s.height} ${s.r_frame_rate}` : ''}`);
scenes.forEach((s, i) => {
  const at = tl.starts[i] - t0 + tl.lead;
  const next = i + 1 < scenes.length ? tl.starts[i + 1] - t0 : total;
  console.log(`  scene ${s.scene}: narration ${at.toFixed(1)}-${(at + s.duration).toFixed(1)} s, scene ends ${next.toFixed(1)} s${at + s.duration > next ? '  OVERLAP' : ''}`);
});
