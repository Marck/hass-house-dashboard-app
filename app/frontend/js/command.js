// Step 10 (B5): a tap on a live control becomes one command for the backend
// (POST /api/command), and the backend's answer becomes what the screen says.
// The browser changes nothing itself: the new state comes back from Home
// Assistant through the stream, so the screen never shows a switch that did not
// happen. The backend checks everything again; this only picks the command.

import { outsideLights, readOnlyEntity } from './model.js';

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
 * those are not sent. A tap that switches several devices is in toCommands.
 */
export function toCommand(name, arg, val, d) {
  const light = d.lights && d.lights[arg];
  const sw = d.switches && d.switches[arg];
  const climate = d.climate && d.climate[arg];
  switch (name) {
    case 'light':
      return light && light.reachable !== false ? one(light.on ? 'light.turn_off' : 'light.turn_on', arg) : null;
    case 'switch':
      return sw ? one(sw.on ? 'switch.turn_off' : 'switch.turn_on', arg) : null;
    case 'power-on':
      return sw ? one('switch.turn_on', arg) : null;
    case 'scene':
      return arg === 'all-off' ? { command: 'light.all_off' } : null;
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

/**
 * Every command a tap asks for, one per device: a room's lights, the lights
 * outside, all air conditioning or heating off. Only devices that would change
 * and may be switched are in it, so it can be empty; null when there is no
 * command for this tap at all. The backend checks each one like a single tap.
 */
export function toCommands(name, arg, val, d) {
  const lights = (ids, on) => ids
    .filter((id) => d.lights[id] && d.lights[id].reachable !== false && d.lights[id].on !== on && !readOnlyEntity(d, id))
    .map((id) => one(on ? 'light.turn_on' : 'light.turn_off', id));
  if (name === 'lights-all') {
    const room = d.rooms && d.rooms[arg];
    return room ? lights(room.lights, !room.lights.some((id) => d.lights[id] && d.lights[id].on)) : null;
  }
  if (name === 'scene' && ['outside-on', 'outside-off', 'evening'].includes(arg)) return lights(outsideLights(d), arg !== 'outside-off');
  if (name === 'scene' && (arg === 'ac-off' || arg === 'heating-off')) {
    const kind = arg === 'ac-off' ? 'ac' : 'heating';
    return Object.keys(d.climate).filter((id) => d.climate[id].kind === kind && d.climate[id].on && !readOnlyEntity(d, id))
      .map((id) => one('climate.set_hvac_mode', id, { hvac_mode: 'off' }));
  }
  const cmd = toCommand(name, arg, val, d);
  return cmd ? [cmd] : null;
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
