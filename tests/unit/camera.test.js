// Cameras in the interface (owner, 2026-12-20): a snapshot from the backend in
// the room, "camera off" without one, and "visible to guests" in room settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { appView } from '../../app/frontend/js/views/app.js';
import { kindOf as liveKind } from '../../app/frontend/js/live.js';
import { kindOf } from '../../app/frontend/js/lock.js';
import { ENTITY_OPTIONS } from '../../app/frontend/js/config.js';

/** The first room with a camera in it, as a live house would have it. */
function withCamera(state, camState = 'idle', extra = {}) {
  let room;
  const ctx = setup({
    state,
    tweak: (cfg, d) => {
      room = Object.keys(cfg.rooms)[0];
      d.ha.entities['camera.baby'] = { kind: 'camera', name: 'Baby <cam>', area: null };
      cfg.rooms[room].include.push('camera.baby');
      d.cameras = { 'camera.baby': { nameKey: { text: 'Baby <cam>' }, state: camState } };
      Object.assign(cfg.entities || (cfg.entities = {}), extra);
    },
  });
  ctx.c.s.room = room;
  return { ...ctx, room };
}

test('a camera is its own kind; showing it to guests is a setting, never available on a locked device', () => {
  assert.equal(liveKind('camera.baby', {}), 'camera');
  assert.equal(kindOf('entity-guest'), 'settings');
  assert.ok(ENTITY_OPTIONS.includes('guest'));
});

test('a room shows a snapshot from the backend, refreshed by its tick, with an escaped name', () => {
  const { c } = withCamera({ camTick: 7 });
  const html = appView(c);
  assert.match(html, /<img data-cam="camera\.baby" src="\/api\/ha\/camera\/camera\.baby\?w=640&amp;t=7"/);
  assert.ok(!html.includes('Baby <cam>') && html.includes('Baby &lt;cam&gt;'), 'the name is escaped');
  assert.ok(!/camera_proxy|token=/.test(html), 'never Home Assistant\'s own camera URL');
});

test('a camera that is unavailable or off shows "camera off" and asks for no image', () => {
  for (const state of ['unavailable', 'off', 'unknown']) {
    const html = appView(withCamera({}, state).c);
    assert.ok(!html.includes('data-cam='), state);
    assert.ok(html.includes('cam-frame is-off'), state);
  }
});

test('room settings: "visible to guests" for cameras only, and showing one asks a second tap', () => {
  const { c, room } = withCamera({ roomCfg: true });
  const html = appView(c);
  assert.ok(html.includes('data-action="entity-guest" data-arg="camera.baby"'));
  assert.equal((html.match(/data-action="entity-guest"/g) || []).length, 1, 'no other entity offers it');
  const asking = appView(withCamera({ roomCfg: true, confirm: 'guest:camera.baby' }).c);
  assert.ok(asking.includes(c.t('roomcfg.guestConfirm')));
  const on = appView(withCamera({ roomCfg: true }, 'idle', { 'camera.baby': { guest: true } }).c);
  assert.match(on, /role="switch" aria-checked="true"[^>]*data-action="entity-guest"/);
  assert.ok(room);
});
