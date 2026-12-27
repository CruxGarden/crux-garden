// In-memory responses for an owner on a disposable Home. No network fallback.
const { Readable } = require('node:stream');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
function fixture() {
  const driveId = 'personal-1';
  const graph = 'https://graph.microsoft.com/v1.0';
  const drive = graph + '/drives/' + driveId;
  const login = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/';
  const cdn = 'https://test.files.1drv.com/synthetic-private-ticket';
  const state = {
    folder: 'folder-1',
    user: 'test-user',
    bytes: Buffer.from('A morning under the fern.'),
    offset: 0,
    requests: [],
    downloads: 0,
  };
  const config = {
    clientId: '00000000-0000-0000-0000-000000000001',
    now: () => Date.now() + state.offset,
    sleep: (_ms, signal) =>
      state.wait ? state.wait(signal) : delay(1, undefined, { signal }),
    async request(url, options) {
      state.requests.push(url);
      const reply = (data) =>
        Object.assign(
          Readable.from([
            Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data)),
          ]),
          { headers: {}, statusCode: 200 },
        );
      if (url === login + 'devicecode')
        return reply({
          verification_uri: 'https://microsoft.com/devicelogin',
          user_code: 'TEST-1234',
          device_code: 'never-show-device-key',
          expires_in: 600,
          interval: 3,
        });
      if (url === login + 'token')
        return reply({
          access_token: 'synthetic-access-grant',
          scope: 'Files.Read',
          token_type: 'Bearer',
          expires_in: 3600,
        });
      if (url === cdn || (state.extra && url === cdn + '-extra')) {
        if (
          Object.keys(options.headers).some(
            (name) => name.toLowerCase() === 'authorization',
          )
        )
          throw Error('Bearer sent to CDN');
        state.downloads++;
        if (url !== cdn) return reply(state.extra);
        return reply(
          state.corrupt ? Buffer.alloc(state.bytes.length) : state.bytes,
        );
      }
      if (options.headers.Authorization !== 'Bearer synthetic-access-grant')
        throw Error('Missing access grant');
      if (url === graph + '/me/drives?$select=id,driveType,owner')
        return reply({
          value: [
            {
              id: driveId,
              driveType: 'personal',
              owner: { user: { id: state.user } },
            },
          ],
        });
      if (url === drive + '/root:/Crux%20Garden')
        return reply({
          id: state.folder,
          name: 'Crux Garden',
          folder: {},
          parentReference: { id: 'root-1', driveId, path: '/drive/root:' },
        });
      const parentReference = { driveId, id: state.folder };
      const file = {
        id: 'item-1',
        name: 'Fern.txt',
        size: state.bytes.length,
        eTag: '"v1"',
        parentReference,
        file: {
          hashes: {
            sha1Hash: createHash('sha1').update(state.bytes).digest('hex'),
          },
          mimeType: 'text/plain',
        },
        '@microsoft.graph.downloadUrl': cdn,
      };
      const extra = state.extra && {
        ...file,
        id: 'item-3',
        name: 'Iris.txt',
        size: state.extra.length,
        file: {
          ...file.file,
          hashes: {
            sha1Hash: createHash('sha1').update(state.extra).digest('hex'),
          },
        },
        '@microsoft.graph.downloadUrl': cdn + '-extra',
      };
      const itemPath = url.split('?')[0];
      if (itemPath === drive + '/items/item-1') return reply(file);
      if (extra && itemPath === drive + '/items/item-3') return reply(extra);
      const path = drive + '/items/' + state.folder + '/children';
      if (url === path + '?$top=200') {
        const data = {
          value: [
            file,
            { id: 'child-1', name: 'Nested', folder: {}, parentReference },
          ],
        };
        if (extra) data.value.push(extra);
        if (state.defer)
          data.value.push({
            ...file,
            id: 'item-2',
            name: 'Missing digest.txt',
            file: { hashes: {} },
          });
        if (state.more) data['@odata.nextLink'] = path + '?$skiptoken=page2';
        return reply(data);
      }
      if (url === path + '?$skiptoken=page2') return reply({ value: [] });
      throw Error('Unexpected request outside the fixture');
    },
  };
  return { state, config };
}
module.exports = { fixture };
