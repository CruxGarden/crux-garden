import { useEffect, useRef, useState } from 'react';

type Setup = {
  managed: boolean;
  url?: string;
  canHost?: boolean;
  revision?: string;
};

export function CallServiceSettings({
  token,
  alternate,
  back,
}: {
  token: string;
  alternate: boolean;
  back: () => void;
}) {
  const [settings, setSettings] = useState<Setup>();
  const [host, setHost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [changed, setChanged] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const address = useRef<HTMLInputElement>(null);
  const key = useRef<HTMLInputElement>(null);
  const secret = useRef<HTMLInputElement>(null);

  async function request(input: object, signal?: AbortSignal) {
    const result = await fetch('/api/visit-service', {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(alternate ? { ...input, alternate: true } : input),
    });
    if (!result.ok) throw Error(String(result.status));
    return result.json();
  }
  useEffect(() => {
    const controller = new AbortController();
    void request({ op: 'setup' }, controller.signal)
      .then(setSettings)
      .catch(() => {
        if (!controller.signal.aborted)
          setProblem('Couldn’t read the settings. Reopen Groups to try again.');
      });
    return () => controller.abort();
  }, [token]);

  async function update() {
    if (!settings || settings.managed || busy) return;
    setBusy(true);
    setProblem('');
    try {
      if (settings.url) {
        if (!confirm) return;
        await request({
          op: 'forget',
          approved: true,
          revision: settings.revision,
        });
      } else {
        // Never put the credentials in React state, page history, storage
        // or an error message. Clear the controls before awaiting the owner.
        const save = request({
          op: 'configure',
          approved: true,
          url: address.current?.value.trim(),
          ...(host && {
            apiKey: key.current?.value,
            secret: secret.current?.value,
          }),
        });
        if (key.current) key.current.value = '';
        if (secret.current) secret.current.value = '';
        await save;
      }
      setChanged(true);
    } catch (e) {
      setProblem(
        e instanceof Error && e.message === '400'
          ? 'Check the address and credentials. Use a private wss:// address without a path.'
          : 'Reopen settings to check what was saved. Finish any active room check first.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="visit-groups" aria-label="Family call service">
      <button autoFocus onClick={back} disabled={busy}>
        Back to Groups
      </button>
      <h3>{alternate ? 'Second family service' : 'Family call service'}</h3>
      {alternate && (
        <p>
          For a planned switch during a call. Choose another family server with
          a different host. Everyone must check and approve it separately.
        </p>
      )}
      {changed ? (
        <>
          <p role="status">
            {settings?.url ? 'Service forgotten.' : 'Saved until Home quits.'}{' '}
            Reload this tab to apply the change. Save any other work in this tab
            first.
          </p>
          <button
            onClick={() => {
              history.replaceState({ returnToGroups: true }, '', '/');
              location.reload();
            }}
          >
            Reload and return to Groups
          </button>
        </>
      ) : (
        settings && (
          <>
            <p>
              Optional for forwarding a group call. Direct calls work without
              it. Saving here won’t contact anyone or turn on a microphone or
              camera.
            </p>
            {settings.url && (
              <p>
                <bdi>{settings.url}</bdi> ·{' '}
                {settings.canHost
                  ? 'Can host checks and calls'
                  : 'Can join checks and calls'}
              </p>
            )}
            {settings.managed ? (
              <p>Managed by this computer’s startup settings.</p>
            ) : settings.url ? (
              <>
                <p>
                  Available until Home quits. Forgetting prevents new checks.
                  End any check already in progress first.
                </p>
                {confirm ? (
                  <>
                    <button disabled={busy} onClick={() => setConfirm(false)}>
                      Keep service
                    </button>
                    <button disabled={busy} onClick={() => void update()}>
                      Confirm forget
                    </button>
                  </>
                ) : (
                  <button onClick={() => setConfirm(true)}>
                    Forget service
                  </button>
                )}
              </>
            ) : (
              <form
                autoComplete="off"
                onSubmit={(e) => {
                  e.preventDefault();
                  void update();
                }}
              >
                <label>
                  Private LiveKit address
                  <input
                    ref={address}
                    type="url"
                    placeholder="wss://calls.example.org"
                    maxLength={280}
                    required
                    readOnly={busy}
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={host}
                    disabled={busy}
                    onChange={(e) => setHost(e.target.checked)}
                  />{' '}
                  I run this service
                </label>
                {host && (
                  <>
                    <p>
                      Only the service owner needs these credentials. Never
                      share them with guests.
                    </p>
                    <label>
                      LiveKit API key
                      <input
                        ref={key}
                        type="password"
                        autoComplete="new-password"
                        maxLength={128}
                        required
                        readOnly={busy}
                      />
                    </label>
                    <label>
                      LiveKit secret
                      <input
                        ref={secret}
                        type="password"
                        autoComplete="new-password"
                        minLength={32}
                        maxLength={512}
                        required
                        readOnly={busy}
                      />
                    </label>
                  </>
                )}
                <p>
                  Use only a service you trust. When you agree to a check or
                  call, the group sees the service address and the service sees
                  your network address. The operator can access forwarded sound
                  and video.
                </p>
                <button disabled={busy}>Use until Home quits</button>
              </form>
            )}
          </>
        )
      )}
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}
