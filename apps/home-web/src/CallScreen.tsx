import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

// A second display on the owner's computer, never a second signed-in Home.
// Opening a normal child window copies sessionStorage, even for about:blank.
// Withhold the owner key synchronously and restore it even if popups are blocked.
export function openScreen() {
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
  initial?: ReturnType<typeof openScreen>;
  waiting?: Waiting;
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
  const [full, setFull] = useState(doc.fullscreenElement === surface);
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

type Kind = 'audio' | 'video';
type Waiting = {
  phase: 'idle' | 'incoming' | 'outgoing' | 'connecting';
  kind?: Kind;
  attempt: number;
  voiceOnly: boolean;
  approve: (kind: Kind) => void;
};

// The shared screen can ask for a call, never authorize one. Only render
// the approval action in the original, private document. Tie it to the
// exact offer so a new incoming call cannot reuse an outgoing choice.
function WaitingRoom({
  stage,
  surface,
  end,
}: {
  stage: Waiting;
  surface: HTMLElement;
  end: () => void;
}) {
  const [request, choose] = useState<Kind>();
  const incoming = stage.phase === 'incoming';
  const choosing = incoming || stage.phase === 'idle';
  const status = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (!surface.contains(surface.ownerDocument.activeElement))
      status.current?.focus();
  }, [request, surface]);
  const label = incoming
    ? 'Incoming ' + stage.kind + ' call'
    : stage.phase === 'idle'
      ? 'Choose a call'
      : stage.phase === 'outgoing'
        ? 'Calling…'
        : 'Connecting…';
  return (
    <>
      {choosing && request && (
        <>
          <p>
            TV requests {request}. Allow this computer’s{' '}
            {request === 'video' ? 'microphone and camera' : 'microphone'} for
            this call?
          </p>
          <button
            type="button"
            onClick={() => {
              if (
                !surface.isConnected ||
                surface.ownerDocument.defaultView?.closed
              )
                return end();
              stage.approve(request);
            }}
          >
            {incoming ? 'Answer with ' : 'Start '}
            {request} on TV
          </button>
        </>
      )}
      <button type="button" onClick={end}>
        {incoming
          ? 'Decline call'
          : choosing
            ? 'Close TV window'
            : 'Cancel call'}
      </button>
      {createPortal(
        <div>
          <p role="status" tabIndex={-1} ref={status}>
            {choosing && request
              ? 'Waiting for approval on the computer'
              : label}
          </p>
          <FullScreen surface={surface} />
          {choosing && !request && (
            <>
              {(!incoming || stage.kind === 'audio' || stage.voiceOnly) && (
                <button onClick={() => choose('audio')}>
                  {incoming && stage.kind === 'video'
                    ? 'Request audio only'
                    : 'Request audio'}
                </button>
              )}
              {(!incoming || stage.kind === 'video') && (
                <button onClick={() => choose('video')}>Request video</button>
              )}
            </>
          )}
          <button onClick={end}>
            {incoming ? 'Decline' : choosing ? 'Close' : 'Cancel call'}
          </button>
        </div>,
        surface,
      )}
    </>
  );
}

// Scope controller input to the call window. Require a neutral reading
// after focus changes or a new controller. Holding Select across a change
// of controls must never decline a call, switch media or hang up.
function watchController(
  screen: Window,
  move: (step: number) => void,
  select: () => void,
  back: () => void,
) {
  const doc = screen.document;
  let armed = false;
  let frame: number;
  const reset = () => {
    armed = false;
  };
  function read() {
    frame = screen.requestAnimationFrame(read);
    if (doc.hidden || !doc.hasFocus()) return reset();
    let pads: (Gamepad | null)[];
    try {
      pads = screen.navigator.getGamepads();
    } catch {
      screen.cancelAnimationFrame(frame);
      return;
    }
    const pad = pads.find((p) => p?.connected && p.mapping === 'standard');
    if (!pad) return reset();
    const pressed = [0, 1, 12, 13, 14, 15].filter(
      (index) => pad.buttons[index]?.pressed,
    );
    const ready = armed;
    armed = pressed.length === 0;
    if (!ready || pressed.length !== 1) return;
    switch (pressed[0]) {
      case 0:
        return select();
      case 1:
        return back();
      case 12:
      case 14:
        return move(-1);
      case 13:
      case 15:
        return move(1);
    }
  }
  screen.addEventListener('blur', reset);
  screen.addEventListener('gamepadconnected', reset);
  screen.addEventListener('gamepaddisconnected', reset);
  frame = screen.requestAnimationFrame(read);
  return () => {
    if (screen.closed) return;
    screen.cancelAnimationFrame(frame);
    screen.removeEventListener('blur', reset);
    screen.removeEventListener('gamepadconnected', reset);
    screen.removeEventListener('gamepaddisconnected', reset);
  };
}

