export type Family = { family: string; discovery?: string; relay?: string };
export type Route = 'direct' | 'lookup' | 'relay';

// Keep the one-time credential inside this call window. A group shares
// it between the two outbound connections for the same approved visit.
export function takeRelay(address?: string): RTCIceServer | undefined {
  if (address) {
    // Qt intercepts this prompt inside the trusted call window. No grant
    // passes through the local HTTP listener or either meeting request.
    const pass = JSON.parse(
      window.prompt('TV family relay', address) || 'null',
    );
    if (
      !pass ||
      pass.format !== 'crux-family-relay-1' ||
      pass.address !== address ||
      !(pass.expires > Date.now() / 1000) ||
      !pass.user ||
      !pass.credential
    )
      throw Error();
    return {
      urls: address,
      username: pass.user,
      credential: pass.credential,
    };
  }
}

export function RoutePicker({
  options,
  route,
  choose,
}: {
  options: Family;
  route: Route;
  choose: (route: Route) => void;
}) {
  return (
    <div className="tv-routes" role="group" aria-label="Connection">
      <button
        aria-pressed={route === 'direct'}
        onClick={() => choose('direct')}
      >
        Direct
      </button>
      {options.discovery && (
        <button
          aria-pressed={route === 'lookup'}
          onClick={() => choose('lookup')}
        >
          Address lookup
        </button>
      )}
      {options.relay && (
        <button
          aria-pressed={route === 'relay'}
          onClick={() => choose('relay')}
        >
          Family relay
        </button>
      )}
    </div>
  );
}
