// Parcels on their way, from the sensors parcel integrations make (names as PostNL's and DHL's, July 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { parcelKind, parcelsNow } from '../../app/frontend/js/parcels.js';

const count = (s) => ({ s: String(s), a: { unit_of_measurement: 'parcels' }, lc: 1 });
const moment = (at) => ({ s: new Date(at).toISOString(), a: { device_class: 'timestamp' }, lc: 1 });
const NOW = new Date(2026, 5, 1, 11, 0).getTime();

test('which sensors count: for this house, not what it sends', () => {
  const of = (id) => parcelKind(id, { unit_of_measurement: 'parcels' });
  assert.deepEqual(['sensor.post_incoming_parcels', 'sensor.post_awaiting_pickup', 'sensor.post_en_route_to_pickup_point', 'sensor.post_outgoing_parcels', 'sensor.post_delivered_parcels'].map(of), ['coming', 'collect', null, null, null]);
  assert.equal(parcelKind('sensor.incoming_water', { unit_of_measurement: 'L' }), null);
  assert.equal(parcelKind('sensor.post_next_delivery', { device_class: 'timestamp' }), 'next');
  assert.equal(parcelKind('sensor.x', undefined), null);
});

test('together: what waits at a shop is not also on its way, and the first moment of today or tomorrow', () => {
  const states = {
    'sensor.post_incoming_parcels': count(3), 'sensor.post_awaiting_pickup': count(1), 'sensor.dhl_incoming_parcels': count(1), 'sensor.dhl_awaiting_pickup': count('unavailable'),
    'sensor.post_next_delivery': moment(new Date(2026, 5, 2, 9, 30)), 'sensor.dhl_next_delivery': moment(new Date(2026, 5, 1, 14, 5)),
  };
  assert.deepEqual(parcelsNow(states, NOW), { coming: 3, collect: 1, next: new Date(2026, 5, 1, 14, 5).getTime(), known: true });
  states['sensor.dhl_next_delivery'] = moment(new Date(2026, 5, 9, 14, 5));
  states['sensor.post_next_delivery'] = { s: 'unknown', a: { device_class: 'timestamp' } };
  assert.equal(parcelsNow(states, NOW).next, null, 'next week is no news');
  assert.deepEqual(parcelsNow({ 'sensor.post_incoming_parcels': count(0) }, NOW), { coming: 0, collect: 0, next: null, known: true });
  assert.deepEqual(parcelsNow({}, NOW), { coming: 0, collect: 0, next: null, known: false });
});
