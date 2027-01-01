// One picture from Home Assistant's own address, asked with the dashboard's
// token: a raster image up to a limit, or nothing. A redirect is refused, so no
// answer can send the backend, and its token, somewhere else.

import { createHash } from 'node:crypto';
import { readLimited } from './limited.js';

const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const FETCH_MS = 10_000;

/**
 * base is Home Assistant's http(s) address, token() the dashboard's token, max the
 * most bytes. The result loads a path: { type, body, etag }, or null without a picture.
 */
export function pictureLoader({ base, token, max, fetchImpl = globalThis.fetch }) {
  const root = base.endsWith('/') ? base.slice(0, -1) : base;
  return async (path) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_MS);
    try {
      const res = await fetchImpl(`${root}${path}`, { headers: { Authorization: `Bearer ${token()}` }, redirect: 'error', signal: ctl.signal });
      const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (!res.ok || !TYPES.includes(type)) return null;
      const body = await readLimited(res, max);
      if (!body || !body.length) return null;
      return { type, body, etag: `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"` };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      ctl.abort(); // whatever was not read
    }
  };
}
