import { useRef, useState } from 'react';
import {
  connection,
  FamilyConnection,
  type RelayPass,
} from './FamilyConnection';
import { relayUrls } from './gardenPeer';

declare const __TV_PROBE__: boolean;

// A private review pins only the route, never the credentials. A manual
// exchange has no reviewed route and keeps the usual explicit choice.
export type ReviewedRoute =
  | { kind: 'direct' }
  | { kind: 'relay'; address: string };

// Each visit starts with relay access off. Credentials remain in the
// local inputs until a deliberate connection, never in a copied code.
export function useFamilyRelay(group: boolean, reviewed?: ReviewedRoute) {
  const [enabled, setEnabled] = useState(false);
  const [pass, choosePass] = useState<RelayPass>();
  const [error, report] = useState('');
  function selectPass(value?: RelayPass) {
    report('');
    choosePass(value);
  }
  function enableRelay(value: boolean) {
    selectPass();
    setEnabled(value);
  }
  const useRelay = reviewed ? reviewed.kind === 'relay' : enabled;
  const url = useRef<HTMLInputElement>(null);
  const user = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  function address() {
    return reviewed?.kind === 'relay'
      ? reviewed.address
      : pass?.address || url.current?.value.trim() || '';
  }
  function read(): RTCIceServer | null | undefined {
    if (!useRelay) return undefined;
    if (group) report('');
    if ((typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) && pass) {
      // The next stage inherits the reviewed address only. Require a fresh
      // choice even if both stages use the same file.
      try {
        if (address() !== pass.address) throw Error();
        const relay = connection(pass);
        choosePass(undefined);
        return relay;
      } catch {
        choosePass(undefined);
        report(
          'This pass no longer works for this relay. Choose another pass.',
        );
        return null;
      }
    }
    const urls = relayUrls(address());
    const username = user.current?.value.trim();
    const credential = password.current?.value;
    if (!urls.length || !username || !credential) {
      if (group)
        report(
          reviewed
            ? 'Choose a pass or enter your family relay user and password.'
            : 'Choose a pass or enter your family relay address, user and password.',
        );
      return null;
    }
    return { urls, username, credential };
  }
  const manual = (
    <>
      <label>
        Relay address
        <input
          ref={url}
          readOnly={!!reviewed}
          value={reviewed?.kind === 'relay' ? reviewed.address : undefined}
          spellCheck={false}
          autoComplete="off"
          placeholder="turns:relay.example.org:443"
          maxLength={300}
        />
      </label>
      <label>
        Relay user
        <input ref={user} autoComplete="off" maxLength={256} />
      </label>
      <label>
        Relay password
        <input
          ref={password}
          type="password"
          autoComplete="off"
          maxLength={512}
        />
      </label>
    </>
  );
  const inputs =
    useRelay &&
    ((typeof __TV_PROBE__ === 'undefined' || !__TV_PROBE__) && group ? (
      <FamilyConnection
        group={{
          address: reviewed?.kind === 'relay' ? reviewed.address : undefined,
          manual,
        }}
        temporary={pass}
        choose={selectPass}
      />
    ) : (
      manual
    ));
  return {
    reviewedRoute: (): ReviewedRoute =>
      useRelay ? { kind: 'relay', address: address() } : { kind: 'direct' },
    useRelay,
    enableRelay,
    read,
    warning: error && <p role="alert">{error}</p>,
    fields: reviewed ? (
      <>
        <p>
          {useRelay
            ? 'Use the same family relay for chat. Choose your pass or enter your credentials again.'
            : 'Use the same direct route for chat. Connected Homes can see your network address.'}{' '}
          To change routes, start a new review.
        </p>
        {inputs}
      </>
    ) : (
      <details>
        <summary>Family relay</summary>
        <p>
          {group
            ? 'Everyone must use the same relay address. Choose your own family pass or enter your details. Home will use only that relay.'
            : 'For separate households, Home can try a relay you run or trust. Enabling it contacts that server even if a direct route wins.'}{' '}
          The server can see network addresses. For plain TURN, Home tries UDP
          and TCP on that server unless you specify one. Secure TURN stays on
          TLS.
        </p>
        <label>
          <input
            type="checkbox"
            checked={useRelay}
            onChange={(e) => enableRelay(e.target.checked)}
          />
          {group ? 'Use only our family relay' : 'Allow a relay for this visit'}
        </label>
        {inputs}
      </details>
    ),
  };
}
