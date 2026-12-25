import { useState, useSyncExternalStore } from 'react';
import { type HostReview, hostUploadMbps } from './hostReview';

type Props = { review: HostReview; names: string[]; seat: number };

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

export function GroupHostReview({ review, names, seat }: Props) {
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

  return (
    <div role="region" aria-label="Possible hosts">
      <p>
        {view.video ? 'Video' : 'Audio'} planning only. This check won’t start
        or move a call. Losing the host would end the call.
      </p>
      {view.result ? (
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
