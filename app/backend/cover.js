// The cover of what a speaker plays, served to the browser at
// /api/ha/cover/<media player entity id>. The browser never gets its address:
// that is on the internet, where the page may not load anything from, or it
// holds the player's access token. The browser only learns that there is a
// cover, by a mark that changes with it.
//
// Home Assistant (media_player/__init__.py, MediaPlayerImageView, 2026.12.3):
// any authenticated user may read /api/media_player_proxy/<id>, the dashboard's
// non-admin token included. It answers with the cover of that moment, wherever
// the player has it from, and 404 when there is none.

import { createHmac, randomBytes } from 'node:crypto';
import { pictureLoader } from './picture.js';

const PLAYER_ID = /^media_player\.[a-z0-9_]{1,200}$/;
export const COVER_MAX_BYTES = 2_000_000;
const CACHE_MS = 10 * 60_000;
const MISS_MS = 30_000; // no picture: often one that is not there yet
// Only this process can make a mark, so nobody can find out which address belongs to it.
const KEY = randomBytes(32);

/** The mark of a player's cover, from its attributes, or null without one. A photo that is shown on a TV is no cover. */
export function coverMark(attributes) {
  const { entity_picture: picture, media_content_type: type } = Object(attributes);
  if (typeof picture !== 'string' || !picture || type === 'image') return null;
  return createHmac('sha256', KEY).update(picture).digest('base64url').slice(0, 12);
}

/**
 * get(id) resolves to the cover of a player, { type, body, etag }, or null. base and
 * token are as in picture.js; mark(id) is the mark of the player's cover now, or null.
 */
export function createCovers({ base, token, mark, fetchImpl, now = Date.now }) {
  const cache = new Map(); // player -> { mark, until, image }, the last cover only
  const load = pictureLoader({ base, token, fetchImpl, max: COVER_MAX_BYTES });
  return {
    async get(id) {
      const wanted = PLAYER_ID.test(String(id)) ? mark(id) : null;
      if (!wanted) return null;
      const hit = cache.get(id);
      if (hit && hit.mark === wanted && now() < hit.until) return hit.image;
      // Kept while it loads: with the next song every screen in the house asks at once.
      const entry = { mark: wanted, until: now() + CACHE_MS, image: load(`/api/media_player_proxy/${id}`) };
      cache.set(id, entry);
      const image = await entry.image;
      if (!image) entry.until = now() + MISS_MS;
      // The next song began meanwhile, so this may be its cover already: not kept under the old mark.
      if (mark(id) !== wanted && cache.get(id) === entry) cache.delete(id);
      return image;
    },
  };
}
