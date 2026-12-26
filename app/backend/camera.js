// Camera snapshots from Home Assistant, served to the browser at
// /api/ha/camera/<camera entity id>. The browser never gets Home Assistant's
// camera URL or its access token (both are in the camera's state attributes,
// which the backend does not send). The image is always fetched from Home
// Assistant's own address, for an id of the camera domain only.
//
// Home Assistant (camera/__init__.py, CameraView): any authenticated user may
// read /api/camera_proxy/<id>, the dashboard's non-admin token included; a
// camera that is off answers 503; `width` scales the image.
import { readLimited } from './limited.js';

export const CAMERA_ID = /^camera\.[a-z0-9_]{1,200}$/;
const TYPES = ['image/jpeg', 'image/png', 'image/webp'];
export const CAMERA_MAX_BYTES = 3_000_000;
export const CAMERA_WIDTHS = [320, 640, 1280];
// One fetch per camera and size at most this often, however many tablets look.
export const CAMERA_CACHE_MS = 4000;
const FETCH_MS = 10_000;

/** The nearest allowed width, so a caller cannot ask Home Assistant for every size there is. */
export const cameraWidth = (raw) => {
  const w = Number(raw);
  return CAMERA_WIDTHS.find((x) => x >= w) || CAMERA_WIDTHS[CAMERA_WIDTHS.length - 1];
};

/**
 * get(id, width) resolves to { type, body }, { off: true } for a camera that is
 * off, or null when there is no image. base is Home Assistant's http(s) address,
 * token() the dashboard's token.
 */
export function createCameras({ base, token, fetchImpl = globalThis.fetch, now = Date.now }) {
  const cache = new Map(); // `${id}@${width}` -> { at, answer }
  const pending = new Map(); // the same key while it is being fetched
  const root = base.endsWith('/') ? base.slice(0, -1) : base;

  async function load(id, width) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_MS);
    try {
      const res = await fetchImpl(`${root}/api/camera_proxy/${id}?width=${width}`, { headers: { Authorization: `Bearer ${token()}` }, redirect: 'error', signal: ctl.signal });
      if (res.status === 503) return { off: true };
      const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!res.ok || !TYPES.includes(type)) return null;
      const body = await readLimited(res, CAMERA_MAX_BYTES);
      return body && body.length ? { type, body } : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      ctl.abort(); // whatever was not read
    }
  }

  return {
    async get(id, width) {
      if (!CAMERA_ID.test(String(id)) || !CAMERA_WIDTHS.includes(width)) return null;
      const key = `${id}@${width}`;
      const hit = cache.get(key);
      if (hit && now() - hit.at < CAMERA_CACHE_MS) return hit.answer;
      if (pending.has(key)) return pending.get(key);
      const job = load(id, width).then((answer) => {
        const entry = { at: now(), answer };
        cache.set(key, entry);
        pending.delete(key);
        // Gone once it is too old to serve: no image of a room stays behind in memory.
        setTimeout(() => { if (cache.get(key) === entry) cache.delete(key); }, CAMERA_CACHE_MS).unref();
        return answer;
      });
      pending.set(key, job);
      return job;
    },
    /** How many images are held now (tests). */
    held: () => cache.size,
  };
}
