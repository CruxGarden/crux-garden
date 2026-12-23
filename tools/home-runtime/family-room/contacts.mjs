// Local trial only. Each synthetic Home owns a separate ephemeral signing
// key. The harness provisions public contacts before creating invitations.
// The gateway never learns a private key from a tab or an invitation.
import { generateKeyPairSync, sign, verify } from 'node:crypto';

function message(url, nonce, id, request) {
  if (typeof nonce !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(nonce))
    return null;
  const keys = [
    'invitation',
    'resume',
    'ticket',
    'dismiss',
    'returning',
  ].filter((key) => Object.hasOwn(request, key));
  if (keys.length !== 1) return null;
  const mode = keys[0];
  const token = request[mode];
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token))
    return null;
  if (mode !== 'invitation' && request.id !== id) return null;
  if (
    mode === 'dismiss' &&
    (typeof request.target !== 'string' ||
      !/^[A-Za-z]{1,32}$/.test(request.target) ||
      !Number.isSafeInteger(request.epoch))
  )
    return null;
  return Buffer.from(
    JSON.stringify([
      'Crux Garden family trial v1',
      url,
      nonce,
      id,
      mode,
      token,
      request.epoch ?? null,
      ...(mode === 'dismiss' ? [request.target] : []),
    ]),
  );
}

export function createContact(id) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    pin: publicKey.export({ format: 'pem', type: 'spki' }),
    prove(url, nonce, request) {
      const data = message(url, nonce, id, request);
      return data ? sign(null, data, privateKey).toString('base64url') : null;
    },
  };
}

// Pin and identity come from a local invitation, an admitted seat or the
// previously approved recovery roster. Never use a key in the request.
export function verified(pin, url, nonce, id, request) {
  if (
    !pin ||
    typeof request.proof !== 'string' ||
    !/^[a-zA-Z0-9_-]{86}$/.test(request.proof)
  )
    return false;
  const data = message(url, nonce, id, request);
  return (
    !!data && verify(null, data, pin, Buffer.from(request.proof, 'base64url'))
  );
}
