// The owner selects a credential and a model for one account. Both billing
// paths use the public API. Never refresh, retry or switch accounts here.
// https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
// https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations
const https = require('node:https');

class CloudError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}
const invalid = () =>
  new CloudError('OpenAI sent an invalid or incomplete reply.', 'invalid');

function failure(provider, status, code) {
  const plan = provider === 'chatgpt';
  if (
    status === 401 ||
    code === 'subscription_sharing_invalid_user' ||
    code === 'invalid_api_key'
  )
    return new CloudError(
      plan
        ? 'Check your ChatGPT sign-in and plan access.'
        : 'Check your OpenAI API key.',
      'unauthorized',
      401,
    );
  if (
    code === 'subscription_sharing_usage_limit_exceeded' ||
    code === 'insufficient_quota' ||
    code === 'quota_exceeded'
  )
    return new CloudError(
      plan
        ? 'ChatGPT usage limit reached. Check Usage in ChatGPT settings.'
        : 'OpenAI API quota reached. Check your API billing and limits.',
      'quota',
      status || 429,
    );
  if (status === 429 || code === 'rate_limit_exceeded')
    return new CloudError(
      'OpenAI request limit reached. Try again later.',
      'rate_limit',
      429,
    );
  if (status === 403 || code === 'subscription_sharing_user_not_eligible')
    return new CloudError(
      plan
        ? 'ChatGPT plan usage is unavailable for this account or workspace.'
        : 'The selected API project does not allow this request.',
      'denied',
      403,
    );
  if (
    code === 'subscription_sharing_usage_unavailable' ||
    code === 'subscription_sharing_user_unavailable' ||
    status >= 500
  )
    return new CloudError(
      'OpenAI is temporarily unavailable. Try again later.',
      'unavailable',
      status || 503,
    );
  return new CloudError(
    'OpenAI declined the request. Check the selected model.',
    'declined',
    status,
  );
}

async function* chunks(response, signal, limit, overflow = invalid) {
  for await (const bytes of response) {
    signal.throwIfAborted();
    if (!(bytes instanceof Uint8Array)) throw invalid();
    if ((limit -= bytes.length) < 0) throw overflow();
    yield bytes;
  }
}

async function json(response, stop, limit) {
  const parts = [];
  for await (const bytes of chunks(response, stop, limit)) parts.push(bytes);
  return JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(parts)),
  );
}

async function request(credential, signal, { body = null, file }, read) {
  const { provider, accessToken } = credential ?? {};
  if (
    !['chatgpt', 'openai'].includes(provider) ||
    typeof accessToken !== 'string' ||
    !/^[!-~]{1,16384}$/.test(accessToken)
  )
    throw new CloudError(
      'Choose a valid ChatGPT sign-in or OpenAI API key.',
      'credential',
    );

  const timeout = AbortSignal.timeout(body || file ? 300000 : 15000);
  const stop = signal ? AbortSignal.any([timeout, signal]) : timeout;
  const accept = file ? '*/*' : body ? 'text/event-stream' : 'application/json';
  const path = file
    ? `/v1/containers/${file.containerId}/files/${file.fileId}/content`
    : body
      ? '/v1/responses'
      : '/v1/models';
  let response;
  try {
    stop.throwIfAborted();
    response = await new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: 'api.openai.com',
          path,
          method: body ? 'POST' : 'GET',
          agent: false,
          rejectUnauthorized: true,
          signal: stop,
          headers: {
            Authorization: 'Bearer ' + accessToken,
            Accept: accept,
            'Accept-Encoding': 'identity',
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
    const status = response.statusCode;
    const type = response.headers['content-type']
      ?.split(';')[0]
      .trim()
      .toLowerCase();
    if (status !== 200) {
      if (file && (status === 404 || status === 410))
        throw new CloudError(
          'The generated file is no longer available. Ask Gyro to create it again.',
          'expired',
          status,
        );
      let reason;
      if (status >= 400 && type === 'application/json') {
        try {
          reason = (await json(response, stop, 32768))?.error;
        } catch {
          stop.throwIfAborted();
        }
      }
      throw failure(provider, status, reason?.code ?? reason?.type);
    }
    const encoding = response.headers['content-encoding'];
    if ((!file && type !== accept) || (encoding && encoding !== 'identity'))
      throw invalid();
    const result = await read(response, stop, provider);
    stop.throwIfAborted();
    return result;
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
    if (timeout.aborted)
      throw new CloudError('OpenAI took too long to reply.', 'timeout');
    if (error instanceof CloudError) throw error;
    // Never expose credentials, network diagnostics, raw responses or prompts.
    if (response) throw invalid();
    throw new CloudError(
      'Could not reach OpenAI. Check your connection.',
      'connection',
    );
  } finally {
    response?.destroy();
  }
}

function modelId(id) {
  return (
    typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,255}$/.test(id)
  );
}
// The API-key catalog spans several endpoints. Hide obvious non-chat
// modalities; the provider remains authoritative for model availability.
function textModel(id) {
  return (
    /^(?:ft:)?(?:gpt-|o[1-9])/.test(id) &&
    !/(?:^|-)(?:audio|realtime|live|image|transcribe|tts|search-preview|instruct)(?:-|$)/.test(
      id,
    )
  );
}

