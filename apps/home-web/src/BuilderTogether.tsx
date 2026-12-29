import { useEffect, useRef, useState } from 'react';
import { SharedProject, initialProject, type Project } from './sharedProject';
import { SaveProject } from './SaveProject';

const choices = [
  ['file', 'Write'],
  ['website', 'Website'],
  ['art', 'Pixel art'],
  ['quiz', 'Quiz'],
] as const;
const emptyDrawing = Array(16).fill('0'.repeat(16)).join('\n');
const pigments = [
  'Erase',
  'Pearl',
  'Gold',
  'Rose',
  'Iris',
  'Sky',
  'Sea',
  'Lime',
];

function Drawing({
  body,
  editing,
  change,
}: {
  body: string;
  editing: boolean;
  change: (value: string) => void;
}) {
  const [ink, select] = useState(1);
  const [cursor, focus] = useState(0);
  const cells = useRef<HTMLDivElement>(null);
  const last = useRef(-1);
  const draft = useRef(body);
  useEffect(() => {
    draft.current = body;
    if (!editing) last.current = -1;
  }, [body, editing]);
  function paint(index: number, from = index) {
    if (!editing) return;
    const x = from % 16,
      y = Math.floor(from / 16);
    const dx = (index % 16) - x,
      dy = Math.floor(index / 16) - y;
    const distance = Math.max(1, Math.abs(dx), Math.abs(dy));
    const pixels = draft.current.split('');
    for (let i = 1; i <= distance; i++) {
      pixels[
        Math.round(y + (dy * i) / distance) * 17 +
          Math.round(x + (dx * i) / distance)
      ] = String(ink);
    }
    const next = pixels.join('');
    if (next !== draft.current) {
      draft.current = next;
      change(next);
    }
  }
  return (
    <div className="together-drawing">
      <div
        className="together-pixels"
        ref={cells}
        role="group"
        aria-label="Pixel canvas"
        onPointerDown={(event) => {
          if (event.button !== 0 || !editing || !event.isPrimary) return;
          const at = Array.from(event.currentTarget.children).indexOf(
            event.target as Element,
          );
          if (at < 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          last.current = at;
          paint(at);
        }}
        onPointerMove={(event) => {
          if (
            last.current < 0 ||
            !event.currentTarget.hasPointerCapture(event.pointerId)
          )
            return;
          const rect = event.currentTarget.getBoundingClientRect();
          const x = Math.floor(((event.clientX - rect.left) * 16) / rect.width);
          const y = Math.floor(((event.clientY - rect.top) * 16) / rect.height);
          const index = x + y * 16;
          if (x < 0 || x >= 16 || y < 0 || y >= 16 || index === last.current)
            return;
          paint(index, last.current);
          last.current = index;
        }}
        onLostPointerCapture={() => {
          last.current = -1;
        }}
      >
        {Array.from({ length: 256 }, (_, i) => {
          const x = i % 16,
            y = Math.floor(i / 16);
          const color = body[17 * y + x];
          return (
            <button
              type="button"
              key={i}
              tabIndex={cursor === i ? 0 : -1}
              disabled={!editing}
              data-color={color}
              aria-label={`Pixel row ${y + 1}, column ${x + 1}`}
              aria-description={pigments[Number(color)]}
              onFocus={() => focus(i)}
              onClick={(event) => {
                if (event.detail === 0) paint(i);
              }}
              onKeyDown={(event) => {
                const delta =
                  event.key === 'ArrowUp' && y > 0
                    ? -16
                    : event.key === 'ArrowDown' && y < 15
                      ? 16
                      : event.key === 'ArrowLeft' && x > 0
                        ? -1
                        : event.key === 'ArrowRight' && x < 15
                          ? 1
                          : 0;
                if (delta) {
                  event.preventDefault();
                  (
                    cells.current?.children[i + delta] as HTMLButtonElement
                  )?.focus();
                }
              }}
            />
          );
        })}
      </div>
      {editing && (
        <div role="group" aria-label="Colors" className="together-palette">
          {pigments.map((name, i) => (
            <button
              type="button"
              key={name}
              aria-label={name}
              title={name}
              data-color={i}
              aria-pressed={ink === i}
              onClick={() => select(i)}
            >
              {i === 0 ? '×' : ''}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Each player tries the quiz privately. Only edits to the questions travel.
function Quiz({ body }: { body: string }) {
  const [round, restart] = useState(0);
  const [line, next] = useState(0);
  const [score, count] = useState(0);
  const [pick, choose] = useState('');
  const questions = body
    .split(/\r\n?|\n/)
    .filter((s) => s.trim())
    .map((s) => s.split('|').map((a) => a.trim()));
  const bad = questions.findIndex(
    ([prompt, ...answers]) =>
      !prompt ||
      answers.length < 2 ||
      answers.length > 6 ||
      answers.some((a) => !a) ||
      new Set(answers.map((a) => a.toLowerCase())).size !== answers.length,
  );
  if (!questions.length || questions.length > 50 || bad !== -1)
    return (
      <p role="status">
        {bad !== -1 ? `Check question ${bad + 1}. ` : ''}Use 1 to 50 questions
        with 2 to 6 distinct answers each.
      </p>
    );
  if (line >= questions.length)
    return (
      <div className="builder-session-line">
        <strong>
          {score} of {questions.length} correct
        </strong>
        <button
          onClick={() => {
            next(0);
            count(0);
            choose('');
            restart(round + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  const [prompt, ...answers] = questions[line]!;
  const correct = answers[0]!;
  const offset = (round + line + 1) % answers.length;
  return (
    <>
      <small>
        Question {line + 1} of {questions.length}
      </small>
      <h3 dir="auto">{prompt}</h3>
      <div className="builder-session-line">
        {answers
          .slice(offset)
          .concat(answers.slice(0, offset))
          .map((a) => (
            <button
              key={a}
              dir="auto"
              disabled={!!pick}
              onClick={() => {
                choose(a);
                if (a === correct) count(score + 1);
              }}
            >
              {a}
            </button>
          ))}
      </div>
      {pick && (
        <div className="builder-session-line">
          <span role="status">
            {pick === correct ? (
              'Correct'
            ) : (
              <>
                Answer · <bdi>{correct}</bdi>
              </>
            )}
          </span>
          <button
            onClick={() => {
              next(line + 1);
              choose('');
            }}
          >
            {line + 1 === questions.length ? 'See score' : 'Next question'}
          </button>
        </div>
      )}
    </>
  );
}

function Page({ body }: { body: string }) {
  return body.split(/\r\n?|\n/).map((line, i) => {
    const heading = /^#+\s+(.+)$/.exec(line.trim());
    return heading ? (
      <h3 dir="auto" key={i}>
        {heading[1]}
      </h3>
    ) : (
      <span dir="auto" key={i}>
        {line}
        {'\n'}
      </span>
    );
  });
}

export function BuilderTogether({
  channel,
  token,
  choosing,
  musicBusy,
  onBusy,
  block,
}: {
  block: () => void;
  channel: RTCDataChannel;
  token?: string;
  choosing: boolean;
  musicBusy: boolean;
  onBusy: (busy: boolean) => void;
}) {
  const current = useRef<SharedProject | null>(null);
  const [state, render] = useState(initialProject);
  const [wide, expand] = useState(true);
  const [preview, show] = useState(false);
  const [open, ready] = useState(channel.readyState === 'open');
  useEffect(() => {
    const workspace = new SharedProject(channel, render);
    current.current = workspace;
    render(workspace.state);
    const update = () => ready(channel.readyState === 'open');
    channel.addEventListener('open', update);
    channel.addEventListener('close', update);
    update();
    return () => {
      channel.removeEventListener('open', update);
      channel.removeEventListener('close', update);
      current.current = null;
      workspace.dispose();
    };
  }, [channel]);
  useEffect(() => {
    if (current.current) current.current.busy = musicBusy;
  }, [channel, musicBusy]);
  const { phase, project, editing, passing, notice } = state;
  const { kind, title, body } = project;
  const busy = open && phase !== 'idle';
  useEffect(() => {
    onBusy(busy);
  }, [busy, onBusy]);
  useEffect(() => {
    if (phase !== 'active') {
      expand(true);
      show(false);
    }
  }, [phase]);
  if (!open || (!choosing && phase === 'idle')) return null;
  const stop = () => current.current?.stop();
  const label = choices.find((c) => c[0] === kind)?.[1];
  if (phase !== 'active')
    return (
      <div className="builder-session">
        {phase === 'offered' && (
          <p role="status">
            Join a shared {label} project? Both people can keep a copy of your
            edits. Never enter passwords, sign-in codes or payment details.
          </p>
        )}
        {phase === 'asking' && (
          <p role="status">Waiting for your friend to join…</p>
        )}
        <div className="builder-session-line">
          {phase === 'idle' &&
            choices.map(([type, name]) => (
              <button
                key={type}
                disabled={musicBusy}
                onClick={() =>
                  current.current?.invite({
                    kind: type,
                    title: '',
                    body: type === 'art' ? emptyDrawing : '',
                  })
                }
              >
                {name}
              </button>
            ))}
          {phase === 'offered' && (
            <button
              disabled={musicBusy}
              onClick={() => current.current?.join()}
            >
              Join Builder
            </button>
          )}
          {phase !== 'idle' && (
            <button onClick={stop}>
              {phase === 'offered' ? 'Decline' : 'Cancel invitation'}
            </button>
          )}
          {phase === 'offered' && (
            <button onClick={block}>Block Builder for this visit</button>
          )}
          {notice && <small role="status">{notice}</small>}
        </div>
      </div>
    );
  const writable = editing && !passing;
  function update(patch: Partial<Project>) {
    const session = current.current;
    if (session && writable)
      session.setProject({ ...session.state.project, ...patch });
  }
  return (
    <section
      className="builder-session together"
      aria-label="Crux Garden Builder"
      data-wide={wide || undefined}
    >
      <div className="builder-session-line">
        <strong>Shared Builder</strong>
        <button onClick={() => expand(!wide)}>
          {wide ? 'Show chat' : 'Expand'}
        </button>
        <button onClick={stop}>End session</button>
      </div>
      <div className="builder-session-line">
        <small role="status">
          {label} ·{' '}
          {passing
            ? 'Passing editing…'
            : editing
              ? 'Your edits are live'
              : 'Your friend is editing'}
        </small>
        {writable && (
          <button onClick={() => current.current?.pass()}>Pass editing</button>
        )}
        {kind !== 'art' && (
          <button onClick={() => show(!preview)}>
            {preview
              ? writable
                ? 'Edit'
                : 'Source'
              : kind === 'quiz'
                ? 'Play quiz'
                : 'Preview'}
          </button>
        )}
      </div>
      {notice && <p role="status">{notice}</p>}
      {preview ? (
        <div
          className="together-page"
          aria-label="Shared content"
          role="region"
        >
          <h2 dir="auto">{title || 'Untitled'}</h2>
          {kind === 'quiz' ? (
            <Quiz body={body} key={body} />
          ) : kind === 'website' ? (
            <Page body={body} />
          ) : (
            body
          )}
        </div>
      ) : (
        <>
          <input
            aria-label="Project title"
            autoComplete="off"
            type="text"
            dir="auto"
            maxLength={120}
            readOnly={!writable}
            placeholder="Give it a name"
            value={title}
            onChange={(e) => update({ title: e.target.value })}
          />
          {kind === 'art' ? (
            <Drawing
              body={body}
              editing={writable}
              change={(value) => update({ body: value })}
            />
          ) : (
            <>
              {kind === 'quiz' && (
                <small>
                  One question per line. Question | Correct answer | Another
                  answer
                </small>
              )}
              {kind === 'website' && (
                <small>
                  Start a heading with # and a space. Leave a blank line between
                  paragraphs.
                </small>
              )}
              <textarea
                aria-label="Project content"
                autoComplete="off"
                dir="auto"
                readOnly={!writable}
                maxLength={12000}
                placeholder={
                  kind === 'quiz' ? 'Write a question…' : 'Start writing…'
                }
                value={body}
                onChange={(e) => update({ body: e.target.value })}
              />
            </>
          )}
        </>
      )}
      <div className="builder-session-line">
        <small>
          {token
            ? 'Save a copy before either of you leaves.'
            : 'This draft lasts for the visit.'}
        </small>
        <SaveProject token={token} kind={kind} title={title} body={body} />
      </div>
    </section>
  );
}
