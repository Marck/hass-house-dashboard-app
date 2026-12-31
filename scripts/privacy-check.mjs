// Fails when a file that could be committed contains something that must not
// be public: addresses, coordinates, phone numbers, credentials, private host
// names, or an em dash. It prints the file (or commit) and line number only,
// never the matched text.
//
//   node scripts/privacy-check.mjs            the working tree (part of npm run verify)
//   node scripts/privacy-check.mjs --history  every line ever added, on every branch
//
// What it cannot recognise: personal names, street addresses, network names
// (SSIDs), calendar titles and Home Assistant entity, area or device ids are
// ordinary words to a pattern. Those are kept out by the rule that test data is
// synthetic (docs/security-and-privacy.md), and by review, not by this script.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('..', import.meta.url).pathname;
const SKIP_DIRS = new Set(['.git', 'node_modules', '.claude', 'dist', 'coverage', '.venv']);
// This file names the patterns it looks for.
const SKIP_FILES = new Set(['scripts/privacy-check.mjs']);
const TEXT = /\.(js|mjs|json|css|html|md|yml|yaml|sh|py|txt|svg|conf)$|^\.[\w.-]+$|^LICENSE$|^Containerfile$/;

// Loopback, "any interface", and the documentation ranges (RFC 5737, RFC 3849, RFC 7042), which tests use.
const DOC_V4 = /^(127\.0\.0\.1|0\.0\.0\.0|192\.0\.2\.\d+|198\.51\.100\.\d+|203\.0\.113\.\d+)$/;
const DOC_V6 = /^(::1?|2001:db8(:.*)?|fe80::[0-9a-f]{1,4})$/i; // a short link-local one is generic; an EUI-64 one carries a MAC
const DOC_MAC = /^00[:-]00[:-]5e[:-]00[:-]53[:-][0-9a-f]{2}$/i;
// Kubernetes' own suffix and Home Assistant's default name, the same in every house.
const GENERIC_HOSTS = /(^|\.)svc\.cluster\.local$|^cluster\.local$|^homeassistant\.local$/i;
// A coordinate pair near 0,0 is made up on purpose (tests); anywhere else it is a place.
const nearNullIsland = (m) => m.split(/[,;]/).every((v) => Math.abs(Number(v)) < 1);

export const CHECKS = [
  { name: 'IPv4 address', re: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, allow: (m) => DOC_V4.test(m) },
  // Groups of hex with "::" or eight groups; a time (12:00:00) has neither.
  { name: 'IPv6 address', re: /(?<![\w:])(?:[0-9a-f]{1,4}:){1,7}:?(?:[0-9a-f]{1,4})?(?::[0-9a-f]{1,4})*(?![\w:])/gi, allow: (m) => DOC_V6.test(m) || !(m.includes('::') || m.split(':').length === 8) || !/[0-9a-f]{2}/i.test(m.replace(/:/g, '')) },
  { name: 'MAC address', re: /\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/gi, allow: (m) => DOC_MAC.test(m) },
  { name: 'coordinates', re: /-?\d{1,2}\.\d{4,}\s*[,;]\s*-?\d{1,3}\.\d{4,}/g, allow: nearNullIsland },
  { name: 'phone number', re: /(?:\+|00)31[\s-]?\d(?:[\s-]?\d){7,8}\b|\b06[\s-]?\d{8}\b|\+\d{11,14}\b/g },
  { name: 'email address', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, allow: (m) => m.endsWith('@v7') || /^[\w.-]+@[0-9a-f]{40}$/.test(m) },
  { name: 'access token', re: /eyJ[\w-]{10,}\.eyJ[\w-]{10,}/g },
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'credential assignment', re: /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token)\b\s*[:=]\s*['"][^'"\s]{8,}['"]/gi },
  { name: 'private host name', re: /\b[a-z0-9-]{2,}(?:\.[a-z0-9-]+)*\.(?:lan|internal|home\.arpa|local)\b/gi, allow: (m) => GENERIC_HOSTS.test(m), skip: (file) => file === '.gitignore' },
  { name: 'em dash', re: /—/g },
];

