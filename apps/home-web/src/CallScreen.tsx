import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// A second display on the owner's computer, never a second signed-in Home.
// Opening a normal child window copies sessionStorage, even for about:blank.
// Withhold the owner key synchronously and restore it even if popups are blocked.
function openScreen() {
  const key = sessionStorage.getItem('home');
  if (!key) throw Error();
  let screen: Window | null = null;
  try {
    try {
      sessionStorage.removeItem('home');
      screen = window.open(
        'about:blank',
        '_blank',
        'popup,width=960,height=600',
      );
    } finally {
      sessionStorage.setItem('home', key);
    }
    if (!screen) throw Error();
    screen.opener = null;
    if (screen.opener || screen.sessionStorage.getItem('home')) throw Error();
    const doc = screen.document;
    doc.title = 'Crux Garden call';
    doc.documentElement.lang = 'en';
    // Reuse the already loaded Home theme. An established call can keep
    // working even when the local service is restarting.
    const href = new URL('/home.css', location.origin).href;
    const theme = Array.from(document.styleSheets).find(
      (sheet) => sheet.href === href,
    );
    if (theme && doc.defaultView && 'adoptedStyleSheets' in doc) {
      const sheet = new doc.defaultView.CSSStyleSheet();
      sheet.replaceSync(
        Array.from(theme.cssRules, (rule) => rule.cssText).join('\n'),
      );
      doc.adoptedStyleSheets = [sheet];
    } else {
      const style = doc.createElement('link');
      style.rel = 'stylesheet';
      style.href = href;
      doc.head.append(style);
    }
    const surface = doc.createElement('main');
    surface.className = 'call-screen';
    const mood = document.querySelector('main');
    if (mood) {
      if (mood.dataset.light) surface.dataset.light = mood.dataset.light;
      for (const name of mood.style)
        if (name.startsWith('--'))
          surface.style.setProperty(name, mood.style.getPropertyValue(name));
    }
    doc.body.append(surface);
    return { screen, surface };
  } catch {
    screen?.close();
    throw Error();
  }
}

type Controls = {
  picture?: MediaStreamTrack;
  muted: boolean;
  cameraOn: boolean;
  mute: () => void;
  audioOnly?: () => void;
  end: () => void;
};

function Picture({ track }: { track: MediaStreamTrack }) {
  const player = useRef<HTMLVideoElement>(null);
  const [blocked, flag] = useState(false);
  function play() {
    void player.current?.play().then(
      () => flag(false),
      () => flag(true),
    );
  }
  useLayoutEffect(() => {
    const el = player.current!;
    // Audio stays at the original player so there is no double playback.
    el.srcObject = new MediaStream([track]);
    play();
    return () => {
      el.pause();
      el.srcObject = null;
    };
  }, [track]);
  return (
    <>
      <video ref={player} muted playsInline aria-label="Other Garden" />
      {blocked && <button onClick={play}>Show video</button>}
    </>
  );
}

function FullScreen({ surface }: { surface: HTMLElement }) {
  const doc = surface.ownerDocument;
  const [full, setFull] = useState(false);
  const [failed, report] = useState(false);
  useLayoutEffect(() => {
    function changed() {
      setFull(doc.fullscreenElement === surface);
    }
    doc.addEventListener('fullscreenchange', changed);
    return () => doc.removeEventListener('fullscreenchange', changed);
  }, [doc, surface]);
  if (!doc.fullscreenEnabled) return null;
  async function toggle() {
    report(false);
    try {
      if (doc.fullscreenElement === surface) await doc.exitFullscreen();
      else await surface.requestFullscreen();
    } catch {
      report(true);
    }
  }
  return (
    <>
      <button onClick={() => void toggle()}>
        {full ? 'Exit full screen' : 'Full screen'}
      </button>
      {failed && (
        <span role="alert">Use your browser to resize this window.</span>
      )}
    </>
  );
}

export function CallScreen({
  picture,
  muted,
  cameraOn,
  mute,
  audioOnly,
  end,
}: Controls) {
  const [view, setView] = useState<ReturnType<typeof openScreen>>();
  const [blocked, report] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  const endRef = useRef(end);
  useLayoutEffect(() => {
    endRef.current = end;
  });

  useLayoutEffect(() => {
    if (!view) return;
    const { screen, surface } = view;
    const finish = () => endRef.current();
    const doc = surface.ownerDocument;
    const keys = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (
        (e.key === 'Escape' && !doc.fullscreenElement) ||
        e.key === 'Backspace' ||
        e.key === 'BrowserBack'
      ) {
        e.preventDefault();
        if (!e.repeat) finish();
      }
      if (e.repeat && ['Enter', ' '].includes(e.key)) e.preventDefault();
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key))
        return;
      e.preventDefault();
      const stops = Array.from(
        surface.querySelectorAll<HTMLElement>('p,button:enabled'),
      );
      const at = stops.findIndex((el) => el === doc.activeElement);
      const step = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1;
      stops[at < 0 ? 0 : (at + stops.length + step) % stops.length]?.focus();
    };
    screen.addEventListener('keydown', keys);
    screen.addEventListener('pagehide', finish);
    // A browser may close the window without delivering pagehide.
    const timer = window.setInterval(() => {
      if (screen.closed) finish();
    }, 500);
    return () => {
      clearInterval(timer);
      if (screen.closed) return;
      try {
        screen.removeEventListener('keydown', keys);
        screen.removeEventListener('pagehide', finish);
        if (screen.document === doc) screen.close();
      } catch {
        /* The window left the call document. */
      }
    };
  }, [view]);
  useLayoutEffect(() => {
    if (
      view &&
      !view.surface.contains(view.surface.ownerDocument.activeElement)
    )
      status.current?.focus();
  }, [view, muted, picture]);

  if (!view)
    return (
      <details>
        <summary>Second screen</summary>
        <p>
          Use an extended display. Move just the call window to your TV. Audio
          plays through this computer. Closing the window ends the call.
        </p>
        <button
          type="button"
          onClick={() => {
            try {
              setView(openScreen());
            } catch {
              report(true);
            }
          }}
        >
          Open call window
        </button>
        {blocked && (
          <p role="alert">Allow pop-ups for this Home or continue here.</p>
        )}
      </details>
    );
  const { surface } = view;
  return (
    <>
      <p>Second screen on · Closing the call window ends this call.</p>
      {createPortal(
        <>
          {picture && <Picture track={picture} />}
          <div>
            <p tabIndex={-1} ref={status} role="status">
              {picture ? 'Video call' : 'Audio call'} ·{' '}
              {muted ? 'Muted' : 'Mic on'}
              {picture && (cameraOn ? ' · Camera on' : ' · Camera paused')}
            </p>
            <FullScreen surface={surface} />
            {!muted && <button onClick={mute}>Mute</button>}
            {picture && audioOnly && (
              <button onClick={audioOnly}>Switch to audio</button>
            )}
            <button onClick={end}>End call</button>
          </div>
        </>,
        surface,
      )}
    </>
  );
}
