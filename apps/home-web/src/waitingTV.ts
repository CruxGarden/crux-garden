import { contactRequest } from './VisitContacts';

export function releaseTV(token: string, id: string) {
  void contactRequest(
    token,
    { op: 'tvLink', action: 'stop', id },
    AbortSignal.timeout(3000),
  ).catch(() => {});
}

// A signed visit and a call request each issue a different waiting ID.
// Only a private click on the next screen can consume that link.
export function waitForTV(
  token: string,
  id: string,
  current: () => boolean,
  ended: () => void,
  expected:
    | 'waitingControls'
    | 'waitingCall'
    | 'waitingGroupCall'
    | 'waitingGroup' = 'waitingControls',
) {
  const lifetime =
    expected === 'waitingCall' || expected === 'waitingGroupCall'
      ? 120000
      : 60000;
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
      Date.now() - start < lifetime &&
      performance.now() - clock < lifetime &&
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
      if (!valid() || state !== expected) return stop();
      last = sent;
      tick = when;
      timer = window.setTimeout(sync, 1000);
    } catch {
      stop();
    }
  }
  const expiry = window.setTimeout(stop, lifetime);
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