async function discoverModels({ credential, signal, onDisplayName }) {
  return request(credential, signal, {}, async (response, stop, provider) => {
    const data = await json(response, stop, 1024 * 1024);
    const plan = provider === 'chatgpt';
    const rows = plan ? data?.models : data?.data;
    if (!Array.isArray(rows) || data.error) throw invalid();
    const models = new Set();
    for (const row of rows) {
      if (plan && row?.visibility !== 'list') continue;
      const id = plan ? row.slug : row?.id;
      if (!modelId(id) || (!plan && !textModel(id)) || models.has(id)) continue;
      models.add(id);
      const label = row.display_name;
      if (
        plan &&
        typeof label === 'string' &&
        label.trim() &&
        label.length <= 128 &&
        !/[\x00-\x1f\x7f<>]/.test(label)
      )
        onDisplayName?.(id, label);
      if (models.size === 256) break;
    }
    return [...models];
  });
}

// Dispatch only blank-line-terminated SSE events. A chunk can split a
// UTF-8 code point or CRLF; multiple data fields form one JSON document.
async function* events(response, stop) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let line = '',
    data = [],
    size = 0,
    afterCR = false;
  for await (const bytes of chunks(response, stop, 4 * 1024 * 1024)) {
    let text = decoder.decode(bytes, { stream: true });
    if (!text) continue;
    if (afterCR && text.startsWith('\n')) text = text.slice(1);
    afterCR = text.endsWith('\r');
    const lines = text.split(/\r\n|\r|\n/);
    lines[0] = line + lines[0];
    line = lines.pop();
    for (const field of lines) {
      if ((size += field.length + 1) > 65536) throw invalid();
      if (!field) {
        if (data.length) yield JSON.parse(data.join('\n'));
        data = [];
        size = 0;
      } else if (field.startsWith('data:'))
        data.push(field.slice(5).replace(/^ /, ''));
      else if (field === 'data') data.push('');
    }
    if (line.length + size > 65536) throw invalid();
  }
}

function requireFileAccess(credential) {
  if (credential?.provider !== 'openai')
    throw new CloudError(
      'Creating files requires an OpenAI API key.',
      'denied',
    );
}

