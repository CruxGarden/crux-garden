// Called only after the Home service authorizes local inference. The owner
// runs with --jitless. node:http never follows redirects or adds credentials.
const http = require('node:http');

class LocalError extends Error {}
class ReplyLimit extends LocalError {
  constructor() {
    super('The local reply was too long. Ask for a shorter answer.');
  }
}
const invalid = () =>
  new LocalError('The local server sent an invalid or incomplete reply.');

function portFor(provider) {
  if (provider === 'ollama') return 11434;
  if (provider === 'lmstudio') return 1234;
  throw new LocalError('Choose Ollama or LM Studio.');
}

async function request(provider, signal, path, body, read) {
  const port = portFor(provider);
  signal?.throwIfAborted();
  const timeout = AbortSignal.timeout(body ? 300000 : 5000);
  const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
  const accept = body ? 'text/event-stream' : 'application/json';
  let response;
  try {
    response = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          agent: false,
          method: body ? 'POST' : 'GET',
          signal: stop,
          headers: {
            Accept: accept,
            ...(body && {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(body),
            }),
          },
        },
        resolve,
      );
      req.on('error', reject);
      req.end(body);
    });
    if (response.statusCode !== 200)
      throw new LocalError(
        'The local server declined the request. Check the selected model.',
      );
    const type = response.headers['content-type']
      ?.split(';')[0]
      .trim()
      .toLowerCase();
    if (type !== accept) throw invalid();
    const result = await read(response, stop);
    stop.throwIfAborted();
    return result;
  } catch (error) {
    signal?.throwIfAborted();
    if (timeout.aborted)
      throw new LocalError('The local server took too long to reply.');
    if (error instanceof LocalError) throw error;
    // Do not echo HTTP errors, JSON fragments, model names or private prompts.
    if (response) throw invalid();
    throw new LocalError(
      'Could not reach the local server. Check that it is running.',
    );
  } finally {
    response?.destroy();
  }
}

async function* chunks(response, limit) {
  for await (const chunk of response) {
    limit -= chunk.length;
    if (limit < 0) throw new LocalError('The local server sent too much data.');
    yield chunk;
  }
}

function localId(id) {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= 256 &&
    id === id.trim() &&
    !/[\x00-\x1f\x7f]/.test(id) &&
    !/(:cloud|-cloud)(:|$)/i.test(id)
  );
}

async function discoverModels({ provider, signal }) {
  const ollama = provider === 'ollama';
  const path = ollama ? '/api/tags' : '/v1/models';
  return request(provider, signal, path, undefined, async (response) => {
    const parts = [];
    for await (const chunk of chunks(response, 1024 * 1024)) parts.push(chunk);
    const data = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)),
    );
    const models = ollama ? data?.models : data?.data;
    if (!Array.isArray(models) || data.error) throw invalid();
    const ids = new Set();
    for (const item of models) {
      if (item?.remote_host || item?.remote_model) continue;
      const id = ollama ? (item?.name ?? item?.model) : item?.id;
      if (localId(id)) ids.add(id);
      if (ids.size === 256) break;
    }
    return [...ids];
  });
}

// SSE events can span HTTP chunks, UTF-8 code points and multiple data lines.
// Only a blank line dispatches an event. An incomplete last event is discarded.
async function* events(response) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let line = '',
    data = [],
    afterCR = false,
    size = 0;
  for await (const chunk of chunks(response, 4 * 1024 * 1024)) {
    let text = decoder.decode(chunk, { stream: true });
    if (!text) continue;
    if (afterCR && text.startsWith('\n')) text = text.slice(1);
    afterCR = text.endsWith('\r');
    const lines = text.split(/\r\n|\r|\n/);
    lines[0] = line + lines[0];
    line = lines.pop();
    for (const field of lines) {
      size += field.length + 1;
      if (size > 65536) throw invalid();
      if (!field) {
        if (data.length) yield data.join('\n');
        data = [];
        size = 0;
      } else if (field.startsWith('data:')) {
        data.push(field.slice(5).replace(/^ /, ''));
      } else if (field === 'data') data.push('');
    }
    if (line.length + size > 65536) throw invalid();
  }
}

function chatBody(model, messages) {
  if (
    !localId(model) ||
    !Array.isArray(messages) ||
    !messages.length ||
    messages.length > 256 ||
    messages.some(
      (m) =>
        !['system', 'user', 'assistant'].includes(m?.role) ||
        typeof m.content !== 'string',
    )
  )
    throw new LocalError('Choose a local model and enter a message.');
  const body = JSON.stringify({
    model,
    messages: messages.map(({ role, content }) => ({ role, content })),
    stream: true,
  });
  if (Buffer.byteLength(body) > 256 * 1024)
    throw new LocalError('This conversation is too long. Start a new one.');
  return body;
}

async function readChat(response, stop, onText) {
  let answer = '',
    remaining = 32768;
  for await (const data of events(response)) {
    stop.throwIfAborted();
    if (data === '[DONE]') {
      if (!answer.trim()) throw invalid();
      return answer;
    }
    const packet = JSON.parse(data);
    if (packet?.error || !Array.isArray(packet?.choices)) throw invalid();
    if (!packet.choices.length && packet.usage) continue;
    const choice = packet.choices[0];
    if (
      packet.choices.length !== 1 ||
      !choice?.delta ||
      typeof choice.delta !== 'object' ||
      Array.isArray(choice.delta) ||
      (choice.index != null && choice.index !== 0) ||
      (choice.delta.role != null && choice.delta.role !== 'assistant') ||
      choice.delta.tool_calls ||
      choice.delta.function_call
    )
      throw invalid();
    if (choice.finish_reason === 'length') throw new ReplyLimit();
    if (choice.finish_reason != null && choice.finish_reason !== 'stop')
      throw invalid();
    const text = choice.delta.content;
    if (text == null || text === '') continue;
    if (typeof text !== 'string') throw invalid();
    remaining -= Buffer.byteLength(text);
    if (remaining < 0)
      throw new LocalError(
        'The local reply was too long. Ask for a shorter answer.',
      );
    answer += text;
    onText?.(text);
  }
  throw invalid();
}

async function streamChat({ provider, model, messages, signal, onText }) {
  const body = chatBody(model, messages);
  // A saved choice may have disappeared or now point at a remote model.
  const ids = await discoverModels({ provider, signal });
  if (!ids.includes(model))
    throw new LocalError(
      'The selected model is unavailable. Choose an installed local model.',
    );

  return request(
    provider,
    signal,
    '/v1/chat/completions',
    body,
    (response, stop) => readChat(response, stop, onText),
  );
}

module.exports = {
  ReplyLimit,
  discoverModels,
  streamChat,
  chatBody,
  readChat,
  events,
};
