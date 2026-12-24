import { contactRequest } from './VisitContacts';

export function releaseTV(token: string, id: string) {
  void contactRequest(
    token,
    { op: 'tvLink', action: 'stop', id },
    AbortSignal.timeout(3000),
  ).catch(() => {});
}

// The call request has been consumed. Keep only the new waiting link
// alive. Only a click on the connected call can give its ID to controls.
export function waitForTV(
  token: string,
  id: string,
  current: () => boolean,
  ended: () => void,
) {
  const controller = new AbortController();
  const { signal } = controller;
  const start = Date.now();
  const clock = performance.now();
  let last = start;
  let tick = clock;
  let timer: number;
  function valid() {
    return (
      !signal.aborted &&
      current() &&
      !document.hidden &&
      Date.now() - start < 60000 &&
      performance.now() - clock < 60000 &&
      Date.now() - last < 8000 &&
      performance.now() - tick < 8000
    );
  }
  function retire() {
    controller.abort();
    window.clearTimeout(timer);
    window.clearTimeout(expiry);
    ended();
  }
  function stop() {
    if (signal.aborted) return;
    retire();
    releaseTV(token, id);
  }
  async function sync() {
    if (!valid()) return stop();
    try {
      const sent = Date.now();
      const when = performance.now();
      const { state } = await contactRequest<{ state: string }>(
        token,
        { op: 'tvLink', action: 'sync', id },
        AbortSignal.any([signal, AbortSignal.timeout(4000)]),
      );
      if (!valid() || state !== 'waitingControls') return stop();
      last = sent;
      tick = when;
      timer = window.setTimeout(sync, 1000);
    } catch {
      stop();
    }
  }
  const expiry = window.setTimeout(stop, 60000);
  window.addEventListener('pagehide', stop, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) stop();
    },
    { signal },
  );
  timer = window.setTimeout(sync, 0);
  return {
    stop,
    take() {
      if (!valid()) {
        stop();
        return;
      }
      retire();
      return id;
    },
  };
}
export type WaitingTV = ReturnType<typeof waitForTV>;
