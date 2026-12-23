// One isolated test Home per invited household. No TCP listener, persistent
// key or access to the owner's session. IPC simulates a private introduction.
import { createHash } from 'node:crypto';
import { createContact } from './contacts.mjs';
let id,
  home,
  gateways,
  comparison,
  approved = false;
process.once('disconnect', () => process.exit(0));
process.on('message', ({ key, action, data }) => {
  function answer(value) {
    process.send({ key, value });
  }
  if (action === 'init' && !home) {
    id = data.id;
    gateways = data.gateways;
    home = createContact(id);
    return answer(home.pin);
  }
  if (action === 'review' && home && !comparison) {
    // Each Home must find its own original public key in the proposed group.
    const own = data.filter(([name]) => name === id);
    if (own.length !== 1 || own[0][1] !== home.pin) return answer(null);
    const digest = createHash('sha256')
      .update(JSON.stringify(['Visit family', gateways, data]))
      .digest();
    comparison = String(digest.readUInt32BE() % 1_000_000_000)
      .padStart(9, '0')
      .match(/.../g)
      .join(' ');
    return answer(comparison);
  }
  if (action === 'confirm' && comparison && !approved && data === comparison) {
    approved = true;
    return answer(true);
  }
  if (action === 'prove' && approved && gateways.includes(data.url)) {
    return answer(home.prove(data.url, data.nonce, data.request));
  }
  answer(null);
});
