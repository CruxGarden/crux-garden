const assert = require('node:assert/strict');
const test = require('node:test');
const { lightRequest, resolveLight } = require('./GyroRequests.js');

test('Gyro recognizes a single named lamp and an explicit on or off', () => {
  for (const [text, name, on] of [
    ['Gyro, turn on the Study light', 'Study', true],
    ['Turn the Study light off.', 'Study', false],
    ['Could you switch off the light in the East hall?', 'East hall', false],
    ['Please switch the Desk lamp on', 'Desk', true],
  ])
    assert.deepEqual(lightRequest(text), { name, on });
  for (const text of [
    'turn on all the lights',
    'turn the lamp on',
    'turn on the bedroom and hall light',
    'turn on the Desk lamp then turn it off',
    'turn off the lights tomorrow',
    'turn on the Study light or turn on the lamp',
    'turn on the Study light\nturn it off',
    'turn on the Study light if it is dark',
    'turn on the light in every room',
    'turn on the light in the Study at 7',
    'turn off the Study light at midnight',
    'turn on the lamp in the kitchen; open Files',
    'switch the study light on and off',
    'turn on the ' + 'B'.repeat(100) + ' light',
  ])
    assert.deepEqual(lightRequest(text), { invalid: true }, text);
  for (const text of [
    'Set a one-hour timer',
    'open my note light',
    'turn off the fan',
    'switch to Files',
    'Set the temperature to 70 degrees',
  ])
    assert.equal(lightRequest(text), null);
});

test('match whole lamp names without guessing between rooms, aliases or unavailable devices', () => {
  const ask = lightRequest('turn on study light');
  const study = { name: 'Study', id: 'light.study', state: 'off' };
  const desk = { name: 'STUDY light', id: 'light.desk', state: 'on' };
  assert.equal(resolveLight(ask, [study]), study);
  assert.equal(resolveLight(ask, [desk]), desk);
  assert.equal(resolveLight(ask, [study, desk]), null);
  assert.equal(
    resolveLight(ask, [{ ...study, state: 'unavailable' }, desk]),
    null,
  );
  assert.equal(resolveLight(ask, [{ ...study, state: 'unknown' }]), null);
  assert.equal(resolveLight(ask, [{ ...study, name: 'Study East' }]), null);
  assert.equal(resolveLight({ invalid: true }, [study]), null);
});
