import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { type HostReview, hostUploadMbps } from './hostReview';
import { uploadPlan } from './uploadPlan';

type Props = { review: HostReview; names: string[]; seat: number };

const testStatus = {
  asking: 'Allow a short connection test?',
  waiting: 'Waiting for everyone to allow the test…',
  running: 'Testing the connection…',
  passed: 'Connection test passed',
  failed: 'Connection test failed',
  declined: 'Connection test declined',
};

const uploadStatus = {
  asking: 'Allow a separate upload check?',
  waiting: 'Waiting for everyone to allow the upload check…',
  running: 'Checking upload…',
  passed: 'Upload check passed',
  failed: 'Could not verify upload',
  declined: 'Upload check declined',
};

// Round up to the nearest hundredth of a decimal MB.
const megabytes = (bytes: number) => Math.ceil(bytes / 10_000) / 100;

function Choices({
  review,
  names,
  seat,
  id,
  video,
}: Props & { id: string; video: boolean }) {
  const [allowed, choose] = useState<number[]>([]);
  const [upload, edit] = useState('');
  const volunteer = allowed.includes(seat);
  const estimate = hostUploadMbps(names.length, video);
  const speed = Number(upload);
  const known = Number.isFinite(speed) && speed > 0;

  return (
    <>
      <p>
        A host would need about {estimate} Mbps of upload to forward everyone’s
        {video ? ' sound and video with all cameras on' : ' sound'}. Only a
        volunteer everyone allows can qualify.
      </p>
      <p>The organizer sees each list. Your upload speed stays on this Home.</p>
      <fieldset>
        <legend>Who would you allow to host?</legend>
        {names.map((name, i) => (
          <label key={i}>
            <input
              type="checkbox"
              checked={allowed.includes(i)}
              onChange={(e) => {
                if (i === seat) edit('');
                choose(
                  e.target.checked
                    ? [...allowed, i]
                    : allowed.filter((n) => n !== i),
                );
              }}
            />
            {i === seat ? (
              'Volunteer this Home'
            ) : (
              <>
                Allow <bdi>{name}</bdi> to host
              </>
            )}
          </label>
        ))}
      </fieldset>
      {volunteer && (
        <>
          <label>
            Available upload (Mbps)
            <input
              type="number"
              autoComplete="off"
              min="0"
              step="any"
              required
              value={upload}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          {!known ? (
            <p>Enter a known upload speed above zero or stop volunteering.</p>
          ) : speed < estimate ? (
            <p role="status">
              Below the estimate. This Home won’t qualify. Your other choices
              still count.
            </p>
          ) : null}
        </>
      )}
      <button
        type="button"
        disabled={!allowed.length || (volunteer && !known)}
        onClick={() =>
          review.submit(id, allowed, volunteer ? speed : undefined)
        }
      >
        Share choices
      </button>
      <button type="button" onClick={() => review.submit(id, [])}>
        Allow no hosts
      </button>
    </>
  );
}