export type Display = ReturnType<typeof openScreen>;

export function isOpen(view: Display) {
  try {
    return (
      !view.screen.closed &&
      view.screen.document === view.surface.ownerDocument &&
      view.surface.isConnected
    );
  } catch {
    return false;
  }
}

export function closeScreen(view?: Display) {
  if (view && isOpen(view)) view.screen.close();
}

// Listening, verification and the live call can use the same window.
// Release input listeners between stages without closing the display.
function useScreenControls(view: Display | undefined, end: () => void) {
  const endRef = useRef(end);
  useLayoutEffect(() => {
    endRef.current = end;
  });

  useLayoutEffect(() => {
    if (!view) return;
    if (!isOpen(view)) {
      endRef.current();
      return;
    }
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
      move(e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1);
    };
    const move = (step: number) => {
      const stops = Array.from(
        surface.querySelectorAll<HTMLElement>('p,button:enabled'),
      );
      const at = stops.findIndex((el) => el === doc.activeElement);
      stops[at < 0 ? 0 : (at + stops.length + step) % stops.length]?.focus();
    };
    const stopController = watchController(
      screen,
      move,
      () => {
        const target = doc.activeElement;
        if (target?.matches('button:enabled') && surface.contains(target))
          (target as HTMLButtonElement).click();
      },
      finish,
    );
    screen.addEventListener('keydown', keys);
    screen.addEventListener('pagehide', finish);
    // A browser may close the window without delivering pagehide.
    const timer = window.setInterval(() => {
      if (!isOpen(view)) finish();
    }, 500);
    return () => {
      clearInterval(timer);
      if (screen.closed) return;
      try {
        stopController();
        screen.removeEventListener('keydown', keys);
        screen.removeEventListener('pagehide', finish);
      } catch {
        /* The window left the call document. */
      }
    };
  }, [view]);
}

// Only generic states cross to the secondary screen. Names, digits, codes
// and acceptance controls belong exclusively to the signed-in browser.
export function VisitScreen({
  view,
  stage,
  ask,
  decline,
  close,
}: {
  view: Display;
  stage:
    'waiting' | 'request' | 'review' | 'connecting' | 'compare' | 'confirming';
  ask?: () => void;
  decline?: () => void;
  close: () => void;
}) {
  const message = {
    waiting: 'Waiting for a visit',
    request: 'Incoming visit request',
    review: 'Waiting for approval on the computer',
    connecting: 'Connecting…',
    compare: 'Compare numbers on the computer',
    confirming: 'Waiting for the other person…',
  }[stage];
  const status = useRef<HTMLParagraphElement>(null);
  useScreenControls(view, close);
  useLayoutEffect(() => {
    status.current?.focus();
  }, [view, stage]);
  return createPortal(
    <div>
      <p tabIndex={-1} ref={status} role="status">
        {message}
      </p>
      <FullScreen surface={view.surface} />
      {decline && (
        <button key="decline" onClick={decline}>
          Decline visit
        </button>
      )}
      {ask && (
        <button key="ask" onClick={ask}>
          Ask owner
        </button>
      )}
      <button key="close" onClick={close}>
        Close TV window
      </button>
    </div>,
    view.surface,
  );
}

export function CallScreen({
  initial,
  waiting,
  picture,
  muted,
  cameraOn,
  mute,
  audioOnly,
  end,
}: Controls) {
  const [view, setView] = useState(initial);
  const [blocked, report] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  useScreenControls(view, end);
  useLayoutEffect(() => () => closeScreen(view), [view]);
  useLayoutEffect(() => {
    if (
      view &&
      !view.surface.contains(view.surface.ownerDocument.activeElement)
    )
      status.current?.focus();
  }, [view, muted, picture, waiting?.phase]);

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
  if (waiting)
    return (
      <WaitingRoom
        key={waiting.attempt + waiting.phase}
        surface={surface}
        stage={waiting}
        end={end}
      />
    );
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
