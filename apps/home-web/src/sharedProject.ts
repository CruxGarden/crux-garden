import { privateLinkWarning } from '../../home-desktop/garden-view/BuilderFormat.js';

// One ordered, ephemeral project per confirmed two-person visit. The local
// owner retains exclusive control of any save, permissions and routing.
const kinds = ['file', 'website', 'quiz', 'art', 'app'] as const;
export type Project = {
  kind: (typeof kinds)[number];
  title: string;
  body: string;
};
export type ProjectState = {
  phase: 'idle' | 'asking' | 'offered' | 'active';
  project: Project;
  editing: boolean;
  host: boolean;
  pending: boolean;
  notice: string;
};
export const initialProject: ProjectState = {
  phase: 'idle',
  project: { kind: 'file', title: '', body: '' },
  editing: false,
  host: false,
  pending: false,
  notice: '',
};

function valid(project: Project) {
  const { title, kind, body } = project;
  if (
    !kinds.includes(kind) ||
    typeof title !== 'string' ||
    title.length > 120 ||
    /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(
      title,
    ) ||
    typeof body !== 'string' ||
    body.length > 12000 ||
    privateLinkWarning(title, body) ||
    /[\u0000-\u0008\u000b-\u001f]/.test(body)
  )
    return false;
  if (kind === 'art' && !/^(?:[0-7]{16}\n){15}[0-7]{16}$/.test(body))
    return false;
  // Do not accept a truncated UTF-16 pair. Blank or in-progress text
  // (including incomplete quiz questions) is a legitimate shared draft.
  try {
    encodeURIComponent(title + '\n' + body);
  } catch {
    return false;
  }
  return true;
}

// Browser selection offsets are UTF-16, unlike the code point indices used
// for edits. Leave a caret just before a concurrent insertion in place.
export function mapCaret(before: string, after: string, index: number) {
  let left = 0;
  while (left < before.length && before[left] === after[left]) left++;
  let a = before.length,
    b = after.length;
  while (a > left && b > left && before[a - 1] === after[b - 1]) {
    a--;
    b--;
  }
  const at = index <= left ? index : index >= a ? index + b - a : b;
  return /[\udc00-\udfff]/.test(after[at] ?? '') ? at + 1 : at;
}

// Characters keep local identity across edits. A deletion removes only the
// characters that editor saw, never text inserted concurrently by the peer.
// Retain the agreed revision, one unacknowledged change, the current draft
// and the field being composed. No growing history or peer-supplied IDs.
type Text = { ch: string }[];
type Draft = { title: Text; body: Text };
function materialize(kind: Project['kind'], draft: Draft) {
  return { kind, title: stringOf(draft.title), body: stringOf(draft.body) };
}
type Splice = [number, number, string];
// Even a double-escaped chunk must fit one 25k envelope. An edit can have
// at most one splice per retained character, plus one at the end.
const chunkSize = 12000;
const maxPatch = 12122 * 17 + 12120 * 2 + 8;
const chars = (value: string) => Array.from(value, (ch) => ({ ch }));
const stringOf = (value: Text) => value.map((c) => c.ch).join('');

function edit(previous: Text, value: string) {
  const next = chars(value);
  let i = 0;
  while (i < previous.length && previous[i]!.ch === next[i]?.ch) {
    next[i] = previous[i]!;
    i++;
  }
  if (i === previous.length && i === next.length) return previous;
  let a = previous.length,
    b = next.length;
  while (a > i && b > i && previous[a - 1]!.ch === next[b - 1]!.ch)
    next[--b] = previous[--a]!;
  return next;
}

// A batch can contain several disjoint changes. Encode only their positions
// in the acknowledged text, deletion counts and new strings.
function changes(base: Text, next: Text) {
  const result: Splice[] = [];
  if (base === next) return result;
  const positions = new Map(base.map((c, index) => [c, index]));
  let offset = 0,
    i = 0;
  while (offset < base.length || i < next.length) {
    const start = i;
    while (i < next.length && !positions.has(next[i]!)) i++;
    const resume = positions.get(next[i]!) ?? base.length;
    if (start !== i || resume !== offset)
      result.push([offset, resume - offset, stringOf(next.slice(start, i))]);
    offset = resume + 1;
    i++;
  }
  return result;
}

