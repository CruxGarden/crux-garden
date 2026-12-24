import { useLayoutEffect, useRef, useState } from 'react';
import { contactRequest } from './VisitContacts';

// A personal owner grants one controller on the local network. During
// setup the server accepts no commands. An approved ID is consumed by
// the mounted call or invitation and never copied to another one.
export function VisitLink({
  token,
  allow,
  purpose,
  groupCall,
  children,
}: {
  token: string;
  allow: (id: string) => void;
  purpose: string;
  groupCall?: symbol;
  children?: React.ReactNode;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [hosts, setHosts] = useState<string[]>([]);
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<
    'off' | 'network' | 'opening' | 'waiting' | 'compare' | 'checking' | 'lost'
  >('off');
  const active = useRef<{
    cancel: () => void;
    approve: (value: string) => void;
  } | null>(null);
  useLayoutEffect(() => {
    const leave = () => active.current?.cancel();
    function hide(event: Event) {
      if (
        event.target instanceof HTMLDetailsElement &&
        !event.target.open &&
        event.target.contains(container.current)
      )
        leave();
    }
    const visibility = () => {
      if (document.hidden) leave();
    };
    if (groupCall) document.addEventListener('visibilitychange', visibility);
    document.addEventListener('toggle', hide, true);
    window.addEventListener('pagehide', leave);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('toggle', hide, true);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [token, groupCall]);

  function begin(host?: string) {
    if (active.current || (groupCall && document.hidden)) return;
    const id = crypto.randomUUID().replaceAll('-', '');
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let checking = false;
    const packet = (action: string) => ({ op: 'tvLink', id, action });
    function stop(reason: 'off' | 'lost' = 'off', approved = false) {
      if (signal.aborted) return;
      controller.abort();
      clearTimeout(timer);
      active.current = null;
      setCode('');
      setAddress('');
      setHosts([]);
      setPhase(reason);
      if (host && !approved)
        void contactRequest(
          token,
          packet('stop'),
          AbortSignal.timeout(3000),
        ).catch(() => {});
    }
    async function step(
      action: 'hosts' | 'start' | 'sync' | 'approve',
      value?: string,
    ) {
      if (signal.aborted) return;
      try {
        const reply = await contactRequest<{
          hosts?: string[];
          address?: string;
          state?: string;
        }>(
          token,
          action === 'hosts'
            ? { op: 'tvLink', action }
            : {
                ...packet(action),
                ...(action === 'start' && { host }),
                ...(action === 'approve' && { code: value }),
              },
          AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        );
        if (signal.aborted || checking !== (action === 'approve')) return;
        if (action === 'hosts') {
          if (!reply.hosts?.length) throw Error();
          stop();
          setHosts(reply.hosts);
          setPhase('network');
          return;
        }
        if (action === 'approve') {
          if (reply.state !== 'approved') throw Error();
          stop('off', true);
          allow(id);
          return;
        }
        if (action === 'start' && reply.address) {
          setAddress(reply.address);
          setPhase('waiting');
        } else if (reply.state === 'compare') setPhase('compare');
        else if (reply.state !== 'waiting') throw Error();
        timer = window.setTimeout(() => void step('sync'), 600);
      } catch {
        if (checking === (action === 'approve')) stop('lost');
      }
    }
    active.current = {
      cancel: () => stop(),
      approve: (value) => {
        if (checking || !/^\d{8}$/.test(value)) return;
        checking = true;
        clearTimeout(timer);
        setPhase('checking');
        void step('approve', value);
      },
    };
    setPhase('opening');
    void step(host ? 'start' : 'hosts');
  }
  if (phase === 'off' || phase === 'lost')
    return (
      <>
        {phase === 'lost' && (
          <p role="status">
            Couldn’t link this TV. Check both devices are on the same private
            network and try again.
          </p>
        )}
        {children}
        <button type="button" onClick={() => begin()}>
          Use a Crux Garden TV
        </button>
      </>
    );
  return (
    <div ref={container}>
      <p>
        {purpose}{' '}
        {groupCall
          ? 'Sound and video stay on this computer unless you approve group playback separately.'
          : 'Sound and video stay here unless you approve playback separately.'}
      </p>
      {phase === 'network' && (
        <>
          <p>
            Choose this computer’s address on your home network. Home will
            listen for one TV for two minutes.
          </p>
          {hosts.map((host) => (
            <button type="button" key={host} onClick={() => begin(host)}>
              {host}
            </button>
          ))}
        </>
      )}
      {phase === 'opening' && <p role="status">Preparing connection…</p>}
      {phase === 'waiting' && (
        <p role="status">
          On your TV, open Apps → Visit family and enter{' '}
          <strong>{address}</strong>.
        </p>
      )}
      {phase === 'compare' && (
        <>
          <label>
            Eight digits on your TV
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          </label>
          <button
            type="button"
            disabled={code.length !== 8}
            onClick={() => active.current?.approve(code)}
          >
            Allow this TV once
          </button>
        </>
      )}
      {phase === 'checking' && <p role="status">Checking the TV…</p>}
      <button
        type="button"
        onClick={() => {
          active.current?.cancel();
          setPhase('off');
          setHosts([]);
        }}
      >
        Cancel TV setup
      </button>
    </div>
  );
}
