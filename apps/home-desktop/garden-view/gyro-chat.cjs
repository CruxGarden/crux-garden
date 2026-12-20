// Private Qt pipe only. The same Home owner serializes database operations,
// never the network wait. A completed question and answer commit together.
const { randomUUID } = require('node:crypto');
const local = require('./gyro-inference.cjs');

const personal = require('./openai-session.cjs');
class Notice extends Error {}
function check(condition, message = 'This conversation is unavailable.') {
  if (!condition) throw new Notice(message);
}
const titleOf = (name) => {
  check(
    typeof name === 'string' &&
      name.trim() &&
      name.length <= 48 &&
      !/[\u0000-\u001f]/.test(name),
    'Choose a name up to 48 characters.',
  );
  return name.trim();
};

function conversationStore(db, profile) {
  let ready = false;
  async function prepare() {
    if (ready) return;
    await db.run(`CREATE TABLE IF NOT EXISTS home_gyro_conversations(
      profile TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL,
      revision TEXT NOT NULL, turns TEXT NOT NULL, touched INTEGER NOT NULL,
      PRIMARY KEY(profile,id))`);
    ready = true;
  }
  async function read(id, revision) {
    await prepare();
    const row = await db.get(
      'SELECT id,name,revision,turns FROM home_gyro_conversations WHERE profile=? AND id=?',
      [profile, id],
    );
    check(row && (revision === undefined || row.revision === revision));
    return { ...row, turns: JSON.parse(row.turns) };
  }
  async function history(id) {
    await prepare();
    const topics = await db.all(
      'SELECT id,name,revision FROM home_gyro_conversations WHERE profile=? ORDER BY touched DESC, rowid DESC',
      [profile],
    );
    const selected = id || topics[0]?.id;
    return { topics, topic: selected ? await read(selected) : null };
  }
  async function save(topic) {
    const revision = randomUUID();
    const turns = JSON.stringify(topic.turns);
    check(
      Buffer.byteLength(turns) <= 512 * 1024,
      'This conversation is full. Start a new one.',
    );
    if (topic.id) {
      await read(topic.id, topic.revision);
      await db.run(
        'UPDATE home_gyro_conversations SET name=?,revision=?,turns=?,touched=? WHERE profile=? AND id=? AND revision=?',
        [
          topic.name,
          revision,
          turns,
          Date.now(),
          profile,
          topic.id,
          topic.revision,
        ],
      );
    } else {
      await prepare();
      const { n } = await db.get(
        'SELECT count(*) AS n FROM home_gyro_conversations WHERE profile=?',
        [profile],
      );
      check(n < 100, 'Remove a conversation before starting another.');
      topic.id = randomUUID();
      await db.run(
        'INSERT INTO home_gyro_conversations(profile,id,name,revision,turns,touched) VALUES(?,?,?,?,?,?)',
        [profile, topic.id, topic.name, revision, turns, Date.now()],
      );
    }
    return history(topic.id);
  }
  async function remove(topic) {
    await db.run(
      'DELETE FROM home_gyro_conversations WHERE profile=? AND id=? AND revision=?',
      [profile, topic.id, topic.revision],
    );
    return history();
  }
  return {
    read,
    history,
    save,
    remove,
    accounts: personal.accountStore(db, profile),
  };
}

