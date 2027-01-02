import { renderToStaticMarkup } from 'react-dom/server';
import { LightingPicker, skyHour, type Lighting } from '../../../apps/home-web/src/GardenLighting';
import { lightingAt } from '../../../apps/home-web/src/Plasma';

const samples = [1.5, 3.75, 5.125, 6.4375, 7.125, 12.5, 18.5625, 19.875, 21.25, 23.0].map(hour => {
  const sky = lightingAt(hour);
  return [sky.first, sky.last, sky.blend(0, 1)];
});
console.log('HOME_SOLAR', JSON.stringify(samples));
const markup = renderToStaticMarkup(<LightingPicker mode="Local time" onChange={() => {}} />);
const labels = Array.from(markup.matchAll(/<option\b[^>]*>([^<]+)<\/option>/g), m => m[1] as Lighting);
const rows = [195, 1215].flatMap(minutes =>
  labels.map(mode => [minutes, mode, skyHour(mode, minutes / 60)]));
console.log('HOME_LIGHTING', JSON.stringify(rows));