// package-lock.json is generated: registry URLs and hashes, no prose. Only what
// could be a credential or a person is looked for there.
const LOCKFILE_CHECKS = new Set(['email address', 'access token', 'private key', 'credential assignment']);

/** The problems in one file's text, as "file:line: check" (never the match itself). */
export function scanText(file, text) {
  const checks = file.endsWith('package-lock.json') ? CHECKS.filter((c) => LOCKFILE_CHECKS.has(c.name)) : CHECKS;
  const out = [];
  text.split('\n').forEach((line, index) => {
    for (const check of checks) {
      if (check.skip && check.skip(file)) continue;
      const hits = (line.match(check.re) || []).filter((m) => !(check.allow && check.allow(m)));
      if (hits.length) out.push(`${file}:${index + 1}: ${check.name}`);
    }
  });
  return out;
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (!SKIP_DIRS.has(entry)) walk(path, out);
    } else {
      out.push(path);
    }
  }
  return out;
}

/** What git has or would add. Without git (the container of verify.sh) every file outside SKIP_DIRS. */
function files() {
  try {
    const list = execFileSync('git', ['-C', ROOT, 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], { stdio: ['ignore', 'pipe', 'ignore'] });
    return [...new Set(list.toString().split('\0').filter(Boolean))].map((file) => join(ROOT, file)).filter((path) => existsSync(path));
  } catch {
    return walk(ROOT);
  }
}

/** True for a file this check can read. An image, a font or an archive can hold a place or a name it would never see. */
export const readable = (file) => TEXT.test(file.split('/').pop());

/** Pictures someone looked at, their metadata too, by their SHA-256: a changed picture must be looked at again. */
const LOOKED_AT = { 'app/frontend/icon.png': '898ec57495e89d012ffbc34a0cd0852cbb1830d91259d755d39299df9bb9dc50' };
export const lookedAt = (file, bytes) => LOOKED_AT[file] === createHash('sha256').update(bytes).digest('hex');

function scanTree() {
  const problems = [];
  let scanned = 0;
  for (const path of files()) {
    const file = relative(ROOT, path);
    if (SKIP_FILES.has(file)) continue;
    if (!readable(file)) {
      if (lookedAt(file, readFileSync(path))) continue;
      problems.push(`${file}: a file type this check cannot read; look at it (and its metadata) by hand before allowing the type`);
      continue;
    }
    scanned += 1;
    problems.push(...scanText(file, readFileSync(path, 'utf8')));
  }
  return { problems, what: `${scanned} files` };
}

/** Every added line in every commit on every branch, attributed to its commit and file. */
function scanHistory() {
  const log = execFileSync('git', ['-C', ROOT, 'log', '--all', '-p', '--no-color', '--unified=0', '--format=commit %h'], { maxBuffer: 1 << 30 }).toString();
  const problems = [];
  let commit = '';
  let file = '';
  let commits = 0;
  for (const line of log.split('\n')) {
    if (line.startsWith('commit ')) { commit = line.slice(7); commits += 1; } else if (line.startsWith('+++ b/')) file = line.slice(6);
    else if (line.startsWith('+') && !line.startsWith('+++') && !SKIP_FILES.has(file) && TEXT.test(file.split('/').pop())) {
      problems.push(...scanText(file, line.slice(1)).map((p) => `${commit} ${p.replace(/:1: /, ': ')}`));
    }
  }
  return { problems: [...new Set(problems)], what: `${commits} commits` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { problems, what } = process.argv.includes('--history') ? scanHistory() : scanTree();
  if (problems.length) {
    console.error(`Privacy check failed (${what}):\n${problems.join('\n')}`);
    process.exit(1);
  }
  console.log(`Privacy check passed (${what}).`);
}
