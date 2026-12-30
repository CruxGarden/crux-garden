import { useEffect, useRef, useState } from 'react';
import {
  lightRequest,
  resolveLight,
  temperature,
  timerRequest,
} from '../../home-desktop/garden-view/GyroRequests.js';
import type { Lamp, Thermostat } from './Household';

// Only use browsers that explicitly support on-device recognition. Never
// request a download, fall back to a cloud recognizer or start on page load.
interface LocalSpeech {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  abort(): void;
  onresult: (e: {
    results: { isFinal: boolean; 0: { transcript: string } }[];
  }) => void;
  onerror: () => void;
  onend: () => void;
}
interface Recognizer {
  new (): LocalSpeech;
  available?(options: {
    langs: string[];
    processLocally: true;
  }): Promise<string>;
}
const fallback =
  'On-device English speech is unavailable. Type your request or use the manual controls.';
const missed =
  'No request heard. Check microphone access or type your request.';

function listen(done: (text: string, message: string) => void) {
  const scope = window as Window & {
    SpeechRecognition?: Recognizer;
    webkitSpeechRecognition?: Recognizer;
  };
  const Recognition = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
  let closed = false;
  let speech: LocalSpeech | undefined;
  const timeout = window.setTimeout(() => finish('', missed), 15000);
  function finish(text = '', message = '', cancelled = false) {
    if (closed) return;
    closed = true;
    window.clearTimeout(timeout);
    try {
      speech?.abort();
    } finally {
      if (!cancelled) done(text, message);
    }
  }
  async function begin() {
    const lang = 'en-US';
    if (
      !Recognition?.available ||
      (await Recognition.available({ langs: [lang], processLocally: true })) !==
        'available'
    )
      return finish('', fallback);
    if (closed || document.hidden) return finish();
    speech = new Recognition();
    if (!('processLocally' in speech)) return finish('', fallback);
    speech.processLocally = true;
    if (!speech.processLocally) return finish('', fallback);
    speech.lang = lang;
    speech.continuous = false;
    speech.interimResults = false;
    speech.onend = speech.onerror = () => finish('', missed);
    speech.onresult = ({ results }) => {
      const result = results[0];
      if (!result?.isFinal) return;
      const text = result[0].transcript.trim();
      if (!text || text.length > 240) return finish('', missed);
      finish(text);
    };
    speech.start();
  }
  void begin().catch(() => finish('', fallback));
  return () => finish('', '', true);
}

type LocalRequest =
  | { startTimer: (seconds: number, label: string) => void }
  | {
      devices: Thermostat[];
      lamps: Lamp[];
      switchLamp: (id: string, on: boolean) => void;
      label: (device: Lamp) => string;
      set: (id: string, target: number) => void;
    };

export function GyroRequest(props: LocalRequest & { askOnOpen: React.RefObject<boolean> }) {
  const form = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!props.askOnOpen.current || !form.current) return;
    props.askOnOpen.current = false;
    form.current.open = true;
    form.current.querySelector('input')?.focus();
  }, [props.askOnOpen]);
  const timerMode = 'startTimer' in props;
  const [text, draft] = useState('');
  const [message, tell] = useState('');
  const [listening, active] = useState(false);
  const [review, show] = useState(false);
  const cancel = useRef<(() => void) | undefined>(undefined);
  function reset() {
    cancel.current?.();
    active(false);
    draft('');
    tell('');
    show(false);
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden) reset();
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', reset);
    return () => {
      cancel.current?.();
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('pagehide', reset);
    };
  }, []);
  const timer = review && timerMode ? timerRequest(text) : null;
  const light = review && !timerMode ? lightRequest(text) : null;
  const lamp =
    !timerMode && light && 'on' in light
      ? resolveLight(light, props.lamps)
      : null;
  const parsed = review && !timerMode ? temperature(text) : null;
  const request = parsed && 'target' in parsed ? parsed : null;
  const choices =
    request && !timerMode
      ? props.devices.filter((d) => {
          if (
            !d.adjustable ||
            !d.unit ||
            d.state === 'unavailable' ||
            d.target === null ||
            d.min === null ||
            d.max === null ||
            !d.step ||
            d.step <= 0 ||
            request.target < d.min ||
            request.target > d.max ||
            (request.unit && request.unit !== d.unit) ||
            (request.name &&
              request.name.toLowerCase() !== d.name.toLowerCase() &&
              request.name.toLowerCase() !== d.id.toLowerCase())
          )
            return false;
          const steps = (request.target - d.min) / d.step;
          return Math.abs(steps - Math.round(steps)) <= 1e-7;
        })
      : [];
  return (
    <details
      ref={form}
      onToggle={(event) => {
        if (!event.currentTarget.open) reset();
      }}
    >
      <summary>
        {timerMode ? 'Ask Gyro to set a timer' : 'Ask Gyro about Smart Home'}
      </summary>
      <p>
        {timerMode
          ? 'Try “Gyro, set a one-hour timer”. Keep Home open for the alert.'
          : [
              props.lamps.length
                ? 'Try “Turn on the Study light”. Use the name of one light below.'
                : '',
              props.devices.length
                ? 'For a thermostat, try “Set the temperature to 70 degrees”.'
                : '',
            ]
              .filter(Boolean)
              .join(' ')}{' '}
        Speech uses on-device English recognition.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!listening) show(true);
        }}
      >
        <label>
          {timerMode ? 'Timer request' : 'Smart Home request'}
          <input
            required
            maxLength={240}
            autoComplete="off"
            value={text}
            disabled={listening}
            onChange={(event) => {
              draft(event.target.value);
              show(false);
              tell('');
            }}
          />
        </label>
        <div className="actions">
          <button
            type="button"
            onClick={() => {
              reset();
              if (listening) return;
              active(true);
              cancel.current = listen((result, error) => {
                active(false);
                draft(result);
                tell(error);
              });
            }}
          >
            {listening ? 'Stop listening' : 'Speak'}
          </button>
          <button disabled={listening || !text.trim()}>Review</button>
        </div>
      </form>
      <p role="status">{listening ? 'Listening…' : message}</p>
      {review &&
        (timerMode ? (
          timer && 'seconds' in timer ? (
            <div className="actions">
              <button
                type="button"
                onClick={() => {
                  reset();
                  props.startTimer(timer.seconds, timer.label);
                }}
              >
                Start timer · {timer.label}
              </button>
              <button type="button" onClick={reset}>
                Cancel
              </button>
            </div>
          ) : (
            <p>Choose one duration from one second to 24 hours.</p>
          )
        ) : light ? (
          lamp && 'on' in light ? (
            <div className="actions">
              <button
                type="button"
                className="primary"
                onClick={() => {
                  reset();
                  props.switchLamp(lamp.id, light.on);
                }}
              >
                Turn {light.on ? 'on' : 'off'} {props.label(lamp)}
              </button>
              <button type="button" onClick={reset}>
                Cancel
              </button>
            </div>
          ) : (
            <p>Name one available light and say on or off.</p>
          )
        ) : !request ? (
          <p>Ask for one light or one thermostat at a time.</p>
        ) : choices.length === 0 ? (
          <p>Check the thermostat name, unit and available targets below.</p>
        ) : (
          <div className="actions">
            {choices.map((device) => (
              <button
                key={device.id}
                type="button"
                className="primary"
                onClick={() => {
                  reset();
                  props.set(device.id, request.target);
                }}
              >
                Set {props.label(device)} to {request.target}
                {device.unit}
              </button>
            ))}
            <button type="button" onClick={reset}>
              Cancel
            </button>
          </div>
        ))}
    </details>
  );
}