function apply(base: Text, patch: unknown) {
  if (!Array.isArray(patch)) return;
  if (!patch.length) return base;
  const result: Text = [];
  let cursor = 0;
  for (const part of patch) {
    if (!Array.isArray(part) || part.length !== 3) return;
    const [at, count, text] = part;
    if (
      !Number.isSafeInteger(at) ||
      at < cursor ||
      !Number.isSafeInteger(count) ||
      count < 0 ||
      at + count > base.length ||
      typeof text !== 'string' ||
      result.length + at - cursor + text.length > 12000 ||
      (!count && !text) ||
      /[\ud800-\udfff]/u.test(text)
    )
      return;
    result.push(...base.slice(cursor, at), ...chars(text));
    cursor = at + count;
  }
  result.push(...base.slice(cursor));
  return result;
}

function mergeText(base: Text, first: Text, second: Text) {
  if (base === first) return second;
  if (base === second) return first;
  const original = new Set(base);
  let a = 0,
    b = 0;
  const result: Text = [];
  for (let i = 0; i <= base.length; i++) {
    // Both directions put the inviter's run first at the same position.
    while (a < first.length && !original.has(first[a]!))
      result.push(first[a++]!);
    while (b < second.length && !original.has(second[b]!))
      result.push(second[b++]!);
    if (i === base.length) break;
    const c = base[i]!;
    if (c === first[a] && c === second[b]) result.push(c);
    if (c === first[a]) a++;
    if (c === second[b]) b++;
  }
  return result;
}

export class SharedProject {
  state = initialProject;
  busy = false;
  private id = '';
  private base?: Draft;
  private sent?: Draft;
  private local?: Draft;
  private composition?: { field: keyof Draft; base: Text };
  private partial = '';
  private outgoing = 0;
  private incoming = 0;
  private timer?: number;
  private deadline?: number;
  private period = 0;
  private frames = 0;
  private disposed = false;

