import { useLayoutEffect, useRef, useState } from 'react';
import type { HomeProfile } from './HomeProfile';
import { PlasmaIcon } from './PlasmaIcon';
import { ToolIcon } from './ToolIcon';
import './quickStart.css';

const steps = ['welcome', 'personalize', 'note', 'find', 'talk', 'done'] as const;
export type GuideStep = typeof steps[number];
const welcome = 'I’m Gyro. Let’s set up your Home.';

type Guide = {
  profile: HomeProfile;
  active: boolean;
  busy: boolean;
  writing: boolean;
  advance: (step: GuideStep) => void;
  pause: () => void;
  devices?: () => void;
  personalize: () => void;
  lighting: () => void;
  library?: () => void;
  create?: () => void;
  readOnly: boolean;
  read: (id: string) => void;
  home: () => void;
  atHome: boolean;
  note?: string;
  selectedNote?: string;
  remember: (id: string) => void;
  visit: (id: string) => void;
  atlasId?: string;
  talk?: () => void;
};

export function QuickStart({
  profile, active, busy, writing, advance, pause, devices, personalize,
  lighting, library, create, readOnly, read, home, atHome, note, selectedNote, remember,
  visit, atlasId, talk,
}: Guide) {
  const step = profile.webGuide ?? 'welcome';
  const [more, explain] = useState(false);
  const heading = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    explain(false);
    if (active && !writing) heading.current?.focus({preventScroll: true});
  }, [step, active]);
  if (!active && profile.webGuide) return null;
  const found = !!note && atlasId === note;
  const last = step === 'talk';
  const index = steps.indexOf(step);
  if (index < 0 || step === 'done') return null;
  const next = step === 'note' && !note ? 'talk' : steps[index + 1]!;
  const previous = last && !note ? 'note' : steps[Math.max(0, index - 1)]!;
  const headingText = {
    welcome,
    personalize: 'What should we call your Home?',
    note: writing ? 'Choose Save when you’re ready.'
      : note ? 'Note saved'
      : readOnly ? 'This Library is read-only.'
      : 'Your notes and files live here.',
    find: found ? 'Note found'
      : !note && !selectedNote ? 'Choose a note in Library.'
      : 'Atlas helps you find your way back.',
    talk: 'Opening a chat keeps your note private.',
  }[step];
  const detail = {
    welcome: 'You’re connected to this Home. Resume from Home profile settings. This guide works locally with AI off. ' +
      (profile.ai ? 'AI chat is optional.' : 'AI chat is off for this profile.') +
      (devices ? ' In Devices, check the pairing code on both screens before choosing access.' : ''),
    personalize: 'Your Home name, lighting and weather belong to your profile. You can change them later in Home profile and the toolbar.',
    note: 'Use New note to write or New folder to organize. Linked devices with Library access can see these notes.',
    find: 'Atlas is on the left. Return to Library to choose a note again after unlocking. Save version marks a point you can return to.',
    talk: 'Check the location and the people in Conversations before sending anything.' +
      (profile.shared ? ' Shared is visible to local profiles with Shared access.' : '') +
      (profile.external ? ' A person on another Home needs an invitation.' : ''),
  }[step];
  function action() {
    if (writing) return null;
    switch (step) {
      case 'welcome': return devices && <button onClick={devices}>Review devices</button>;
      case 'personalize': return <>
        <button onClick={personalize}>Name Home</button>
        <button onClick={lighting}>Try lighting</button>
      </>;
      case 'note':
        if (note || readOnly) return null;
        if (create) return <button onClick={create}>Write a note</button>;
        return library && <button onClick={library}>Open Library</button>;
      case 'find':
        if (found) return <button onClick={() => read(note)}>Read note</button>;
        if (!note && selectedNote)
          return <button onClick={() => remember(selectedNote)}>Use open note</button>;
        if (!note) return library && <button onClick={library}>Open Library</button>;
        if (atHome) return <button onClick={() => visit(note)}>Find in Atlas</button>;
        return <button onClick={home}>Go Home</button>;
      case 'talk': return talk && <button onClick={talk}>Open conversations</button>;
    }
  }
  return <aside aria-label="Quick start" className="quick-start">
    <div className="guide-row">
      <span className="guide-cue" ref={heading} tabIndex={-1} aria-live="polite">
        <span aria-hidden="true"><PlasmaIcon item={{role:'gyro', garden:false}} /></span>
        {headingText}
      </span>
      {!active ? <button disabled={busy} onClick={() => advance('welcome')}>Start guide</button> :
        <div className="guide-choices">
          {!busy && action()}
          <button aria-expanded={more} onClick={() => explain(!more)}>Learn more</button>
        </div>}
      <button onClick={pause} disabled={busy}>
        <ToolIcon name="close" label={active ? 'Pause guide' : 'Dismiss guide'} />
      </button>
    </div>
    {active && <>
      {more && <p>{detail}</p>}
      <div className="guide-row guide-steps">
        <button disabled={!index || busy || writing} onClick={() => advance(previous)}>Back</button>
        <small>{index + 1} / {steps.length - 1}</small>
        {index > 0 && !last &&
          <button disabled={busy || writing} onClick={() => advance(next)}>Skip</button>}
        <button className="primary" disabled={busy || writing || (step === 'find' && !found)}
          onClick={() => advance(next)}>{last ? 'Done' : 'Next'}</button>
      </div>
    </>}
  </aside>;
}
