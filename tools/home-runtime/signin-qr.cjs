// Only the local Qt command pipe receives the matrix. Never send the
// sign-in URL or a completed authorization code to an image service.
const { encode } = require('uqr');
module.exports = (url) =>
  encode(url, { border: 0, ecc: 'M' }).data.map((row) =>
    row.map(Number).join(''),
  );