// This check belongs to the volunteer's private browser. Its result never
// becomes a host review message or a vote on the group's route.
function LocalServiceCheck({
  token,
  review,
  id,
}: {
  token: string;
  review: HostReview;
  id: string;
}) {
  const [phase, show] = useState<
    | 'hidden'
    | 'missing'
    | 'ready'
    | 'confirm'
    | 'checking'
    | 'passed'
    | 'failed'
  >('hidden');
  const pending = useRef<AbortController | null>(null);

  function stop() {
    pending.current?.abort();
    pending.current = null;
  }

  async function request(op: 'status' | 'check') {
    if (pending.current || review.snapshot()?.id !== id) return;
    const controller = new AbortController();
    pending.current = controller;
    show(op === 'status' ? 'hidden' : 'checking');
    try {
      const response = await fetch('/api/visit-forwarder', {
        method: 'POST',
        signal: controller.signal,
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(op === 'status' ? { op } : { op, approved: true }),
      });
      if (!response.ok) throw Error();
      const data = await response.json();
      if (controller.signal.aborted || review.snapshot()?.id !== id) return;
      if (op === 'status' && typeof data.configured === 'boolean')
        show(data.configured ? 'ready' : 'missing');
      else show(op === 'check' && data.passed === true ? 'passed' : 'failed');
    } catch {
      if (!controller.signal.aborted) show('failed');
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  useLayoutEffect(() => {
    const leave = () => {
      stop();
      show('hidden');
    };
    window.addEventListener('pagehide', leave);
    void request('status');
    return () => {
      window.removeEventListener('pagehide', leave);
      stop();
    };
  }, [token, review, id]);

  if (phase === 'hidden') return null;
  if (phase === 'missing')
    return (
      <p>
        LiveKit isn’t set up on this Home. Ask the person who manages this
        computer to set it up for local checks.
      </p>
    );
  if (phase === 'passed' || phase === 'failed')
    return (
      <p role="status">
        {phase === 'passed'
          ? 'Local service check passed'
          : 'Could not verify local service'}
      </p>
    );
  if (phase === 'ready')
    return (
      <button type="button" onClick={() => show('confirm')}>
        Check local service
      </button>
    );
  return (
    <div>
      <p>
        This check starts LiveKit briefly on this computer only. Other callers
        can’t connect or see the result. No microphone, camera or call
        forwarding.
      </p>
      <button
        type="button"
        disabled={phase === 'checking'}
        onClick={(e) => {
          if (e.detail <= 1) void request('check');
        }}
      >
        Allow local check
      </button>
      <button
        type="button"
        onClick={() => {
          stop();
          show('ready');
        }}
      >
        Cancel local check
      </button>
      {phase === 'checking' && <p role="status">Checking the local service…</p>}
    </div>
  );
}

export function GroupHostReview({
  review,
  names,
  seat,
  token,
}: Props & { token: string }) {
  const view = useSyncExternalStore(review.subscribe, review.snapshot);
  if (!view)
    return seat === 0 ? (
      <details>
        <summary>Check possible hosts</summary>
        <p>
          Ask the group who could forward a future call. This check won’t start
          or move a call.
        </p>
        <button type="button" onClick={() => review.start(false)}>
          Check for audio
        </button>
        <button type="button" onClick={() => review.start(true)}>
          Check for video
        </button>
      </details>
    ) : null;

  const test = view.test;
  const plan = test?.upload ? uploadPlan(names.length, view.video) : undefined;
  return (
    <div role="region" aria-label="Possible hosts">
      <p>
        {view.video ? 'Video' : 'Audio'} planning only. This check won’t start
        or move a call. Losing the host would end the call.
      </p>
      {test ? (
        <>
          <p role="status">{(plan ? uploadStatus : testStatus)[test.phase]}</p>
          <p>
            Each other Home connects only to <bdi>{names[test.host]}</bdi>
            {test.host === seat && ' (this Home)'} for the test.{' '}
            {review.relayed
              ? 'Family relay. The test uses the same relay as chat.'
              : 'Direct. The host and each other Home share network addresses.'}
          </p>
          {plan ? (
            <p>
              With everyone’s approval, the host aims to send test data at{' '}
              {plan.mbps} Mbps for {plan.durationMs / 1000} seconds. Up to{' '}
              {megabytes(plan.totalBytes)} MB total,{' '}
              {megabytes(plan.perPeerBytes)} MB per other Home, plus network
              overhead. No microphone or camera. No call is forwarded.
            </p>
          ) : (
            <p>
              After everyone agrees, the host sends up to 128 KiB to each other
              Home in a short data-only test. No microphone or camera. A pass
              doesn’t guarantee enough speed or authorize forwarding a call.
            </p>
          )}
          {test.phase === 'asking' ? (
            // A new prompt must not inherit focus or a double-click from the request.
            <div key={test.upload ? 'upload' : 'connection'}>
              <button
                type="button"
                onClick={(e) => {
                  if (e.detail <= 1)
                    review.answerTest(view.id, true, !!test.upload);
                }}
              >
                {plan ? 'Allow upload check' : 'Allow connection test'}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  if (e.detail <= 1)
                    review.answerTest(view.id, false, !!test.upload);
                }}
              >
                {plan ? 'Decline upload check' : 'Decline test'}
              </button>
            </div>
          ) : !plan && test.phase === 'passed' ? (
            <>
              <p>
                The organizer can request one upload check. Everyone must agree
                again.
              </p>
              {seat === 0 && (
                <button
                  type="button"
                  onClick={() => review.requestUpload(view.id)}
                >
                  Check upload
                </button>
              )}
            </>
          ) : plan && test.phase === 'passed' && test.host === seat && token ? (
            <LocalServiceCheck
              key={view.id}
              token={token}
              review={review}
              id={view.id}
            />
          ) : test.phase === 'waiting' || test.phase === 'running' ? null : (
            <p>To test again, cancel and start a new host check.</p>
          )}
        </>
      ) : view.result ? (
        <>
          <div role="status">
            {view.result.length ? (
              <>
                Possible hosts
                <ul>
                  {view.result.map((i) => (
                    <li key={i}>
                      <bdi>{names[i]}</bdi>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              'No Home qualified.'
            )}
          </div>
          {seat === 0 && view.result.length > 0 && (
            <>
              <p>Choose one optional test. Everyone must agree separately.</p>
              {view.result.map((i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => review.requestTest(view.id, i)}
                >
                  Test connection to <bdi>{names[i]}</bdi>
                </button>
              ))}
            </>
          )}
        </>
      ) : view.submitted ? (
        <p role="status">Waiting for everyone’s choices…</p>
      ) : (
        <Choices
          key={view.id}
          review={review}
          names={names}
          seat={seat}
          id={view.id}
          video={view.video}
        />
      )}
      <p>
        Anyone can cancel. The check ends after two minutes or when a call
        starts.
      </p>
      <button type="button" onClick={() => review.cancel(view.id)}>
        Cancel host check
      </button>
    </div>
  );
}
