// Person pictures from Home Assistant, served to signed-in browsers at
// /api/ha/avatar/<person entity id>. The browser never gets the picture's URL:
// a person's entity_picture may be a full external address. Only its path is
// used, only paths Home Assistant serves pictures from are accepted, and it is
// always fetched from Home Assistant's own address, so this can never be made to
// fetch from anywhere else.

import { pictureLoader } from './picture.js';

const PATH = /^\/(local|api\/image\/serve)\/[A-Za-z0-9._~\-/]{1,200}$/;
export const AVATAR_MAX_BYTES = 1_000_000;
const CACHE_MS = 10 * 60_000;
const MISS_MS = 30_000; // no picture: often Home Assistant that is starting

/** The path of a person's picture, or null when it is not one Home Assistant serves pictures from. */
export function avatarPath(picture) {
  if (typeof picture !== 'string' || !picture.trim()) return null;
  let path;
  try {
    path = new URL(picture.trim(), 'http://ha.invalid').pathname;
  } catch {
    return null;
  }
  if (!PATH.test(path) || path.split('/').some((part) => part === '..' || part === '.')) return null;
  return path;
}

/**
 * Fetches and caches pictures. base is Home Assistant's http(s) address, token()
 * the dashboard's token. get(path) resolves to { type, body, etag } or null.
 */
export function createAvatars({ base, token, fetchImpl, now = Date.now }) {
  const cache = new Map(); // path -> { at, image }
  const load = pictureLoader({ base, token, fetchImpl, max: AVATAR_MAX_BYTES });
  return {
    async get(path) {
      if (avatarPath(path) !== path) return null;
      const hit = cache.get(path);
      if (hit && now() - hit.at < (hit.image ? CACHE_MS : MISS_MS)) return hit.image;
      const image = await load(path);
      cache.set(path, { at: now(), image });
      return image;
    },
  };
}
