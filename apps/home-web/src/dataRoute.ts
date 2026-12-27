// Only one data section and candidates for the chosen route. The room does not negotiate
// media or import a relay. Signaling is separate from the selected route.
export function routeSdp(sdp: string, relay: boolean) {
  const candidates = sdp.match(/^a=candidate:.*$/gm);
  if (
    !sdp.startsWith('v=0\r\n') ||
    sdp.match(/^m=\S+/gm)?.join() !== 'm=application' ||
    !candidates?.length ||
    candidates.some((line) => {
      const fields = line.split(/\s+/);
      return fields[6] !== 'typ' || fields[7] !== (relay ? 'relay' : 'host');
    })
  )
    throw Error();
  return sdp;
}
