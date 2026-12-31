// Audit 2026-12-21, finding 7: what the privacy check recognises, and what it
// lets through on purpose. Every sample is put together at run time, so this
// file does not trip the check itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lookedAt, readable, scanText } from '../../scripts/privacy-check.mjs';

const j = (sep, ...parts) => parts.join(sep);
const found = (text, file = 'docs/x.md') => scanText(file, text).map((p) => p.split(': ').pop());

test('recognised: addresses, coordinates, phone numbers, tokens, private names', () => {
  const cases = [
    ['IPv4 address', `at ${j('.', 192, 168, 7, 20)}`],
    ['IPv6 address', `gw ${j(':', '2a02', '58', '', '1')} up`],
    ['IPv6 address', j(':', 'fe80', '', '211', '22ff', 'fe33', '4455')],
    ['MAC address', j(':', 'a4', 'c1', '38', '12', '34', '56')],
    ['coordinates', `${j('.', 52, 37021)}, ${j('.', 4, 89517)}`],
    ['phone number', `call ${j('', '+31', '6', '12345678')}`],
    ['phone number', `bel ${j('', '06', '12345678')}`],
    ['access token', j('.', 'eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTYifQ', 'sig')],
    ['private host name', `see ${j('.', 'nas', 'lan')}`],
  ];
  for (const [name, text] of cases) assert.ok(found(text).includes(name), `${name}: ${text.length} chars`);
});

test('let through: documentation ranges, generic names, times, versions, coordinates near 0,0', () => {
  const clean = [
    j('.', 192, 0, 2, 44), j('.', 198, 51, 100, 7), j('.', 203, 0, 113, 9), j(':', '2001', 'db8', '', '1'), '::1',
    j(':', '00', '00', '5e', '00', '53', '0a'), 'hass-app.hass.svc.cluster.local', 'homeassistant.local',
    '12:00:00', '2026-12-21T10:00:00+00:00', 'version 2026.12.1', `${j('.', 0, 37021)}, ${j('.', -0, 89517)}`, 'a: 1, b: 2',
  ];
  for (const text of clean) assert.deepEqual(found(text), [], text);
});

test('package-lock.json is checked for credentials only, not for version-like numbers', () => {
  assert.deepEqual(found(`"version": "${j('.', 1, 2, 3, 4)}"`, 'package-lock.json'), []);
  assert.deepEqual(found(`"x": "${j('.', 'eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTYifQ', 's')}"`, 'package-lock.json'), ['access token']);
});

test('a report names the file, line and check, never the matched text', () => {
  const secret = j('.', 10, 9, 8, 7);
  const report = scanText('docs/x.md', `one\nat ${secret}`);
  assert.deepEqual(report, ['docs/x.md:2: IPv4 address']);
  assert.ok(!report.join().includes(secret));
});

test('a picture passes only as the exact file someone looked at', () => {
  const icon = readFileSync(new URL('../../app/frontend/icon.png', import.meta.url));
  assert.ok(lookedAt('app/frontend/icon.png', icon));
  assert.ok(!lookedAt('app/frontend/icon.png', Buffer.concat([icon, Buffer.from('x')])), 'changed');
  assert.ok(!lookedAt('docs/plan.png', icon), 'another place');
});

test('a file it cannot read is reported instead of skipped: a photo holds a place, an archive anything', () => {
  for (const file of ['docs/plan.png', 'docs/a.jpg', 'x.zip', 'font.woff2', 'notes', 'export.csv']) assert.ok(!readable(file), file);
  for (const file of ['app/a.js', 'docs/a.md', '.github/workflows/ci.yml', '.gitignore', 'Containerfile', 'LICENSE', 'icon.svg']) assert.ok(readable(file), file);
});
