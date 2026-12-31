// Home owns the model connection. The same Home owner serializes database operations,
// never the network wait. A completed question and answer commit together.
const { randomUUID, createHash } = require('node:crypto');
const local = require('./gyro-inference.cjs');

const personal = require('./openai-session.cjs');
const garden = require('./gyro-garden.cjs');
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

function conversationStore(db, profile, scope, gyroId) {
  return {
    ...require('./gyro-topics.cjs').topics(db, profile, scope, gyroId, check),
    accounts: personal.accountStore(db, profile),
  };
}

const { asksAboutFiles } = require('./GyroRequests.js');

function fileHelp(mode) {
  const settings = 'Check Library → More actions → Gyro in Library.';
  if (mode === 'off')
    return (
      'Gyro in Library is Off. I can navigate, but file searches and changes are disabled. ' +
      settings
    );
  if (mode === 'busy')
    return 'Files is temporarily busy. Try again when the current operation finishes.';
  const search =
    'I can search by title, open matches and locate items in Atlas. Try “Open my note Ideas”.';
  if (mode === 'search')
    return (
      'Search only is enabled. I cannot change files in this mode. ' +
      search +
      ' ' +
      settings
    );
  const draft =
    'I can create notes and folders, replace note text, rename, move, copy, tag, star, trash or restore items and undo my last change. You confirm each change. Try one command at a time.\n\nCreate a note called "Ideas"\nCreate a folder called "Research"\nMove "Ideas" to "Research"\n\nYou can save an answer as a Note, PDF or editable PowerPoint from the model menu.';
  if (mode === 'drafts')
    return (
      search +
      '\n\n' +
      draft +
      ' For other wording, choose Plan a change there.'
    );
  // Never disclose the local setting to a hosted model.
  return (
    'Depending on Files permissions, Home supports the following actions. ' +
    search +
    ' ' +
    draft +
    ' ' +
    settings
  );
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
  account,
) {
  // Only a request from the same client may consume a review token.
  let offer, tagDraft, noteDraft, setup;
  const reviews = new Map();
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
  const idleMs = 5 * 60 * 1000;
  const ended = 'Device session ended. Reconnect to use cloud AI.';
  let active,
    closed = false,
    selection,
    deviceLease,
    endedWhileIdle = false;

  // The console has its own UI timer. The owner must independently drop
  // the key even if Qt goes away or no further request arrives.
  function clearLease() {
    clearTimeout(deviceLease?.timer);
    deviceLease = undefined;
  }
  function extendDevice() {
    clearLease();
    const lease = {
      until: performance.now() + idleMs,
      wallUntil: Date.now() + idleMs,
      timer: setTimeout(() => {
        if (deviceLease === lease) endDevice();
      }, idleMs),
    };
    lease.timer.unref?.();
    deviceLease = lease;
  }
  function endDevice(reason = ended) {
    if (!deviceLease) return;
    clearLease();
    const session = selection?.cloud;
    selection = offer = noteDraft = undefined;
    reviews.clear();
    if (active) {
      active.deviceError = reason;
      stop();
    } else endedWhileIdle = true;
    // Only project keys have a lease. Dropping one requires no provider I/O.
    void session?.disconnect();
  }
  function checkDevice() {
    if (!deviceLease) return;
    if (!allowed()) endDevice('AI is off for this session.');
    // Wall time catches suspend on systems where the monotonic clock pauses.
    else if (
      performance.now() >= deviceLease.until ||
      Date.now() >= deviceLease.wallUntil
    )
      endDevice();
  }
  function valid(job) {
    checkDevice();
    check(!job.client || job.valid(), 'Access ended.');
    check(!closed && !job.signal.aborted && active === job, 'Stopped.');
    check(allowed(), 'AI is off for this session.');
    if (selection?.provider === 'garden') selection.cloud.checkSession();
  }
  function stop() {
    if (!active) return;
    if (!active.committing) active.controller.abort();
    else active.dismissed = true;
  }
  async function execute(packet, emit, job) {
    const { op, provider, model, topicId, revision } = packet;
    // Any intervening request retires the previous setup review.
    const reviewed = setup;
    if (!job.client) setup = undefined;
    const signal = job.signal;
    // Stop and expiry must release the TV even if a provider ignores abort.
    // Race only discovery and inference. SQLite writes settle normally and
    // late deltas still have to pass valid(job).
    async function providerReply(request) {
      if (!device) return request();
      valid(job);
      const interrupted = Promise.withResolvers();
      const stopWaiting = () => interrupted.reject(new Notice('Stopped.'));
      signal.addEventListener('abort', stopWaiting, { once: true });
      try {
        return await Promise.race([interrupted.promise, request()]);
      } finally {
        signal.removeEventListener('abort', stopWaiting);
      }
    }
    const serial = (task) =>
      run(() => {
        valid(job);
        return task();
      });
    // The disconnected reader never selects a model or loads the last
    // transcript by default. Pin the item the person actually selected.
    if (op === 'savedTopics' || op === 'savedTopic') {
      check(!selection?.model && !selection?.cloud);
      const result = await serial(async () => {
        if (op === 'savedTopics') return { topics: await store.titles() };
        check(typeof topicId === 'string' && typeof revision === 'string');
        return { topic: await store.read(topicId, revision) };
      });
      valid(job);
      return result;
    }
    const transport = selection?.engine ?? external;
    const inference = async (task) => {
      try {
        return await task();
      } catch (e) {
        valid(job);
        // Only the local transport's sanitized messages may cross the pipe.
        throw new Notice(
          transport === local || e instanceof local.ReplyLimit
            ? e.message
            : selection?.engine
              ? 'Local AI could not reply. Disconnect and try setup again.'
              : 'Local model unavailable.',
        );
      }
    };
    if (!job.client) noteDraft = undefined;
    const seenTrash = selection?.trash;
    if (selection && !job.client) selection.trash = undefined;
    const priorDraft =
      tagDraft && !tagDraft.signal.aborted ? tagDraft.draft : undefined;
    if (!job.client) tagDraft = undefined;
    const prior = offer;
    if (!job.client) offer = undefined;
    const previousPlan = reviews.get(job.client);
    reviews.delete(job.client);
    for (const [key, draft] of reviews)
      if (draft.until <= performance.now()) reviews.delete(key);
    valid(job);
    if (
      op === 'chooseAction' ||
      op === 'proposeAction' ||
      op === 'proposeReply' ||
      op === 'confirmAction' ||
      op === 'assistAction'
    ) {
      check(
        selection?.model,
        'Choose a model before asking Gyro to manage your Library.',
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
          picks[role] = matches[packet.index];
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
        reviews.set(job.client, {
          intent,
          picks,
          token,
          expected,
          choice: result,
          until: performance.now() + 60000,
        });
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
          'Allow Search and drafts in Library and finish any import first.',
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
          'Could not suggest a single change. Include the exact names or use Library.',
        );
      } else if (op !== 'proposeReply') {
        intent =
          approve || choosing
            ? previousPlan.intent
            : require('./gyro-intent.cjs').parseIntent(packet.text);
      }
      check(intent || op === 'proposeReply', 'Use a single action and put the exact title in quotes.');
      if (intent?.action === 'navigate') {
        if (!intent.name) return { destination: intent.target };
        return serial(async () => {
          const hit = await files.locate(intent.name, picks);
          valid(job);
          check(hit, 'Allow Search in Library and finish any import first.');
          const ambiguity = resolveMatch(hit);
          if (ambiguity) return ambiguity;
          check(!hit.error, hit.error);
          return { destination: 'atlas', focusId: hit.focusId };
        });
      }
      return serial(async () => {
        // Never interpret a model reply as a file command. Read it directly
        // from the reviewed revision, including on the confirming request.
        const source = op === 'proposeReply'
          ? { topicId, revision }
          : approve && previousPlan.source;
        if (source) {
          check(job.client && typeof source.revision === 'string');
          const topic = await store.read(source.topicId, source.revision);
          const answer = topic.turns.at(-1);
          check(
            answer?.trim() && topic.turns.length % 2 === 0 && answer.length <= 12000,
            'Choose a completed reply of up to 12,000 characters.',
          );
          // Keep the private question and conversation title out of the Library.
          intent = { action: 'newNote', name: 'Gyro reply', value: answer };
        }
        if (expected)
          check(
            files.draftRevision() === expected,
            'Files changed. Ask for another suggestion.',
          );
        const plan = await files.plan(intent, selected.lastClient === job.client ? selected.lastChange : undefined, picks);
        valid(job);
        check(
          plan,
          'Allow Search and drafts in Library and finish any import first.',
        );
        const ambiguity = resolveMatch(plan);
        if (ambiguity) return ambiguity;
        check(!plan.error, plan.error);
        if (!approve) {
          const token = randomUUID();
          reviews.set(job.client, {
            intent,
            picks,
            token,
            until: performance.now() + 60000,
            plan,
            source,
          });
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
        check(change, 'Could not make this change. Check Library and try again.');
        selected.lastClient = job.client;
        selected.lastChange = change.ticket;
        return {
          fileChanged: true,
          ...(change.checkedCount && { checkedCount: change.checkedCount }),
          ...(job.client && change.createdId && { createdId: change.createdId }),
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
          'Allow Search and drafts in Library and finish any import first.',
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
        'Allow Search and drafts in Library and finish any import first.',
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
            ? 'Could not export this answer. Check Library access and available space.'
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
        'Search is unavailable. Check Gyro in Library or finish the current import.',
      );
      if (result.indexing) return { indexing: true };
      check(
        !result.ambiguous,
        'I can’t tell these files apart. Choose one in Library.',
      );
      const matches = new Map();
      const choices = result.matches.slice(0, 6).map((row) => {
        const token = randomUUID();
        matches.set(token, row);
        return { token, title: row.title, folder: row.location ?? row.folder };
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
        'Preview unavailable. Use Export copy in Library.',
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
    if (
      op === 'localSetup' ||
      op === 'prepareLocal' ||
      op === 'removeDamaged'
    ) {
      check(
        managed && !selection?.cloud && !selection?.model,
        'Disconnect before setting up local AI on this device.',
      );
      await releaseEngine();
      selection = undefined;
      valid(job);
      async function inventory() {
        const info = await managed.weights.inspect();
        valid(job);
        check(!job.dismissed, 'Stopped.');
        setup = {
          models: info.models,
          until: performance.now() + idleMs,
          wallUntil: Date.now() + idleMs,
        };
        return { setup: info };
      }
      if (op === 'localSetup') return inventory();
      const option = reviewed?.models.find((item) => item.id === model);
      const current = () =>
        option &&
        performance.now() < reviewed.until &&
        Date.now() < reviewed.wallUntil;
      const onProgress = (progress) => {
        valid(job);
        emit({ progress });
      };
      if (op === 'removeDamaged') {
        const message = 'Check the damaged model again before removing it.';
        check(
          current() &&
            packet.confirm === true &&
            typeof option.repair === 'string' &&
            option.repair.length > 0 &&
            option.repair === packet.repair &&
            !option.installed &&
            !option.recoverable &&
            !option.canInstall &&
            Object.keys(packet).every((key) =>
              ['id', 'op', 'model', 'confirm', 'repair'].includes(key),
            ),
          message,
        );
        try {
          await managed.weights.removeDamaged({
            model,
            repair: option.repair,
            signal,
            onProgress,
            beforeRemove() {
              valid(job);
              check(current(), message);
              job.committing = true;
            },
          });
        } catch {
          valid(job);
          throw new Notice(message);
        }
        valid(job);
        check(!job.dismissed, 'Stopped.');
        return inventory();
      }
      check(
        current() &&
          !option.repair &&
          packet.confirm === true &&
          packet.download === !(option.installed || option.recoverable) &&
          (option.installed || option.recoverable || option.canInstall) &&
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
        'Local AI unavailable. Update the system and retry.',
      );
      const engine = managed.createEngine();
      try {
        let started = false;
        await managed.weights.prepare({
          model,
          download: packet.download,
          signal,
          onProgress,
          async onVerified(fd) {
            onProgress({
              stage: 'start',
              bytes: option.bytes,
              total: option.bytes,
            });
            valid(job);
            await engine.start({ fd, model, signal });
            started = true;
          },
        });
        valid(job);
        check(started);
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
      if (provider === 'garden') {
        check(
          !device &&
            account &&
            packet.confirm === true &&
            Object.keys(packet).every((key) =>
              ['id', 'op', 'provider', 'confirm'].includes(key),
            ),
          'Confirm Included AI on a private desktop.',
        );
        const session = garden.connect(account);
        selection = {
          provider,
          cloud: session,
          models: session.display.models,
          shared: new Map(),
        };
        return session.display;
      }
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
          if (device) extendDevice();
          const session = await providerReply(() =>
            personal.discover(packet, {
              store: store.accounts,
              signal,
              serial,
              emit,
              valid: () => valid(job),
              client: cloud.client,
            }),
          );
          checkDevice();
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
    const projectScreen = device && !!selection?.cloud;
    const readHistory = (id) =>
      serial(async () =>
        projectScreen && !id
          ? { topics: await store.titles(), topic: null }
          : store.history(id),
      );
    if (op === 'connect') {
      check(
        selection &&
          selection.provider === provider &&
          selection.models.includes(model),
      );
      // Connecting a project on a shared screen must not load the previous
      // transcript. An explicit History selection reads that one topic.
      const history = await readHistory();
      valid(job);
      selection.lastChange = undefined;
      selection.model = model;
      reviews.clear();
      selection.session = randomUUID();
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
        // A confirmed write can finish after Back or disconnect. Refresh Files
        // without returning or rearming any choices from the dismissed review.
        if (job.committing && (job.dismissed || signal.aborted || closed))
          return { stopped: true, fileChanged: true };
        valid(job);
        tagDraft = { id: job.id, signal, draft };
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
    if (op === 'trashed' || op === 'restoreTopic' || op === 'delete') {
      check(selection?.model);
      if (op === 'trashed') {
        const page = await serial(() => store.trashed(packet.offset));
        valid(job);
        selection.trash = {
          items: page.trashed,
          until: performance.now() + 300000,
        };
        return page;
      }
      check(packet.confirm === true);
      const restore = op === 'restoreTopic';
      if (restore)
        check(
          seenTrash &&
            performance.now() < seenTrash.until &&
            seenTrash.items.some(
              (item) => item.id === topicId && item.revision === revision,
            ),
          'Reopen Conversation Trash and choose the conversation again.',
        );
      selection.outputs = undefined;
      selection.shared?.delete(topicId);
      return serial(() => {
        job.committing = true;
        return store.change(topicId, revision, restore, {
          openNext: !projectScreen,
        });
      });
    }
    if (['history', 'rename', 'connect'].includes(op) && selection)
      selection.outputs = undefined;
    if (op === 'history') return readHistory(topicId);
    check(['send', 'rename'].includes(op));
    let topic;
    if (topicId) {
      check(typeof revision === 'string');
      topic = await serial(() => store.read(topicId, revision));
    } else {
      check(op === 'send');
      topic = { name: titleOf(packet.name), turns: [] };
    }
    if (op === 'rename')
      return serial(() => store.save({ ...topic, name: titleOf(packet.name) }));
    check(
      selection &&
        selection.provider === provider &&
        selection.model &&
        (selection.model === model ||
          (job.addressed && !selection.cloud && selection.models.includes(model))),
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
        'Allow Search and drafts in Library first.',
      );
    }
    if (selected.cloud) {
      if (device)
        check(
          packet.confirmDevice === true &&
            (!topicId || packet.shareHistory === true),
          'Review this message and any recent conversation before sending.',
        );
      check(
        packet.confirm === true,
        provider === 'garden'
          ? 'Send this message to Included AI?'
          : 'Confirm sending this message to OpenAI.',
      );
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
    // Avoid paying for a reply we already know cannot fit. The write
    // transaction still checks again in case capacity changed meanwhile.
    if (!topicId && !job.addressed) await serial(() => store.checkCapacity());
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
    const help = fileHelp(
      selected.cloud ? undefined : (files?.chatAccess?.() ?? 'off'),
    );
    const messages = [
      {
        role: 'system',
        content: createFiles
          ? 'You are Gyro. Use the hosted Python tool to generate requested files and cite each result as a download. Output up to eight files of up to 128 MiB each. Use simple filenames. You cannot access the user’s Library or save files there. They must choose Save themselves.'
          : 'You are Gyro in Home. Be calm and concise. Home handles commands typed by the user. Your replies are text only. Never claim to have acted or seen library contents. Opening an item shows it to the user only. File search matches titles only. Creating arbitrary file formats is unsupported. For documents write only the contents under 12,000 characters with short ## headings and one section per slide. Use this current description even if older replies disagree: ' +
            help,
      },
      ...recent,
      { role: 'user', content: prompt },
    ];
    valid(job);
    if (device && selected.cloud) extendDevice();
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
    // Companion chats cannot create or consume desktop attachments. Save
    // still checks the original topic revision before fetching any bytes.
    if (!job.client) selected.outputs = undefined;
    if (createFiles)
      turn.onFiles = (items) => {
        const { safeArtifactName } = require('./gyro-artifact.cjs');
        generated = items
          .filter((item) => safeArtifactName(item.filename))
          .slice(0, 8);
      };
    try {
      if (!selected.cloud && asksAboutFiles(prompt)) {
        answer = help;
        turn.onText(answer);
      } else
        answer = selected.cloud
          ? await providerReply(() =>
              selected.cloud.stream({ ...turn, checkTurn: () => valid(job) }),
            )
          : await inference(() => transport.streamChat(turn));
    } catch (error) {
      valid(job);
      if (device && selected.cloud?.suspended) endDevice(error.message);
      throw error;
    }
    valid(job);
    check(
      typeof answer === 'string' &&
        answer.trim() &&
        Buffer.byteLength(answer) <= 32768,
    );
    // The caller owns this one reply. Never append selected group messages
    // to private Gyro history or create a second personal topic.
    if (job.addressed) return {answer};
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
  function handle(packet, emit = () => {}, context = {}) {
    if (packet?.op === 'cancel' || packet?.op === 'off') {
      if (packet.op === 'off') {
        checkDevice();
        clearLease();
        endedWhileIdle = false;
      }
      if (packet.op === 'off' || !active || active.id === packet.target) {
        setup = undefined;
        offer = undefined;
        if (packet.op === 'off' || tagDraft?.id === packet.target)
          tagDraft = undefined;
        reviews.clear();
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
    if (endedWhileIdle) {
      endedWhileIdle = false;
      if (!['models', 'localSetup'].includes(packet?.op))
        return Promise.resolve({ deviceSessionEnded: true, error: ended });
    }
    const controller = new AbortController();
    const tagging =
      packet?.op === 'organizeImport' || packet?.op === 'suggestTags';
    const signal =
      tagging && imports
        ? AbortSignal.any([controller.signal, imports.tagSignal])
        : controller.signal;
    const job = { id: packet?.id, controller, signal, client: context.client, valid: context.valid, addressed: context.addressed };
    active = job;
    job.done = execute(packet, emit, job)
      .catch((e) => {
        if (e instanceof garden.SessionEnded) {
          selection = undefined;
          return { gardenSessionEnded: true, error: e.message };
        }
        return {
          error:
            e instanceof Notice ||
            e instanceof personal.PersonalError ||
            e instanceof garden.GardenError
              ? e.message
              : 'Could not complete the local conversation.',
        };
      })
      .then((result) => {
        checkDevice();
        if (job.deviceError) {
          return {
            deviceSessionEnded: true,
            error: job.deviceError,
            ...(result.fileChanged || result.savedFile
              ? { fileChanged: true }
              : {}),
          };
        }
        if (deviceLease && !selection?.cloud) clearLease();
        // Only accepted interactions extend consent. Discovery and streaming
        // count from request time, never from the provider's last response.
        if (
          deviceLease &&
          !result.error &&
          !['models', 'send'].includes(packet.op)
        )
          extendDevice();
        return result;
      })
      .finally(() => {
        active = undefined;
      });
    return job.done;
  }
  // Only an already connected provider is eligible. An ID dies when the
  // connection changes. A room cannot configure a provider or select billing.
  function agents() {
    if (device || closed || !allowed() || !selection?.model) return [];
    const {provider,model,models,cloud,session}=selection;
    return [...new Set(cloud ? [model] : models)].map(name=>({
      id:createHash('sha256').update(JSON.stringify([session,name])).digest('hex'),
      name:provider+' · '+name,remote:!!cloud,model:name,
    }));
  }
  return {
    handle,
    agents:()=>agents().map(({model,...item})=>item),
    async address(id,prompt,valid) {
      const agent=agents().find(item=>item.id===id);
      if (!agent || !valid()) return {error:'Choose a connected agent.'};
      return handle({id:randomUUID(), op:'send',provider:selection.provider,model:agent.model,
        topicId:'',name:'Conversation',prompt,confirm:true}, undefined,
        {client:Symbol(),valid,addressed:true});
    },
    companion() {
      if (closed || device || !allowed()) return;
      if (!selection?.model) return {};
      const {provider,model,session,cloud}=selection;
      return {provider,model,session,cloud:!!cloud};
    },
    takeDraft(intent) {
      checkDevice();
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
      clearLease();
      if (device) await selection?.cloud?.disconnect();
      setup = undefined;
      tagDraft = undefined;
      stop();
      await releaseEngine();
      selection = undefined;
      await active?.done;
    },
  };
}
module.exports = { conversationStore, chatSession };
