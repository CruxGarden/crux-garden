import { useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

// A route owns a surface, never the scene behind it. Destinations awaiting
// Home can opt in via data-route-pending. Bound the wait so a slow owner
// still shows its loading state and never holds up Back or an error.
const surface = '[data-route-surface]';
const pending = '[data-route-pending=true]';
const loadingBudget = 180;

function settled() {
  if (!document.querySelector(pending)) return;
  return new Promise<void>((resolve) => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector(pending)) done();
    });
    const timeout = window.setTimeout(done, loadingBudget);
    function done() {
      window.clearTimeout(timeout);
      observer.disconnect();
      resolve();
    }
    observer.observe(document.body, {
      subtree: true, childList: true, attributeFilter: ['data-route-pending'],
    });
  });
}

// On older engines animate one live surface in sequence. Never duplicate
// a private page. Superseding a route cancels its exit and pending update.
let active: { skipTransition(): void } | undefined;

async function sequential(node: HTMLElement, commit: () => void) {
  const frame = (phase: 'out' | 'in') => {
    node.dataset.routeFrame = phase;
    return node.getAnimations().find(animation =>
      animation instanceof CSSAnimation && animation.animationName === (phase === 'out' ? 'depart' : 'arrive'));
  };
  const journey = { skipTransition() { delete node.dataset.routeFrame; } };
  active = journey;
  try {
    await frame('out')?.finished.catch(() => {});
    if (active !== journey) return;
    flushSync(commit);
    await settled();
    if (active === journey && node.isConnected)
      await frame('in')?.finished.catch(() => {});
  } finally {
    if (active === journey) {
      journey.skipTransition();
      active = undefined;
    }
  }
}

export function changeRoute(commit: () => void) {
  active?.skipTransition();
  active = undefined;
  const node = typeof document !== 'undefined' && document.querySelector<HTMLElement>(surface);
  if (!node || document.hidden ||
      !window.matchMedia('(prefers-reduced-motion: no-preference)').matches ||
      document.querySelector('dialog[open]')) {
    commit();
    return;
  }

  // Only the two workspace frames crossfade. Never clone live forms,
  // permissions, media streams or session state into a second DOM tree.
  if (typeof document.startViewTransition === 'function') {
    const transition = document.startViewTransition(async () => {
      flushSync(commit);
      await settled();
    });
    active = transition;
    // Skipped transitions reject ready, but still run their update.
    void transition.ready.catch(() => {});
    void transition.finished.catch(() => {}).finally(() => {
      if (active === transition) active = undefined;
    });
    return;
  }
  if (typeof node.getAnimations === 'function' && typeof CSSAnimation !== 'undefined') void sequential(node, commit);
  else commit();
}

// Interpolate a live view in place when input must keep reaching its
// controls. A View Transition snapshot would swallow the next pointerdown.
// Reverse from the current frame and follow the same clock as page changes.
export function useRouteProgress(active: boolean) {
  const target = Number(active);
  const current = useRef(target);
  const [progress, setProgress] = useState(target);
  useLayoutEffect(() => {
    const from = current.current;
    if (from === target) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const duration = Number(getComputedStyle(document.documentElement).getPropertyValue('--route-ms'));
    const start = performance.now();
    let frame = 0;
    function update() {
      const t = reduced.matches || document.hidden || !(duration > 0)
        ? 1
        : Math.min(1, (performance.now() - start) / duration);
      current.current = target + (from - target) * (1 - t) ** 3;
      setProgress(current.current);
      if (t < 1) frame = requestAnimationFrame(update);
    }
    update();
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return progress;
}
