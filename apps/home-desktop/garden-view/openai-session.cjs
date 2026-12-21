// Registration metadata lives only in this Home. No API key, OAuth token,
// verifier or browser URL is persisted, exported to Files or sent to a peer.
const { randomUUID } = require('node:crypto');
const { signIn, refresh, revoke, SignInError } = require('./openai-signin.cjs');
const {
  discoverModels,
  downloadFile,
  streamChat,
  CloudError,
} = require('./openai-responses.cjs');
const openAI = {
  signIn,
  refresh,
  revoke,
  discoverModels,
  downloadFile,
  streamChat,
};

function accountStore(db, profile) {
  async function prepare() {
    await db.run(`CREATE TABLE IF NOT EXISTS home_openai_hosts(
      profile TEXT PRIMARY KEY, host TEXT NOT NULL)`);
    await db.run(`CREATE TABLE IF NOT EXISTS home_openai_clients(
      profile TEXT NOT NULL, id TEXT NOT NULL, client TEXT NOT NULL,
      subject TEXT NOT NULL, label TEXT NOT NULL, touched INTEGER NOT NULL,
      PRIMARY KEY(profile,id), UNIQUE(profile,client))`);
  }
  async function list() {
    await prepare();
    return db.all(
      'SELECT id,label FROM home_openai_clients WHERE profile=? ORDER BY touched DESC,rowid DESC',
      [profile],
    );
  }
  async function start(registrationId, another) {
    const rows = await list();
    if (another && registrationId) throw Error();
    const id = another ? undefined : (registrationId ?? rows[0]?.id);
    if (id !== undefined && !rows.some((row) => row.id === id)) throw Error();
    await db.run(
      'INSERT OR IGNORE INTO home_openai_hosts(profile,host) VALUES(?,?)',
      [profile, 'urn:uuid:' + randomUUID()],
    );
    const { host } = await db.get(
      'SELECT host FROM home_openai_hosts WHERE profile=?',
      [profile],
    );
    const registration =
      id === undefined
        ? undefined
        : await db.get(
            'SELECT client AS clientId,subject FROM home_openai_clients WHERE profile=? AND id=?',
            [profile, id],
          );
    if (id !== undefined && !registration) throw Error();
    return { hostId: host, registration };
  }
  async function remember({ clientId, subject, email }) {
    const existing = await db.get(
      'SELECT id,subject,label FROM home_openai_clients WHERE profile=? AND client=?',
      [profile, clientId],
    );
    if (existing && existing.subject !== subject) throw Error();
    const id = existing?.id ?? randomUUID();
    const label =
      existing?.label ?? (email || 'ChatGPT') + ' · ' + id.slice(0, 6);
    const firstUse = !(await db.get(
      'SELECT 1 AS present FROM home_openai_clients WHERE profile=? AND subject=? LIMIT 1',
      [profile, subject],
    ));
    await db.run(
      `INSERT INTO home_openai_clients(profile,id,client,subject,label,touched) VALUES(?,?,?,?,?,?)
      ON CONFLICT(profile,id) DO UPDATE SET touched=excluded.touched`,
      [profile, id, clientId, subject, label, Date.now()],
    );
    return { account: label, firstUse };
  }
  return { list, start, remember };
}

class PersonalError extends Error {}
function sanitized(error) {
  if (
    error instanceof SignInError ||
    error instanceof CloudError ||
    error instanceof PersonalError
  )
    return error;
  return new PersonalError(
    'Unable to connect to OpenAI. Check the connection and try again.',
  );
}

