// Step 10 (B5): a tap on a live control becomes one command for the backend
// (POST /api/command), and the backend's answer becomes what the screen says.
// The browser changes nothing itself: the new state comes back from Home
// Assistant through the stream, so the screen never shows a switch that did not
// happen. The backend checks everything again; this only picks the command.

import { isScript, outsideLights, readOnlyEntity } from './model.js';

const CLIMATE_MODES = { fan: 'fan_only' }; // the screen's name, Home Assistant's name
const hvac = (mode) => CLIMATE_MODES[mode] || mode;

const one = (command, entity, params) => (params ? { command, entity, params } : { command, entity });

function climateTarget(c, raw) {
  const v = Number(raw);
  if (!c.settable || !Number.isFinite(v) || !(c.step > 0)) return null;
  const stepped = Math.round(v / c.step) * c.step;
  return Math.min(c.max, Math.max(c.min, Math.round(stepped * 100) / 100));
}

/**
 * The command for a tap (action name, its data-arg and data-val) on the live
 * house `d`, or null when step 10 has none for it (watering, speaker groups):
 * those are not sent. A tap that switches several devices is in tapCommand.
 */
export function toCommand(name, arg, val, d) {
  const light = d.lights && d.lights[arg];
  const sw = d.switches && d.switches[arg];
  const climate = d.climate && d.climate[arg];
  switch (name) {
    case 'light':
      return light && light.reachable !== false ? one(light.on ? 'light.turn_off' : 'light.turn_on', arg) : null;
    case 'dim': {
      const v = Math.round(Number(val));
      if (!light || !light.dims || light.reachable === false || val === '' || !Number.isFinite(v)) return null;
      return one('light.turn_on', arg, { brightness_pct: Math.min(100, Math.max(1, v)) });
    }
    case 'helper': {
      const helper = (d.helpers || []).find((x) => x.id === arg);
      return helper && helper.reachable ? one(helper.on ? 'input_boolean.turn_off' : 'input_boolean.turn_on', arg) : null;
    }
    case 'fav':
      return d.speakers && d.speakers[val] && arg ? one('media_player.play_favourite', val, { favourite: arg }) : null;
    case 'switch':
      return sw ? one(sw.on ? 'switch.turn_off' : 'switch.turn_on', arg) : null;
    case 'power-on':
      return sw ? one('switch.turn_on', arg) : null;
    case 'scene':
      return arg === 'all-off' ? { command: 'light.all_off' } : null;
    case 'ha-scene':
      return d.scenes && d.scenes[arg] && d.scenes[arg].reachable && !d.scenes[arg].running ? one(isScript(arg) ? 'script.turn_on' : 'scene.turn_on', arg) : null;
    case 'climate':
      return climate ? one('climate.set_hvac_mode', arg, { hvac_mode: climate.on ? 'off' : hvac(climate.mode) }) : null;
    case 'ac-mode':
      return climate && val ? one('climate.set_hvac_mode', arg, { hvac_mode: hvac(val) }) : null;
    case 'ac-fan':
      return climate && val ? one('climate.set_fan_mode', arg, { fan_mode: val }) : null;
    case 'climate-target': {
      const temperature = climate ? climateTarget(climate, val) : null;
      return temperature === null ? null : one('climate.set_temperature', arg, { temperature });
    }
    case 'music': {
      const p = d.speakers && d.speakers[val];
      if (!p) return null;
      if (arg === 'toggle') return one(p.state === 'playing' ? 'media_player.media_pause' : 'media_player.media_play', val);
      if (arg === 'stop') return one('media_player.media_stop', val);
      if (arg === 'next') return one('media_player.media_next_track', val);
      if (arg === 'prev') return one('media_player.media_previous_track', val);
      return null;
    }
    case 'volume': {
      const v = Number(val);
      if (!(d.speakers && d.speakers[arg]) || val === '' || !Number.isFinite(v)) return null;
      return one('media_player.volume_set', arg, { volume_level: Math.min(1, Math.max(0, Math.round(v) / 100)) });
    }
    default:
      return null;
  }
}

/** What tapCommand says when everything is as asked already. */
export const NOTHING = Object.freeze({});
export const MANY_MAX = 30; // the backend takes no more devices in one command

