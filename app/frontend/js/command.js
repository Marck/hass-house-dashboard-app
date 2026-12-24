// Step 10 (B5): a tap on a live control becomes one command for the backend
// (POST /api/command), and the backend's answer becomes what the screen says.
// The browser changes nothing itself: the new state comes back from Home
// Assistant through the stream, so the screen never shows a switch that did not
// happen. The backend checks everything again; this only picks the command.

const CLIMATE_MODES = { fan: 'fan_only' }; // the screen's name, Home Assistant's name

const one = (command, entity, params) => (params ? { command, entity, params } : { command, entity });

function climateTarget(c, raw) {
  const v = Number(raw);
  if (!c.settable || !Number.isFinite(v) || !(c.step > 0)) return null;
  const stepped = Math.round(v / c.step) * c.step;
  return Math.min(c.max, Math.max(c.min, Math.round(stepped * 100) / 100));
}

/**
 * The command for a tap (action name, its data-arg and data-val) on the live
 * house `d`, or null when step 10 has none for it (a room's lights at once, the
 * evening scene, watering, speaker groups): those are not sent.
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
      return climate ? one('climate.set_hvac_mode', arg, { hvac_mode: climate.on ? 'off' : climate.mode }) : null;
    case 'ac-mode':
      return climate && val ? one('climate.set_hvac_mode', arg, { hvac_mode: CLIMATE_MODES[val] || val }) : null;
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
