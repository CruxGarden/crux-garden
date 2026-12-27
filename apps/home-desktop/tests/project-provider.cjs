// Loaded by the dedicated check binary before the bundled owner starts.
// Replace HTTPS entirely. A mismatch must never fall through to a socket.
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const assert = require('node:assert/strict');
const https = require('node:https');
const model = 'gpt-project-fixture';
const local = ['Which flower?', 'A blue iris.', 'Where?', 'By the pond.'];
let step = 0;
let interrupted = false;
let expired = false;

https.request = (options, receive) => {
  const request = new EventEmitter();
  request.end = (body) => {
    const response = new PassThrough();
    const discovery = options.path === '/v1/models';
    const rejected = step === 0;
    const expected = rejected ? 'rejected' : 'accepted';
    assert.equal(options.hostname, 'api.openai.com');
    assert.equal(
      options.headers.Authorization,
      'Bearer sk-proj-fixture-only-' + expected,
    );
    assert.equal(discovery, [0, 1, 4, 7, 8].includes(step));
    if (step >= 7) assert.ok(expired);
    response.statusCode = rejected ? 401 : 200;
    response.headers = {
      'content-type': discovery ? 'application/json' : 'text/event-stream',
    };
    receive(response);
    if (discovery) {
      step++;
      response.end(
        JSON.stringify(
          rejected
            ? { error: { code: 'invalid_api_key' } }
            : { data: [{ id: model }] },
        ),
      );
      return;
    }
    assert.equal(options.path, '/v1/responses');
    const packet = JSON.parse(body);
    assert.equal(packet.model, model);
    assert.equal(packet.store, false);
    assert.equal(packet.stream, true);
    assert.equal(packet.tools, undefined);
    const turns = {
      2: [...local, 'Stop this reply'],
      3: ['A separate question'],
      5: [...local, 'What color?'],
      6: [...local, 'What color?', 'Blue.', 'Expire this reply'],
      9: [...local, 'What color?', 'Blue.', 'Interrupt the service'],
    }[step++];
    assert.deepEqual(
      packet.input,
      turns.map((content, i) => ({
        role: i % 2 ? 'assistant' : 'user',
        content,
      })),
    );
    const send = (event) =>
      response.write('data: ' + JSON.stringify(event) + '\n\n');
    if (step === 3) {
      // No completion until Stop actually propagates down the private pipe.
      options.signal.addEventListener(
        'abort',
        () => {
          interrupted = true;
          response.destroy(new Error('Stopped'));
        },
        { once: true },
      );
      send({ type: 'response.output_text.delta', delta: 'Unfinished' });
      return;
    }
    assert.ok(interrupted);
    if (step === 7) {
      // Simulate waking from suspend while a reply is in flight. Only the
      // test owner's wall clock jumps. Qt's five-minute timer stays intact.
      const now = Date.now;
      options.signal.addEventListener(
        'abort',
        () => {
          Date.now = now;
          expired = true;
          response.destroy(new Error('Expired'));
        },
        { once: true },
      );
      send({ type: 'response.output_text.delta', delta: 'Temporary' });
      setTimeout(() => {
        if (options.signal.aborted) return;
        Date.now = () => now() + 301000;
        send({ type: 'response.output_text.delta', delta: ' discarded' });
      }, 1200);
      return;
    }
    if (step === 10) {
      // Terminate only this disposable service during an unfinished response.
      // Leave ample time for Qt to display the first delta.
      send({ type: 'response.output_text.delta', delta: 'Transient' });
      setTimeout(() => process.exit(43), 1500);
      return;
    }
    send({
      type: 'response.output_text.delta',
      delta: step === 4 ? 'Separate.' : 'Blue.',
    });
    send({ type: 'response.completed', response: { status: 'completed' } });
    response.end();
  };
  return request;
};
