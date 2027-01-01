const test = require('node:test');
const assert = require('node:assert/strict');
const { atlasFields, atlasPath, isAtlasToken, parseAtlasAddress } = require('./atlas-address.cjs');

const id = n => 'abcdefab-1234-4567-8123-abcdef01234' + n;
const [home, gardenId, cruxId, gateId, graftId, growthId] = [0, 1, 2, 3, 4, 5].map(id);
const root = '/garden/' + home;
const branch = '/garden/' + gardenId + '/crux/' + cruxId;

test('Atlas normalizes UUIDs and formats Gate, Graft and Growth in canonical order', () => {
  const fields = { gardenId, cruxId, gateId, graftId, growthId };
  const canonical = branch + '?gate=' + gateId + '&graft=' + graftId + '&growth=' + growthId;
  const text = '/garden/' + gardenId.toUpperCase() + '/crux/' + cruxId +
    '?growth=' + growthId.toUpperCase() + '&gate=' + gateId + '&graft=' + graftId.toUpperCase();
  assert.deepEqual(parseAtlasAddress(text, home), fields);
  assert.equal(atlasPath(parseAtlasAddress(text, home)), canonical);
  assert.equal(atlasPath({ ...fields, cruxId: cruxId.toUpperCase() }), canonical);
  assert.equal(atlasPath(parseAtlasAddress('/garden/' + home.toUpperCase(), home)), root);
  assert.equal(atlasPath(parseAtlasAddress(branch, home)), branch);
});

test('Atlas keeps internal discovery separate from paths and rejects malformed context', () => {
  assert.deepEqual(atlasFields({}), {});
  assert.deepEqual(atlasFields({ cruxId }), { cruxId });
  assert.equal(atlasPath({}), null);
  assert.equal(atlasPath({ cruxId }), null);
  assert.equal(atlasPath({ gardenId, gateId }), null);
  assert.equal(atlasPath({ gardenId, cruxId, role: 'settings' }), null);
  assert.equal(atlasPath({ gardenId, cruxId, gateId: '' }), null);
  const repeated = branch + '?gate=' + gateId + '&gate=' + gateId;
  assert.equal(isAtlasToken(repeated), true);
  for (const input of [
    repeated, root + '?gate=' + gateId, '/garden/' + gardenId, branch.replace(cruxId, home),
    branch + '?Gate=' + gateId, branch + '?gate=', branch + '?growth=' + growthId + '#token',
    branch + '?graft=' + graftId + '&', branch + '?secret=' + cruxId, branch + '/extra',
    'https://example.invalid' + branch, branch + '\n', branch.replace('-', '%2d'), [branch], null,
  ]) assert.equal(parseAtlasAddress(input, home), null);
});
