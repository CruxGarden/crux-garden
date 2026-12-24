// No Home token or owner bootstrap is available to the standalone TV trial.
import { createRoot } from 'react-dom/client';
import { Visit, moveVisitFocus } from './GardenVisit';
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
  const dialog =
    document.querySelector<HTMLDialogElement>('dialog.visit[open]');
  if (!dialog) return;
  event.preventDefault();
  moveVisitFocus(
    dialog,
    event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 1,
  );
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
