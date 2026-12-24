// Only the local owner fixture has this IPC channel. Other Homes can ask
// for the public contact and approval over mutual TLS, never a signature.
import { contactLink } from './contact-link.mjs';
import { gatewayLink } from './gateway-link.mjs';
let service, link, origin, gateways, closing;
function disconnect() {
  return (closing ??= link?.close());
}
process.once('disconnect', () => process.exit(0));
async function handle(action, data) {
  switch (action) {
    case 'init':
      if (service) return null;
      origin = data.origin;
      gateways = data.gateways;
      service = await contactLink(
        data.id,
        gateways,
        data.directory,
        disconnect,
        data.mode,
      );
      return service.address;
    case 'configure':
      service.configure(data);
      return true;
    case 'review':
      return service.review();
    case 'ring':
      return service.ring();
    case 'receiveRing':
      return service.receiveRing();
    case 'stopRinging':
      return service.stopRinging();
    case 'confirm':
      return service.confirm(data);
    case 'seal':
      await service.seal();
      if (data?.saveOnly) return true;
      link = await gatewayLink(origin, gateways);
      return link.urls;
    case 'withdraw':
      return service.withdraw(data);
    case 'remember':
      return service.remember();
    case 'forget':
      await service.forget();
      return true;
    case 'shutdown':
      await disconnect();
      return true;
    case 'prove':
      return service.prove(
        gateways[link?.urls.indexOf(data.url)]?.url,
        data.nonce,
        data.request,
      );
    default:
      return null;
  }
}
process.on('message', async ({ key, action, data }) => {
  const value = await handle(action, data).catch(() => null);
  if (process.connected) process.send({ key, value });
});
