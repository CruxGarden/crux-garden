import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { AccessDenied, localError, localHome } from './LocalHome';
import type { Line as VisitLine } from './VisitHistory';
import type { Media } from './ChatMedia';
import { messageLimit } from './gardenPeer';

type Agent = { id: string; name: string; remote: boolean };
export type Line = {
  id: string;
  name: string;
  from: string;
  text: string;
  at: number;
  agent?: boolean;
  attachment?: Media;
};
export type Thread = { to: string | string[]; room?: string; messages: Line[] };

function label(agent: Agent) {
  return (
    <>
      <bdi>{agent.name}</bdi> · {agent.remote ? 'Remote' : 'Local'}
    </>
  );
}

// Only the authenticated personal Home can provide this context. Nothing
// from an invitation or a peer can grant access to a model.
export const PersonalVisit = createContext(false);
type VisitDraft = { draft: string; edit: (text: string) => void };
type Answer = { name: string; answer: string };
export function VisitAgents({
  token,
  lines,
  draft,
  edit,
}: VisitDraft & { token: string; lines: VisitLine[] }) {
  const personal = useContext(PersonalVisit);
  const [asking, show] = useState(false);
  if (!personal || !lines.length) return null;
  if (!asking)
    return (
      <button type="button" onClick={() => show(true)}>
        Ask agents
      </button>
    );
  const close = () => show(false);
  return (
    <AskAgents
      token={token}
      close={close}
      locked={close}
      visit={{ draft, edit }}
      messages={lines.map(({ body: text, alias, mine }, i) => ({
        id: String(i),
        name: alias || (mine ? 'You' : 'Visitor'),
        text,
      }))}
    />
  );
}

function PrivateAnswer({ value, visit }: { value: Answer; visit: VisitDraft }) {
  const [copied, mark] = useState(false);
  const next = (visit.draft ? visit.draft + '\n\n' : '') + value.name + ': ' + value.answer;
  return (
    <div className="companion-turn">
      <strong>
        <bdi>{value.name}</bdi> · Agent
      </strong>
      <p dir="auto">{value.answer}</p>
      {copied ? (
        <small role="status">Copied to draft.</small>
      ) : next.length > messageLimit ? (
        <small>Copy a shorter part into your draft.</small>
      ) : (
        <button
          type="button"
          onClick={() => {
            visit.edit(next);
            mark(true);
          }}
        >
          Copy to draft
        </button>
      )}
    </div>
  );
}

