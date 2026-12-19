// Desktop owner only. Port of migration-engine/src/cloud/oauth.ts at 314ee31.
// The browser receives a public PKCE challenge. Only this process receives
// the callback and exchanges its code. Nothing in a Files request configures it.
const { createServer } = require('node:http');
const { randomBytes, createHash } = require('node:crypto');
const { exchangeDropbox, access } = require('./dropbox-transport.cjs');

function dropboxSession(
  { clientId, open, request, port = 53683, timeout = 300000 },
  changed,
) {
  if (
    typeof clientId !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,256}$/.test(clientId) ||
    typeof open !== 'function'
  )
    throw Error('Invalid Dropbox configuration.');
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
      throw Error('Finish the current Dropbox connection first.');
    disconnect();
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
          const result = await exchangeDropbox({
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
          res.end('Dropbox connected. Return to Migrate to review your files.');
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
        server.listen(port, '127.0.0.1', resolve);
      });
      if (active !== attempt) {
        server.close();
        return;
      }
      redirect = new URL(
        'http://127.0.0.1:' + server.address().port + '/callback/dropbox',
      );
      timer = setTimeout(() => {
        attempt.cancel();
        failed = true;
        changed();
      }, timeout);
      timer.unref();
      const url = new URL('https://www.dropbox.com/oauth2/authorize');
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirect.href,
        response_type: 'code',
        state,
        scope: access.join(' '),
        token_access_type: 'offline',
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
        'Could not start Dropbox sign-in. Close any pending sign-in and retry.',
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
module.exports = { dropboxSession };
