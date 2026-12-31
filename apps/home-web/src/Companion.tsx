import { useEffect, useRef, useState } from 'react';

type Entry = { id: string; revision: string; name: string };
type Topic = Entry & { turns: string[] };
type Reply = {
  topics?: Entry[];
  topic?: Topic;
  provider?: string;
  session?: string;
  model?: string;
  cloud?: boolean;
  review?: { token: string; summary: string };
  choice?: { token: string; options: { title: string; folder?: string }[] };
  destination?: string;
  createdId?: string;
  error?: string;
  message?: string;
  edition?: string;
  editionChanged?: boolean;
  editions?: { id: string; title: string }[];
  hits?: { title: string; detail: string; token: string }[];
  article?: {
    title: string;
    text: string;
    token?: string;
    page?: number;
    pages?: number;
  };
};

export function Companion({
  token,
  books,
  visit,
}: {
  token: string;
  books: boolean;
  visit: (id: string) => void;
}) {
  const [mode, show] = useState<'gyro' | 'offline'>();
  return (
    <>
      {!books && <button onClick={() => show('gyro')}>Talk to Gyro</button>}
      <button onClick={() => show('offline')}>Offline Wikipedia</button>
      {mode && (
        <Reader
          token={token}
          wiki={mode === 'offline'}
          close={() => show(undefined)}
          visit={visit}
        />
      )}
    </>
  );
}

