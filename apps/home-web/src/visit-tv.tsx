// No Home token or owner bootstrap is available to the standalone TV trial.
import { createRoot } from 'react-dom/client';
import { Visit } from './GardenVisit';
import { Plasma, lightingAt, surfaceStyle } from './Plasma';
import './home.css';

const now = new Date();
const sky = lightingAt(now.getHours() + now.getMinutes() / 60);
const root = createRoot(document.getElementById('visit')!);
function exit() {
  root.unmount();
  document.title = 'Visit ended';
}
// Keep text editing keys native. Vertical arrows step through the controls
// in reading order, even when accepting a call just replaced the buttons.
document.addEventListener('keydown', (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing)
    return;
  // A held remote OK must not activate the next control after a state change.
  if (
    event.key === 'Enter' &&
    event.repeat &&
    event.target instanceof HTMLButtonElement
  ) {
    event.preventDefault();
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft'].includes(event.key))
    return;
  const active = document.activeElement;
  if (
    (active instanceof HTMLTextAreaElement ||
      active instanceof HTMLInputElement) &&
    (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
  )
    return;
  const controls = Array.from(
    document.querySelectorAll<HTMLElement>(
      'dialog button:enabled,dialog summary,dialog input:enabled,dialog textarea:enabled',
    ),
  ).filter((e) => e.checkVisibility());
  const current = controls.findIndex((e) => e === active);
  const backwards = event.key === 'ArrowUp' || event.key === 'ArrowLeft';
  const next = current < 0 ? 0 : current + (backwards ? -1 : 1);
  if (controls.length) {
    event.preventDefault();
    controls[(next + controls.length) % controls.length]?.focus();
  }
});
root.render(
  <main
    data-light={sky.nearest}
    style={surfaceStyle(sky, 'Clear')}
    className="tv-visit"
  >
    <Plasma light={sky.scene} weather="Clear" />
    <Visit leave={exit} />
  </main>,
);
