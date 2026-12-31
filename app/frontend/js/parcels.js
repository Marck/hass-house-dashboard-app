// Parcels on their way, from the count sensors of a parcel integration (PostNL, DHL and others give the same kind).
// No DOM, so the rules are tested in Node.

const UNIT = /^(parcels?|packages?|shipments?|pakket(ten|je|jes)?|zending(en)?)$/i;
const DAY_MS = 86_400_000;

/** What a sensor says about parcels for this house: coming, collect (they wait at a shop) or next (when the next one comes); else null. */
export function parcelKind(id, a) {
  const name = String(id).split('.')[1] || '';
  if (/outgoing|sent|verzonden/.test(name)) return null;
  if (UNIT.test(String((a && a.unit_of_measurement) || ''))) {
    if (/pick_?up|collect|ophalen/.test(name) && !/en_route|onderweg/.test(name)) return 'collect';
    return /incoming|in_transit|to_receive|inkomend|te_ontvangen/.test(name) ? 'coming' : null;
  }
  return a && a.device_class === 'timestamp' && /next_delivery|volgende_(levering|bezorging)/.test(name) ? 'next' : null;
}

/**
 * All of them together: { coming, collect, next }. The ones that wait at a shop count as not delivered yet in these
 * integrations, so they are taken off the ones that are coming. `next` is a moment today or tomorrow, else null.
 */
export function parcelsNow(states, now = Date.now()) {
  const out = { coming: 0, collect: 0, next: null, known: false };
  const today = new Date(now);
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() + 2 * DAY_MS;
  Object.keys(states).forEach((id) => {
    if (!id.startsWith('sensor.')) return;
    const st = states[id];
    const kind = parcelKind(id, st && st.a);
    if (!kind) return;
    out.known = true;
    if (kind === 'next') {
      const at = Date.parse(st.s);
      if (at < end && at > now - DAY_MS && (out.next === null || at < out.next)) out.next = at;
    } else if (/^\d{1,3}$/.test(st.s)) out[kind] += Number(st.s);
  });
  out.coming = Math.max(0, out.coming - out.collect);
  if (!out.coming) out.next = null;
  return out;
}
