import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { HomeProfile } from './HomeProfile';
import { loadContacts, type Contact } from './VisitContacts';
import { GyroControl } from './GyroButton';
import { createPortal } from 'react-dom';
import { Reader } from './Companion';
import { AccessDenied, IncludeTitle, localError, localHome } from './LocalHome';
import { ToolIcon } from './ToolIcon';
import { AskAgents, type Line, type Thread } from './AskAgents';
import { AttachMedia, ChatMedia, uploadMedia, type Upload } from './ChatMedia';

type Person = { id: string; name: string };
type Recent = {
  to: Recipient;
  name: string;
  text: string;
  unread: number;
  at: number;
  room?: string;
  subject?: string;
  scopeTitle?: string;
};
type Household = { me: Person; people: Person[]; threads: Recent[]; more?: boolean };
type Recipient = string | string[];
type Draft = { text: string; requestId?: string };

// A profile can be named Home or contain a comma. Show the audience before
// choosing a thread, and route only by its owner-supplied IDs.
function threadName(thread: Recent) {
  const label =
    thread.to === 'home'
      ? 'Home · everyone'
      : Array.isArray(thread.to)
        ? thread.name + ' · group'
        : thread.name;
  return thread.scopeTitle ? label + ' · ' + thread.scopeTitle : label;
}

function MessageTime({ at }: { at: number }) {
  const date = new Date(at);
  const full = date.toLocaleString([], {dateStyle: 'short', timeStyle: 'short'});
  const today = date.toDateString() === new Date().toDateString();
  return <time dateTime={date.toISOString()} title={full} aria-label={full}>
    {today ? date.toLocaleTimeString([], { timeStyle: 'short' }) : full}
  </time>;
}

function draftKey(me: string, to: Recipient, room?: string, scope?: string, start=false) {
  return JSON.stringify([me,to,room ? ['room',room] : start ? ['new',scope] : ['direct']]);
}

export type Mode = 'choose' | 'agent' | 'home' | 'people' | 'thread' | 'visit';

