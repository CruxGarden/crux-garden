const assert = require('node:assert/strict');
const fs = require('node:fs');
const https = require('node:https');
const { createHash } = require('node:crypto');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const runtime = process.env.HOME_RUNTIME;
const { startHome } = require(join(runtime, 'home.cjs'));

async function fixture(t, options = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'paired-library-'));
  const home = await startHome(runtime, dir, {
    loopbackPairing: true,
    ...options,
  });
  t.after(async () => {
    await home.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const root = new URL(home.url);
  async function devices(body, status = 200) {
    const response = await fetch(root.origin + '/api/devices', {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: 'Bearer ' + root.hash.slice(1),
        'Content-Type': 'application/json',
      },
      body: body && JSON.stringify(body),
    });
    assert.equal(response.status, status);
    if (response.ok) return response.json();
  }
  async function pair(name, edit, manage = false, revokeBeforePair) {
    const invite = await devices({
      op: 'invite',
      host: '127.0.0.1',
      name,
      edit,
      manage,
    });
    const [, host, port, pin, code] = invite.code.split(':');
    let token = code;
    function send(path, body, status = 200, pause, headers) {
      const bytes =
        body &&
        (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body)));
      return new Promise((resolve, reject) => {
        const req = https.request(
          {
            host,
            port,
            path,
            method: body ? 'POST' : 'GET',
            agent: false,
            rejectUnauthorized: false,
            headers: {
              Authorization: 'Bearer ' + token,
              ...(body && { 'Content-Length': bytes.length }),
              'Content-Type': Buffer.isBuffer(body)
                ? 'application/octet-stream'
                : 'application/json',
              ...headers,
            },
          },
          (res) => {
            const parts = [];
            res.on('data', (data) => parts.push(data));
            res.on('end', () => {
              try {
                assert.equal(res.statusCode, status, path);
                const result = Buffer.concat(parts).toString();
                resolve(result && JSON.parse(result));
              } catch (error) {
                reject(error);
              }
            });
          },
        );
        req.on('error', reject);
        req.once('socket', (socket) =>
          socket.once('secureConnect', () => {
            if (
              createHash('sha256')
                .update(socket.getPeerCertificate().raw)
                .digest('hex') !== pin
            )
              return req.destroy(Error('Wrong loopback identity'));
            if (!pause) return req.end(bytes);
            req.write(bytes.subarray(0, -1), () => {
              pause().then(() => req.end(bytes.subarray(-1)), reject);
            });
          }),
        );
      });
    }
    if (revokeBeforePair) {
      revokeBeforePair();
      return send('/api/pair', {}, 403);
    }
    token = (await send('/api/pair', {})).token;
    const { id } = (await devices()).devices.find((d) => d.name === name);
    const grant = (enabled, status) =>
      devices({ op: 'fileImports', id, enabled }, status);
    return {
      send,
      grant,
      allow: (op, enabled) => devices({ op, id, enabled }),
    };
  }
  return { home, pair };
}

module.exports = { fixture };
