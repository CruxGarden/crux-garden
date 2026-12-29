// One ordered, ephemeral project per confirmed two-person visit. The local
// owner retains exclusive control of any save, permissions and routing.
const kinds = ['file', 'website', 'quiz', 'art'] as const;
export type Project = {
  kind: (typeof kinds)[number];
  title: string;
  body: string;
};
export type ProjectState = {
  phase: 'idle' | 'asking' | 'offered' | 'active';
  project: Project;
  editing: boolean;
  passing: boolean;
  notice: string;
};
export const initialProject: ProjectState = {
  phase: 'idle',
  project: { kind: 'file', title: '', body: '' },
  editing: false,
  passing: false,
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
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(body)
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

export class SharedProject {
  state = initialProject;
  busy = false;
  private id = '';
  private turn = 0;
  private dirty = false;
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
    this.dirty = false;
    this.timer = undefined;
    this.id = '';
    this.turn = 0;
    this.show({ phase: 'idle', editing: false, passing: false, notice });
  }
  private lost = () => {
    if (this.id)
      this.finish(
        'Builder disconnected. Check your last changes before saving.',
      );
  };
  private send(id: string, action: string, ...args: unknown[]) {
    try {
      if (
        this.channel.readyState !== 'open' ||
        this.channel.bufferedAmount > 256 * 1024
      )
        throw Error();
      this.channel.send(JSON.stringify([action, id, ...args]));
      return true;
    } catch {
      this.lost();
      return false;
    }
  }
  private expire() {
    this.deadline = window.setTimeout(this.stop, 30000);
  }
  invite(project: Project) {
    if (this.id || this.busy || this.disposed || !valid(project)) return false;
    this.id = crypto.randomUUID();
    if (!this.send(this.id, 'invite', project.kind)) return false;
    this.expire();
    this.show({ phase: 'asking', notice: '', project: { ...project } });
    return true;
  }
  join() {
    if (this.state.phase !== 'offered' || this.busy) return false;
    if (!this.send(this.id, 'accept')) return false;
    window.clearTimeout(this.deadline);
    this.show({ phase: 'active' });
    return true;
  }
  setProject(project: Project) {
    if (
      !this.state.editing ||
      project.kind !== this.state.project.kind ||
      !valid(project)
    )
      return false;
    this.show({ project: { ...project } });
    this.dirty = true;
    // Coalesce drags and typing. Never enqueue intermediate pixels or
    // keystrokes behind a slow upload.
    this.timer ??= window.setTimeout(() => this.flush(), 100);
    return true;
  }
  private flush() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dirty) return true;
    this.dirty = false;
    const { title, body } = this.state.project;
    return this.send(this.id, 'draft', this.turn, title, body);
  }
  pass() {
    if (!this.state.editing) return false;
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.dirty = false;
    const { title, body } = this.state.project;
    if (!this.send(this.id, 'pass', this.turn, title, body)) return false;
    this.show({ editing: false, passing: true });
    this.deadline = window.setTimeout(() => {
      this.send(this.id, 'end');
      this.finish('The handoff was not confirmed. Check your latest draft.');
    }, 10000);
    return true;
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
  private receive = ({ data }: MessageEvent) => {
    const now = performance.now();
    if (now - this.period >= 1000) {
      this.period = now;
      this.frames = 0;
    }
    if (++this.frames > 32) {
      if (this.id) this.stop();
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
    const [action, id, arg, title, body] = msg;
    if (
      typeof id !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
    )
      return;
    if (action === 'invite' && msg.length === 3 && kinds.includes(arg)) {
      if (id === this.id) return;
      if (this.busy || this.id) {
        this.send(id, 'end');
        return;
      }
      this.id = id;
      this.expire();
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
          : 'Builder session ended.',
      );
      return;
    }
    if (
      action === 'accept' &&
      msg.length === 2 &&
      this.state.phase === 'asking'
    ) {
      if (this.busy) return this.stop();
      window.clearTimeout(this.deadline);
      this.dirty = true;
      if (this.flush()) this.show({ phase: 'active', editing: true });
      return;
    }
    if (
      this.state.phase !== 'active' ||
      this.state.editing ||
      arg !== this.turn
    )
      return;
    // The handoff includes the final complete draft, even if a debounce
    // is pending. Ordered delivery puts its acknowledgement before edits
    // in the next turn. Stale packets can never reclaim the editor.
    if (this.state.passing) {
      if (action === 'ack' && msg.length === 3) {
        window.clearTimeout(this.deadline);
        this.turn++;
        this.show({ passing: false });
      }
      return;
    }
    if ((action === 'draft' || action === 'pass') && msg.length === 5) {
      const project = { kind: this.state.project.kind, title, body };
      if (!valid(project)) return this.stop();
      if (action === 'draft') this.show({ project });
      else if (this.send(this.id, 'ack', this.turn)) {
        this.turn++;
        this.show({ project, editing: true });
      }
    }
  };
}
