import { useState } from 'react';

export const weatherInputs = {
  Clear: [0, 0, 0],
  Rain: [1, 0, 0],
  Storm: [0, 1, 0],
  Snow: [0, 0, 1],
} as const;
export type Weather = keyof typeof weatherInputs;

export function useWeather() {
  const [weather, select] = useState<Weather>(() => {
    const saved = sessionStorage.getItem('garden-weather');
    return saved && Object.hasOwn(weatherInputs, saved) ? (saved as Weather) : 'Clear';
  });
  const picker = (
    <select aria-label="Weather" value={weather} onChange={(event) => {
      const name = event.currentTarget.value as Weather;
      if (!Object.hasOwn(weatherInputs, name)) return;
      select(name);
      sessionStorage.setItem('garden-weather', name);
    }}>
      {Object.keys(weatherInputs).map(name => <option key={name}>{name}</option>)}
    </select>
  );
  return { weather, picker };
}
