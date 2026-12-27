'use strict';
// The installed Home child runs with --jitless. Node's fetch needs a
// WebAssembly parser there. The native clients also never follow redirects.
const http = require('node:http');
const https = require('node:https');

function post(url, { token, body, signal }) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const request = client.request(
      url,
      {
        method: 'POST',
        signal,
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
        },
      },
      resolve,
    );
    request.once('error', reject);
    request.end(body);
  });
}
module.exports = { post };
