// The household's dashboard configuration (rooms, area links, cards, labels),
// kept by the backend so every phone and tablet shows the same dashboard.
// One JSON file, replaced atomically (A10). The backend does not interpret it:
// the frontend normalizes whatever it loads and escapes every label it shows.
// Only a signed-in person may change it; a paired device reads it.
import { readJson } from './auth.js';
import { opaqueSub } from './sessions.js';
import { changedParts } from './config-history.js';

export const CONFIG_MAX_BYTES = 200_000;
// Private parts (people and calendars name people): a tablet gets them only with its household window open.
const PRIVATE_PARTS = ['people', 'calendar'];
const MANY = 3; // parts that change in one save; an edit by hand changes one or two

/** The rooms without the private entities a person added to one, left out of it or placed in it by hand; the same object when there are none. */
function guestRooms(rooms, isPrivate) {
  if (!rooms || typeof rooms !== 'object') return rooms;
  let changed = false;
  const out = Object.fromEntries(Object.entries(rooms).map(([id, room]) => {
    if (!room || typeof room !== 'object') return [id, room];
    const kept = { ...room };
    for (const key of ['include', 'exclude']) {
      if (!Array.isArray(room[key]) || !room[key].some((e) => isPrivate(e))) continue;
      kept[key] = room[key].filter((e) => !isPrivate(e));
      changed = true;
    }
    if (room.lamps && typeof room.lamps === 'object' && Object.keys(room.lamps).some((e) => isPrivate(e))) {
      kept.lamps = Object.fromEntries(Object.entries(room.lamps).filter(([e]) => !isPrivate(e)));
      changed = true;
    }
    return [id, kept];
  }));
  return changed ? out : rooms;
}

/** The favourites as buttons: their name, without the address they play, which can hold somebody's password. The same object when there are none. */
function guestMusic(music) {
  if (!music || typeof music !== 'object' || !Array.isArray(music.favs) || !music.favs.length) return music;
  return { ...music, favs: music.favs.filter((fav) => fav && typeof fav === 'object').map(({ id, name }) => ({ id, name })) };
}

/** The state as a caller may see it: in full, or without the private parts and entities (marked as the guest view). */
function viewOf(state, full, isPrivate) {
  if (full || !state.config) return state;
  const rooms = guestRooms(state.config.rooms, isPrivate);
  const options = state.config.entities && typeof state.config.entities === 'object' ? state.config.entities : {};
  const named = Object.keys(options).filter((id) => isPrivate(id));
  const music = guestMusic(state.config.music);
  if (!named.length && rooms === state.config.rooms && music === state.config.music && !PRIVATE_PARTS.some((k) => Object.hasOwn(state.config, k))) return state;
  const config = Object.fromEntries(Object.entries(state.config).filter(([k]) => !PRIVATE_PARTS.includes(k)));
  if (rooms !== undefined) config.rooms = rooms;
  if (music !== undefined) config.music = music;
  if (named.length) config.entities = Object.fromEntries(Object.entries(options).filter(([id]) => !named.includes(id)));
  return { revision: state.revision, config, view: 'guest' };
}

const json = (res, status, value) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'", 'Cross-Origin-Resource-Policy': 'same-origin',
  });
  res.end(JSON.stringify(value));
};

