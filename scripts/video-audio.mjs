// Makes one narration file per scene from docs/demo-video-script.md with Amazon Polly
// (neural, en-US, Matthew). The English text is read from the script table, so the audio
// always matches the script.
//
//   node scripts/video-audio.mjs
//
// Writes video/audio/NN.mp3 and video/audio/scenes.json (slot, text, duration in seconds).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const FFPROBE = process.env.FFPROBE ?? 'C:\\Users\\funwa\\tools\\ffmpeg\\bin\\ffprobe.exe';
const md = readFileSync('docs/demo-video-script.md', 'utf8');
const rows = md.split(/\r?\n/).filter((l) => /^\| \d:\d\d-\d:\d\d \|/.test(l));
if (rows.length !== 9) throw new Error(`expected 9 scenes, found ${rows.length}`);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function ssml(text) {
  let s = esc(text);
  s = s.replace(/er-match\.amplify\.app/g, '<say-as interpret-as="characters">er</say-as> match dot amplify dot app');
  s = s.replace(/\bER Match\b/g, '<say-as interpret-as="characters">ER</say-as> Match');
  s = s.replace(/\b11 p\.m\./g, 'eleven p m');
  // A short pause after each sentence, where the screen usually changes.
  s = s.replace(/([.?!])\s+/g, '$1 <break time="300ms"/> ');
  return `<speak>${s}</speak>`;
}

mkdirSync('video/audio', { recursive: true });
const scenes = rows.map((row, i) => {
  const cells = row.split('|').map((c) => c.trim());
  const slot = cells[1];
  const text = cells[3].replace(/\*\*/g, '');
  const file = join('video', 'audio', `${String(i + 1).padStart(2, '0')}.mp3`);
  execFileSync('aws', [
    'polly', 'synthesize-speech', '--region', 'us-east-1',
    '--engine', 'neural', '--voice-id', 'Matthew', '--language-code', 'en-US',
    '--text-type', 'ssml', '--text', ssml(text),
    '--output-format', 'mp3', '--sample-rate', '24000', file,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
  const dur = Number(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim());
  console.log(`${String(i + 1).padStart(2, '0')} ${slot.padEnd(10)} ${dur.toFixed(2)} s  ${text.length} chars`);
  return { scene: i + 1, slot, text, file, duration: dur, chars: text.length };
});
writeFileSync('video/audio/scenes.json', JSON.stringify(scenes, null, 2) + '\n');
const total = scenes.reduce((a, s) => a + s.duration, 0);
console.log(`speech total ${total.toFixed(1)} s, ${scenes.reduce((a, s) => a + s.chars, 0)} characters`);
