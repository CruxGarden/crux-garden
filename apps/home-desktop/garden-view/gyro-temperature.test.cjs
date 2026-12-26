const test = require('node:test');
const assert = require('node:assert/strict');
const { temperature, thermostatTargets } = require('./GyroRequests.js');

test('a direct thermostat request leaves unspecified units and device selection to review', () => {
  for (const line of [
    'Gyro, set the temperature to 70 degrees',
    'set thermostat to 70',
    'Gyro, set the temperature to seventy degrees.',
    'Gyro, could you please adjust my thermostat to 70°?',
    'Please change the temperature to 70 degrees, please.',
  ]) assert.deepEqual(temperature(line), { target: 70, unit: '', name: '' }, line);
});

test('a name and explicit units reach review unchanged without conversion or guessing', () => {
  for (const [line, target, unit, name] of [
    ['Set the Hall thermostat to 70°F', 70, '°F', 'Hall'],
    ['Can you set the temperature in the Main Room to 21.5 °C?', 21.5, '°C', 'Main Room'],
    ['Set the temperature to 68 degrees Fahrenheit in Den', 68, '°F', 'Den'],
    ['Gyro, set the thermostat for “Étage 2” to 20 degrees Celsius.', 20, '°C', 'Étage 2'],
    ['Set the thermostat in Bedroom to 19.5', 19.5, '', 'Bedroom'],
    ['Set temperature on climate.office to 70 f', 70, '°F', 'climate.office'],
    ['Set temperature to sixty-eight degrees Fahrenheit in Room Five', 68, '°F', 'Room Five'],
    ['Set the temperature in Bedroom to twenty one degrees Celsius.', 21, '°C', 'Bedroom'],
    ['Set thermostat to nineteen', 19, '', ''],
    ['Set temperature to 70c', 70, '°C', ''],
  ]) assert.deepEqual(temperature(line), { target, unit, name }, line);
});

test('clear command intent with an ambiguous or malformed target stays local without a proposal', () => {
  for (const line of [
    'Set the temperature', 'Set thermostat to 70 K', 'Set thermostat to 20°F or 25°C',
    'Set temperature to 70 degrees and turn off lights', 'Set temperature to 70 tomorrow',
    'Set the bedroom thermostat to 70 in Den', 'set thermostat to 70\nset thermostat to 60',
    'Set thermostat to 70.5.0', 'set temperature to Infinity', 'set temperature to 7e1',
    'Set thermostat to seventy zero', 'Set temperature to twenty one point five',
    'Set thermostat to seventy or eighty', 'Set thermostat to nineteen-five',
    'Set thermostat to 70 if it gets cold', 'Set thermostat to 20 in Hall and Bath',
  ]) assert.deepEqual(temperature(line), { invalid: true }, line);
});

test('questions, negations, examples and other commands continue through ordinary routing', () => {
  for (const line of [
    'What is the temperature?', 'How do I set the thermostat to 70 degrees?',
    'Do not set temperature to 70.', 'Open my note Set temperature to 70',
    'Create a note called “Set the temperature to 70 degrees”', 'Set volume to 70',
    'Wikipedia: thermostat', 'Gyro, remind me to set the thermostat to 70.',
    'You can say “Gyro, set the temperature to 70 degrees”.',
  ]) assert.equal(temperature(line), null, line);
});

const hall = { state: 'heat', unit: '°C', adjustable: true, target: 20.3, min: 15, max: 28, step: 0.5 };
const blocked = { valid: false, lower: null, higher: null };

test('manual adjustment can leave a reported value between steps without rounding a Gyro request', () => {
  assert.deepEqual(thermostatTargets(hall, hall.target, false),
    { valid: false, lower: 20, higher: 20.5 });
  assert.deepEqual(thermostatTargets(hall, hall.target, true), blocked);
  assert.deepEqual(thermostatTargets(hall, 20.5, true),
    { valid: true, lower: 20, higher: 21 });
  assert.deepEqual(thermostatTargets(hall, 20.50001, true), blocked);
  const offset = { ...hall, unit: '°F', min: 65.25, max: 70, target: 70 };
  assert.deepEqual(thermostatTargets(offset, 70, false),
    { valid: false, lower: 69.75, higher: null });
});

test('manual changes follow the minimum through fine steps and both endpoints', () => {
  const fine = { ...hall, target: 20, min: 20, max: 20.001, step: 0.0005 };
  const start = thermostatTargets(fine, fine.target, false);
  assert.deepEqual(start, { valid: true, lower: null, higher: 20.0005 });
  const middle = thermostatTargets(fine, start.higher, false);
  assert.equal(middle.higher, fine.max);
  assert.deepEqual(thermostatTargets(fine, middle.higher, false),
    { valid: true, lower: start.higher, higher: null });
  const tenths = { ...hall, min: 20, max: 20.3, step: 0.1 };
  let target = 20;
  for (let i = 0; i < 3; i++) target = thermostatTargets(tenths, target, false).higher;
  assert.equal(target, 20.3);
  assert.equal(thermostatTargets(tenths, target, false).higher, null);
});

test('an invalid review or read-only thermostat cannot offer a change', () => {
  for (const invalid of [
    { adjustable: false }, { state: 'off' }, { unit: '' }, { target: null },
    { min: 21 }, { step: 0 }, { step: 1e-20 }, { step: Infinity },
  ]) assert.deepEqual(thermostatTargets({ ...hall, ...invalid }, 21, false), blocked);
  for (const target of [null, NaN, 13, 29])
    assert.deepEqual(thermostatTargets(hall, target, true), blocked);
});