/** `store` is a jsonFile(). Writes carry the revision they were based on, so a stale device cannot overwrite a newer edit. */
/** `history` is from createConfigHistory(): without it nothing can be put back. */
export function createConfigStore({ store, history = null, onSave = () => {}, isPrivate = () => false, log = console }) {
  const loaded = store.read();
  let state = loaded && Number.isInteger(loaded.revision) && loaded.config && typeof loaded.config === 'object'
    ? { revision: loaded.revision, config: loaded.config } : { revision: 0, config: null };

  function save(config, who, how, always = false) {
    try {
      // A reset or an import changes many parts at once: what it replaces is kept, also in the middle of a burst.
      if (history) history.keep(state, { always: always || changedParts(state.config, config).length >= MANY });
    } catch (error) {
      log.warn(`settings: the earlier version could not be kept (${error.code || error.message})`); // the save itself goes on
    }
    const next = { revision: state.revision + 1, config };
    store.write(next);
    state = next;
    onSave(state.config);
    log.info(`settings: ${how} by person ${opaqueSub(who.sub)}, revision ${state.revision}`);
  }

  /** /api/config/history: the earlier versions, and putting one back. What it replaces becomes an earlier version itself. */
  async function earlier(req, res, who, foreign) {
    if (who.kind !== 'person') return json(res, 403, { error: 'a person must be signed in' });
    if (req.method === 'GET') return json(res, 200, { versions: history ? history.list(state.config) : [] });
    if (req.method !== 'POST') return json(res, 405, { error: 'method' });
    if (foreign(req)) return json(res, 403, { error: 'forbidden' });
    const body = await readJson(req, 200);
    const config = history && body && Number.isInteger(body.revision) ? history.get(body.revision) : null;
    if (!config) return json(res, 404, { error: 'no such version' });
    if (body.current !== state.revision) return json(res, 409, { error: 'changed meanwhile', revision: state.revision });
    save(config, who, `version ${body.revision} put back`, true);
    return json(res, 200, { revision: state.revision, config });
  }

  /**
   * Handles /api/config. Returns true when answered. `foreign` refuses cross-site writes.
   * `full`: the caller may see private data (a person, or a tablet with its household window open).
   */
  async function handle(req, res, url, who, foreign, full = who.kind === 'person') {
    if (url.pathname === '/api/config/history') {
      await earlier(req, res, who, foreign);
      return true;
    }
    if (url.pathname !== '/api/config') return false;
    if (req.method === 'GET') return json(res, 200, viewOf(state, full, isPrivate)), true;
    if (req.method !== 'PUT') return json(res, 405, { error: 'method' }), true;
    if (foreign(req)) return json(res, 403, { error: 'forbidden' }), true;
    if (who.kind !== 'person') return json(res, 403, { error: 'a person must be signed in' }), true;
    const body = await readJson(req, CONFIG_MAX_BYTES);
    const config = body && body.config;
    if (!config || typeof config !== 'object' || Array.isArray(config) || !Number.isInteger(config.version)) {
      return json(res, 400, { error: 'config' }), true;
    }
    if (body.revision !== state.revision) return json(res, 409, viewOf(state, full, isPrivate)), true;
    save(config, who, 'saved');
    return json(res, 200, { revision: state.revision }), true;
  }

  return { handle, get: () => state };
}

// A washing machine, dryer or dishwasher by its id, when that is about its state. The page looks for the same ones (machines.js).
const MACHINE = /^input_select\.(?=.*(wash|dryer|wasmachine|droger|vaatwas)).*(status|state|toestand|cyclus|cycle)/;
/** The helpers that say what a machine does: the ones the household chose, or without a choice the ones whose id says so. */
export function machineIds(config, ids) {
  const own = config && config.machines;
  return Array.isArray(own) ? own.filter((id) => typeof id === 'string') : ids.filter((id) => MACHINE.test(id));
}

/** The on/off helpers a household switches here, and what it chose to tell that somebody rings the doorbell. */
export function chosenIds(config) {
  const { entities, doorbell } = config || {};
  const helpers = Object.entries(entities && typeof entities === 'object' ? entities : {}).filter(([id, o]) => id.startsWith('input_boolean.') && o && o.commands === true);
  return [...helpers.map(([id]) => id), doorbell && doorbell.bell].filter((id) => typeof id === 'string');
}

/** The entities a household's configuration reads for energy, costs and charging, also when they are hidden in Home Assistant. */
export function mappedIds(config) {
  const values = (map) => (map && typeof map === 'object' ? Object.values(map) : []);
  const { energy, costs, ev } = config || {};
  const amounts = [costs && costs.fee, ...values(costs && costs.fixed)].map((cost) => cost && cost.entity);
  return [energy, costs, ev].flatMap((part) => values(part && part.map)).concat(amounts).filter((id) => typeof id === 'string');
}
