import { useLayoutEffect, useRef, useState } from 'react';
import { checkConnection } from './connectionCheck';

type Result = 'checking' | 'ready' | 'failed';

export function ConnectionHealth({
  relay,
  address,
  directOnly,
  changeDirect,
  helper,
  setHelper,
}: {
  directOnly: boolean;
  helper: string;
  setHelper: (s: string) => void;
  changeDirect: (value: boolean) => void;
  relay?: (signal: AbortSignal) => Promise<RTCIceServer>;
  address?: string;
}) {
  const [device, setDevice] = useState<Result>();
  const [forwarding, setForwarding] = useState<Result>();
  const current = useRef<AbortController | undefined>(undefined);
  function cancel() {
    current.current?.abort();
    current.current = undefined;
  }
  useLayoutEffect(() => {
    window.addEventListener('pagehide', cancel);
    return () => {
      window.removeEventListener('pagehide', cancel);
      cancel();
    };
  }, []);
  async function run(withRelay: boolean) {
    cancel();
    const task = new AbortController();
    current.current = task;
    const report = withRelay ? setForwarding : setDevice;
    report('checking');
    try {
      const server = withRelay ? await relay?.(task.signal) : undefined;
      if (withRelay && !server) throw Error();
      await checkConnection(task.signal, server);
      if (!task.signal.aborted) report('ready');
    } catch {
      if (!task.signal.aborted) report('failed');
    } finally {
      if (current.current === task) current.current = undefined;
    }
  }
  const busy = device === 'checking' || forwarding === 'checking';
  return (
    <details
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          cancel();
          setDevice(undefined);
          setForwarding(undefined);
        }
      }}
    >
      <summary>Connection health</summary>
      <p>
        Test this browser without calling anyone or using a camera or
        microphone.
      </p>
      <button disabled={busy} onClick={() => void run(false)}>
        Check this device
      </button>
      <p role="status">
        {device === 'checking' && 'Checking this browser…'}
        {device === 'ready' &&
          'This browser exchanged test data locally. Internet access still needs a second Home.'}
        {device === 'failed' &&
          'This browser couldn’t complete a local test. Try a browser with WebRTC and check local network permission.'}
      </p>
      <strong>Do we need a relay?</strong>
      <p>
        Choose Direct only on both Homes and start a visit from different
        networks. If you connect, you can skip the relay for this visit. If both
        Homes are online and you can’t connect, try a family relay.
      </p>
      <label>
        <input
          type="checkbox"
          checked={directOnly}
          disabled={busy}
          onChange={(e) => {
            setForwarding(undefined);
            changeDirect(e.target.checked);
          }}
        />
        Direct only for this visit
      </label>
      {directOnly && (
        <>
          <label>
            Address helper (optional)
            <input
              spellCheck={false}
              autoComplete="off"
              placeholder="stun:family.example.org:3478"
              maxLength={265}
              value={helper}
              onChange={(e) => setHelper(e.target.value)}
            />
          </label>
          <p>
            Leave blank to skip address lookup. If your family runs a STUN
            server, entering it here lets it see your network address when you
            start this visit. It helps the two Homes find each other without
            carrying the conversation.
          </p>
        </>
      )}
      <strong>Can I host?</strong>
      <p>
        To check a relay you already run, have someone on another internet
        connection test a pass for your server here. A test on your own Wi-Fi
        can’t confirm outside access. This test won’t start a server or change
        your router.
      </p>
      {relay ? (
        <>
          <p>
            Test only <bdi>{address}</bdi>. The relay can see your network
            address and timing. This sends a tiny test message and waits for it
            to come back.
          </p>
          <button disabled={busy} onClick={() => void run(true)}>
            Test family relay
          </button>
          <p role="status">
            {forwarding === 'checking' && 'Waiting for the relay…'}
            {forwarding === 'ready' &&
              (address?.startsWith('turn:127.0.0.1:')
                ? 'Local relay passed. This address works only on this computer.'
                : 'Relay passed from this network. If you are outside the host’s network, tell them you reached their relay.')}
            {forwarding === 'failed' &&
              'Relay test failed. Check the pass, server and network, then retry. This alone can’t identify a router or provider restriction.'}
          </p>
        </>
      ) : (
        !directOnly && (
          <p>
            Choose Use a family pass or select a contact with a saved pass to
            test a relay.
          </p>
        )
      )}
      {busy && (
        <button
          onClick={() => {
            cancel();
            if (device === 'checking') setDevice(undefined);
            if (forwarding === 'checking') setForwarding(undefined);
          }}
        >
          Cancel check
        </button>
      )}
    </details>
  );
}
