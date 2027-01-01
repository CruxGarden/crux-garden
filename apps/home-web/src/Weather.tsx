import { useState } from 'react';

export const weatherInputs = {
  Clear: [0, 0, 0],
  Rain: [1, 0, 0],
  Storm: [0, 1, 0],
  Snow: [0, 0, 1],
} as const;
export type Weather = keyof typeof weatherInputs;

export function useWeather(profile?: {weather?: Weather; save: (weather: Weather) => void; busy:boolean}) {
  const [local, select] = useState<Weather>(() => {
    const saved = sessionStorage.getItem('garden-weather');
    return saved && Object.hasOwn(weatherInputs, saved) ? (saved as Weather) : 'Clear';
  });
  const weather = profile ? profile.weather ?? 'Clear' : local;
  const picker = (
    <select aria-label="Weather" disabled={profile?.busy} value={weather} onChange={(event) => {
      const name = event.currentTarget.value as Weather;
      if (!Object.hasOwn(weatherInputs, name)) return;
      if (profile) return profile.save(name);
      select(name);
      sessionStorage.setItem('garden-weather', name);
    }}>
      {Object.keys(weatherInputs).map(name => <option key={name}>{name}</option>)}
    </select>
  );
  return { weather, picker };
}