// The model only produces plain text. Strings here never become commands.
// Tests inject a local transport at service construction, never via IPC.
function chatSession(
  store,
  allowed,
  run,
  transport = local,
  tagSource,
  files,
  imports,
  cloud,
) {
  // Only Qt receives these choices. Model output, prompts, saved history
  // and network clients cannot mint or execute a file action.
  let offer, tagDraft;
  let active,
    closed = false,
    selection;
  function valid(job) {
    check(
      !closed && !job.controller.signal.aborted && active === job,
      'Stopped.',
    );
    check(allowed(), 'AI is off for this session.');
  }
  function stop() {
    if (active && !active.committing) active.controller.abort();
  }
  async function execute(packet, emit, job) {
    const { op, provider, model, topicId, revision } = packet;
    const signal = job.controller.signal;
    const serial = (task) =>
      run(() => {
        valid(job);
        return task();
      });
    const inference = async (task) => {
      try {
        return await task();
      } catch (e) {
        valid(job);
        // Only the local transport's sanitized messages may cross the pipe.
        throw new Notice(
          transport === local ? e.message : 'Local model unavailable.',
        );
      }
    };
    const priorDraft = tagDraft;
    tagDraft = undefined;
    const prior = offer;
    offer = undefined;
    valid(job);
    if (op === 'findFiles') {
      check(
        selection?.model && packet.confirm === true,
        'Confirm a local Files search.',
      );
      const q = packet.query;
      check(
        typeof q === 'string' &&
          q.length <= 120 &&
          Array.from(q.trim()).length >= 3 &&
          !/[\\/\x00-\x1f\x7f]/.test(q),
        'Enter 3 to 120 characters from a filename.',
      );
      const result = await serial(() => files.find(q.trim()));
      valid(job);
      check(
        result,
        'Search is unavailable. Check Gyro in Files or finish the current import.',
      );
      if (result.indexing) return { indexing: true };
      const matches = new Map();
      const choices = result.matches.slice(0, 6).map((row) => {
        const token = randomUUID();
        matches.set(token, row);
        return { token, title: row.title, folder: row.folder };
      });
      offer = {
        matches,
        revision: result.revision,
        expires: performance.now() + 60000,
      };
      return { choices, more: result.matches.length > choices.length };
    }
    if (op === 'openFile') {
      const row = prior?.matches.get(packet.token);
      const message = 'This result expired or changed. Search again.';
      check(
        selection?.model &&
          packet.confirm === true &&
          row &&
          performance.now() < prior.expires,
        message,
      );
      const result = await serial(() =>
        files.open(row, prior.revision, packet.mediaSlot),
      );
      valid(job);
      check(result, message);
      check(
        result.mediaKind || typeof result.text === 'string',
        'Preview unavailable. Use Export copy in Files.',
      );
      return { reader: result };
    }
    if (op === 'accounts') {
      check(cloud, 'Online AI is unavailable on this Home.');
      return { accounts: await serial(() => store.accounts.list()) };
    }
    if (op === 'models') {
      check(!selection?.cloud, 'Disconnect before changing providers.');
      selection = undefined;
      if (provider === 'chatgpt' || provider === 'openai') {
        check(
          cloud && packet.confirm === true,
          'Confirm a personal OpenAI connection on a private desktop.',
        );
        try {
          const session = await personal.discover(packet, {
            store: store.accounts,
            signal,
            serial,
            emit,
            valid: () => valid(job),
            client: cloud.client,
          });
          if (signal.aborted || !allowed() || closed) {
            await session.disconnect();
            valid(job);
          }
          selection = {
            provider,
            cloud: session,
            models: session.display.models,
            shared: new Map(),
          };
          return session.display;
        } catch (error) {
          valid(job);
          throw error;
        }
      }
      check(
        provider === 'ollama' || provider === 'lmstudio',
        'Choose a local server.',
      );
      const models = await inference(() =>
        transport.discoverModels({ provider, signal }),
      );
      valid(job);
      selection = { provider, models };
      return { models };
    }
    if (op === 'connect') {
      check(
        selection &&
          selection.provider === provider &&
          selection.models.includes(model),
      );
      const history = await serial(() => store.history());
      valid(job);
      selection.model = model;
      return {
        ...history,
        connected: true,
        ...(selection.cloud && { cloud: true }),
      };
    }
    if (op === 'organizeImport') {
      check(
        selection?.model && !selection.cloud && imports,
        'Choose a local model in Gyro first.',
      );
      try {
        const { draft, ...result } =
          await require('./import-tags.cjs').organize(packet, {
            serial,
            owner: imports,
            prior: priorDraft,
            beginWrite() {
              valid(job);
              job.committing = true;
            },
            propose: async (title) => {
              valid(job);
              return require('./gyro-tags.cjs').suggestTags(
                {
                  title,
                  provider: selection.provider,
                  model: selection.model,
                  signal,
                },
                transport,
              );
            },
          });
        if (!job.committing) valid(job);
        tagDraft = draft;
        return result;
      } catch {
        if (!job.committing) valid(job);
        throw new Notice(
          'Could not finish this review. Check Gyro access, the local model and transfer history.',
        );
      }
    }
    if (op === 'suggestTags') {
      check(
        selection?.model && !selection.cloud,
        'Choose a local model in Gyro first.',
      );
      const inspect = () => serial(() => tagSource(packet.cruxId, revision));
      const source = await inspect();
      valid(job);
      let labels;
      try {
        labels = await require('./gyro-tags.cjs').suggestTags(
          {
            ...source,
            provider: selection.provider,
            model: selection.model,
            signal,
          },
          transport,
        );
      } catch {
        valid(job);
        throw new Notice(
          'No usable suggestions. Check the selected local model.',
        );
      }
      const current = await inspect();
      valid(job);
      check(
        current.title === source.title &&
          JSON.stringify(current.tags) === JSON.stringify(source.tags),
      );
      return { labels, cruxId: packet.cruxId, revision };
    }
    if (op === 'history') return serial(() => store.history(topicId));
    check(['send', 'rename', 'delete'].includes(op));
    let topic;
    if (topicId) {
      check(typeof revision === 'string');
      topic = await serial(() => store.read(topicId, revision));
    } else {
      check(op === 'send');
      topic = { name: titleOf(packet.name), turns: [] };
    }
    if (op === 'delete') return serial(() => store.remove(topic));
    if (op === 'rename')
      return serial(() => store.save({ ...topic, name: titleOf(packet.name) }));
    check(
      selection &&
        selection.provider === provider &&
        selection.model &&
        selection.model === model,
      'Choose an installed model.',
    );
    const selected = selection;
    if (selected.cloud) {
      check(packet.confirm === true, 'Confirm sending this message to OpenAI.');
      if (topicId)
        check(
          packet.shareHistory === true ||
            selected.shared.get(topicId) === revision,
          'Approve sharing recent messages or start a new conversation.',
        );
    }
    const prompt = packet.prompt;
    check(
      typeof prompt === 'string' && prompt.trim() && prompt.length <= 2000,
      'Enter a message up to 2,000 characters.',
    );
    check(
      topic.turns.length < 128,
      'This conversation is full. Start a new one.',
    );
    // Keep recent complete exchanges within a bounded context budget.
    const recent = [];
    let bytes = 0;
    for (let i = topic.turns.length - 2; i >= 0 && recent.length < 24; i -= 2) {
      bytes +=
        Buffer.byteLength(topic.turns[i]) +
        Buffer.byteLength(topic.turns[i + 1]);
      if (bytes > 24000) break;
      recent.unshift(
        { role: 'user', content: topic.turns[i] },
        { role: 'assistant', content: topic.turns[i + 1] },
      );
    }
    const messages = [
      {
        role: 'system',
        content:
          'You are Gyro, the assistant in Crux Garden Home. Be curious, calm and concise. You can discuss this conversation. You have no access to files or tools in this chat. Never claim to have acted on a request.',
      },
      ...recent,
      { role: 'user', content: prompt },
    ];
    valid(job);
    const turn = {
      provider,
      model,
      messages,
      signal,
      onText(delta) {
        valid(job);
        emit({ delta });
      },
    };
    let answer;
    try {
      answer = selected.cloud
        ? await selected.cloud.stream({ ...turn, checkTurn: () => valid(job) })
        : await inference(() => transport.streamChat(turn));
    } catch (error) {
      valid(job);
      throw error;
    }
    valid(job);
    check(
      typeof answer === 'string' &&
        answer.trim() &&
        Buffer.byteLength(answer) <= 32768,
    );
    return serial(async () => {
      job.committing = true;
      const result = await store.save({
        ...topic,
        turns: [...topic.turns, prompt, answer],
      });
      if (selected.cloud)
        selected.shared.set(result.topic.id, result.topic.revision);
      return result;
    });
  }
  function handle(packet, emit = () => {}) {
    if (packet?.op === 'cancel' || packet?.op === 'off') {
      if (packet.op === 'off' || !active || active.id === packet.target) {
        offer = undefined;
        tagDraft = undefined;
      }
      const leaving = packet.op === 'off' ? selection?.cloud : undefined;
      if (packet.op === 'off') selection = undefined;
      if (packet.op === 'off' || active?.id === packet.target) stop();
      if (leaving)
        return leaving.disconnect().then((warning) => ({
          stopped: true,
          connected: false,
          ...(warning && { warning }),
        }));
      return Promise.resolve(
        packet.op === 'off'
          ? { stopped: true, connected: false }
          : { stopped: true },
      );
    }
    if (active)
      return Promise.resolve({ error: 'Wait for the current request.' });
    const job = { id: packet?.id, controller: new AbortController() };
    active = job;
    job.done = execute(packet, emit, job)
      .catch((e) => ({
        error:
          e instanceof Notice || e instanceof personal.PersonalError
            ? e.message
            : 'Could not complete the local conversation.',
      }))
      .finally(() => {
        active = undefined;
      });
    return job.done;
  }
  return {
    handle,
    async close() {
      closed = true;
      selection = undefined;
      stop();
      await active?.done;
    },
  };
}
module.exports = { conversationStore, chatSession };
