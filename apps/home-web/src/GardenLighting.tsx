const choices = [
  ['Local time', null], ['Dawn', 5.75], ['Daylight', 12.5],
  ['Twilight', 19.25], ['Evening', 20.5], ['Night', 22], ['Midnight', 0],
] as const;

export type Lighting = (typeof choices)[number][0];

export function skyHour(mode: Lighting, localHour: number) {
  return choices.find(([label]) => label === mode)?.[1] ?? localHour;
}

export function LightingPicker({ mode, onChange, disabled }: {
  mode: Lighting;
  disabled?: boolean;
  onChange: (mode: Lighting) => void;
}) {
  return (
    <select disabled={disabled} aria-label="Lighting" value={mode} onChange={event => {
      const choice = choices[event.currentTarget.selectedIndex];
      if (choice) onChange(choice[0]);
    }}>
      {choices.map(([label]) => <option key={label} value={label}>{label}</option>)}
    </select>
  );
}
