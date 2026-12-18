import { renderToStaticMarkup } from 'react-dom/server';
import { LightingPicker, skyHour, type Lighting } from '../../../apps/home-web/src/GardenLighting';

const markup = renderToStaticMarkup(<LightingPicker mode="Local time" onChange={() => {}} />);
const labels = Array.from(markup.matchAll(/<option\b[^>]*>([^<]+)<\/option>/g), m => m[1] as Lighting);
const rows = [195, 1215].flatMap(minutes =>
  labels.map(mode => [minutes, mode, skyHour(mode, minutes / 60)]));
console.log('HOME_LIGHTING', JSON.stringify(rows));