function Messages({
  token, ai,
  me,
  to,
  title,
  drafts,
  conversation,
  subject,
  start,
  scope,
  room,
  locked,
}: {
  token: string;
  ai: boolean;
  me: Person;
  to: Recipient;
  title?: string;
  drafts: Map<string, Draft>;
  conversation: string;
  subject?: string;
  start: boolean;
  scope?: string;
  room?: string;
  locked: () => void;
}) {
  const activeRoom = useRef(room);
  const draft = useRef(conversation);
  const [text, change] = useState(() => drafts.get(draft.current)?.text ?? '');
  // Only a text draft follows its recipient. A local file stays in the open
  // composer and has to be chosen again after leaving the conversation.
  const [file, attach] = useState<Upload>();
  const mediaRequest = useRef<string | undefined>(undefined);
  const [progress, advance] = useState<number>();
  const [lines, display] = useState<Line[] | undefined>(start ? [] : undefined);
  const [busy, wait] = useState(false);
  const [asking,ask] = useState(false);
  const [error, report] = useState('');
  const log = useRef<HTMLDivElement>(null);
  const active = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => active.current?.abort(), []);
  function edit(next: string) {
    mediaRequest.current = undefined;
    change(next);
    if (next) drafts.set(draft.current, { text: next });
    else drafts.delete(draft.current);
    report('');
  }
  async function load(send = false) {
    if (send) {
      if ((!text.trim() && !file) || busy || !lines) return;
      active.current?.abort();
      wait(true);
    } else {
      if (start && !activeRoom.current) return;
      // A read marks the thread seen. Do not read behind another tool.
      const modal = document.querySelector(
        'dialog:modal:not(.gyro-drawer):not(:has(.gyro-drawer[open]))',
      );
      if (active.current || document.hidden || modal) return;
    }
    const controller = (active.current = new AbortController());
    // A lost acknowledgement must never turn a retry into a duplicate.
    const requestId = send
      ? ((file ? mediaRequest.current : drafts.get(draft.current)?.requestId) ?? crypto.randomUUID())
      : undefined;
    if (requestId && file) mediaRequest.current = requestId;
    else if (requestId) drafts.set(draft.current, { text, requestId });
    const target = activeRoom.current ? { room: activeRoom.current } : start ? {start:true,scope} : {};
    try {
      if (send && file) {
        report('');
        advance(0);
        await uploadMedia(token, file, controller.signal, advance);
        controller.signal.throwIfAborted();
        advance(undefined);
      }
      const result = await localHome<Thread>(
        token,
        'people',
        send ? { op: 'send', to, text, requestId, attachment: file?.upload, ...target } : { op: 'read', to, ...target },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (
        JSON.stringify(result.to) !== JSON.stringify(to) ||
        !Array.isArray(result.messages) ||
        (activeRoom.current && activeRoom.current !== result.room) ||
        (!start && !activeRoom.current && result.room) ||
        (start && (typeof result.room !== 'string'||!result.room))
      )
        throw new Error('Check the conversation and try again.');
      if (start && result.room && !activeRoom.current) {
        // A first send creates a room. Only this acknowledgement can bind
        // this draft, even if the index has other conversations with them.
        activeRoom.current = result.room;
        drafts.delete(draft.current);
        draft.current = draftKey(me.id,to,result.room);
      }
      display(result.messages);
      if (send) {
        attach(undefined);
        edit('');
      } else if (!drafts.get(draft.current)?.requestId && !mediaRequest.current) report('');
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof AccessDenied) return locked();
      report(localError(reason));
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        if (send) {
          advance(undefined);
          wait(false);
        }
      }
    }
  }
  useEffect(() => {
    if(asking) return;
    const refresh = () => void load();
    refresh();
    const interval = window.setInterval(refresh, 3000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active.current?.abort();
      active.current = undefined;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [conversation, token, asking]);
  useLayoutEffect(() => {
    const list = log.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [lines?.at(-1)?.id,asking]);
  const captions = ai ? lines?.filter(line => line.text.trim()).map(({id,from,name,text,at,agent}) => ({id,from,name,text,at,agent})) : undefined;
  if(asking && captions) return <AskAgents token={token} thread={{to,room:activeRoom.current,messages:captions}}
    updated={display} close={()=>ask(false)} locked={locked}/>;
  return (
    <>
      {subject && !lines?.[0]?.text.startsWith(subject) &&
        <p className="thread-subject"><bdi>{subject}</bdi></p>}
      <div className="conversation-log" role="log" aria-label="Messages" ref={log}>
        {lines?.length === 0 && <p>No messages yet</p>}
        {lines?.map((line) => (
          <div key={line.id} className="companion-turn">
            <strong>{line.agent ? <><bdi>{line.name}</bdi> · Agent</> : line.from === me.id ? 'You' : <bdi>{line.name}</bdi>}</strong>{' '}
            <small><MessageTime at={line.at}/></small>
            {'\n'}
            <bdi>{line.text}</bdi>
            {line.attachment && <ChatMedia token={token} message={line.id} media={line.attachment} locked={locked}/>}
          </div>
        ))}
      </div>
      <form className="conversation-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void load(true);
        }}
      >
        <fieldset disabled={busy || !lines}>
          <IncludeTitle title={title} text={text} edit={edit} />
          <div className="conversation-tools">
          <AttachMedia value={file} choose={(next,problem) => {
            if (!problem) {
              edit(text);
              attach(next);
            }
            report(problem ?? '');
          }}/>
          <textarea
            aria-label="Message"
            placeholder="Message"
            maxLength={2000}
            value={text}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }
            }}
          />
          {!!captions?.length && <button type="button" onClick={()=>ask(true)}>
            <ToolIcon name="orbit" label="Ask agents"/>
          </button>}
          <button type="submit" className="primary" disabled={!text.trim() && !file}>
            <ToolIcon name="forward" label="Send" />
          </button>
          </div>
        </fieldset>
        {progress !== undefined && <button type="button" onClick={()=>active.current?.abort()}>
          Cancel upload · {progress}%
        </button>}
      </form>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

