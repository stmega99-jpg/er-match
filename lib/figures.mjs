// The three "How it works" figures as plain SVG strings.
// One source for both places they appear:
//   - the page (components/HowItWorks.tsx renders them inline, so translators can read the text)
//   - docs/ images (scripts/export-figures.mjs writes .svg and .png files)
// Fictional demo only: no real people, hospitals or logos.

const W = 360;
const H = 220;
const GREEN = "#1f9d55";
const YELLOW = "#d69e2e";
const RED = "#c0392b";
const BLUE = "#2455c3";
const INK = "#1b1f24";
const MUTED = "#5b6672";
const LINE = "#d8dde3";

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function frame(step, title, body, label) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(label)}" font-family="system-ui, -apple-system, Segoe UI, Helvetica, Arial, sans-serif">
  <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="#ffffff" stroke="${LINE}"/>
  <circle cx="26" cy="26" r="13" fill="${BLUE}"/>
  <text x="26" y="31" text-anchor="middle" font-size="14" font-weight="700" fill="#ffffff" translate="no">${step}</text>
  <text x="48" y="32" font-size="17" font-weight="700" fill="${INK}">${esc(title)}</text>
${body}
</svg>`;
}

const text = (x, y, s, opts = {}) =>
  `  <text x="${x}" y="${y}" font-size="${opts.size ?? 12}" fill="${opts.fill ?? INK}"${opts.bold ? ' font-weight="700"' : ""}${opts.anchor ? ` text-anchor="${opts.anchor}"` : ""}${opts.noTranslate ? ' translate="no"' : ""}>${esc(s)}</text>`;
const box = (x, y, w, h, fill, stroke) =>
  `  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${fill}" stroke="${stroke}"/>`;
const arrow = (x1, y1, x2, y2) =>
  `  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${MUTED}" stroke-width="2"/>
  <path d="M ${x2} ${y2} l -7 -4 v 8 z" fill="${MUTED}" transform="rotate(${(Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI} ${x2} ${y2})"/>`;

export function figureTell() {
  const body = [
    box(18, 52, 150, 66, "#f6f7f9", LINE),
    text(28, 72, "Paramedic types", { bold: true }),
    text(28, 90, "\u201cDeep cut on the cheek,", { fill: MUTED, size: 11 }),
    text(28, 106, "broken teeth, hit head\u201d", { fill: MUTED, size: 11 }),
    arrow(172, 85, 196, 85),
    box(200, 52, 142, 66, "#eef3ff", BLUE),
    text(210, 72, "AI suggests", { bold: true }),
    text(210, 90, "Neurosurgery", { size: 11 }),
    text(210, 106, "Oral + Plastic surgery", { size: 11 }),
    arrow(271, 122, 271, 140),
    box(70, 144, 272, 48, "#e3f6ea", GREEN),
    text(82, 164, "Paramedic checks and edits", { bold: true }),
    text(82, 181, "Nothing is sent until they press Send.", { size: 11, fill: MUTED }),
    text(18, 210, "AI only suggests specialties. It never removes or picks a hospital.", { size: 10, fill: MUTED }),
  ].join("\n");
  return frame(1, "Tell", body, "Step 1, Tell: the paramedic types symptoms, AI suggests specialties, the paramedic checks and edits them.");
}

export function figureMatch() {
  const dots = [
    [70, 80, GREEN], [178, 104, YELLOW], [60, 150, YELLOW], [150, 70, GREEN], [170, 150, GREEN], [100, 180, YELLOW],
  ]
    .map(([x, y, c]) => `  <circle cx="${x}" cy="${y}" r="8" fill="${c}" stroke="#ffffff" stroke-width="2"/>`)
    .join("\n");
  const body = [
    box(18, 52, 180, 146, "#eef2f5", LINE),
    dots,
    `  <rect x="98" y="104" width="34" height="16" rx="3" fill="${RED}" stroke="#ffffff" stroke-width="2"/>`,
    text(115, 116, "EMS", { size: 10, bold: true, fill: "#ffffff", anchor: "middle", noTranslate: true }),
    `  <circle cx="218" cy="70" r="7" fill="${GREEN}"/>`,
    text(232, 74, "Every needed", { size: 11 }),
    text(232, 88, "specialty on duty", { size: 11 }),
    `  <circle cx="218" cy="112" r="7" fill="${YELLOW}"/>`,
    text(232, 116, "Shows what is", { size: 11 }),
    text(232, 130, "missing; stays on", { size: 11 }),
    text(232, 144, "the map", { size: 11 }),
    text(212, 172, "One request goes to", { size: 11, bold: true }),
    text(212, 187, "every hospital that", { size: 11, bold: true }),
    text(212, 202, "meets the condition.", { size: 11, bold: true }),
  ].join("\n");
  return frame(2, "Match", body, "Step 2, Match: green hospitals have every needed specialty, yellow ones show what is missing, and one request goes to all that match.");
}

export function figureLock() {
  const slot = (x, label) =>
    [
      box(x, 66, 96, 46, "#e3f6ea", GREEN),
      text(x + 48, 86, label, { size: 11, anchor: "middle", bold: true }),
      text(x + 48, 102, "booked", { size: 11, anchor: "middle", fill: MUTED }),
    ].join("\n");
  const body = [
    text(18, 56, "First \u201cAccept\u201d books every needed doctor at once:", { size: 11 }),
    slot(18, "Neurosurgery"),
    slot(132, "Oral surgery"),
    slot(246, "Plastic surgery"),
    box(18, 124, 324, 34, "#f6f7f9", LINE),
    text(28, 145, "All or nothing: if one is missing, nothing is booked.", { size: 11 }),
    text(18, 180, "Other hospitals are withdrawn automatically.", { size: 11 }),
    text(18, 204, "Double assignments:", { size: 13, bold: true }),
    text(160, 204, "0", { size: 15, bold: true, fill: GREEN, noTranslate: true }),
  ].join("\n");
  return frame(3, "Lock", body, "Step 3, Lock: the first Accept books every needed doctor at once, or nothing; other hospitals are withdrawn; double assignments stay at 0.");
}

export const FIGURES = [
  { id: "1-tell", svg: figureTell },
  { id: "2-match", svg: figureMatch },
  { id: "3-lock", svg: figureLock },
];
