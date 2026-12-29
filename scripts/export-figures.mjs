// Writes the "How it works" figures to docs/ as SVG and PNG (for the article and README).
//
//   node scripts/export-figures.mjs
//
// The source is lib/figures.mjs, the same code the page renders.
import { mkdirSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';
import { FIGURES } from '../lib/figures.mjs';

mkdirSync('docs', { recursive: true });
for (const f of FIGURES) {
  const svg = f.svg();
  writeFileSync(`docs/how-it-works-${f.id}.svg`, svg + '\n');
  // 2x for sharp text in articles.
  await sharp(Buffer.from(svg), { density: 144 }).png().toFile(`docs/how-it-works-${f.id}.png`);
  console.log(`docs/how-it-works-${f.id}.svg / .png`);
}
