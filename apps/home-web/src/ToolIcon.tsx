import compact from '../../home-scene/plasma-compact.json';

// The web and Qt toolbars share the Mood’s small, single-stroke glyphs.
const paths = compact.tools;

export function ToolIcon({ name, label }: { name: keyof typeof paths; label: string }) {
  return (
    <span className="tool-icon">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={paths[name]} />
      </svg>
      <span className="tool-label">{label}</span>
    </span>
  );
}
