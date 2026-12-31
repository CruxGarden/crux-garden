import figures from '../../home-scene/plasma-icons.json';

export type PlasmaItem = {
  garden: boolean;
  role?: string;
  builder?: string;
  symbol?: string;
};

// Share one set of paint servers across the whole shelf. The rim uses the
// 100-unit artwork space so even horizontal and vertical strokes catch light.
export function PlasmaFinishes() {
  return (
    <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
      <defs>
        <linearGradient id="plasma-rim" gradientUnits="userSpaceOnUse" x1="16" y1="10" x2="76" y2="94">
          <stop stopColor="var(--ink)" />
          <stop offset=".23" stopColor="var(--plasma-cool)" />
          <stop offset=".44" stopColor="var(--ink)" />
          <stop offset=".68" stopColor="var(--plasma-warm)" />
          <stop offset=".87" stopColor="var(--quiet)" />
          <stop offset="1" stopColor="var(--plasma-cool)" />
        </linearGradient>
        <linearGradient id="plasma-body" x1=".2" y1="0" x2=".73" y2="1">
          <stop stopColor="var(--ink)" stopOpacity=".52" />
          <stop offset=".25" stopColor="var(--plasma-cool)" stopOpacity=".27" />
          <stop offset=".48" stopColor="var(--active)" stopOpacity=".09" />
          <stop offset=".8" stopColor="var(--field)" stopOpacity=".46" />
          <stop offset="1" stopColor="var(--plasma-warm)" stopOpacity=".4" />
        </linearGradient>
        <linearGradient id="plasma-fold" x2=".85" y2="1">
          <stop stopColor="var(--ink)" />
          <stop offset=".5" stopColor="var(--plasma-warm)" stopOpacity=".55" />
          <stop offset="1" stopColor="var(--active)" stopOpacity=".2" />
        </linearGradient>
        <radialGradient id="plasma-pearl" cx=".36" cy=".3" r=".74">
          <stop stopColor="var(--ink)" />
          <stop offset=".22" stopColor="var(--ink)" />
          <stop offset=".57" stopColor="var(--plasma-cool)" />
          <stop offset=".84" stopColor="var(--hover)" />
          <stop offset="1" stopColor="var(--plasma-warm)" />
        </radialGradient>
      </defs>
    </svg>
  );
}

const fills: Record<string, string> = {
  body: 'url(#plasma-body)',
  fold: 'url(#plasma-fold)',
  light: 'var(--ink)',
  shade: 'color-mix(in srgb, var(--field) 66%, transparent)',
  line: 'none',
};

// Artwork never selects an action. Home supplies the role or Builder kind,
// and filtered Files rows may have only the compact visual symbol.
export function PlasmaIcon({ item }: { item: PlasmaItem | 'atlas' }) {
  const kind = item === 'atlas' ? item :
    item.role || item.builder || item.symbol || (item.garden ? 'folder' : 'file');
  const symbol = Object.hasOwn(figures, kind) ? kind as keyof typeof figures : 'generic';
  return (
    <svg className="atlas-bloom" data-symbol={symbol} aria-hidden="true" viewBox="0 0 100 100"
      strokeLinecap="round" strokeLinejoin="round" stroke="url(#plasma-rim)">
      {figures[symbol].map((part, i) => 'd' in part ? (
        <path key={i} d={part.d} fill={fills[part.finish]}
          strokeWidth={`calc(${part.width} * var(--plasma-weight, 1))`} />
      ) : (
        <circle key={i} cx={part.x} cy={part.y} r={part.r}
          fill="url(#plasma-pearl)" stroke="var(--ink)" strokeWidth="1.2" />
      ))}
    </svg>
  );
}
