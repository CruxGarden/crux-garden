const test = require('node:test');
const assert = require('node:assert/strict');
const { Writable } = require('node:stream');
const { originalReader, interval } = require('./original-reader.cjs');

test('A single range can seek past 4 GiB without rounding offsets or reading extra bytes', () => {
  const size = 8 * 1024 ** 3;
  assert.deepEqual(interval(undefined, size), [0, size - 1]);
  assert.deepEqual(interval('bytes=4294967296-', size), [4294967296, size - 1]);
  assert.deepEqual(interval('bytes=-10', size), [size - 10, size - 1]);
  assert.deepEqual(interval('bytes=5-99999999999', size), [5, size - 1]);
  assert.deepEqual(interval('bytes=-500', 10), [0, 9]);
  for (const value of ['bytes=0-1,2-3', 'bytes=-', 'bytes=-0', 'bytes=4-3',
    'bytes=9007199254740992-', 'bytes=2-9007199254740992', 'bytes=8589934592-'])
    assert.equal(interval(value, size), undefined);
});

for (const cause of ['revoked approval', 'changed revision', 'replaced grant']) {
  test('An in-flight original stops after ' + cause, async () => {
    let revision = 'a';
    const grant = {};
    let current = grant;
    const owner = {
      currentRevision: () => revision,
      async readableOriginal() {
        return {
          size: 2, mime: 'audio/wav', kind: 'audio',
          async *read() {
            yield Buffer.from('A');
            if (cause === 'changed revision') revision = 'b';
            else current = cause === 'replaced grant' ? {} : null;
            yield Buffer.from('B');
          },
        };
      },
    };
    const chunks = [];
    const response = new Writable({
      write(chunk, _, next) { chunks.push(chunk.toString()); next(); },
    });
    response.writeHead = (status) => assert.equal(status, 200);
    const service = originalReader(owner, action => action());
    await service.handle(
      { url: '/api/original?id=file&revision=a', method: 'GET', headers: {} },
      response, () => assert.fail('Unexpected response'),
      { originalsAllowed: () => current === grant },
    );
    assert.deepEqual(chunks, ['A']);
    assert.equal(response.destroyed, true);
  });
}
