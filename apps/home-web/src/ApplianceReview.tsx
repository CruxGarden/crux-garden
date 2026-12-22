import { useEffect, useState } from 'react';

type Entity = { id: string; name: string };
type Inventory = {
  connected: boolean;
  revision: number;
  lights: (Entity & { state: string })[];
  thermostats: (Entity & { adjustable: boolean })[];
};

// Only load the owner's current inventory on an explicit request. Keep the
// choices tied to this revision even if another tab replaces the connection.
export function ApplianceReview({
  token,
  name,
  approve,
  cancel,
}: {
  token: string;
  name: string;
  approve: (ids: string[], revision: number) => void;
  cancel: () => void;
}) {
  const [inventory, setInventory] = useState<Inventory>();
  const [failed, fail] = useState(false);
  const [selected, select] = useState<string[]>([]);
  const [review, showReview] = useState(false);
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const res = await fetch('/api/lights', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + token,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ op: 'status' }),
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(15000),
          ]),
        });
        if (!res.ok) throw Error();
        const inventory: Inventory = await res.json();
        if (!controller.signal.aborted) setInventory(inventory);
      } catch {
        if (!controller.signal.aborted) fail(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [token]);

  const available = inventory?.connected
    ? [
        ...inventory.lights.filter(
          (d) => d.state === 'on' || d.state === 'off',
        ),
        ...inventory.thermostats.filter((d) => d.adjustable),
      ]
    : [];
  const pageSize = 8;
  const matches = available.filter((d) =>
    (d.name + ' ' + d.id).toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      {failed ? (
        <p role="alert">
          Couldn’t load appliances. Check Smart Home and try again.
        </p>
      ) : !inventory ? (
        <p role="status">Checking Smart Home…</p>
      ) : !inventory.connected ? (
        <p>Connect Home Assistant in this browser’s Smart Home panel first.</p>
      ) : !available.length ? (
        <p>
          No controllable lights or thermostats. Refresh devices in Smart Home.
        </p>
      ) : review ? (
        <>
          <p>
            Allow {name} to control these appliances for one hour? Disconnecting
            or replacing the Home Assistant connection ends access early.
          </p>
          <ul>
            {available
              .filter((d) => selected.includes(d.id))
              .map((d) => (
                <li key={d.id}>
                  {d.name} · {d.id}
                </li>
              ))}
          </ul>
          <button
            className="primary"
            onClick={() => approve(selected, inventory.revision)}
          >
            Allow for 1 hour
          </button>{' '}
          <button onClick={() => showReview(false)}>Edit selection</button>{' '}
        </>
      ) : (
        <>
          <p>
            Choose up to 16 lights to switch or thermostats to adjust. Only the
            selected appliances will be shared.
          </p>
          {available.length > pageSize && (
            <label>
              Find an appliance
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
              />
            </label>
          )}
          {!matches.length && <p>No matches.</p>}
          {matches.slice(offset, offset + pageSize).map(({ id, name }) => {
            const checked = selected.includes(id);
            return (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!checked && selected.length >= 16}
                  onChange={() =>
                    select(
                      checked
                        ? selected.filter((v) => v !== id)
                        : [...selected, id],
                    )
                  }
                />
                {name} · {id}
              </label>
            );
          })}
          {matches.length > pageSize && (
            <div className="actions">
              <button
                disabled={!offset}
                onClick={() => setOffset(offset - pageSize)}
              >
                Previous
              </button>
              <span>
                {offset + 1}–{Math.min(offset + pageSize, matches.length)} of{' '}
                {matches.length}
              </span>
              <button
                disabled={offset + pageSize >= matches.length}
                onClick={() => setOffset(offset + pageSize)}
              >
                Next
              </button>
            </div>
          )}
          <button
            className="primary"
            disabled={!selected.length}
            onClick={() => showReview(true)}
          >
            Review ({selected.length})
          </button>{' '}
        </>
      )}
      <button onClick={cancel}>Cancel</button>
    </>
  );
}
