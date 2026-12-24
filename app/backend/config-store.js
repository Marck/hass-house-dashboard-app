// The household's dashboard configuration (rooms, area links, cards, labels),
// kept by the backend so every phone and tablet shows the same dashboard.
// One JSON file, replaced atomically (A10). The backend does not interpret it:
// the frontend normalizes whatever it loads and escapes every label it shows.
// Only a signed-in person may change it; a paired device reads it.
import { readJson } from './auth.js';

export const CONFIG_MAX_BYTES = 200_000;
// Private parts (people and calendars name people): a tablet gets them only with its household window open.
const PRIVATE_PARTS = ['people', 'calendar'];

/** The state as a caller may see it: in full, or without the private parts and entities (marked as the guest view). */
function viewOf(state, full, isPrivate) {
  if (full || !state.config) return state;
  const options = state.config.entities && typeof state.config.entities === 'object' ? state.config.entities : {};
  const named = Object.keys(options).filter((id) => isPrivate(id));
  if (!named.length && !PRIVATE_PARTS.some((k) => Object.hasOwn(state.config, k))) return state;
  const config = Object.fromEntries(Object.entries(state.config).filter(([k]) => !PRIVATE_PARTS.includes(k)));
  if (named.length) config.entities = Object.fromEntries(Object.entries(options).filter(([id]) => !named.includes(id)));
  return { revision: state.revision, config, view: 'guest' };
}

const json = (res, status, value) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'",
  });
  res.end(JSON.stringify(value));
};

/** `store` is a jsonFile(). Writes carry the revision they were based on, so a stale device cannot overwrite a newer edit. */
export function createConfigStore({ store, onSave = () => {}, isPrivate = () => false }) {
  const loaded = store.read();
  let state = loaded && Number.isInteger(loaded.revision) && loaded.config && typeof loaded.config === 'object'
    ? { revision: loaded.revision, config: loaded.config } : { revision: 0, config: null };

  /**
   * Handles /api/config. Returns true when answered. `foreign` refuses cross-site writes.
   * `full`: the caller may see private data (a person, or a tablet with its household window open).
   */
  async function handle(req, res, url, who, foreign, full = who.kind === 'person') {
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
    const next = { revision: state.revision + 1, config };
    store.write(next);
    state = next;
    onSave(state.config);
    return json(res, 200, { revision: state.revision }), true;
  }

  return { handle, get: () => state };
}
