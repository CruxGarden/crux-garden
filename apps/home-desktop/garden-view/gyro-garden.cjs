// Subscription chat on a private desktop. Home owns the credential, origin
// and sign-out. Gyro gets only a session reference and one text stream.
const { randomUUID } = require('node:crypto');
const { events } = require('./gyro-inference.cjs');

class GardenError extends Error {}
class SessionEnded extends GardenError {
  constructor() {
    super('The Crux Garden account changed. Reconnect Crux Garden AI.');
  }
}
const model = 'garden-included';
const signIn =
  'In Home, choose Open in browser → Account → Sign in. Then reconnect Crux Garden AI.';
const interrupted =
  'Crux Garden AI was interrupted. Check Account → Usage before trying again.';
const tooLong =
  'The reply reached its limit. Check Account → Usage or ask for a shorter answer.';
const declined = {
  400: 'Try a shorter message or start a new conversation.',
  401: signIn,
  402: 'Crux Garden AI requires Gardener or Gardener Plus. Check Account → Usage.',
  403: 'This account cannot use Crux Garden AI. Check Account → Usage.',
  409: 'This request was already submitted. Check Account → Usage before trying again.',
  429: 'Wait for other requests to finish or check your allowance in Account → Usage.',
};

// The API forwards Anthropic Messages events. Accept only complete text
// answers. Tool calls, errors and cut-off responses never enter history.
async function answer(response, check, onText) {
  let state = 'start';
  let index = 0;
  let text = '';
  let remaining = 32768;
  const requireEvent = (valid) => {
    if (!valid) throw new GardenError(interrupted);
  };
  for await (const data of events(response)) {
    check();
    const event = JSON.parse(data);
    if (event.type === 'ping') continue;
    if (event.type === 'message_start') {
      requireEvent(state === 'start' && event.message?.role === 'assistant');
      state = 'between';
    } else if (event.type === 'content_block_start') {
      requireEvent(
        state === 'between' &&
          event.index === index &&
          event.content_block?.type === 'text' &&
          event.content_block.text === '',
      );
      state = 'text';
    } else if (event.type === 'content_block_delta') {
      const delta = event.delta;
      requireEvent(
        state === 'text' &&
          event.index === index &&
          delta?.type === 'text_delta' &&
          typeof delta.text === 'string',
      );
      remaining -= Buffer.byteLength(delta.text);
      if (remaining < 0) throw new GardenError(tooLong);
      text += delta.text;
      if (delta.text) onText(delta.text);
    } else if (event.type === 'content_block_stop') {
      requireEvent(state === 'text' && event.index === index);
      ++index;
      state = 'between';
    } else if (event.type === 'message_delta') {
      requireEvent(state === 'between');
      if (event.delta?.stop_reason === 'max_tokens')
        throw new GardenError(tooLong);
      requireEvent(event.delta?.stop_reason === 'end_turn' && text.trim());
      state = 'ending';
    } else if (event.type === 'message_stop') {
      requireEvent(state === 'ending');
      state = 'complete';
    } else throw new GardenError(interrupted);
  }
  requireEvent(state === 'complete');
  return text;
}

function connect(account) {
  const identity = account.identity();
  if (!identity) throw new GardenError(signIn);
  let connected = true;
  function checkSession() {
    if (!connected || identity !== account.identity()) throw new SessionEnded();
  }
  return {
    display: {
      models: [model],
      names: ['Claude by Anthropic'],
      account: 'Included chat',
    },
    checkSession,
    async disconnect() {
      // Disconnecting Gyro does not sign the owner out of Home.
      connected = false;
    },
    async stream({ messages, signal, checkTurn, onText }) {
      const stop = AbortSignal.any([signal, AbortSignal.timeout(300_000)]);
      const check = () => {
        stop.throwIfAborted();
        checkTurn();
        checkSession();
      };
      let response;
      try {
        check();
        // chatSession constructs a fixed system instruction and bounds
        // the recent exchanges. Never forward packet fields or local IDs.
        const [system, ...turns] = messages;
        response = await account.inference({
          identity,
          requestId: randomUUID(),
          signal: stop,
          body: {
            model,
            system: system.content,
            stream: true,
            max_tokens: 4096,
            messages: turns.map(({ role, content }) => ({ role, content })),
          },
        });
        check();
        if (response.statusCode !== 200)
          throw new GardenError(declined[response.statusCode] || interrupted);
        if (
          response.headers['content-type']
            ?.split(';')[0]
            .trim()
            .toLowerCase() !== 'text/event-stream'
        )
          throw new GardenError(interrupted);
        const result = await answer(response, check, onText);
        check();
        return result;
      } catch (error) {
        // Never expose a response body, JSON parsing context, or request
        // details. A dropped connection may still have spent allowance.
        if (error instanceof GardenError) throw error;
        throw new GardenError(interrupted);
      } finally {
        response?.destroy();
      }
    },
  };
}

module.exports = { connect, GardenError, SessionEnded };
