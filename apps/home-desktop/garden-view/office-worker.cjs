// A one-shot worker keeps archive expansion and XML parsing off the owner.
// Only verified bytes go in. No filename from the archive becomes a path.
const { parentPort, workerData } = require('node:worker_threads');
const { officePreview } = require('./office-preview.cjs');
officePreview(workerData.title, Buffer.from(workerData.bytes)).then(
  (text) => parentPort.postMessage(text),
  () => parentPort.postMessage(null),
);