// This transport is selected by the private desktop launch policy only.
// The IPC request cannot choose endpoints, supply tokens or assert scope.
async function discover(
  packet,
  { store, signal, serial, emit, valid, client = openAI },
) {
  const { provider } = packet;
  let credential;
  let renewing,
    released = false,
    suspended;
  async function disconnect() {
    if (released) return;
    released = true;
    // A refresh can rotate the token during sign-out. Retire the replacement.
    if (renewing) await renewing.catch(() => {});
    const current = credential;
    credential = undefined;
    if (current?.provider !== 'chatgpt') return;
    try {
      if (await client.revoke(current)) return;
    } catch {}
    return 'Disconnected here. Remote sign-out was not confirmed. Remove access in ChatGPT settings.';
  }
  function checkExpiry() {
    valid();
    if (
      !credential ||
      (provider === 'chatgpt' && !(credential.expiresAt > Date.now()))
    )
      throw new PersonalError('Session expired. Disconnect and sign in again.');
  }
  try {
    let identity = { account: 'API key' };
    let prepared;
    if (provider === 'chatgpt') {
      prepared = await serial(() =>
        store.start(packet.registrationId, packet.another === true),
      );
      valid();
      credential = await client.signIn({
        ...prepared,
        signal,
        openBrowser(url) {
          valid();
          emit({ authorizeOpenAI: url });
        },
      });
      checkExpiry();
      if (
        credential.hostId !== prepared.hostId ||
        credential.provider !== provider ||
        (prepared.registration &&
          (credential.clientId !== prepared.registration.clientId ||
            credential.subject !== prepared.registration.subject))
      )
        throw Error();
    } else {
      if (
        provider !== 'openai' ||
        typeof packet.apiKey !== 'string' ||
        !/^sk-[a-zA-Z0-9_-]{12,768}$/.test(packet.apiKey)
      )
        throw new PersonalError('Enter your OpenAI API key.');
      credential = { provider, accessToken: packet.apiKey };
    }
    const names = new Map();
    checkExpiry();
    const models = await client.discoverModels({
      credential,
      signal,
      onDisplayName: (id, label) => names.set(id, label),
    });
    checkExpiry();
    if (!models.length)
      throw new PersonalError(
        'No compatible chat models were available for this account.',
      );
    if (prepared) identity = await serial(() => store.remember(credential));
    checkExpiry();
    return {
      display: {
        models,
        names: models.map((id) => names.get(id) || id),
        ...identity,
      },
      disconnect,
      get suspended() {
        return !!suspended;
      },
      async download({ containerId, fileId }, signal, write) {
        if (suspended || released || provider !== 'openai')
          throw new PersonalError('Check your OpenAI API connection.');
        await client.downloadFile({
          credential,
          containerId,
          fileId,
          signal,
          write,
        });
      },
      async stream({ signal, model, messages, onText, onFiles, checkTurn }) {
        if (onFiles && provider !== 'openai')
          throw new PersonalError('Creating files requires an OpenAI API key.');
        if (suspended) throw suspended;
        if (released) throw new PersonalError('Sign in again to continue.');
        try {
          // Home accepts one foreground turn at a time. Only an approved
          // send can renew a grant. Never replay an inference after failure.
          if (
            provider === 'chatgpt' &&
            credential.expiresAt <= Date.now() + 60000 &&
            !(credential.earliestRefreshAt > Date.now())
          ) {
            renewing = client.refresh(credential, signal).then((next) => {
              credential = next;
            });
            try {
              await renewing;
            } finally {
              renewing = undefined;
            }
          }
          checkTurn();
          if (
            released ||
            (provider === 'chatgpt' && !(credential.expiresAt > Date.now()))
          )
            throw new PersonalError(
              'Session expired. Disconnect and sign in again.',
            );
          return await client.streamChat({
            credential,
            signal,
            model,
            messages,
            onText,
            ...(onFiles && { onFiles }),
          });
        } catch (error) {
          const safe = new PersonalError(sanitized(error).message);
          if (
            error.terminal === true ||
            (error instanceof CloudError &&
              (error.status === 401 ||
                error.code === 'quota' ||
                error.code === 'denied'))
          )
            suspended = safe;
          throw safe;
        }
      },
    };
  } catch (error) {
    const warning = await disconnect();
    const safe = sanitized(error);
    throw new PersonalError(
      warning ? safe.message + ' ' + warning : safe.message,
    );
  }
}
module.exports = { accountStore, discover, PersonalError };
