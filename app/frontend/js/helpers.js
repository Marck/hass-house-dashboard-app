// Home Assistant's on/off helpers (input_boolean) that a person wants to switch here, such as "guests are staying".
// Choosing one in the settings is also what allows it: the backend refuses any other. Pure.
import { nameText } from './util.js';

const isHelper = (id) => id.startsWith('input_boolean.');

/** The chosen helpers now: [{ id, name, on, reachable }], by name. */
export function helpersNow(states, options) {
  return Object.keys(options || {}).filter((id) => isHelper(id) && options[id].commands).map((id) => {
    const st = states[id];
    const a = (st && st.a) || {};
    return { id, name: nameText(a.friendly_name) || id, ...(a.nameKey ? { nameKey: a.nameKey } : {}), on: Boolean(st) && st.s === 'on', reachable: Boolean(st) && ['on', 'off'].includes(st.s) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** What a person can choose from: the backend names them (GET /api/ha/helpers). */
export const helperChoices = (list) => (Array.isArray(list) ? list : []).filter((x) => x && typeof x.id === 'string' && isHelper(x.id))
  .map((x) => ({ id: x.id, name: nameText(x.name) || x.id, ...(x.nameKey ? { nameKey: x.nameKey } : {}) })).sort((a, b) => a.name.localeCompare(b.name));
