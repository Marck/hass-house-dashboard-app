// The washing machine, dryer and dishwasher: the words of integrations and helpers, and which ones are found.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DONE_S, machineKind, machineName, machinesNow, machineState } from '../../app/frontend/js/machines.js';

const NOW = 1_780_000_000;
const st = (s, more = {}, lc = NOW - 600) => ({ s, a: { friendly_name: 'X', ...more }, lc });

test('what a word means, in English and Dutch and as integrations write it', () => {
  const is = (word) => machineState('sensor.x', st(word)).state;
  ['Running', 'on', 'in_use', 'Main wash', 'drying', 'rinse', 'Bezig', 'draait'].forEach((w) => assert.equal(is(w), 'running', w));
  ['Finished', 'done', 'program_ended', 'End', 'Klaar', 'complete'].forEach((w) => assert.equal(is(w), 'done', w));
  ['Idle', 'off', 'ready', 'Uit', 'standby', 'power_off'].forEach((w) => assert.equal(is(w), 'idle', w));
  ['unavailable', 'unknown', '', ' '].forEach((w) => assert.equal(is(w), 'unknown', w));
  assert.deepEqual(machineState('sensor.x', st('Delayed start')), { state: 'other', text: 'Delayed start' });
  assert.equal(machineState('sensor.x', undefined).state, 'unknown');
});

test('a plug: running above ten watts, in watts or kilowatts', () => {
  const at = (s, unit) => machineState('sensor.plug', st(s, { unit_of_measurement: unit }));
  assert.deepEqual([at('4.2', 'W').state, at('1830', 'W').state, at('1.83', 'kW').state, at('0.002', 'kW').state, at('lots', 'W').state], ['idle', 'running', 'running', 'idle', 'unknown']);
  assert.equal(machinesNow({ 'sensor.plug': st('500', { unit_of_measurement: 'W' }) }, ['sensor.plug'], NOW)[0].since, null, 'its value changes all the time');
});

test('names and kinds', () => {
  assert.deepEqual(['Washing machine status', 'Dishwasher operation state', 'Droger', 'Status'].map(machineName), ['Washing machine', 'Dishwasher', 'Droger', 'Status']);
  assert.deepEqual(['input_select.dishwasher_status', 'sensor.droger', 'sensor.washer_1', 'sensor.oven'].map(machineKind), ['dishwasher', 'dryer', 'washer', null]);
});

test('found without a choice: one of each kind, a helper first, and only one whose word is known', () => {
  const states = {
    'sensor.washing_machine_state': st('run'), 'input_select.washing_machine_status': st('Finished', { friendly_name: 'Washing machine status' }),
    'sensor.dishwasher_update_status': st('2.4.1'), 'binary_sensor.dryer_status': st('off'), 'sensor.washing_machine_power': st('3', { unit_of_measurement: 'W' }), 'light.wash_status': st('on'),
  };
  assert.deepEqual(machinesNow(states, undefined, NOW).map((m) => [m.id, m.kind, m.state]), [['input_select.washing_machine_status', 'washer', 'done'], ['binary_sensor.dryer_status', 'dryer', 'idle']]);
  assert.deepEqual(machinesNow(states, [], NOW), [], 'none, on purpose');
  assert.deepEqual(machinesNow({}, undefined, NOW), []);
});

test('chosen: what the household said, a missing one as not answering, two of a kind by their own name', () => {
  const list = machinesNow({ 'sensor.washer_a': st('run', { friendly_name: 'Washer attic' }), 'sensor.washer_b': st('off', { friendly_name: 'Washer cellar' }) }, ['sensor.washer_a', 'sensor.washer_b', 'sensor.oven_gone'], NOW);
  assert.deepEqual(list.map((m) => [m.name, m.kind, m.state]), [['Washer attic', null, 'running'], ['Washer cellar', null, 'idle'], ['oven gone', null, 'unknown']]);
  assert.equal(list[0].icon, 'washer', 'its picture is still that of its kind');
});

test('"done" is news for twelve hours', () => {
  const at = (ago) => machinesNow({ 'sensor.dryer_status': st('done', {}, NOW - ago) }, undefined, NOW)[0].state;
  assert.deepEqual([at(DONE_S - 60), at(DONE_S + 60)], ['done', 'idle']);
});
