import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

export function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function CalendarMonth({
  date,
  select,
  items,
  focusOnOpen = false,
}: {
  date: Date;
  focusOnOpen?: boolean;
  select: (date: Date) => void;
  items: { at: number }[];
}) {
  const current = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(focusOnOpen);
  useLayoutEffect(() => {
    if (!focusDay.current) return;
    focusDay.current = false;
    current.current?.focus();
  }, [date]);

  const year = date.getFullYear();
  const month = date.getMonth();
  const today = new Date();
  // Step by civil dates, including across a daylight saving transition.
  const day = (n: number, offset = 0) => new Date(year, month + offset, n, 12);
  const length = day(0, 1).getDate();
  // Home owns recurrence. Count only its next active times, including snoozes.
  const counts = new Map<number, number>();
  for (const item of items) {
    const at = new Date(item.at);
    if (at.getMonth() !== month || at.getFullYear() !== year) continue;
    const n = at.getDate();
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    const n = date.getDate();
    let next: Date;
    switch (event.key) {
      case 'ArrowLeft':
        next = day(n - 1);
        break;
      case 'ArrowRight':
        next = day(n + 1);
        break;
      case 'ArrowUp':
        next = day(n - 7);
        break;
      case 'ArrowDown':
        next = day(n + 7);
        break;
      case 'PageUp':
        next = day(1, -1);
        break;
      case 'PageDown':
        next = day(1, 1);
        break;
      case 'Home':
        next = day(1);
        break;
      case 'End':
        next = day(length);
        break;
      default:
        return;
    }
    event.preventDefault();
    focusDay.current = true;
    select(next);
  }

  return (
    <div className="calendar-month" role="group" aria-label="Month view">
      <div className="month-heading">
        <button aria-label="Previous month" onClick={() => select(day(1, -1))}>
          ‹
        </button>
        <h3 aria-live="polite">
          {date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
        </h3>
        <button aria-label="Next month" onClick={() => select(day(1, 1))}>
          ›
        </button>
        <button onClick={() => select(new Date())}>Today</button>
      </div>
      <div className="month-days">
        {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((name) => (
          <span aria-hidden="true" key={name}>
            {name}
          </span>
        ))}
        {Array.from({ length }, (_, index) => {
          const n = index + 1;
          const value = day(n);
          const selected = date.getDate() === n;
          const count = counts.get(n) ?? 0;
          const label = value.toLocaleDateString('en-US', {
            dateStyle: 'full',
          });
          return (
            <button
              key={n}
              ref={selected ? current : null}
              tabIndex={selected ? 0 : -1}
              style={
                n === 1 ? { gridColumnStart: value.getDay() + 1 } : undefined
              }
              aria-label={
                label + ', ' + count + (count === 1 ? ' item' : ' items')
              }
              aria-current={sameDay(value, today) ? 'date' : undefined}
              aria-pressed={selected}
              className={count ? 'scheduled' : undefined}
              onKeyDown={navigate}
              onClick={() => select(value)}
            >
              {n}
            </button>
          );
        })}
      </div>
      <p>Dots mark each schedule’s next active date.</p>
      <strong aria-live="polite">
        {date.toLocaleDateString('en-US', { dateStyle: 'full' })}
      </strong>
    </div>
  );
}
