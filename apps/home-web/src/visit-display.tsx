// This standalone screen has no Home login. Claim one waiting-room link
// without loading the signed-in application, even on a reload.
import { createPortal } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';
import { VisitScreen } from './CallScreen';
import { lightingAt, surfaceStyle } from './Plasma';

const link = location.hash.slice(1);
history.replaceState(null, '', '/visit-display');
const now = new Date();
const light = lightingAt(now.getHours() + now.getMinutes() / 60);
const surface = document.querySelector('main')!;
surface.dataset.light = light.nearest;
for (const [name, value] of Object.entries(surfaceStyle(light, 'Clear')))
  if (name.startsWith('--')) surface.style.setProperty(name, String(value));
const view = { screen: window, surface };
type Stage =
  | 'prepared'
  | 'asking'
  | 'waiting'
  | 'request'
  | 'review'
  | 'closed';
function Display() {
  const [stage, show] = useState<Stage>();
  const [send, setSend] = useState<{
    act: (choice: 'ring' | 'ask' | 'decline' | 'leave') => void;
  }>();
  useEffect(() => {
    let ticket = '',
      finished = false,
      timer = 0;
    const close = () => {
      finished = true;
      clearTimeout(timer);
      show('closed');
    };
    async function request(action: string, key: string) {
      const result = await fetch('/visit-control/' + action, {
        method: 'POST',
        headers: { Authorization: 'Display ' + key },
        credentials: 'omit',
        keepalive: action === 'leave',
        signal: AbortSignal.timeout(4000),
      });
      if (!result.ok) throw Error();
      return result.json();
    }
    let choosing = false,
      sequence = 0;
    async function update(
      action: 'claim' | 'poll' | 'ring' | 'ask' | 'decline',
    ) {
      if (finished || choosing) return;
      const version = ++sequence;
      choosing = action !== 'poll';
      clearTimeout(timer);
      try {
        if (action === 'claim') {
          if (!/^[0-9a-f]{32}$/.test(link)) throw Error();
          ticket = (await request('claim', link)).ticket;
          choosing = false;
          if (!finished) void update('poll');
          return;
        }
        const result = await request(action, ticket);
        if (finished || version !== sequence) return;
        choosing = false;
        if (
          !['waiting', 'request', 'review', 'prepared', 'asking'].includes(
            result.stage,
          )
        )
          return close();
        show(result.stage);
        timer = window.setTimeout(() => void update('poll'), 750);
      } catch {
        if (version === sequence) leave();
      }
    }
    function leave() {
      if (!finished && ticket) void request('leave', ticket).catch(() => {});
      close();
    }
    window.addEventListener('pagehide', leave);
    setSend({
      act: (action) => (action === 'leave' ? leave() : void update(action)),
    });
    void update('claim');
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, []);
  if (!stage)
    return createPortal(<p role="status">Checking TV link…</p>, surface);
  if (stage === 'closed')
    return createPortal(
      <p role="status">TV link closed. Continue on the computer.</p>,
      surface,
    );
  return (
    <VisitScreen
      view={view}
      stage={stage}
      ring={stage === 'prepared' ? () => send?.act('ring') : undefined}
      ask={stage === 'request' ? () => send?.act('ask') : undefined}
      decline={stage === 'request' ? () => send?.act('decline') : undefined}
      close={() => send?.act('leave')}
    />
  );
}
createRoot(document.getElementById('display')!).render(<Display />);
