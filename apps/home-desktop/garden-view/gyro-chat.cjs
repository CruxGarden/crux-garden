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
  external = local,
  tagSource,
  files,
  imports,
  cloud,
  managed,
) {
  // Only Qt receives these choices. Model output, prompts, saved history
  // and network clients cannot mint or execute a file action.
  let offer, tagDraft, noteDraft, proposed, setup;
  // Only one session may hold the engine. Starting a server and downloading
  // weights are both outside the SQLite queue, just like streamed inference.
  async function releaseEngine() {
    const engine = selection?.engine;
    if (engine) {
      selection = undefined;
      await engine.close();
    }
  }
  const device = cloud?.device === true;
  let deviceDeadline = 0;
  const extendDevice = () => {
    deviceDeadline = performance.now() + 300000;
  };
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
    const transport = selection?.engine ?? external;
    const inference = async (task) => {
      try {
        return await task();
      } catch (e) {
        valid(job);
        // Only the local transport's sanitized messages may cross the pipe.
        throw new Notice(
          transport === local
            ? e.message
            : selection?.engine
              ? 'Local AI could not reply. Disconnect and try setup again.'
              : 'Local model unavailable.',
        );
      }
    };
    noteDraft = undefined;
    const reviewed = setup;
    setup = undefined;
    const priorDraft = tagDraft;
    tagDraft = undefined;
    const prior = offer;
    offer = undefined;
    const previousPlan = proposed;
    proposed = undefined;
    valid(job);
    if (device && selection?.cloud) {
      if (performance.now() >= deviceDeadline) {
        const old = selection;
        selection = undefined;
        await old.cloud.disconnect();
        throw new Notice('Device session ended. Reconnect to use cloud AI.');
      }
      extendDevice();
    }
    if (
      op === 'chooseAction' ||
      op === 'proposeAction' ||
      op === 'confirmAction' ||
      op === 'assistAction'
    ) {
      check(
        selection?.model,
        'Choose a model before asking Gyro to manage Files.',
      );
      const approve = op === 'confirmAction';
      const choosing = op === 'chooseAction';
      const selected = selection;
      const fresh = () =>
        previousPlan &&
        previousPlan.token === packet.token &&
        performance.now() < previousPlan.until;
      let intent, expected;
      // Choices and approvals are different one-use capabilities. Only the
      // owner can turn the index shown to this connection into a target ID.
      const picks = {};
      if (choosing || approve) {
        check(
          fresh() &&
            (choosing
              ? previousPlan.choice
              : previousPlan.plan && packet.confirm === true),
          'This request expired. Ask Gyro again.',
        );
        Object.assign(picks, previousPlan.picks);
        if (choosing) {
          const { role, matches } = previousPlan.choice;
          check(
            Object.keys(packet).every((key) =>
              ['id', 'op', 'index', 'token'].includes(key),
            ) &&
              Number.isInteger(packet.index) &&
              packet.index >= 0 &&
              packet.index < matches.length,
            'Choose one of the listed items.',
          );
          picks[role] = matches[packet.index].id;
          expected = previousPlan.expected;
        }
      }
      function resolveMatch(result) {
        if (choosing)
          check(
            fresh() && previousPlan.choice.revision === result.revision,
            'Files changed. Ask Gyro again.',
          );
        if (!result.matches || approve) return;
        const { matches, role } = result;
        const token = randomUUID();
        proposed = {
          intent,
          picks,
          token,
          expected,
          choice: result,
          until: performance.now() + 60000,
        };
        return {
          choice: {
            token,
            role,
            options: matches.map(({ title, folder, garden }) => ({
              title,
              folder,
              garden: !!garden,
            })),
          },
        };
      }
      if (op === 'assistAction') {
        check(
          packet.confirm === true &&
            !selected.cloud &&
            ['ollama', 'lmstudio', 'managed'].includes(selected.provider) &&
            packet.provider === selected.provider &&
            packet.model === selected.model,
          'Choose a local model and confirm this request.',
        );
        expected = await serial(() => files.draftRevision());
        valid(job);
        check(
          expected,
          'Allow Search and drafts in Files and finish any import first.',
        );
        // No journal, listings, file bodies or transcript. Never emit model
        // output as chat, execute it or send it to another provider.
        intent = await require('./gyro-assist.cjs').assist(
          packet.text,
          (messages) =>
            inference(() =>
              transport.streamChat({
                provider: selected.provider,
                model: selected.model,
                messages,
                signal,
                onText: () => valid(job),
              }),
            ),
        );
        valid(job);
        check(
          intent,
          'Could not suggest a single change. Include the exact names or use Files.',
        );
      } else {
        intent =
          approve || choosing
            ? previousPlan.intent
            : require('./gyro-intent.cjs').parseIntent(packet.text);
      }
      check(intent, 'Use a single action and put the exact title in quotes.');
      if (intent.action === 'navigate') {
        if (!intent.name) return { destination: intent.target };
        return serial(async () => {
          const hit = await files.locate(intent.name, picks);
          valid(job);
          check(hit, 'Allow Search in Files and finish any import first.');
          const ambiguity = resolveMatch(hit);
          if (ambiguity) return ambiguity;
          check(!hit.error, hit.error);
          return { destination: 'atlas', focusId: hit.focusId };
        });
      }
      return serial(async () => {
        if (expected)
          check(
            files.draftRevision() === expected,
            'Files changed. Ask for another suggestion.',
          );
        const plan = await files.plan(intent, selected.lastChange, picks);
        valid(job);
        check(
          plan,
          'Allow Search and drafts in Files and finish any import first.',
        );
        const ambiguity = resolveMatch(plan);
        if (ambiguity) return ambiguity;
        check(!plan.error, plan.error);
        if (!approve) {
          const token = randomUUID();
          proposed = {
            intent,
            picks,
            token,
            until: performance.now() + 60000,
            plan,
          };
          return {
            proposal: {
              ...plan.review,
              token,
              ...(expected && { assisted: true }),
            },
          };
        }
        check(
          performance.now() < previousPlan.until &&
            JSON.stringify(plan) === JSON.stringify(previousPlan.plan),
          'Files changed. Review a fresh request.',
        );
        const change = await files.perform(plan, () => {
          valid(job);
          check(
            performance.now() < previousPlan.until,
            'Review this request again.',
          );
          job.committing = true;
        });
        check(change, 'Could not make this change. Check Files and try again.');
        selected.lastChange = change.ticket;
        return {
          fileChanged: true,
          ...(change.checkedCount && { checkedCount: change.checkedCount }),
          ...(change.checkFailed && { checkFailed: true }),
          ...(intent.action === 'undo' && { undone: true }),
        };
      });
    }
    if (op === 'draftReply') {
      check(
        selection?.model &&
          packet.confirm === true &&
          typeof topicId === 'string' &&
          typeof revision === 'string',
      );
      return serial(async () => {
        const topic = await store.read(topicId, revision);
        const text = topic.turns.at(-1);
        valid(job);
        check(
          files.draftRevision(),
          'Allow Search and drafts in Files and finish any import first.',
        );
        check(
          text?.trim() && topic.turns.length % 2 === 0 && text.length <= 12000,
          'Choose a completed reply of up to 12,000 characters.',
        );
        const intent = 'reply:' + randomUUID();
        noteDraft = {
          intent,
          name: topic.name,
          text,
          expires: performance.now() + 60000,
        };
        return { draftIntent: intent };
      });
    }
    if (op === 'saveFile' || op === 'exportReply') {
      const selected = selection;
      const localExport = op === 'exportReply';
      const output = selected?.outputs?.get(packet.token);
      check(
        selected?.model &&
          packet.confirm === true &&
          typeof topicId === 'string' &&
          typeof revision === 'string',
      );
      if (!localExport)
        check(
          selected.provider === 'openai' &&
            selected.cloud &&
            output &&
            topicId === output.topicId &&
            revision === output.revision,
          'Choose a file from the latest answer.',
        );
      const {
        stageArtifact,
        safeArtifactName,
      } = require('./gyro-artifact.cjs');
      const filename = localExport ? packet.filename : output.file.filename;
      const { topic, expected } = await serial(async () => ({
        topic: await store.read(topicId, revision),
        expected: files.draftRevision(),
      }));
      valid(job);
      check(
        expected,
        'Allow Search and drafts in Files and finish any import first.',
      );
      const text = topic.turns.at(-1);
      if (localExport) {
        check(
          safeArtifactName(filename) &&
            filename.length <= 80 &&
            /\.(pdf|pptx)$/.test(filename),
          'Use a short name without extra extensions or special characters.',
        );
        check(
          text?.trim() && topic.turns.length % 2 === 0 && text.length <= 12000,
          'Choose a completed answer of up to 12,000 characters.',
        );
      }
      try {
        return await stageArtifact({
          filename,
          signal,
          download: async (write) => {
            if (!localExport)
              return selected.cloud.download(output.file, signal, write);
            // Only the private Qt pipe supplies native PDF bytes. The owner
            // builds editable slides from its own saved answer. Neither path
            // sends a prompt, opens a link, or accepts a caller-provided URL.
            if (filename.endsWith('.pptx'))
              return write(
                await require('./gyro-deck.cjs').makeDeck(topic.name, text),
              );
            check(
              typeof packet.pdf === 'string' && packet.pdf.length <= 2796204,
            );
            const pdf = Buffer.from(packet.pdf, 'base64');
            check(
              pdf.length <= 2 * 1024 ** 2 &&
                pdf.toString('base64') === packet.pdf,
            );
            return write(pdf);
          },
          commit: (url) =>
            serial(async () => {
              await store.read(topicId, revision);
              valid(job);
              await files.saveArtifact(url, expected, () => {
                valid(job);
                job.committing = true;
                if (!localExport) selected.outputs.delete(packet.token);
              });
              return { savedFile: filename };
            }),
        });
      } catch {
        if (!job.committing) valid(job);
        throw new Notice(
          localExport
            ? 'Could not export this answer. Check Files access and available space.'
            : 'Could not save this file. Check the Library, permissions and connection. Generated files may expire.',
        );
      }
    }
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
      check(
        cloud && !device,
        'Personal accounts are unavailable on this Home.',
      );
      return { accounts: await serial(() => store.accounts.list()) };
    }
    if (op === 'localSetup' || op === 'prepareLocal') {
      check(
        managed && !selection?.cloud && !selection?.model,
        'Disconnect before setting up local AI on this device.',
      );
      await releaseEngine();
      selection = undefined;
      valid(job);
      if (op === 'localSetup') {
        const info = await managed.weights.inspect();
        valid(job);
        setup = { models: info.models, until: performance.now() + 300000 };
        return { setup: info };
      }
      const option = reviewed?.models.find((item) => item.id === model);
      check(
        option &&
          performance.now() < reviewed.until &&
          packet.confirm === true &&
          packet.download === !option.installed &&
          (option.installed || option.canInstall) &&
          Object.keys(packet).every((key) =>
            ['id', 'op', 'model', 'confirm', 'provider', 'download'].includes(
              key,
            ),
          ) &&
          (provider === undefined || provider === 'managed'),
        'Review the model and available space again.',
      );
      check(
        managed.available(),
        'The local AI engine is missing. Update Crux Garden OS and try again.',
      );
      const engine = managed.createEngine();
      const onProgress = (progress) => {
        valid(job);
        emit({ progress });
      };
      try {
        const path = await managed.weights.prepare({
          model,
          download: packet.download,
          signal,
          onProgress,
        });
        valid(job);
        onProgress({
          stage: 'start',
          bytes: option.bytes,
          total: option.bytes,
        });
        await engine.start({ path, model, signal });
        valid(job);
        selection = { provider: 'managed', models: [model], engine };
        return { models: [model], names: [option.name] };
      } catch (error) {
        await engine.close();
        valid(job);
        if (error instanceof require('./gyro-weights.cjs').WeightError)
          throw new Notice(error.message);
        throw new Notice(
          'Local AI could not start. Check available storage and memory, then try again.',
        );
      }
    }
    if (op === 'models') {
      check(!selection?.cloud, 'Disconnect before changing providers.');
      await releaseEngine();
      valid(job);
      selection = undefined;
      if (provider === 'chatgpt' || provider === 'openai') {
        if (device)
          check(
            provider === 'openai' &&
              packet.confirmDevice === true &&
              typeof packet.apiKey === 'string' &&
              /^sk-proj-[a-zA-Z0-9_-]{12,760}$/.test(packet.apiKey) &&
              packet.registrationId === undefined &&
              packet.another === undefined,
            'Review this device and use a dedicated project API key.',
          );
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
          if (device) extendDevice();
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
      selection.lastChange = undefined;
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
            localModel: {
              provider: selection.provider,
              model: selection.model,
            },
            beginWrite() {
              valid(job);
              job.committing = true;
            },
            propose: async (title, guard) => {
              valid(job);
              return require('./gyro-tags.cjs').suggestTags(
                {
                  title,
                  provider: selection.provider,
                  model: selection.model,
                  signal: guard ? AbortSignal.any([signal, guard]) : signal,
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
    if (['history', 'rename', 'delete', 'connect'].includes(op) && selection)
      selection.outputs = undefined;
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
    const createFiles = packet.createFiles === true;
    if (createFiles) {
      check(
        !device &&
          selected.cloud &&
          provider === 'openai' &&
          packet.confirm === true,
        'Choose OpenAI API billing to create files.',
      );
      check(
        await serial(() => files.draftRevision()),
        'Allow Search and drafts in Files first.',
      );
    }
    if (selected.cloud) {
      if (device)
        check(
          packet.confirmDevice === true &&
            (!topicId || packet.shareHistory === true),
          'Review this message and any recent conversation before sending.',
        );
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
        content: createFiles
          ? 'You are Gyro. Use the hosted Python tool to generate requested files and cite each result as a download. Output up to eight files of up to 128 MiB each. Use simple filenames. You cannot access the user’s Library or save files there. They must choose Save themselves.'
          : 'You are Gyro, the assistant in Crux Garden Home. Be curious, calm and concise. You can discuss this conversation. You have no direct access to files or tools in this chat. The person can save your answer locally as a Note, PDF or editable PowerPoint using the model menu. When asked for a document or presentation, write only its contents, under 12,000 characters. Use short ## headings and one section per slide. Never claim to have saved a file or acted on a request.',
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
    let answer,
      generated = [];
    selected.outputs = undefined;
    if (createFiles)
      turn.onFiles = (items) => {
        const { safeArtifactName } = require('./gyro-artifact.cjs');
        generated = items
          .filter((item) => safeArtifactName(item.filename))
          .slice(0, 8);
      };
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
      if (generated.length && selection === selected && files.draftRevision()) {
        selected.outputs = new Map();
        result.files = generated.map((file) => {
          const token = randomUUID();
          selected.outputs.set(token, {
            file,
            topicId: result.topic.id,
            revision: result.topic.revision,
          });
          return { token, filename: file.filename };
        });
      }
      return result;
    });
  }
  function handle(packet, emit = () => {}) {
    if (packet?.op === 'cancel' || packet?.op === 'off') {
      if (packet.op === 'off' || !active || active.id === packet.target) {
        setup = undefined;
        offer = undefined;
        tagDraft = undefined;
        proposed = undefined;
        if (
          device &&
          selection?.cloud &&
          packet.op === 'off' &&
          packet.keepNote === true &&
          noteDraft
        )
          noteDraft.afterDisconnect = true;
        else noteDraft = undefined;
      }
      const leaving = packet.op === 'off' ? selection?.cloud : undefined;
      const released = packet.op === 'off' ? releaseEngine() : undefined;
      if (packet.op === 'off') selection = undefined;
      if (packet.op === 'off' || active?.id === packet.target) stop();
      if (leaving)
        return leaving.disconnect().then((warning) => ({
          stopped: true,
          connected: false,
          ...(warning && { warning }),
        }));
      return Promise.resolve(released).then(() =>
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
    takeDraft(intent) {
      const draft = noteDraft;
      noteDraft = undefined;
      if (
        !closed &&
        (selection?.model || draft?.afterDisconnect) &&
        allowed() &&
        draft?.intent === intent &&
        performance.now() < draft.expires
      )
        return draft;
    },
    async close() {
      closed = true;
      setup = undefined;
      stop();
      await releaseEngine();
      selection = undefined;
      await active?.done;
    },
  };
}
module.exports = { conversationStore, chatSession };
