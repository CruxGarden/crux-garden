// Appended only to a disposable copy of the TV build by check.
(async () => {
  const capture = (video) => navigator.mediaDevices.getUserMedia({ audio: true, video });
  try {
    const unexpected = await capture(false);
    unexpected.getTracks().forEach(t => t.stop());
    throw new Error('Cancel granted access');
  } catch (e) {
    // A device failure does not prove that Cancel denied permission.
    if (!(e instanceof DOMException) || e.name !== 'NotAllowedError') throw e;
  }
  for (const video of [false, false, true]) {
    const stream = await capture(video);
    const tracks = stream.getTracks();
    try {
      const kinds = tracks.map(t => t.kind).sort().join(',');
      if (kinds !== (video ? 'audio,video' : 'audio') || tracks.some(t => t.readyState !== 'live'))
        throw new Error('Unexpected simulated tracks');
    } finally {
      tracks.forEach(t => t.stop());
    }
    if (tracks.some(t => t.readyState !== 'ended'))
      throw new Error('Simulated capture did not end');
  }
  const pc = new RTCPeerConnection({ iceServers: [] });
  pc.addTransceiver('audio');
  pc.addTransceiver('video');
  pc.createDataChannel('probe');
  const { sdp } = await pc.createOffer();
  pc.close();
  if (!/opus\/48000/i.test(sdp) || !/VP8\/90000/.test(sdp) || !sdp.includes('webrtc-datachannel'))
    throw new Error('Missing codec or data channel');
  const close = document.querySelector('dialog[open] button');
  if (!close || close.innerText !== 'Close') throw new Error('TV panel missing');
  close.click();
})();
