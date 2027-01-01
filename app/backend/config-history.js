// Earlier versions of the household's settings, so a change that turned out wrong can be taken back. Each one is the
// settings as they were until a moment: saving for a while (a drag saves many times) is one change, and keeps one version.
// Only a person gets them: they are as private as the settings themselves.
import { isDeepStrictEqual } from 'node:util';

export const KEEP = 15;
const BURST_MS = 10 * 60_000;

/** The parts of the settings (top-level keys) that differ, whatever the order their fields are in. */
export const changedParts = (a, b) => [...new Set([...Object.keys(a || {}), ...Object.keys(b || {})])]
  .filter((key) => !isDeepStrictEqual((a || {})[key], (b || {})[key])).sort();

const sound = (v) => v && Number.isInteger(v.revision) && Number.isFinite(v.until) && v.config && typeof v.config === 'object';

/** `store` is a jsonFile(). A version is { revision, until (ms), config }, the newest first. */
export function createConfigHistory({ store, now = Date.now }) {
  const loaded = store.read();
  let versions = (loaded && Array.isArray(loaded.versions) ? loaded.versions : []).filter(sound).slice(0, KEEP);
  let lastSave = 0; // the last save of the burst that is going on

  return {
    /** Called with what is replaced, before the new settings are written. `always`: also in the middle of a burst. */
    keep({ revision, config }, { always = false } = {}) {
      const at = now();
      const busy = at - lastSave < BURST_MS;
      lastSave = always ? 0 : at;
      if (!config || (busy && !always)) return;
      versions = [{ revision, until: at, config }, ...versions.filter((v) => v.revision !== revision)].slice(0, KEEP);
      store.write({ versions });
    },
    /** What a person chooses from: when each one was replaced, and what is different from the settings that came after it. */
    list: (current) => versions.map((v, i) => ({ revision: v.revision, until: v.until, parts: changedParts(v.config, i ? versions[i - 1].config : current) })),
    get: (revision) => (versions.find((v) => v.revision === revision) || {}).config || null,
  };
}