export function GyroDrawer({
  token, profile,
  scope,
  mode,
  choose,
  title,
  connected,
  visitSlot,
  editor,
  atItem,
  all,
  visit,
}: {
  token: string;
  profile?: HomeProfile;
  mode?: Mode;
  scope?: { id: string; title: string };
  choose: (mode?: Mode) => void;
  title?: string;
  connected?: (person?: Contact) => void;
  visitSlot: (el: HTMLDivElement | null) => void;
  editor?: HTMLDialogElement;
  atItem?: () => void;
  all: () => void;
  visit?: (id: string) => void;
}) {
  const panel = useRef<HTMLDialogElement>(null);
  // Keep one drawer and its drafts. While authoring inside a modal, the
  // drawer belongs inside its focus boundary. Other dialogs stay exclusive.
  const [host] = useState(() => document.createElement('div'));
  const anchor = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    (editor ?? anchor.current)?.append(host);
    return () => host.remove();
  }, [host, editor]);
  const drafts = useRef(new Map<string, Draft>());
  const agentDrafts = useRef(new Map<string,string>());
  type Page = { scope?: string; page: number };
  const [cursor, turn] = useState<Page>();
  const page = cursor?.scope === scope?.id ? cursor?.page ?? 0 : 0;
  const [directory, show] = useState<Page & { house: Household }>();
  const house = directory?.scope === scope?.id ? directory?.house : undefined;
  const current = directory?.page ?? 0;
  const [opened, setOpened] = useState<Recent>();
  const [error, report] = useState('');
  const [peers, select] = useState<string[]>([]);
  const [contacts, listContacts] = useState<Contact[]>([]);
  useEffect(() => {
    if (mode !== 'people' || scope || !profile || !connected) return;
    const request = new AbortController();
    void loadContacts(token,request.signal).then(people => {
      if (!request.signal.aborted) listContacts(people.filter(p => profile.external || p.approved));
    }).catch(() => { if (!request.signal.aborted) listContacts([]); });
    return () => { request.abort(); listContacts([]); };
  },[token,mode,scope,profile,!!connected]);
  const agentKey = scope?.id ?? '';
  const open = !!mode;
  const control = useContext(GyroControl);
  useLayoutEffect(() => {
    if (open) panel.current?.scrollTo(0, 0);
    if (mode !== 'thread' && mode !== 'home') setOpened(undefined);
  }, [mode, scope?.id]);
  useLayoutEffect(() => {
    turn(undefined);
  }, [scope?.id, open]);
  function locked() {
    drafts.current.clear();
    agentDrafts.current.clear();
    setOpened(undefined);
    show(undefined);
    select([]);
    report('Reopen Home to check access.');
  }
  useLayoutEffect(() => {
    const dialog = panel.current;
    if (!dialog || !open) return;
    const narrow = window.matchMedia('(max-width: 70rem)');
    const present = () => {
      dialog.close();
      if (narrow.matches) dialog.showModal();
      else dialog.show();
    };
    present();
    narrow.addEventListener('change', present);
    return () => {
      narrow.removeEventListener('change', present);
      dialog.close();
    };
  }, [open, editor]);
  useEffect(() => {
    if (!open) {
      select([]);
      show(undefined);
      return;
    }
    const controller = new AbortController();
    report('');
    let reading = false;
    function refresh() {
      if (reading || document.hidden) return;
      reading = true;
      void localHome<Household>(
        token,
        'people',
        { op: 'list', scope: scope?.id, page: page || undefined },
        controller.signal,
      )
        .then((value) => {
          if (controller.signal.aborted) return;
          if (scope && value.threads.some(t=>!t.room)) throw new Error('Reopen this item in Atlas.');
          if (page && !value.threads.length) {
            turn(undefined);
            return;
          }
          show({ house: value, scope: scope?.id, page });
          report('');
        })
        .catch((reason) => {
          if (controller.signal.aborted) return;
          if (reason instanceof AccessDenied) locked();
          else report(localError(reason));
        })
        .finally(() => {
          reading = false;
        });
    }
    refresh();
    const timer = mode === 'choose' ? window.setInterval(refresh, 5000) : undefined;
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [token, open, mode === 'choose', scope?.id, page]);
  const local = house?.people.filter((p) => p.id !== house.me.id) ?? [];
  const chosen = local.filter((p) => peers.includes(p.id));
  const to =
    mode === 'home' && profile?.homeChat !== false
      ? 'home'
      : mode === 'thread' && chosen.length && chosen.length === peers.length
        ? chosen.length === 1
          ? chosen[0]!.id
          : chosen.map((p) => p.id).sort()
        : undefined;
  const room = opened?.room;
  const key = house && to ? draftKey(house.me.id, to, room, scope?.id,!opened) : '';
  const subject = scope ? scope.title : opened?.room ? opened.scopeTitle : undefined;
  const close = () => choose(undefined);
  return (
    <>
      <div ref={anchor} />
      {createPortal(
        <dialog
          className="connections companion gyro-drawer"
          aria-label={control?.label}
          ref={panel}
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              close();
            }
          }}
        >
          <div ref={visitSlot} className="visit-slot" />
          {open && mode !== 'visit' && <>
          <div className="companion-heading">
            {mode !== 'choose' && (
              <button onClick={() => choose('choose')}>
                <ToolIcon name="back" label="Back" />
              </button>
            )}
            <h2>
              {mode === 'thread'
                ? chosen.map((person, index) => (
                    <bdi key={person.id}>
                      {index ? ', ' : ''}
                      {person.name}
                    </bdi>
                  ))
                : mode === 'agent'
                  ? 'Agent'
                  : mode === 'home'
                    ? 'Home'
                    : mode === 'people'
                      ? 'People'
                      : 'Conversations'}
            </h2>
            {house && (
              <small title={house.me.name}>
                As <bdi>{house.me.name}</bdi>
              </small>
            )}
            <button onClick={close}>
              <ToolIcon name="close" label="Close" />
            </button>
          </div>
          {subject && mode !== 'choose' && (
            <p className="gyro-context">
              <span title={subject}>About <bdi>{subject}</bdi></span>
            </p>
          )}
          {(mode === 'people' || mode === 'agent') && !scope && title && (
            <p className="gyro-context" title={title}>
              <span aria-hidden="true">
                <ToolIcon name="atlas" label="Viewing" />
              </span>
              <span>
                Viewing <bdi>{title}</bdi>
              </span>
            </p>
          )}
          {mode === 'choose' && (
            <>
            {scope ? (
              <button className="conversation-place" onClick={all} aria-label="All conversations">
                <ToolIcon name="back" label="All conversations" />
                <span title={scope.title}>About <bdi>{scope.title}</bdi></span>
              </button>
            ) : atItem && (
              <button className="conversation-place" onClick={atItem} aria-label="At this item">
                <ToolIcon name="atlas" label="At this item" />
                <span title={title}>Viewing <bdi>{title}</bdi></span>
              </button>
            )}
            <h3 className="conversation-label" aria-label="New conversation">New</h3>
            <div className="conversation-audience" role="group" aria-label="Conversation">
              {profile?.ai !== false && <button onClick={() => choose('agent')}>
                <ToolIcon name="orbit" label="Agent" /><span aria-hidden="true">Agent</span>
              </button>}
              {profile?.homeChat !== false && <button onClick={() => choose('home')}>
                <ToolIcon name="home" label="Home" /><span aria-hidden="true">Home</span>
              </button>}
              <button
                onClick={() => {
                  select([]);
                  choose('people');
                }}
              >
                <ToolIcon name="account" label="People" /><span aria-hidden="true">People</span>
              </button>
              {!scope && connected && <button onClick={()=>connected()}>
                <ToolIcon name="visit" label="Connected people" /><span aria-hidden="true">Visit</span>
              </button>}
            </div></>
          )}
          {error && <p role="alert">{error}</p>}
          {mode === 'choose' && house && (
            <>
              <div className="conversation-pages">
                <h3 className="conversation-label">Recent</h3>
                {(current > 0 || house.more) && <>
                  <button disabled={!current} onClick={() => turn({scope: scope?.id, page: current - 1})}>
                    <ToolIcon name="back" label="Newer conversations" />
                  </button>
                  <small role="status" aria-label="Conversation page">{current + 1}</small>
                  <button disabled={!house.more} onClick={() => turn({scope: scope?.id, page: current + 1})}>
                    <ToolIcon name="forward" label="Older conversations" />
                  </button>
                </>}
              </div>
              {!house.threads?.length && <p>Choose who to talk to.</p>}
              {house.threads?.map((thread) => (
                <button
                  className="row recent-thread"
                  key={JSON.stringify([thread.to, thread.room])}
                  aria-label={'Open conversation with ' + threadName(thread)}
                  aria-description={thread.unread ? thread.unread + ' unread' : undefined}
                  onClick={() => {
                    setOpened(thread);
                    if (thread.to === 'home') choose('home');
                    else {
                      select(Array.isArray(thread.to) ? thread.to : [thread.to]);
                      choose('thread');
                    }
                  }}
                >
                  <span>
                    <bdi title={threadName(thread)}>{threadName(thread)}</bdi>
                    {thread.at && <small><MessageTime at={thread.at}/></small>}
                    <small className="recent-subject"><bdi>{thread.subject || thread.text}</bdi></small>
                  </span>
                  {thread.unread > 0 && <strong>{thread.unread} unread</strong>}
                </button>
              ))}
            </>
          )}
          </>}
          {/* Only text drafts survive leaving Agent. A fresh list checks the
              current provider and session before restoring any draft. */}
          {mode === 'agent' && profile?.ai !== false && (
            <Reader
              key={agentKey}
              token={token}
              wiki={false}
              scope={scope?.id}
              drafts={agentDrafts.current}
              title={scope ? scope.title : title}
              close={close}
              visit={scope ? undefined : visit}
            />
          )}
          {mode === 'home' && <small>Everyone on <bdi>{profile?.homeName || 'this Home'}</bdi></small>}
          {mode === 'people' && house && (
            <fieldset className="local-people">
              <legend>
                {local.length
                  ? 'On this Home'
                  : 'No other profiles on this Home'}
              </legend>
              {local.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={peers.includes(p.id)}
                    onChange={(e) =>
                      select(
                        e.target.checked ? [...peers, p.id] : peers.filter((id) => id !== p.id),
                      )
                    }
                  />
                  <bdi>{p.name}</bdi>
                </label>
              ))}
              {!!local.length && (
                <button
                  className="primary"
                  disabled={!chosen.length}
                  onClick={() => choose('thread')}
                >
                  <ToolIcon name="forward" label="Open conversation"/>
                  <span aria-hidden="true">Start</span>
                </button>
              )}
            </fieldset>
          )}
          {mode === 'people' && !scope && profile && connected && !peers.length && (
            <fieldset className="local-people">
              <legend>Connected people</legend>
              {contacts.map(contact => (
                <button key={contact.id} className="row" onClick={() => connected(contact)}>
                  <ToolIcon name="visit" label="Visit"/> <bdi>{contact.name}</bdi>
                </button>
              ))}
              <button onClick={()=>connected()}>Manage contacts</button>
            </fieldset>
          )}
          {mode === 'thread' && chosen.length > 1 && <small>Group · On this Home</small>}
          {house && to && (
            <Messages
              key={key}
              ai={profile?.ai !== false}
              conversation={key}
              subject={opened?.subject}
              start={!opened}
              token={token}
              scope={scope?.id}
              room={room}
              title={scope || room ? undefined : title}
              me={house.me}
              to={to}
              drafts={drafts.current}
              locked={locked}
            />
          )}
        </dialog>,
        host,
      )}
    </>
  );
}
