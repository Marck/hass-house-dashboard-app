// Questions to the backend that need an answer. During a release, or when the network drops for a moment, one can
// fail; what was asked only once, at the start, then stayed away until somebody opened the page again. No DOM
// here: main.js passes in what it needs, so the rules are tested in Node.
import { attempt } from './attempt.js';

const FIRST_MS = 5_000;
const MOST_MS = 60_000;

/** How long to wait after `ms`: twice as long each time, never more than a minute. */
export const longer = (ms) => Math.min(ms * 2, MOST_MS);

/**
 * ask(path, take, key): hands the JSON answer to `take`. No answer, an error of the server and an answer that cannot
 * be used (`take` says false) are asked again after 5, 10, 20, 40 and then every 60 seconds; a refusal (4xx) is
 * an answer. One question per key at a time: asking anew replaces the one before it, also when that one waits.
 * Resolves when the first answer is in, or did not come.
 */
export function createAsk({ fetch, later = (fn, ms) => setTimeout(fn, ms), drop = (timer) => clearTimeout(timer) }) {
  const asked = new Map(); // key -> the question that counts: { timer }

  async function run(path, take, key, wait) {
    const before = asked.get(key);
    if (before) drop(before.timer);
    const mine = { timer: null };
    asked.set(key, mine);
    let done;
    try {
      const res = await fetch(path, { credentials: 'same-origin', cache: 'no-store' });
      if (res.ok) {
        const body = await res.json();
        if (asked.get(key) !== mine) return;
        done = attempt(`answer ${key}`, () => take(body), () => false) !== false;
      } else {
        done = res.status < 500;
      }
    } catch (err) {
      done = false; // no answer, or one that cannot be read
    }
    if (asked.get(key) !== mine) return;
    if (done) asked.delete(key);
    else mine.timer = later(() => run(path, take, key, longer(wait)), wait);
  }

  return (path, take, key = path) => run(path, take, key, FIRST_MS);
}