  constructor(
    private channel: RTCDataChannel,
    private render: (s: ProjectState) => void,
  ) {
    channel.addEventListener('message', this.receive);
    channel.addEventListener('close', this.lost);
    channel.addEventListener('error', this.lost);
    window.addEventListener('pagehide', this.withdraw);
  }
  dispose() {
    this.disposed = true;
    this.channel.removeEventListener('message', this.receive);
    this.channel.removeEventListener('close', this.lost);
    this.channel.removeEventListener('error', this.lost);
    window.removeEventListener('pagehide', this.withdraw);
    this.withdraw();
  }
  private show(next: Partial<ProjectState>) {
    this.state = { ...this.state, ...next };
    if (!this.disposed) this.render(this.state);
  }
  private finish(notice: string) {
    window.clearTimeout(this.timer);
    window.clearTimeout(this.deadline);
    this.timer = undefined;
    this.base = this.sent = this.local = this.composition = undefined;
    this.id = '';
    this.incoming = this.outgoing = 0;
    this.partial = '';
    this.show({
      phase: 'idle',
      editing: false,
      pending: false,
      host: false,
      notice,
    });
  }
  private lost = () => {
    if (this.id)
      this.finish(
        'Builder disconnected. Check your last changes before saving.',
      );
  };
  private send(id: string, action: string, ...args: unknown[]) {
    try {
      const data = JSON.stringify([action, id, ...args]);
      if (
        this.channel.readyState !== 'open' ||
        this.channel.bufferedAmount > 256 * 1024 ||
        data.length > 25000
      )
        throw Error();
      this.channel.send(data);
      return true;
    } catch {
      this.lost();
      return false;
    }
  }
  private fail = () => {
    if (this.id && this.send(this.id, 'end')) this.lost();
  };
  invite(project: Project) {
    if (
      this.id ||
      this.busy ||
      this.disposed ||
      typeof project.body !== 'string'
    )
      return false;
    const { kind, title } = project;
    const body = project.body.replace(/\r\n?/g, '\n');
    if (!valid({ kind, title, body })) return false;
    this.id = crypto.randomUUID();
    // Version the handshake, so a turn-taking client cannot join an editor
    // that now allows both participants to write at once.
    if (!this.send(this.id, 'invite', kind, 2)) return false;
    this.deadline = window.setTimeout(this.stop, 30000);
    this.show({
      phase: 'asking',
      notice: '',
      host: true,
      project: { kind, title, body },
    });
    return true;
  }
  join() {
    if (this.state.phase !== 'offered' || this.busy || this.disposed)
      return false;
    if (!this.send(this.id, 'accept', 2)) return false;
    window.clearTimeout(this.deadline);
    this.deadline = window.setTimeout(this.fail, 10000);
    this.show({ phase: 'active' });
    return true;
  }
  private start(project: Project) {
    window.clearTimeout(this.deadline);
    this.local = this.base = {
      title: chars(project.title),
      body: chars(project.body),
    };
    this.show({ phase: 'active', editing: true, project });
  }
  // Keep an IME's intermediate characters on this device. A confirmed
  // composition edits the text that was visible when composition began.
  beginComposition(field: keyof Draft) {
    if (
      !this.local ||
      this.composition ||
      (field === 'body' && this.state.project.kind === 'art')
    )
      return false;
    this.composition = { field, base: this.local[field] };
    this.show({ pending: true });
    return true;
  }
  finishComposition(field: keyof Draft, value: string) {
    if (!this.local || this.composition?.field !== field) return false;
    const { base } = this.composition;
    this.composition = undefined;
    const current = this.local[field];
    if (value.length > (field === 'title' ? 120 : 12000))
      return this.invalidEdit();
    const composed = edit(base, value);
    const merged = this.state.host
      ? mergeText(base, composed, current)
      : mergeText(base, current, composed);
    const project = { ...this.state.project, [field]: stringOf(merged) };
    if (!valid(project)) return this.invalidEdit(project);
    if (merged === current) {
      this.show({ pending: this.local !== this.base });
      return true;
    }
    this.local = { ...this.local, [field]: merged };
    this.queue(project);
    return true;
  }
  private invalidEdit(project?: Project) {
    this.show({
      pending: !!this.composition || this.local !== this.base,
      notice: (project && privateLinkWarning(project.title, project.body)) ||
        'This edit could not be shared. Check the text and its length.',
    });
    return false;
  }
  setProject(project: Project) {
    if (!this.local || project.kind !== this.state.project.kind) return false;
    if (
      this.composition &&
      project[this.composition.field] !==
        this.state.project[this.composition.field]
    )
      return false;
    if (!valid(project)) return this.invalidEdit(project);
    const { title, body, kind } = project;
    this.local = {
      title: edit(this.local.title, title),
      body: edit(this.local.body, body),
    };
    this.queue({ kind, title, body });
    return true;
  }
  private queue(project: Project) {
    // Limit both keystrokes and brush strokes to ten sends per second.
    this.timer ??= window.setTimeout(() => {
      this.timer = undefined;
      if (!this.sent) this.flush();
    }, 100);
    this.show({ project, pending: true, notice: '' });
  }
  private flush() {
    const source = this.sent ?? this.base;
    const target = this.local;
    if (!source || !target || source === target) return true;
    const patch = JSON.stringify([
      changes(source.title, target.title),
      this.state.project.kind === 'art'
        ? stringOf(target.body)
        : changes(source.body, target.body),
    ]);
    // A burst of disjoint changes can cost more than the full document.
    // Preserve all insertion points and acknowledge the whole patch once.
    this.outgoing++;
    for (let offset = 0; offset < patch.length; offset += chunkSize) {
      if (
        !this.send(
          this.id,
          'edit',
          this.outgoing,
          offset,
          patch.slice(offset, offset + chunkSize),
          offset + chunkSize >= patch.length,
        )
      )
        return false;
    }
    this.sent = target;
    window.clearTimeout(this.deadline);
    this.deadline = window.setTimeout(this.fail, 10000);
    return true;
  }
  private acknowledge() {
    window.clearTimeout(this.deadline);
    this.base = this.sent;
    this.sent = undefined;
    if (this.local === this.base) this.show({ pending: !!this.composition });
    else if (this.timer === undefined) this.flush();
  }
  // Losing the UI or disconnecting withdraws permission immediately.
  // Only a deliberate End session flushes the last local edit.
  private withdraw = () => {
    if (this.id) this.send(this.id, 'end');
    this.finish('');
  };
  stop = () => {
    if (!this.id || !this.flush()) return;
    if (this.send(this.id, 'end')) this.finish('');
  };
  private remote(
    sequence: unknown,
    offset: unknown,
    chunk: unknown,
    last: unknown,
  ) {
    const { base, sent, local } = this;
    if (
      !base ||
      !local ||
      sequence !== this.incoming + 1 ||
      offset !== this.partial.length ||
      typeof chunk !== 'string' ||
      typeof last !== 'boolean' ||
      !chunk.length ||
      chunk.length > chunkSize ||
      (!last && chunk.length !== chunkSize) ||
      offset + chunk.length > maxPatch
    )
      return this.fail();
    this.partial += chunk;
    if (!last) return;
    let patch;
    try {
      patch = JSON.parse(this.partial);
    } catch {
      return this.fail();
    }
    this.partial = '';
    if (!Array.isArray(patch) || patch.length !== 2) return this.fail();
    const [names, contents] = patch;
    const { kind } = this.state.project;
    const title = apply(base.title, names);
    const body =
      kind === 'art'
        ? typeof contents === 'string' && chars(contents)
        : apply(base.body, contents);
    if (!title || !body) return this.fail();
    const incoming = { title, body };
    if (!valid(materialize(kind, incoming))) return this.fail();
    let conflict = false;
    const merge = (before: Draft, mine: Draft, theirs: Draft) => {
      if (mine === before) return theirs;
      const [first, second] = this.state.host ? [mine, theirs] : [theirs, mine];
      return {
        title: mergeText(before.title, first.title, second.title),
        body:
          kind === 'art'
            ? before.body.map(({ ch }, i) => {
                const a = first.body[i]!,
                  b = second.body[i]!;
                if (a.ch === ch) return b;
                if (b.ch !== ch && b.ch !== a.ch) conflict = true;
                return a;
              })
            : mergeText(before.body, first.body, second.body),
      };
    };
    // Acknowledgements precede any further changes on the reliable ordered
    // channel. While a packet is in flight, rebase both that packet and the
    // user's subsequent unsent input over this incoming change.
    const updated = sent ? merge(base, sent, incoming) : undefined;
    const draft = merge(sent ?? base, local, updated ?? incoming);
    const project = materialize(kind, draft);
    // Combined edits can exceed a field's limit or form a private address.
    // Keep the prior draft on each device if they cannot merge safely.
    if (
      !valid(project) ||
      (updated && updated !== draft && !valid(materialize(kind, updated)))
    ) {
      if (this.send(this.id, 'end'))
        this.finish(
          'Builder disconnected. The edits couldn’t be combined. Your draft is still here.',
        );
      return;
    }
    this.base = incoming;
    this.sent = updated;
    this.local = draft;
    if (!this.send(this.id, 'ack', ++this.incoming)) return;
    this.show({
      project,
      notice: conflict
        ? 'You both painted the same pixel. The inviter’s color was kept.'
        : this.state.notice,
    });
  }
  private receive = ({ data }: MessageEvent) => {
    const now = performance.now();
    if (now - this.period >= 1000) {
      this.period = now;
      this.frames = 0;
    }
    if (++this.frames > 32) {
      if (this.id) this.fail();
      return;
    }
    if (typeof data !== 'string' || data.length > 25000) return;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (!Array.isArray(msg)) return;
    const [action, id, arg, second, third] = msg;
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
    )
      return;
    if (
      action === 'invite' &&
      msg.length === 4 &&
      kinds.includes(arg) &&
      second === 2
    ) {
      if (id === this.id) return;
      if (this.busy || this.id) {
        this.send(id, 'end');
        return;
      }
      this.id = id;
      this.deadline = window.setTimeout(this.stop, 30000);
      this.show({
        phase: 'offered',
        project: { title: '', body: '', kind: arg },
        notice: '',
      });
      return;
    }
    if (id !== this.id) return;
    if (action === 'end' && msg.length === 2) {
      this.finish(
        this.state.phase === 'asking'
          ? 'Invitation declined.'
          : this.state.pending
            ? 'Builder session ended. Your last edits may not have reached your friend.'
            : 'Builder session ended.',
      );
      return;
    }
    if (
      action === 'accept' &&
      msg.length === 3 &&
      arg === 2 &&
      this.state.phase === 'asking'
    ) {
      if (this.busy) return this.stop();
      const project = this.state.project;
      if (this.send(id, 'start', project.title, project.body))
        this.start(project);
      return;
    }
    if (this.state.phase !== 'active') return;
    if (
      action === 'start' &&
      msg.length === 4 &&
      !this.base &&
      !this.state.host
    ) {
      const project = {
        kind: this.state.project.kind,
        title: arg,
        body: second,
      };
      if (!valid(project)) return this.fail();
      this.start(project);
    } else if (action === 'edit' && msg.length === 6) {
      this.remote(arg, second, third, msg[5]);
    } else if (
      action === 'ack' &&
      msg.length === 3 &&
      this.sent &&
      arg === this.outgoing
    ) {
      this.acknowledge();
    }
  };
}
