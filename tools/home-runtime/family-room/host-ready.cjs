// Require the native HTTP client from CommonJS. Node 22's ESM facade
// reads the WebSocket getter, which also loads the WebAssembly parser.
const { get } = require('node:http');

// The installed owner runs with --jitless. Node fetch needs WebAssembly,
// while the native HTTP client also keeps redirects out of this check.
async function ready(address, signal) {
  const response = await new Promise((resolve, reject) => {
    get('http://' + address, { signal, agent: false }, resolve).once(
      'error',
      reject,
    );
  });
  let text = '';
  for await (const part of response) {
    text += part;
    if (text.length > 2) return false;
  }
  return response.statusCode === 200 && text === 'OK';
}

module.exports = { ready };
