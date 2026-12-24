import { useRef, useState } from 'react';
import { relayUrls } from './gardenPeer';

// Each visit starts with relay access off. Credentials remain in the
// local inputs until a deliberate connection, never in a copied code.
export function useFamilyRelay(group: boolean) {
  const [useRelay, enableRelay] = useState(false);
  const url = useRef<HTMLInputElement>(null);
  const user = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  function read(): RTCIceServer | null | undefined {
    if (!useRelay) return undefined;
    const urls = relayUrls(url.current?.value.trim() || '');
    const username = user.current?.value.trim();
    const credential = password.current?.value;
    if (!urls.length || !username || !credential) return null;
    return { urls, username, credential };
  }
  return {
    useRelay,
    enableRelay,
    read,
    fields: (
      <details>
        <summary>Family relay</summary>
        <p>
          {group
            ? 'Everyone must select the same family relay and enter the same address. Home will use only that relay.'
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
        {useRelay && (
          <>
            <label>
              Relay address
              <input
                ref={url}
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
        )}
      </details>
    ),
  };
}
