import { headerLocation } from './homeLocations';
import { GyroButton } from './GyroButton';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { IncludeTitle } from './LocalHome';
import { ToolIcon } from './ToolIcon';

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
  unavailable?: boolean;
  message?: string;
  edition?: string;
  editionChanged?: boolean;
  editions?: { id: string; title: string }[];
  hits?: { title: string; detail: string; address: string; token: string }[];
  article?: {
    address: string;
    title: string;
    text: string;
    token?: string;
    page?: number;
    pages?: number;
  };
};

export function Companion({ token }: { token: string }) {
  const [open, show] = useState(false);
  return <>
    <button onClick={() => show(true)}>Offline Wikipedia</button>
    {open && <Reader token={token} wiki close={() => show(false)} />}
  </>;
}

export function Reader({
  token, wiki, close, visit, title, scope, drafts,
}: {
  token: string;
  wiki: boolean;
  close: () => void;
  visit?: (id: string) => void;
  title?: string;
  scope?: string;
  drafts?: Map<string,string>;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  const agent = useRef<HTMLDivElement>(null);
  const navigate = useRef(visit);
  useLayoutEffect(() => { navigate.current = visit; }, [visit]);
  const active = useRef<AbortController | undefined>(undefined);
  const [busy, wait] = useState(false);
  const [text, setText] = useState('');
  const [notice, report] = useState('');
  const [createdId, showCreated] = useState<string>();
  const [history, setHistory] = useState<Reply>({});
  const [topic, read] = useState<Topic>();
  // Never carry a provider's approval or another conversation's unsent text
  // into a new chat. Only recover a draft under the same owner session.
  function draftKey(session?: string, id?: string) {
    return JSON.stringify([session, scope, id]);
  }
  function edit(next: string) {
    setText(next);
    if (!drafts || !history.session) return;
    const key=draftKey(history.session,topic?.id);
    if (next) drafts.set(key,next);
    else drafts.delete(key);
  }
  const [pending, review] = useState<Reply>({});
  const [results, list] = useState<Reply>({});
  const [edition, select] = useState('');
  const [place, locate] = useState<string | null>();
  const [article, display] = useState<Reply['article']>();
  const [share, consent] = useState(false);
  const page = article?.page ?? 1;
  const pages = article?.pages ?? 1;
  const [forward, setForward] = useState(false);
  const turnPage = (number: number) => {
    setForward(number > page);
    void request('article', { address: article?.address, token: article?.token, page: number });
  };
  // Put a failed turn beside its retry button, even on a long page.
  const atEnd = !!article && forward && (busy || !!notice);
  const status = <p role="status">{busy ? 'Working…' : notice}</p>;

  async function request(op: string, data: Record<string, unknown> = {}) {
    if (active.current) return;
    if (scope && (wiki || !['list', 'topic', 'send'].includes(op))) return;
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
        body: JSON.stringify({ op, ...data, scope }),
      });
      if (controller.signal.aborted) return;
      if (res.status === 401 || res.status === 403) {
        if (wiki) locate(null);
        drafts?.clear();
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
      if (wiki) locate(headerLocation(res));
      if (wiki && reply.editionChanged) {
        display(undefined);
        list({});
        select('');
      }
      if (reply.error) {
        if (!wiki && (reply.unavailable || op === 'list')) {
          if (reply.unavailable) drafts?.clear();
          setHistory({});
          read(undefined);
          setText('');
        }
        return report(reply.error);
      }
      if (scope && (reply.destination || reply.choice || reply.review || reply.createdId))
        return report('Open Gyro from the toolbar to work with files.');
      if (reply.destination) {
        if (!navigate.current) return report('Finish editing before opening another item.');
        close();
        navigate.current(reply.destination);
        return;
      }
      if (reply.topics) {
        setHistory(reply);
        read(undefined);
        setText(drafts?.get(draftKey(reply.session)) ?? '');
      }
      if (reply.topic) {
        read(reply.topic);
        if (op === 'send') edit('');
        else setText(drafts?.get(draftKey(history.session,reply.topic.id)) ?? '');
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
    const panelRoot = agent.current;
    if (notice || busy)
      panelRoot
        ?.querySelector('[role="status"]')
        ?.scrollIntoView({ block: 'nearest' });
    else if (topic || pending.review || pending.choice) {
      const targets = panelRoot?.querySelectorAll('.companion-turn');
      targets?.[targets.length - 1]?.scrollIntoView({ block: 'start' });
    }
  }, [wiki, topic, pending, notice, busy, article, atEnd]);
  useLayoutEffect(() => {
    panel.current?.showModal();
    if (!wiki) void request('list');
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [wiki, token]);

  const body = (
    <>
      {wiki ? <div className="companion-heading">
        <h2>Offline Wikipedia</h2>
        <GyroButton title="Offline Wikipedia" area="offline" location={place} />
        <button onClick={close}>Close</button>
      </div> : topic && !topic.turns[0]?.startsWith(topic.name) && <h3>{topic.name}</h3>}
      {!atEnd && status}
      <fieldset disabled={busy}>
        {createdId && visit && (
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
                    onClick={() => request('article', { address: h.address, token: h.token })}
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
            <div className="agent-tools">
            <small>
              {history.session
                ? [history.cloud ? 'Cloud agent' : 'Local agent', history.provider, history.model].join(' · ')
                : !notice && !busy && 'Choose a model on Home.'}
            </small>
            <button
              onClick={() => {
                void request('list');
              }}
            >
              <ToolIcon name="list" label="History" />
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
              <ToolIcon name="add" label="New chat" />
            </button>
            </div>
            {topic?.turns.map((turn, i) => (
              <p key={i} className="companion-turn">
                <strong>{i % 2 ? 'Gyro' : 'You'}</strong>
                {'\n'}
                {turn}
              </p>
            ))}
            {!topic &&
              history.topics?.map((h) => (
                <button
                  key={h.id}
                  onClick={() => {
                    void request('topic', {
                      topicId: h.id,
                      revision: h.revision,
                    });
                  }}
                >
                  {h.name}
                </button>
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
                <div className="agent-compose">
                  <textarea
                    aria-label={scope ? 'Message Gyro' : 'Message or Library command'}
                    placeholder="Ask Gyro"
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
                  <div className="agent-tools">
                  <IncludeTitle compact title={title} text={text} edit={next => {
                    edit(next);
                    consent(false);
                  }} />
                  {!scope && topic && !text && (
                    <button
                      onClick={() =>
                        request('saveReply', {
                          session: history.session,
                          topicId: topic.id,
                          revision: topic.revision,
                        })
                      }
                    >
                      <ToolIcon name="note" label="Save reply as note" />
                    </button>
                  )}
                  {!scope && <button
                    disabled={!text.trim()}
                    onClick={() => request('plan', { session: history.session, text })}
                  >
                    <ToolIcon name="library" label="Files & navigation" />
                  </button>}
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
                    <ToolIcon name="forward" label="Send" />
                  </button>
                  </div>
                  {!scope && <details>
                    <summary>File commands</summary>
                    <p>
                      Type a request, then choose Files &amp; navigation. You’ll
                      review any changes first.
                    </p>
                    <ul>
                      <li>Open Library</li>
                      <li>Create a note called Picnic: Bring apples.</li>
                      <li>Show Picnic in Atlas</li>
                    </ul>
                  </details>}
                </div>
              )
            )}
          </>
        )}
      </fieldset>
    </>
  );
  return wiki ? (
    <dialog ref={panel} className="connections atlas-editor companion" onClose={close}
      aria-label="Offline Wikipedia">{body}</dialog>
  ) : <div className="agent-chat" ref={agent}>{body}</div>;
}
