import { FIGURES } from "@/lib/figures.mjs";

// "How it works": three figures at the top of the page, collapsible.
// The SVG strings are static, written in lib/figures.mjs (no user input), and rendered
// inline so the text stays readable for screen readers and browser translators.
// The same strings are exported to docs/ by scripts/export-figures.mjs.
export default function HowItWorks() {
  return (
    <details className="card how" open>
      <summary>
        <strong>How it works</strong>
        <span className="muted"> (tap to hide or show)</span>
      </summary>
      <div className="how-grid">
        {FIGURES.map((f) => (
          <div key={f.id} className="how-figure" dangerouslySetInnerHTML={{ __html: f.svg() }} />
        ))}
      </div>
    </details>
  );
}
