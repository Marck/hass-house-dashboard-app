// The washing machine, the dryer and the dishwasher: what each does, from a helper or a sensor that says so or from
// what its plug uses. No DOM, so the words and the choices are tested in Node.
import { nameText } from './util.js';
import { numeric } from './live.js';

/** Which entities can say what a machine does. */
export const MACHINE_DOMAINS = ['input_select', 'sensor', 'binary_sensor'];
export const MACHINES_MAX = 8;
export const RUNNING_W = 10; // a plug that uses more is a machine that runs
export const DONE_S = 12 * 3600; // "done" is news for this long; after that the machine is only off

const KINDS = [['dishwasher', /dishwash|vaatwas/], ['dryer', /dryer|droger/], ['washer', /wash|wasmachine/]];
const MACHINE = /^(input_select|sensor|binary_sensor)\.(?=.*(wash|dryer|wasmachine|droger|vaatwas)).*(status|state|toestand|cyclus|cycle)/;

// The words of Home Assistant's integrations and of a household's own helper, English and Dutch.
const RUNNING = /^(on|run|running|in_use|in_progress|busy|active|started|(pre_?|main_?)?wash(ing)?|dry(ing)?|rins(e|ing)|spin(ning)?|heating|cleaning|draait|bezig|aan|actief|wassen|drogen|spoelen|centrifugeren)$/;
const DONE = /^(finish(ed)?|done|end|ended|completed?|program_ended|klaar|gereed|leeghalen|leeg_te_halen)$/;
const IDLE = /^(off|idle|standby|stand_by|ready|inactive|not_running|none|stopped|stop|power_off|sleep|uit|vrij|leeg|niet_actief)$/;

/** The machines found without a choice, by their id. The server finds the same helpers (machineIds in config-store.js). */
export const foundMachines = (ids) => ids.filter((id) => MACHINE.test(id));

export const machineKind = (text) => (KINDS.find(([, rule]) => rule.test(String(text).toLowerCase())) || [null])[0];

/** What the entity says: { state, watts, text }; state is running, done, idle, unknown (no answer) or other (its own word). */
export function machineState(id, st) {
  const text = st && typeof st.s === 'string' ? st.s.trim() : '';
  if (!text || ['unavailable', 'unknown'].includes(text)) return { state: 'unknown' };
  const unit = st.a && st.a.unit_of_measurement;
  if (['W', 'kW'].includes(unit)) {
    const watts = numeric(text) * (unit === 'kW' ? 1000 : 1);
    return Number.isFinite(watts) ? { state: watts > RUNNING_W ? 'running' : 'idle', watts } : { state: 'unknown' };
  }
  const word = text.toLowerCase().replace(/[\s-]+/g, '_');
  if (RUNNING.test(word)) return { state: 'running' };
  if (DONE.test(word)) return { state: 'done' };
  return IDLE.test(word) ? { state: 'idle' } : { state: 'other', text };
}

/** Its name without what the entity is for: "Washing machine status" is the washing machine. */
export const machineName = (name) => String(name).replace(/[\s_-]+(operation |program )?(status|state|toestand|cyclus|cycle|power|vermogen)$/i, '').trim() || String(name);

/** Without a choice: one of each kind, a helper before a sensor, and only one whose word is known: an id can say anything. */
function automatic(states) {
  const order = (id) => MACHINE_DOMAINS.indexOf(id.split('.')[0]);
  const ids = foundMachines(Object.keys(states)).filter((id) => machineState(id, states[id]).state !== 'other').sort((a, b) => order(a) - order(b) || (a < b ? -1 : 1));
  return ids.filter((id, i) => ids.findIndex((other) => machineKind(other) === machineKind(id)) === i);
}

/** What the household can choose from: the helpers the backend names, and each sensor that says a status or what a plug uses. */
export function machineChoices(states, helpers = []) {
  const uses = (id) => ['W', 'kW'].includes(states[id].a && states[id].a.unit_of_measurement);
  const own = Object.keys(states).filter((id) => MACHINE_DOMAINS.includes(id.split('.')[0]) && (MACHINE.test(id) || uses(id)));
  const named = own.map((id) => ({ id, name: nameText(states[id].a && states[id].a.friendly_name) || id }));
  const more = helpers.filter((x) => x && typeof x.id === 'string' && x.id.startsWith('input_select.') && !own.includes(x.id)).map((x) => ({ id: x.id, name: nameText(x.name) || x.id }));
  return [...more, ...named].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
}

/**
 * The household's machines now: [{ id, kind, name, state, since, watts, text }]. `chosen` is its own list, or undefined
 * for the ones found. A kind that is there once goes by its own name in the dashboard's language (`kind`).
 */
export function machinesNow(states, chosen, now = Date.now() / 1000) {
  const ids = Array.isArray(chosen) ? chosen : automatic(states);
  const all = ids.map((id) => {
    const st = states[id];
    const name = machineName(nameText(st && st.a && st.a.friendly_name) || id.split('.')[1].replace(/_/g, ' '));
    const is = machineState(id, st);
    const since = is.watts === undefined && st && Number.isFinite(st.lc) ? st.lc : null; // a power sensor changes all the time
    const old = is.state === 'done' && since !== null && now - since > DONE_S;
    return { id, kind: machineKind(id) || machineKind(name), name, ...is, state: old ? 'idle' : is.state, since };
  });
  return all.map((m) => (all.filter((x) => x.kind === m.kind).length === 1 ? m : { ...m, kind: null, icon: m.kind }));
}
