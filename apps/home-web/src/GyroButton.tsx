import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { Locations, PanelArea } from './homeLocations';
import { PlasmaIcon } from './PlasmaIcon';

export type Editor = {
  dialog: HTMLDialogElement;
  title: string;
  id?: string;
  area?: PanelArea;
  place?: string;
};
export const GyroControl = createContext<{
  open: boolean;
  locations: Locations;
  label: 'Conversations' | 'Gyro';
  toggle: () => void;
  setEditor: (editor?: Editor) => void;
} | null>(null);

export function GyroButton({
  title,
  id,
  area,
  location,
  place,
  disabled,
}: {
  title?: string;
  id?: string;
  area?: PanelArea;
  location?: string | null;
  place?: string;
  disabled?: boolean;
}) {
  const control = useContext(GyroControl);
  const setEditor = control?.setEditor;
  const known = area && control?.locations[area];
  // A saved app keeps its own identity. A different panel never takes
  // precedence over a mismatched or rejected authenticated response.
  const address =
    id ??
    (location === undefined
      ? known
      : location && (!known || location === known)
        ? location
        : undefined);
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = button.current?.closest('dialog');
    if (!setEditor || !dialog || title === undefined) return;
    setEditor({
      dialog,
      id: address,
      title: title.trim(),
      area,
      place: id ? undefined : place,
    });
    return () => setEditor();
  }, [setEditor, title, id, address, area, place]);
  if (!control) return null;
  return (
    <button
      type="button"
      ref={button}
      className="devices conversation-toggle"
      disabled={disabled}
      aria-expanded={control.open}
      onClick={control.toggle}
    >
      <span className="tool-icon">
        <PlasmaIcon item={{ role: 'gyro', garden: false }} />
        <span className="tool-label">
          {control.open ? 'Close ' : 'Open '}
          {control.label}
        </span>
      </span>
    </button>
  );
}