/**
 * The command a tap asks for, also when it is for several devices: a room's
 * lights, the lights outside, all air conditioning or heating off. Only devices
 * that would change and may be switched are in it (NOTHING when there are none);
 * null when there is no command for this tap at all. The backend checks each
 * device like a single tap.
 */
export function tapCommand(name, arg, val, d) {
  const several = (command, ids, params) => {
    if (!ids.length) return NOTHING;
    return ids.length === 1 ? one(command, ids[0], params) : { command, entities: ids.slice(0, MANY_MAX), ...(params ? { params } : {}) };
  };
  const lights = (ids, on) => several(on ? 'light.turn_on' : 'light.turn_off', [...new Set(ids)]
    .filter((id) => d.lights[id] && d.lights[id].reachable !== false && d.lights[id].on !== on && !readOnlyEntity(d, id)));
  if (name === 'lights-all') {
    const room = d.rooms && d.rooms[arg];
    return room ? lights(room.lights, !room.lights.some((id) => d.lights[id] && d.lights[id].on)) : null;
  }
  if (name === 'scene' && ['outside-on', 'outside-off', 'evening'].includes(arg)) return lights(outsideLights(d), arg !== 'outside-off');
  if (name === 'scene' && (arg === 'ac-off' || arg === 'heating-off')) {
    const kind = arg === 'ac-off' ? 'ac' : 'heating';
    return several('climate.set_hvac_mode', Object.keys(d.climate)
      .filter((id) => d.climate[id].kind === kind && d.climate[id].on && !readOnlyEntity(d, id)), { hvac_mode: 'off' });
  }
  return toCommand(name, arg, val, d);
}

/**
 * What puts the devices of a command back as they are now, before it is sent: a list of commands. Empty for one
 * device (its own control is right there; `least` 1 for a sheet that names several things), and for a scene or a
 * script, which can do anything.
 */
export function undoOf(cmd, d, least = 2) {
  const name = cmd && cmd.command;
  const all = name === 'light.all_off';
  const ids = (all ? Object.keys(d.lights) : (cmd && cmd.entities) || []).filter((id) => !readOnlyEntity(d, id));
  if (name === 'media_player.media_pause') return least > 1 ? [] : [{ command: 'media_player.media_play', entity: cmd.entity }];
  if (!all && ids.length < least) return [];
  const groups = new Map();
  const add = (command, id, params) => {
    const key = `${command} ${JSON.stringify(params || {})}`;
    if (!groups.has(key)) groups.set(key, { command, entities: [], ...(params ? { params } : {}) });
    groups.get(key).entities.push(id);
  };
  if (all || name === 'light.turn_off' || name === 'light.turn_on') {
    ids.map((id) => [id, d.lights[id]]).filter(([, lamp]) => lamp && lamp.reachable !== false).forEach(([id, lamp]) => {
      if (!lamp.on) { if (name === 'light.turn_on') add('light.turn_off', id); } // it was off and goes on
      else if (name !== 'light.turn_on') add('light.turn_on', id, lamp.dims && lamp.brightness ? { brightness_pct: lamp.brightness } : null);
    });
  } else if (name === 'climate.set_hvac_mode') {
    ids.forEach((id) => { const c = d.climate[id]; if (c && c.mode) add('climate.set_hvac_mode', id, { hvac_mode: c.on ? hvac(c.mode) : 'off' }); });
  }
  return [...groups.values()].flatMap((group) => Array.from({ length: Math.ceil(group.entities.length / MANY_MAX) }, (_, i) => ({
    ...group, entities: group.entities.slice(i * MANY_MAX, (i + 1) * MANY_MAX),
  })));
}

