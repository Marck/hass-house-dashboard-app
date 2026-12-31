// What may never reach a browser as text, whatever Home Assistant calls it: an address, a place on the map, a token.
// A value that is a MAC or IP address, whatever it is called (an access point's
// uplink sensor, a thermostat's mac attribute).
const MAC = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/;
const IPV6 = /^(?=[0-9a-f:]*::|([0-9a-f]{1,4}:){7})[0-9a-f:]{2,39}(%\w+)?(\/\d{1,3})?$/i;
/** True for a string that is a MAC, IPv4 or IPv6 address. */
export const isAddress = (v) => typeof v === 'string' && (MAC.test(v.trim()) || IPV4.test(v.trim()) || IPV6.test(v.trim()));
// Free text (a text sensor, a name) can carry what isAddress misses: an address
// inside a sentence or a URL, a coordinate pair, a token.
const PARTS = /[\s,;()[\]{}<>"'|=/@]+/;
const COORDS = /-?\d{1,2}\.\d{4,}\s*[,;]\s*-?\d{1,3}\.\d{4,}/;
const JWT = /eyJ[\w-]{6,}\.[\w-]{6,}/;
const RUN = /[A-Za-z0-9_+-]{32,}/g; // a token, key or hash: long, letters and digits mixed, no spaces
const tokenLike = (v) => (v.match(RUN) || []).some((run) => /[A-Za-z]/.test(run) && /\d/.test(run));
/**
 * True for text that is or contains an address (also with a port, in a URL or
 * after a word), a latitude/longitude pair, or something shaped like a token.
 * Street addresses are not recognisable as such; the entities that carry one
 * (geocoded location) are withheld by id instead (PRIVATE_ID).
 */
export function isSensitive(v) {
  if (typeof v !== 'string' || !v) return false;
  if (isAddress(v) || COORDS.test(v) || JWT.test(v) || tokenLike(v)) return true;
  return v.split(PARTS).some((part) => {
    const bare = part.replace(/^[.:]+|[.:]+$/g, '');
    return isAddress(bare) || isAddress(bare.replace(/:\d{1,5}$/, '')) || isAddress(part);
  });
}

/** Text of somebody else, for the screen: one line, not too long, and nothing sensitive in it; else null. */
export function clearText(v, max) {
  // The control characters in the pattern are deliberate: removing them is the point.
  // eslint-disable-next-line no-control-regex
  const text = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';
  return text && !isSensitive(text) ? text : null;
}
