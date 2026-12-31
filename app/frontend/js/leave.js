// Going out or to bed: what is still open, on or running in the house, and the commands that turn it off.
// Pure, so it runs in tests without a browser.
import { MANY_MAX } from './command.js';
import { readOnlyEntity } from './model.js';
import { can, sessions, target } from './music.js';

/**
 * `off`: what can be turned off, [{ key, kind, room, ids }]: the lamps of a room together, and every speaker, air
 * conditioner and heater by itself. `kept`: how many lamps are on that may not be switched here (read-only).
 * `open`: rooms with a door or window open; `unsure`: rooms where that is not known; `running`: busy appliances.
 */
export function leaving(d, cfg) {
  const rooms = Object.keys(d.rooms || {});
  const seen = new Set();
  const first = (id) => !seen.has(id) && Boolean(seen.add(id)); // a device in two rooms counts once
  const lights = [];
  const climate = { ac: [], heating: [] };
  let kept = 0;
  rooms.forEach((room) => {
    const on = d.rooms[room].lights.filter((id) => d.lights[id] && d.lights[id].on && d.lights[id].reachable !== false && first(id));
    const ids = on.filter((id) => !readOnlyEntity(d, id));
    kept += on.length - ids.length;
    if (ids.length) lights.push({ key: `lights:${room}`, kind: 'lights', room, ids });
    d.rooms[room].climate.filter((id) => d.climate[id] && d.climate[id].on && climate[d.climate[id].kind] && !readOnlyEntity(d, id) && first(id))
      .forEach((id) => climate[d.climate[id].kind].push({ key: `climate:${id}`, kind: d.climate[id].kind, room, ids: [id] }));
  });
  const music = sessions(d, cfg).filter((id) => {
    const { player } = target(d, cfg, id);
    return player.state === 'playing' && !readOnlyEntity(d, id) && (can(player, 'play') || can(player, 'stop'));
  }).map((id) => ({ key: `music:${id}`, kind: 'music', room: null, ids: [id] }));
  const doors = (key) => rooms.filter((room) => d.rooms[room].door && d.rooms[room].door[key]);
  return {
    off: [...lights, ...music, ...climate.ac, ...climate.heating],
    kept,
    open: doors('open'),
    unsure: doors('unknown'),
    running: (d.machines || []).filter((m) => m.state === 'running'),
  };
}

/** What is ticked: everything but the heating, until somebody changes it; `picks` holds only what was changed by hand. */
export const leavePicked = (off, picks = {}) => off.filter(({ key, kind }) => (typeof picks[key] === 'boolean' ? picks[key] : kind !== 'heating'));

/** The commands for what is ticked. Music pauses where it can, so undo starts it again. */
export function leaveCommands(d, cfg, picked) {
  const of = (...kinds) => picked.filter(({ kind }) => kinds.includes(kind)).flatMap(({ ids }) => ids);
  const several = (command, ids, params) => Array.from({ length: Math.ceil(ids.length / MANY_MAX) }, (_, i) => ({
    command, entities: ids.slice(i * MANY_MAX, (i + 1) * MANY_MAX), ...(params ? { params } : {}),
  }));
  return [
    ...several('light.turn_off', of('lights')),
    ...of('music').map((entity) => ({ command: can(target(d, cfg, entity).player, 'play') ? 'media_player.media_pause' : 'media_player.media_stop', entity })),
    ...several('climate.set_hvac_mode', of('ac', 'heating'), { hvac_mode: 'off' }),
  ];
}
