import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import { PlasmaIcon } from './PlasmaIcon';

export type Editor = { dialog: HTMLDialogElement; title: string; id?:string };
export const GyroControl = createContext<{
  open: boolean;
  label: 'Conversations' | 'Gyro';
  toggle: () => void;
  setEditor: (editor?: Editor) => void;
} | null>(null);

export function GyroButton({ title,id }: { title?: string;id?:string }) {
  const control = useContext(GyroControl);
  const setEditor = control?.setEditor;
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const dialog = button.current?.closest('dialog');
    if (!setEditor || !dialog || title === undefined) return;
    setEditor({ dialog, id, title: title.trim() });
    return () => setEditor();
  }, [setEditor,title,id]);
  if (!control) return null;
  return (
    <button
      type="button"
      ref={button}
      className="devices conversation-toggle"
      aria-expanded={control.open}
      onClick={control.toggle}
    >
      <span className="tool-icon">
        <PlasmaIcon item={{ role: 'gyro', garden: false }} />
        <span className="tool-label">{control.open ? 'Close ' : 'Open '}{control.label}</span>
      </span>
    </button>
  );
}