function Reader({
  token,
  wiki,
  close,
  visit,
}: {
  token: string;
  wiki: boolean;
  close: () => void;
  visit: (id: string) => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | undefined>(undefined);
  const [busy, wait] = useState(false);
  const [text, edit] = useState('');
  const [notice, report] = useState('');
  const [createdId, showCreated] = useState<string>();
  const [history, setHistory] = useState<Reply>({});
  const [topic, read] = useState<Topic>();
  const [pending, review] = useState<Reply>({});
  const [results, list] = useState<Reply>({});
  const [edition, select] = useState('');
  const [article, display] = useState<Reply['article']>();
  const [share, consent] = useState(false);
  const page = article?.page ?? 1;
  const pages = article?.pages ?? 1;
  const [forward, setForward] = useState(false);
  const turnPage = (number: number) => {
    setForward(number > page);
    void request('article', { token: article?.token, page: number });
  };
  // Put a failed turn beside its retry button, even on a long page.
  const atEnd = !!article && forward && (busy || !!notice);
  const status = <p role="status">{busy ? 'Working…' : notice}</p>;

  async function request(op: string, data: Record<string, unknown> = {}) {
    if (active.current) return;
    const controller = (active.current = new AbortController());
    wait(true);
    showCreated(undefined);
    report('');
    review({});
    consent(false);
    try {
      const res = await fetch(wiki ? '/api/offline' : '/api/gyro', {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ op, ...data }),
      });
      if (controller.signal.aborted) return;
      if (res.status === 401 || res.status === 403) {
        display(undefined);
        list({});
        setHistory({});
        read(undefined);
        edit('');
        select('');
        return report(
          wiki
            ? 'Ask the owner to share Wikipedia in Devices on Home.'
            : 'Ask the owner to share Gyro in Devices on Home.',
        );
      }
      if (!res.ok) throw Error();
      const reply: Reply = await res.json();
      if (controller.signal.aborted) return;
      if (wiki && reply.editionChanged) {
        display(undefined);
        list({});
        select('');
      }
      if (reply.error) return report(reply.error);
      if (reply.destination) {
        close();
        visit(reply.destination);
        return;
      }
      if (reply.topics) {
        setHistory(reply);
        read(undefined);
      }
      if (reply.topic) {
        read(reply.topic);
        if (op === 'send') edit('');
      }
      if (reply.review || reply.choice) review(reply);
      if (reply.message) {
        showCreated(reply.createdId);
        report(reply.message);
        edit('');
      }
      if (reply.hits) {
        list(reply);
        select(reply.edition ?? '');
        display(undefined);
      }
      if (reply.article) display(reply.article);
      if (wiki || reply.topics) panel.current?.scrollTo(0, 0);
    } catch {
      if (!controller.signal.aborted)
        report(
          wiki
            ? 'Check your connection to Home.'
            : 'Connection interrupted. Check History or Library before trying again.',
        );
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        wait(false);
      }
    }
  }
  useEffect(() => {
    if (wiki) {
      if (atEnd)
        panel.current
          ?.querySelector('[role="status"]')
          ?.scrollIntoView({ block: 'nearest' });
      else if (!busy && (article || notice)) panel.current?.scrollTo(0, 0);
      return;
    }
    const panelRoot = panel.current;
    if (notice || busy)
      panelRoot
        ?.querySelector('[role="status"]')
        ?.scrollIntoView({ block: 'nearest' });
    else if (topic || pending.review || pending.choice) {
      const targets = panelRoot?.querySelectorAll('.companion-turn');
      targets?.[targets.length - 1]?.scrollIntoView({ block: 'start' });
    }
  }, [wiki, topic, pending, notice, busy, article, atEnd]);
  useEffect(() => {
    panel.current?.showModal();
    if (!wiki) void request('list');
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [wiki, token]);

  return (
    <dialog
      ref={panel}
      className="connections atlas-editor companion"
      onClose={close}
      aria-label={wiki ? 'Offline Wikipedia' : 'Gyro'}
    >
      <div className="companion-heading">
        <h2>{wiki ? 'Offline Wikipedia' : (topic?.name ?? 'Gyro')}</h2>
        <button onClick={close}>Close</button>
      </div>
      {!atEnd && status}
      <fieldset disabled={busy}>
        {createdId && (
          <button
            onClick={() => {
              close();
              visit(createdId);
            }}
          >
            Open in Atlas
          </button>
        )}
        {wiki ? (
          article ? (
            <>
              <button
                onClick={() => {
                  display(undefined);
                  setForward(false);
                  report('');
                }}
              >
                Back to results
              </button>
              <h2>{article.title}</h2>
              {pages > 1 && (
                <>
                  <p aria-live="polite">
                    Page {page} of {pages}
                  </p>
                  {page > 1 && (
                    <button onClick={() => turnPage(page - 1)}>
                      Previous page
                    </button>
                  )}
                </>
              )}
              {article.text.split('\n\n').map((p, i) => (
                <p key={i}>{p}</p>
              ))}
              {page < pages && (
                <button onClick={() => turnPage(page + 1)}>Next page</button>
              )}
              {atEnd && status}
            </>
          ) : (
            <>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void request('search', { text, edition });
                }}
              >
                <input
                  aria-label="Search Wikipedia"
                  value={text}
                  maxLength={160}
                  onChange={(e) => {
                    edit(e.target.value);
                    if (results.hits) list({ ...results, hits: undefined });
                  }}
                />
                {results.editions && (
                  <select
                    aria-label="Edition"
                    value={edition}
                    onChange={(e) => {
                      select(e.target.value);
                      list({ ...results, hits: undefined });
                    }}
                  >
                    {results.editions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.title}
                      </option>
                    ))}
                  </select>
                )}
                <button disabled={!text.trim()}>Search</button>
              </form>
              {results.hits?.length === 0 && <p>No articles found.</p>}
              {results.hits?.map((h) => (
                <section key={h.token}>
                  <button
                    onClick={() => request('article', { token: h.token })}
                  >
                    {h.title}
                  </button>
                  <p>{h.detail}</p>
                </section>
              ))}
            </>
          )
        ) : (
          <>
            <button
              onClick={() => {
                edit('');
                void request('list');
              }}
            >
              History
            </button>
            <button
              onClick={() => {
                edit('');
                read(undefined);
                showCreated(undefined);
                review({});
                consent(false);
                report('');
              }}
            >
              New chat
            </button>
            <p>
              {history.session
                ? [history.provider, history.model].join(' · ')
                : 'Choose a model on Home to start chatting.'}
            </p>
            {topic?.turns.map((turn, i) => (
              <p key={i} className="companion-turn">
                <strong>{i % 2 ? 'Gyro' : 'You'}</strong>
                {'\n'}
                {turn}
              </p>
            ))}
            {pending.review || pending.choice ? (
              <>
                {pending.choice?.options.map((v, index) => (
                  <button
                    key={index}
                    onClick={() =>
                      request('choose', {
                        session: history.session,
                        token: pending.choice?.token,
                        index,
                      })
                    }
                  >
                    {[v.title, v.folder].filter(Boolean).join(' · ')}
                  </button>
                ))}
                {pending.review && (
                  <>
                    <p className="companion-turn">{pending.review.summary}</p>
                    <button
                      onClick={() =>
                        request('confirm', {
                          session: history.session,
                          token: pending.review?.token,
                        })
                      }
                    >
                      Confirm change
                    </button>
                  </>
                )}
                <button onClick={() => review({})}>Cancel</button>
              </>
            ) : (
              history.session && (
                <>
                  {topic && !text && (
                    <button
                      onClick={() =>
                        request('saveReply', {
                          session: history.session,
                          topicId: topic.id,
                          revision: topic.revision,
                        })
                      }
                    >
                      Save reply as note
                    </button>
                  )}
                  <textarea
                    aria-label="Message or Library command"
                    placeholder="Ask Gyro or enter a Library command"
                    maxLength={2000}
                    value={text}
                    onChange={(e) => {
                      edit(e.target.value);
                      consent(false);
                    }}
                  />
                  {history.cloud && (
                    <label>
                      <input
                        type="checkbox"
                        checked={share}
                        onChange={(e) => consent(e.target.checked)}
                      />
                      Send this message and recent conversation to{' '}
                      {history.provider}. Charges may apply.
                    </label>
                  )}
                  <button
                    className="primary"
                    disabled={!text.trim() || (history.cloud && !share)}
                    onClick={() =>
                      request('send', {
                        session: history.session,
                        text,
                        share,
                        topicId: topic?.id ?? '',
                        revision: topic?.revision ?? '',
                      })
                    }
                  >
                    Send
                  </button>
                  <button
                    disabled={!text.trim()}
                    onClick={() =>
                      request('plan', { session: history.session, text })
                    }
                  >
                    Files &amp; navigation
                  </button>
                  <details>
                    <summary>How to work with files</summary>
                    <p>
                      Type a request, then choose Files &amp; navigation. You’ll
                      review any changes first.
                    </p>
                    <ul>
                      <li>Open Library</li>
                      <li>Create a note called Picnic: Bring apples.</li>
                      <li>Show Picnic in Atlas</li>
                    </ul>
                  </details>
                </>
              )
            )}
            {!topic &&
              history.topics?.map((h) => (
                <button
                  key={h.id}
                  onClick={() => {
                    edit('');
                    void request('topic', {
                      topicId: h.id,
                      revision: h.revision,
                    });
                  }}
                >
                  {h.name}
                </button>
              ))}
          </>
        )}
      </fieldset>
    </dialog>
  );
}
