// Only the local owner fixture has this IPC channel. Other Homes can ask
// for the public contact and approval over mutual TLS, never a signature.
import { contactLink } from './contact-link.mjs';
let service;
process.once('disconnect', () => process.exit(0));
async function handle(action, data) {
  switch (action) {
    case 'init':
      if (service) return null;
      service = await contactLink(data.id, data.gateways);
      return service.address;
    case 'configure':
      service.configure(data);
      return true;
    case 'review':
      return service.review();
    case 'confirm':
      return service.confirm(data);
    case 'seal':
      return service.seal();
    case 'prove':
      return service.prove(data.url, data.nonce, data.request);
    default:
      return null;
  }
}
process.on('message', async ({ key, action, data }) => {
  const value = await handle(action, data).catch(() => null);
  if (process.connected) process.send({ key, value });
});
