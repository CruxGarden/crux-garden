import { useForestSound, type Trims } from './ForestSound';
import type { lightingAt } from './Plasma';
import type { GuideStep } from './QuickStart';
import { GyroButton } from './GyroButton';
import { useEffect, useRef, useState } from 'react';
import { AccessDenied, localError, localHome } from './LocalHome';
import { ToolIcon } from './ToolIcon';
import type { Lighting } from './GardenLighting';
import { weatherInputs, type Weather } from './Weather';

type Person = { id: string; name: string };
type Member = Person & {
  role: 'admin' | 'member' | 'child';
  shared: boolean;
  homeChat: boolean;
  ai: boolean;
};
export const presets: Record<Lighting, string> = {
  'Local time': 'local', Dawn: 'dawn', Daylight: 'day', Twilight: 'twilight', Evening: 'evening', Night: 'night', Midnight: 'midnight',
};
type Preferences = { webGuide?: GuideStep; homeName?: string; mood?: Trims & { still?: boolean; soft?: boolean; slowGyro?: boolean; pearl?: boolean; light?: string; weather?: string } };
export type HomeProfile = Member & Preferences & { external: boolean; admins?: Person[] };

export function useProfile(token: string, owner: boolean) {
  const [place, locate] = useState<string | null>();
  const [profile, show] = useState<HomeProfile>();
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  async function update(change?: Preferences) {
    if (!owner || active.current) return false;
    const controller = (active.current = new AbortController());
    wait(true);
    report('');
    try {
      const result = await localHome<{profile: HomeProfile}>(token,'people',
        change ? {op:'preferences', ...change} : {op:'profile'}, controller.signal, locate);
      if (controller.signal.aborted) return false;
      if (!result.profile?.id) throw new Error('Reopen Home to check your profile.');
      show(result.profile);
      return true;
    } catch (reason) {
      if (!controller.signal.aborted) {
        if (reason instanceof AccessDenied) show(undefined);
        report(localError(reason));
      }
      return false;
    } finally {
      if (!controller.signal.aborted) wait(false);
      if (active.current === controller) active.current = null;
    }
  }
  useEffect(() => {
    if (!owner) return;
    void update();
    const refresh = () => { if (!document.hidden) void update(); };
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active.current?.abort();
      active.current = null;
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [owner,token]);
  const light = (Object.keys(presets) as Lighting[]).find(label => presets[label] === profile?.mood?.light);
  const weather = (Object.keys(weatherInputs) as Weather[]).find(label => label.toLowerCase() === profile?.mood?.weather);
  return { profile, light, weather, update, busy, error, place };
}

function Pin({ label, name }: { label: string; name: string }) {
  return <label>{label}
    <input type="password" name={name} autoComplete="off" inputMode="numeric" pattern="[0-9]{6,12}" maxLength={12} required />
  </label>;
}

export function AdminPin() {
  return <Pin label="Admin PIN" name="pin"/>;
}

function Role({ role, choose }: {role: Member['role']; choose: (next: Member['role']) => void}) {
  return <>
    <label>Role
      <select value={role} onChange={e => choose(e.currentTarget.value as Member['role'])}>
        <option value="member">Member</option>
        <option value="child">Child</option>
        <option value="admin">Admin</option>
      </select>
    </label>
    {role === 'admin' && <p>Admins can manage profiles and billing.</p>}
  </>;
}

function Manage({ token, me }: { token: string; me: string }) {
  const [members, list] = useState<Member[]>();
  const [adding, add] = useState(false);
  const [role, choose] = useState<Member['role']>('member');
  const [target, edit] = useState<Member>();
  const [message, note] = useState('');
  const [error, report] = useState('');
  const [busy, wait] = useState(false);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function manage(form: HTMLFormElement) {
    if (active.current) return;
    const controller = (active.current = new AbortController());
    report('');
    note('');
    wait(true);
    const fields = new FormData(form);
    for (const field of form.querySelectorAll<HTMLInputElement>('input[type=password]')) field.value = '';
    try {
      if (adding) {
        if (fields.get('newPin') !== fields.get('repeat')) {
          report('The new PINs don’t match.');
          return;
        }
        const result = await localHome<Person & {ok:true}>(token, 'people', {
          op:'addProfile', role, name:String(fields.get('name')).trim(),
          pin:fields.get('newPin'), pinForCurrent:fields.get('pin'),
        }, controller.signal);
        if (controller.signal.aborted) return;
        if (!result.ok || !result.id) throw new Error('Check the profile list before trying again.');
        list(undefined);
        edit(undefined);
        add(false);
        note('Profile created.');
        return;
      }
      const request = { op: 'manage', pin: fields.get('pin'), ...(target && {target: target.id, role: target.role,
        shared: target.shared, homeChat: target.homeChat, ai: target.ai}) };
      const result = await localHome<{profiles: Member[]}>(token, 'people', request, controller.signal);
      if (controller.signal.aborted) return;
      const others = result.profiles.filter(p => p.id !== me);
      list(others);
      edit(others.find(p => p.id === target?.id) ?? others[0]);
      if (target) note('Access saved.');
    } catch (reason) {
      if (!controller.signal.aborted) report(localError(reason));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) wait(false);
    }
  }
  return <section>
    <h3>People on this Home</h3>
    <button aria-expanded={adding} disabled={busy} onClick={() => {
      add(!adding); choose('member'); note(''); report('');
    }}>{adding ? 'Cancel' : 'Add profile'}</button>
    {!adding && members && !members.length ? <p>No other profiles.</p> :
      <form key={String(adding)} onSubmit={e => { e.preventDefault(); void manage(e.currentTarget); }}>
        <fieldset disabled={busy}>
          {adding ? <>
            <label>Profile name<input name="name" required maxLength={40} pattern=".*\S.*" autoComplete="off"/></label>
            <Role role={role} choose={choose}/>
            {role === 'child' && <p>Visits need approval. Shared, Home conversations and AI start off.</p>}
            <small>Use 6 to 12 digits.</small>
            <Pin name="newPin" label="New PIN"/>
            <Pin name="repeat" label="Confirm PIN"/>
          </> : target && <>
            <label>Profile
              <select value={target.id} onChange={e => {
                edit(members?.find(p => p.id === e.currentTarget.value));
                note(''); report('');
              }}>
                {members?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <Role role={target.role} choose={next => {
              edit({...target, role:next, ...(next === 'child' && {shared:false,homeChat:false,ai:false})});
              note('');
            }}/>
            {target.role === 'child' && <>
              <p>Visits are limited to approved people. Shared and Home conversations include existing files and messages.</p>
              {([['shared','Shared'],['homeChat','Home conversations'],['ai','AI']] as const).map(([field,label]) =>
                <label key={field}><input type="checkbox" checked={target[field]} onChange={e => {
                  edit({...target,[field]:e.currentTarget.checked}); note('');
                }}/>{label}</label>)}
            </>}
          </>}
          <AdminPin />
          <button>{adding ? 'Create profile' : target ? 'Save access' : 'Manage profiles'}</button>
        </fieldset>
      </form>}
    {error && <p role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}

export function ProfileButton({token, profile, busy, update, error, place, trigger, guide, sky, condition, paused}: ReturnType<typeof useProfile> & {
  sky: ReturnType<typeof lightingAt>; condition: Weather; paused: boolean;
  token:string; trigger?: React.Ref<HTMLButtonElement>; guide?: (replay: boolean) => void;
}) {
  const [open, show] = useState(false);
  const forest = useForestSound({sky, weather: condition, trims: profile?.mood ?? {}, busy,
    paused: paused || !profile, save: mood => void update({mood})});
  const panel = useRef<HTMLDialogElement>(null);
  const [saved, note] = useState(false);
  useEffect(() => { if (open) panel.current?.showModal(); },[open]);
  if (!profile) return error ? <button onClick={() => void update()}>Retry profile</button> : null;
  return <>
    <button ref={trigger} className="home-profile" aria-label="Home profile" aria-haspopup="dialog"
      title={profile.name + ' · ' + profile.homeName} onClick={() => {note(false);show(true);}}>
      <bdi>{profile.name}</bdi> · <bdi>{profile.homeName}</bdi>
    </button>
    {open && <dialog ref={panel} className="connections household" aria-label="Home profile" onClose={() => show(false)}>
      <div className="actions">
        <h2><bdi>{profile.name}</bdi></h2>
        <GyroButton title="Home profile" area="people" location={place} />
        <button onClick={() => panel.current?.close()}><ToolIcon name="close" label="Close"/></button>
      </div>
      <p>{profile.role === 'admin' ? 'Admin' : profile.role === 'member' ? 'Member' : 'Child'} · Your name for this Home and Mood are private to this profile.</p>
      <form onSubmit={e => {
        e.preventDefault();
        const homeName = String(new FormData(e.currentTarget).get('homeName')).trim();
        if (homeName) void update({homeName}).then(note);
      }}>
        <label>Home name<input name="homeName" maxLength={40} required pattern=".*\S.*"
          defaultValue={profile.homeName} onInput={() => note(false)}/></label>
        <button disabled={busy}>Save name</button>
        {saved && <small role="status">Name saved.</small>}
      </form>
      <div className="actions">
        {(['still', 'soft', 'slowGyro', 'pearl', 'rareCalls'] as const).map(key =>
          <button key={key} disabled={busy} aria-pressed={!!profile.mood?.[key]}
            onClick={() => void update({mood:{[key]:!profile.mood?.[key]}})}>
            {({still:'Still', soft:'Soft', slowGyro:'Slow Gyro', pearl:'Pearl', rareCalls:'Rare calls'})[key]}
          </button>)}
      </div>
      {forest}
      {guide && <section aria-label="Settings">
        <h3>Settings</h3>
        <div className="actions">
          {profile.webGuide !== 'done' && <button disabled={busy} onClick={() => {
            panel.current?.close();
            guide(false);
          }}>{profile.webGuide ? 'Resume guide' : 'Start guide'}</button>}
          {profile.webGuide && <button disabled={busy} onClick={() => {
            panel.current?.close();
            guide(true);
          }}>Replay guide</button>}
        </div>
      </section>}
      {profile.role === 'admin' && <Manage token={token} me={profile.id}/>}
      {error && <p role="alert">{error}</p>}
    </dialog>}
  </>;
}