/** The demo does what a command says, in its own made-up house. */
export function pretend(d, cmd) {
  const { brightness_pct: level, hvac_mode: mode } = cmd.params || {};
  const ids = cmd.entities || [cmd.entity];
  if (cmd.command.startsWith('light.')) ids.forEach((id) => Object.assign(d.lights[id], { on: cmd.command === 'light.turn_on' }, level ? { brightness: level } : {}));
  if (cmd.command === 'climate.set_hvac_mode') ids.forEach((id) => Object.assign(d.climate[id], mode === 'off' ? { on: false } : { on: true, mode: mode === 'fan_only' ? 'fan' : mode }));
  if (cmd.command.startsWith('media_player.')) {
    const temp = (d.tempGroups || []).find((g) => g.id === cmd.entity);
    const group = d.speakers[cmd.entity];
    const members = temp ? temp.members : [cmd.entity, ...((group && group.members) || [])];
    const state = { 'media_player.media_pause': 'paused', 'media_player.media_play': 'playing', 'media_player.media_stop': 'idle' }[cmd.command];
    if (state) members.filter((id) => d.speakers[id]).forEach((id) => { d.speakers[id].state = state; });
  }
}

const REFUSALS = {
  'commands are off': 'toast.readOnly',
  'commands are stopped': 'toast.cmdStopped',
  'Home Assistant not connected': 'toast.cmdNoHa',
  'household PIN needed': 'toast.cmdHousehold',
  'not allowed on this tablet': 'toast.cmdNotAllowed',
  'entity is read-only': 'toast.readOnlyEntity',
  'entity not enabled for commands': 'toast.cmdNotEnabled',
  'entity not opened for commands yet': 'toast.cmdNotOpened',
  'confirmation not valid': 'toast.cmdConfirmAgain',
  'entity unavailable': 'toast.cmdUnavailable',
  'unknown entity': 'toast.cmdUnavailable',
  'entity is hidden': 'toast.cmdUnavailable',
};

/**
 * What the screen does with the backend's answer: nothing ({}), a toast, the
 * locked hint ({ locked: true }) or a confirmation to ask for ({ confirm, expires }).
 * Accepted or done says nothing: the state change shows it.
 */
export function answerOf(status, body) {
  const error = body && typeof body.error === 'string' ? body.error : '';
  if (status === 200) {
    const outcome = body && body.outcome;
    if (outcome === 'done' || outcome === 'accepted') return {};
    return { toast: outcome === 'unknown' ? 'toast.cmdUnknown' : 'toast.cmdFailed' };
  }
  if (status === 428) {
    const ok = body && typeof body.confirm === 'string' && body.confirm && Number.isFinite(body.expires);
    return ok ? { toast: 'toast.cmdConfirm', confirm: body.confirm, expires: body.expires } : { toast: 'toast.cmdFailed' };
  }
  if (status === 403 && error === 'locked') return { locked: true };
  if (status === 401) return { toast: 'toast.cmdSignIn' };
  if (status === 404 || status === 405) return { toast: 'toast.readOnly' }; // a backend without commands (no sign-in)
  if (status === 429) return { toast: 'toast.cmdWait' };
  if (Object.hasOwn(REFUSALS, error)) return { toast: REFUSALS[error] };
  return { toast: 'toast.cmdFailed' };
}

/** The controls that are let go several times in a row, each time with another value. */
export const SLIDERS = ['dim', 'volume', 'climate-target'];

/**
 * The backend takes one command per second for a device, and none while the last one is unanswered. A slider's
 * newer value waits for that here instead of being refused; of several waiting ones only the last is sent.
 * pace(id, send) sends when it may (send returns a promise); pace.sent(id) says that something else was sent to it.
 */
export function createPacer({ gapMs = 1100, now = Date.now, later = (fn, ms) => setTimeout(fn, ms) } = {}) {
  const devices = new Map();
  const of = (id) => {
    if (!devices.has(id)) devices.set(id, { at: -Infinity, busy: false, next: null, timer: false });
    return devices.get(id);
  };
  function run(id) {
    const dev = of(id);
    if (!dev.next || dev.busy || dev.timer) return;
    const wait = dev.at + gapMs - now();
    if (wait > 0) {
      dev.timer = true;
      later(() => { dev.timer = false; run(id); }, wait);
      return;
    }
    const send = dev.next;
    Object.assign(dev, { next: null, busy: true, at: now() });
    const done = () => { dev.busy = false; run(id); };
    send().then(done, done);
  }
  const pace = (id, send) => { of(id).next = send; run(id); };
  pace.sent = (id) => { of(id).at = now(); };
  return pace;
}
