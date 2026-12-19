// Desktop owner only. Port of migration-engine/src/cloud/oauth.ts at 314ee31.
// The browser receives a public PKCE challenge. Only this process receives
// the callback and exchanges its code. Nothing in a Files request configures it.
const { createServer } = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const { exchangeDropbox, access } = require('./dropbox-transport.cjs');

const { exchangeDrive, scope } = require('./drive-transport.cjs');

function dropboxSession(config, changed) {
  return session(config, changed, {
    name: 'Dropbox',
    endpoint: 'https://www.dropbox.com/oauth2/authorize',
    port: 53683,
    path: '/callback/dropbox',
    exchange: exchangeDropbox,
    valid: (id) => /^[a-zA-Z0-9_-]{1,256}$/.test(id),
    parameters: { scope: access.join(' '), token_access_type: 'offline' },
  });
}

function driveSession(config, changed) {
  return session(config, changed, {
    name: 'Google Drive',
    endpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    port: 0,
    path: '/',
    exchange: exchangeDrive,
    valid: (id) =>
      /^[a-zA-Z0-9_-]{1,256}\.apps\.googleusercontent\.com$/.test(id),
    parameters: { scope, access_type: 'offline', prompt: 'consent' },
  });
}

// A configured desktop reads the downloaded client JSON only on explicit
// sign-in. The file, secret and authorization grants stay out of Qt messages.
function desktopDrive(file, open) {
  if (!file) return;
  return {
    open,
    credentials() {
      const fs = require('node:fs');
      let fd;
      try {
        if (
          !require('node:path').isAbsolute(file) ||
          !fs.lstatSync(file).isFile()
        )
          throw Error();
        fd = fs.openSync(
          file,
          fs.constants.O_RDONLY |
            fs.constants.O_NOFOLLOW |
            fs.constants.O_NONBLOCK,
        );
        const st = fs.fstatSync(fd);
        if (!st.isFile() || st.size < 2 || st.size > 65536) throw Error();
        const data = Buffer.alloc(st.size);
        if (fs.readSync(fd, data, 0, st.size, 0) !== st.size) throw Error();
        const { client_id: clientId, client_secret: clientSecret } = JSON.parse(
          data.toString('utf8'),
        ).installed;
        if (
          clientSecret !== undefined &&
          (typeof clientSecret !== 'string' ||
            !/^[!-~]{1,1024}$/.test(clientSecret))
        )
          throw Error();
        return { clientId, clientSecret };
      } catch {
        throw Error('Check the Google desktop client configuration.');
      } finally {
        if (fd !== undefined) fs.closeSync(fd);
      }
    },
  };
}
function session(
  { open, request, port, timeout = 300000, now, credentials, ...fixed },
  changed,
  provider,
) {
  if (
    typeof open !== 'function' ||
    (!credentials &&
      (typeof fixed.clientId !== 'string' || !provider.valid(fixed.clientId)))
  )
    throw Error('Invalid ' + provider.name + ' configuration.');
  let active,
    reader,
    failed = false;
  function disconnect() {
    active?.cancel();
    reader?.close();
    reader = undefined;
    failed = false;
  }

  async function begin() {
    if (active || (reader && !reader.closed))
      throw Error('Finish the current ' + provider.name + ' connection first.');
    disconnect();
    const { clientId, clientSecret } = credentials ? credentials() : fixed;
    if (typeof clientId !== 'string' || !provider.valid(clientId))
      throw Error('Invalid ' + provider.name + ' client ID.');
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(32).toString('hex');
    const control = new AbortController();
    let redirect,
      timer,
      used = false;
    const server = createServer(
      { requestTimeout: 10000, headersTimeout: 10000 },
      async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('Connection', 'close');
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; frame-ancestors 'none'",
        );
        let path;
        try {
          path = new URL(req.url, redirect);
        } catch {
          /* reject below */
        }
        if (
          !redirect ||
          !path ||
          used ||
          active !== attempt ||
          req.method !== 'GET' ||
          req.headers.host !== redirect.host ||
          path.origin !== redirect.origin ||
          path.pathname !== redirect.pathname ||
          path.searchParams.getAll('state').length !== 1 ||
          path.searchParams.get('state') !== state
        ) {
          res.writeHead(400).end('Invalid authorization response.');
          return;
        }
        used = true;
        const codes = path.searchParams.getAll('code');
        try {
          if (
            codes.length !== 1 ||
            !codes[0] ||
            codes[0].length > 8192 ||
            path.searchParams.has('error')
          )
            throw Error();
          const result = await provider.exchange({
            clientSecret,
            now,
            clientId,
            request,
            code: codes[0],
            verifier,
            redirect: redirect.href,
            signal: control.signal,
          });
          if (active !== attempt) {
            result.close();
            return;
          }
          reader = result;
          res.end(
            provider.name +
              ' connected. Return to Migrate to review your files.',
          );
        } catch {
          if (active !== attempt) return;
          failed = true;
          res.end('Connection incomplete. Return to Migrate and try again.');
        } finally {
          if (active === attempt) {
            active = undefined;
            clearTimeout(timer);
            server.close();
            server.closeIdleConnections();
            changed();
          }
        }
      },
    );
    const attempt = (active = {
      cancel() {
        if (active !== attempt) return;
        active = undefined;
        clearTimeout(timer);
        control.abort();
        server.close();
        server.closeAllConnections();
      },
    });
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port ?? provider.port, '127.0.0.1', resolve);
      });
      if (active !== attempt) {
        server.close();
        return;
      }
      redirect = new URL(
        'http://127.0.0.1:' + server.address().port + provider.path,
      );
      timer = setTimeout(() => {
        attempt.cancel();
        failed = true;
        changed();
      }, timeout);
      timer.unref();
      const url = new URL(provider.endpoint);
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect.href,
        response_type: 'code',
        state,
        ...provider.parameters,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256')
          .update(verifier)
          .digest('base64url'),
      }).toString();
      open(url.href);
    } catch {
      attempt.cancel();
      failed = true;
      throw Error(
        'Could not start ' +
          provider.name +
          ' sign-in. Close any pending sign-in and retry.',
      );
    }
  }
  return {
    begin,
    disconnect,
    get client() {
      return reader?.closed ? undefined : reader;
    },
    get state() {
      return active
        ? 'waiting'
        : reader?.closed || failed
          ? 'failed'
          : reader
            ? 'connected'
            : 'available';
    },
  };
}
module.exports = { dropboxSession, driveSession, desktopDrive };
