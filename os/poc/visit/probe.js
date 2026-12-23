// Appended only to a disposable copy of the TV build by check.
(async () => {
  const capture = (video) => navigator.mediaDevices.getUserMedia({ audio: true, video });
  try {
    await capture(false);
    throw new Error('Cancel granted access');
  } catch (e) {
    if (!(e instanceof DOMException)) throw e;
  }
  for (const video of [false, false, true]) {
    const stream = await capture(video);
    const tracks = stream.getTracks();
    if (tracks.length !== (video ? 2 : 1) || tracks.some(t => t.readyState !== 'live'))
      throw new Error('Missing simulated track');
    tracks.forEach(t => t.stop());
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