// Freeze the selection across a batch. Even a previous agent's reply must
// be selected explicitly before it can become input to another agent.
type Props = { token: string; close: () => void; locked: () => void } & (
  | { visit: VisitDraft; messages: Pick<Line, 'id' | 'name' | 'text' | 'agent'>[] }
  | { visit?: never; thread: Thread; updated: (value: Line[]) => void }
);
export function AskAgents(props: Props) {
  const { token, close, locked, visit } = props;
  const [thread] = useState(visit ? undefined : props.thread);
  const [messages] = useState(visit ? props.messages : props.thread.messages);
  const [answers, add] = useState<Answer[]>([]);
  const [selected, select] = useState<string[]>([]);
  const [agents, list] = useState<Agent[]>();
  const [chosen, choose] = useState<string[]>([]);
  const [pending, review] = useState<(Agent & { requestId: string })[]>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  const lines = messages.filter((m) => selected.includes(m.id));
  const prompt = lines.map((m) => m.text).join('\n\n');
  const allowed = !!prompt.trim() && prompt.length <= 2000;
  async function request() {
    if (active.current || !allowed) return;
    const controller = (active.current = new AbortController());
    wait(true);
    report('');
    try {
      if (!pending) {
        const reply = await localHome<{ agents: Agent[] }>(
          token,
          'people',
          { op: 'agents' },
          controller.signal,
        );
        if (!controller.signal.aborted) list(reply.agents);
        return;
      }
      const messageIds = lines.map((m) => m.id);
      for (const { id: agent, requestId } of pending) {
        if (controller.signal.aborted) return;
        if (visit) {
          // A Visit has no stored thread. Send the exact reviewed excerpt,
          // with no invitation, author names, files or other conversation.
          const reply = await localHome<Answer>(
            token,
            'people',
            { op: 'askVisit', agent, text: prompt, requestId, confirm: true },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          if (!reply.name || !reply.answer) throw Error('No answer received.');
          add((old) => [...old, reply]);
        } else if (thread) {
          const { to, room } = thread;
          const reply = await localHome<Thread>(
            token,
            'people',
            { op: 'ask', to, room, agent, messageIds, requestId, confirm: true },
            controller.signal,
          );
          if (controller.signal.aborted) return;
          if (
            JSON.stringify(to) !== JSON.stringify(reply.to) ||
            reply.room !== room ||
            !Array.isArray(reply.messages)
          )
            throw Error('Check the conversation before trying again.');
          props.updated(reply.messages);
        }
        review((remaining) => remaining?.slice(1));
      }
      if (!visit) close();
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof AccessDenied) return locked();
      if (visit && pending) review([]); // A failed request may still incur a charge.
      report(localError(reason));
    } finally {
      if (!controller.signal.aborted) {
        active.current = undefined;
        wait(false);
      }
    }
  }
  const done = pending?.length === 0;
  return (
    <div className="ask-agents" role="group" aria-label="Ask agents">
      {!done && (
        <fieldset disabled={busy}>
          {pending ? (
            <>
              <legend>Send to</legend>
              {pending.map((agent) => (
                <p key={agent.id}>{label(agent)}</p>
              ))}
              {pending.some((agent) => agent.remote) && <p>Provider charges may apply.</p>}
              <p>
                Only these messages will be sent.{' '}
                {visit ? 'Only you see the replies.' : 'Replies appear in this conversation.'}
              </p>
              <div role="group" aria-label="Selected messages" className="companion-turn">
                {prompt}
              </div>
              <button className="primary" onClick={request}>
                Send
              </button>
            </>
          ) : agents ? (
            <>
              <legend>Choose agents</legend>
              {!agents.length && <small>No agents available.</small>}
              {agents.map((agent) => (
                <label key={agent.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(agent.id)}
                    onChange={(e) =>
                      choose(
                        e.target.checked
                          ? [...chosen, agent.id]
                          : chosen.filter((id) => id !== agent.id),
                      )
                    }
                  />
                  <span>{label(agent)}</span>
                </label>
              ))}
              {!!agents.length && (
                <button
                  disabled={!chosen.length}
                  onClick={() =>
                    review(
                      agents
                        .filter((agent) => chosen.includes(agent.id))
                        .map((agent) => ({ ...agent, requestId: crypto.randomUUID() })),
                    )
                  }
                >
                  Review
                </button>
              )}
            </>
          ) : (
            <>
              <legend>Choose messages</legend>
              <div className="message-selection">
                {messages.map((m) => (
                  <label key={m.id}>
                    <input
                      type="checkbox"
                      checked={selected.includes(m.id)}
                      onChange={(e) =>
                        select(
                          e.target.checked
                            ? [...selected, m.id]
                            : selected.filter((id) => id !== m.id),
                        )
                      }
                    />
                    <span>
                      <bdi>{m.name}</bdi>
                      {m.agent && ' · Agent'}
                      <br />
                      <bdi>{m.text}</bdi>
                    </span>
                  </label>
                ))}
              </div>
              <small>{prompt.length} / 2,000 characters</small>
              <button disabled={!allowed} onClick={request}>
                Choose agents
              </button>
            </>
          )}
        </fieldset>
      )}
      {visit && answers.length > 0 && (
        <>
          <p>Only you see these replies.</p>
          {answers.map((value, i) => (
            <PrivateAnswer key={i} value={value} visit={visit} />
          ))}
        </>
      )}
      {busy && <p role="status">Working…</p>}
      {error && <p role="alert">{error}</p>}
      <button onClick={close}>{busy ? 'Stop' : done ? 'Done' : 'Cancel'}</button>
    </div>
  );
}
