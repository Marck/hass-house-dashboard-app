// Paired devices: a shared screen signs in once by pairing and keeps a device
// session that ends after 3 days without use (a shared screen in use renews it all the time; a stolen one goes silent and expires). Only a hash of the device's
// token is stored. The list lives in a JSON file, replaced atomically, so a
// restart keeps every tablet signed in.
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const hash = (token) => createHash('sha256').update(token).digest('base64url');
const DAY = 24 * 3600 * 1000;
// Writing on every request would wear the volume; an hour is precise enough
// for a 30-day lifetime.
/** A device session ends after this many days without contact. */
export const DEVICE_IDLE_DAYS = 3;
const TOUCH_EVERY = 3600 * 1000;

/**
 * A JSON document in one file. Writes go to a temporary file and are renamed into place.
 *
 * Only a file that was never there reads as null. One that is there but cannot be read (a volume that does
 * not answer) stops the start: as if it were empty, the next save would wipe it, and until then nothing
 * would be hidden, read-only or locked by a PIN. A damaged one does the same with `must`, for what protects
 * something; without it the start is empty (no session, no paired device: closed).
 */
export function jsonFile(path, log = console, { must = false } = {}) {
  return {
    read() {
      try {
        return JSON.parse(readFileSync(path, 'utf8'));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        if (error.code) throw new Error(`${path} cannot be read (${error.code})`, { cause: error });
        if (must) throw new Error(`${path} is damaged: put back a copy of it, or remove it to start without`, { cause: error });
        log.warn(`store: ${path} is damaged, starting empty`);
        return null;
      }
    },
    write(value) {
      mkdirSync(dirname(path), { recursive: true });
      const tmp = `${path}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flush: true }); // on the disk before it takes the old one's place
      renameSync(tmp, path);
    },
  };
}

export function createDevices({ store, ttlMs = DEVICE_IDLE_DAYS * DAY, now = Date.now }) {
  const loaded = store.read();
  let known = Array.isArray(loaded && loaded.devices);
  let devices = known ? loaded.devices : [];
  const save = () => { store.write({ version: 1, devices }); known = true; };
  const live = () => {
    const before = devices.length;
    devices = devices.filter((d) => d.expires > now());
    if (devices.length !== before) save();
  };
  const view = (d) => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen });

  return {
    list() {
      live();
      return devices.map(view);
    },
    /** False while the stored list could not be read: "not in list()" then does not mean "removed". */
    known: () => known,
    /** A new device. The token is returned once and never stored. */
    add(name) {
      const token = randomBytes(32).toString('base64url');
      const t = now();
      const device = { id: randomBytes(9).toString('base64url'), name, tokenHash: hash(token), created: t, lastSeen: t, expires: t + ttlMs };
      devices.push(device);
      save();
      return { device: view(device), token };
    },
    /**
     * The device for a token, or null. A use extends its lifetime; `touched`
     * says whether it moved. `touch` false only looks: a check that cannot
     * renew the cookie (a stream) must not use up the renewal.
     */
    check(token, touch = true) {
      if (!token) return null;
      const h = hash(token);
      const device = devices.find((d) => d.tokenHash === h);
      if (!device || device.expires <= now()) return null;
      let touched = false;
      if (touch && now() - device.lastSeen >= TOUCH_EVERY) {
        device.lastSeen = now();
        device.expires = now() + ttlMs;
        save();
        touched = true;
      }
      return { device: view(device), touched };
    },
    /** A new name for a device; its session and tokens stay as they are. */
    rename(id, name) {
      const device = devices.find((d) => d.id === id && d.expires > now());
      if (!device) return null;
      device.name = name;
      save();
      return view(device);
    },
    revoke(id) {
      const before = devices.length;
      devices = devices.filter((d) => d.id !== id);
      if (devices.length === before) return false;
      save();
      return true;
    },
    ttlMs,
  };
}