function checkFileIds(containerId, fileId) {
  if (
    typeof containerId !== 'string' ||
    !/^(?:cntr|container)_[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(containerId) ||
    typeof fileId !== 'string' ||
    !/^cfile_[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(fileId)
  )
    throw invalid();
}

function checkFilename(name) {
  if (typeof name !== 'string' || !name || Buffer.byteLength(name) > 240)
    throw invalid();
  const normalized = name.normalize('NFKC');
  if (
    !/^[\p{L}\p{N}][\p{L}\p{N}\p{M} _()-]*\.[A-Za-z0-9]+$/u.test(normalized) ||
    normalized.includes(' .') ||
    /^(?:con|prn|aux|nul|com\d|lpt\d) *(?:\.|$)/i.test(normalized)
  )
    throw invalid();
}

// Only an assistant annotation referring to this response's own successful
// Code Interpreter call can offer a file. Never parse links from model text.
// https://developers.openai.com/api/docs/guides/tools-code-interpreter
function citedFiles(response) {
  if (response?.status !== 'completed' || !Array.isArray(response.output))
    throw invalid();
  const containers = new Set();
  for (const item of response.output) {
    if (item?.type === 'code_interpreter_call' && item.status === 'completed')
      containers.add(item.container_id);
  }
  const files = new Map();
  for (const item of response.output) {
    if (
      item?.type !== 'message' ||
      item.role !== 'assistant' ||
      (item.status !== undefined && item.status !== 'completed')
    )
      continue;
    for (const part of item.content) {
      if (part.type !== 'output_text') continue;
      if (!Array.isArray(part.annotations ?? [])) throw invalid();
      for (const annotation of part.annotations ?? []) {
        if (annotation.type !== 'container_file_citation') continue;
        const {
          container_id: containerId,
          file_id: fileId,
          filename,
        } = annotation;
        checkFileIds(containerId, fileId);
        checkFilename(filename);
        if (!containers.has(containerId)) throw invalid();
        const previous = files.get(fileId);
        if (
          previous &&
          (previous.filename !== filename ||
            previous.containerId !== containerId)
        )
          throw invalid();
        files.set(fileId, { containerId, fileId, filename });
        if (files.size > 8)
          throw new CloudError('Ask for up to eight files at a time.', 'limit');
      }
    }
  }
  return [...files.values()];
}

async function streamChat({
  credential,
  model,
  messages,
  signal,
  onText,
  onFiles,
}) {
  const badInput = () =>
    new CloudError('Choose a model and enter a message.', 'input');
  if (onFiles !== undefined) {
    requireFileAccess(credential);
    if (typeof onFiles !== 'function') throw badInput();
  }
  if (!modelId(model) || !Array.isArray(messages) || messages.length > 256)
    throw badInput();

  // Bound memory before creating the JSON string, then count its escapes
  // and envelope against the same wire budget.
  const maxBytes = 256 * 1024;
  const tooLong = () =>
    new CloudError('This conversation is too long. Start a new one.', 'input');
  let remainingInput = maxBytes;
  let instructions;
  const input = [];
  for (const [index, message] of messages.entries()) {
    const { role, content } = message ?? {};
    if (typeof content !== 'string') throw badInput();
    if (
      content.length > remainingInput ||
      (remainingInput -= Buffer.byteLength(content)) < 0
    )
      throw tooLong();
    if (index === 0 && role === 'system') instructions = content;
    else if (role === 'user' || role === 'assistant')
      input.push({ role, content });
    else throw badInput();
  }
  if (input.at(-1)?.role !== 'user') throw badInput();
  const body = JSON.stringify({
    model,
    instructions,
    input,
    tools: onFiles
      ? [{ type: 'code_interpreter', container: { type: 'auto' } }]
      : undefined,
    store: false,
    stream: true,
  });
  if (Buffer.byteLength(body) > maxBytes) throw tooLong();
  return request(
    credential,
    signal,
    { body },
    async (response, stop, provider) => {
      let answer = '',
        remaining = 32768;
      for await (const event of events(response, stop)) {
        stop.throwIfAborted();
        if (typeof event?.type !== 'string') throw invalid();
        if (
          event.type === 'response.failed' ||
          event.type === 'error' ||
          event.error ||
          event.response?.error
        )
          throw failure(
            provider,
            undefined,
            event.response?.error?.code ?? event.error?.code ?? event.code,
          );
        if (event.type === 'response.incomplete')
          throw new CloudError(
            'OpenAI could not complete the reply.',
            'incomplete',
          );
        if (event.type === 'response.completed') {
          if (
            !answer.trim() ||
            (event.response?.status && event.response.status !== 'completed')
          )
            throw invalid();
          if (onFiles) await onFiles(citedFiles(event.response));
          return answer;
        }
        if (
          event.type !== 'response.output_text.delta' &&
          event.type !== 'response.refusal.delta'
        )
          continue;
        const text = event.delta;
        if (typeof text !== 'string') throw invalid();
        if ((remaining -= Buffer.byteLength(text)) < 0)
          throw new CloudError(
            'The reply was too long. Ask for a shorter answer.',
            'limit',
          );
        answer += text;
        if (text) onText?.(text);
      }
      throw invalid();
    },
  );
}

// The caller stages bytes privately until the entire download succeeds.
// A close-delimited response cannot distinguish EOF from a broken connection.
const maxFileBytes = 128 * 1024 * 1024;
const fileTooLarge = () =>
  new CloudError('The generated file exceeds 128 MiB.', 'limit');
async function downloadFile({
  credential,
  signal,
  containerId,
  fileId,
  write,
}) {
  requireFileAccess(credential);
  checkFileIds(containerId, fileId);
  if (typeof write !== 'function') throw invalid();
  return request(
    credential,
    signal,
    { file: { containerId, fileId } },
    async (response, stop) => {
      const headers = response.headers;
      const length = headers['content-length'];
      const transfer = headers['transfer-encoding'];
      if (headers['content-range'] !== undefined) throw invalid();
      if (length === undefined) {
        if (transfer?.toLowerCase() !== 'chunked') throw invalid();
      } else {
        if (transfer !== undefined || !/^(0|[1-9]\d{0,15})$/.test(length))
          throw invalid();
        if (Number(length) > maxFileBytes) throw fileTooLarge();
      }
      let size = 0;
      for await (const bytes of chunks(
        response,
        stop,
        maxFileBytes,
        fileTooLarge,
      )) {
        size += bytes.length;
        if (length !== undefined && size > Number(length)) throw invalid();
        try {
          await write(bytes);
        } catch {
          throw new CloudError('Could not save the generated file.', 'write');
        }
      }
      if (
        !size ||
        response.complete === false ||
        (length === undefined ? !response.complete : size !== Number(length))
      )
        throw invalid();
      return size;
    },
  );
}

module.exports = { CloudError, discoverModels, streamChat, downloadFile };
