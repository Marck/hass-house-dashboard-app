import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixture } from '../../app/frontend/js/fixtures/synthetic.js';
import { createI18n } from '../../app/frontend/js/i18n/index.js';
import { defaultConfig } from '../../app/frontend/js/config.js';
import { applyConfig } from '../../app/frontend/js/model.js';
import { defaultLock, kindOf as actionKind } from '../../app/frontend/js/lock.js';
import { defaultAccess } from '../../app/frontend/js/onboard.js';
import { context } from '../../app/frontend/js/views/app.js';
import { buildLive } from '../../app/frontend/js/live.js';
import { target, can, canGroup, sessions } from '../../app/frontend/js/music.js';
import { toCommand } from '../../app/frontend/js/command.js';
import { LAYOUTS, viewAll } from './helpers.js';

const EVIL = '<img src=x onerror=1>';
// Cast-like players as the backend serves them: speakers in areas, a permanent
// group (no area, flagged by the backend), a TV, an account player, and one
// Home Assistant only restored.
const REGISTRY = {
  floors: [{ id: 'ground', name: 'Ground', level: 0 }],
  areas: [{ id: 'living', name: 'Living', floor: 'ground' }, { id: 'kitchen', name: 'Kitchen', floor: 'ground' }],
  devices: 6,
  entities: [
    { id: 'media_player.one', domain: 'media_player', name: `One ${EVIL}`, area: 'living', hidden: false },
    { id: 'media_player.two', domain: 'media_player', name: 'Two', area: 'kitchen', hidden: false },
    { id: 'media_player.all', domain: 'media_player', name: 'All', area: null, hidden: false, group: true },
    { id: 'media_player.tv', domain: 'media_player', name: 'TV', area: 'living', hidden: false },
    { id: 'media_player.account', domain: 'media_player', name: 'Account', area: null, hidden: false },
    { id: 'media_player.gone', domain: 'media_player', name: 'Gone', area: 'kitchen', hidden: false },
  ],
};
const CAST = 1 | 4 | 8 | 128 | 256 | 512 | 4096 | 16384 | 131072; // pause, volume, mute, on, off, play media, stop, play, browse
const STATES = {
  'media_player.one': { s: 'off', a: { device_class: 'speaker', supported_features: CAST }, lc: 1 },
  'media_player.two': { s: 'off', a: { device_class: 'speaker', supported_features: CAST }, lc: 1 },
  'media_player.all': { s: 'off', a: { supported_features: CAST }, lc: 1 },
  'media_player.tv': { s: 'off', a: { device_class: 'tv', supported_features: CAST | 16 | 32 }, lc: 1 },
  'media_player.account': { s: 'idle', a: { supported_features: 2048 }, lc: 1 },
  'media_player.gone': { s: 'unavailable', a: { device_class: 'speaker', restored: true, supported_features: 524288 }, lc: 1 },
};
const S0 = {
  theme: { mode: 'auto', manual: 'light' }, sun: 'above', netWidth: 1000, view: 'home', room: null, roomCfg: false, settings: false, floor: 'ground',
  netTab: 'network', netView: 'all', site: 'site_01', device: null, evPeriod: 'day', menu: null, edit: false, planEdit: false, confirm: null,
  locked: false, pinPad: false, pinEntry: '', diag: null, grouping: false, musicSel: null, musicPick: [], timers: [], onboard: null, lock: defaultLock(), access: defaultAccess(),
};

function live(states = STATES, tweak) {
  const d = createFixture();
  buildLive(d, REGISTRY, JSON.parse(JSON.stringify(states)));
  const cfg = defaultConfig(d);
  if (tweak) tweak(cfg);
  applyConfig(d, cfg);
  return { d, cfg };
}

test('step 9: speakers and permanent groups are managed by default; TVs, account and restored players are not', () => {
  const { d, cfg } = live();
  assert.deepEqual(Object.fromEntries(Object.entries(d.speakers).map(([id, p]) => [id, p.kind])), {
    'media_player.one': 'speaker', 'media_player.two': 'speaker', 'media_player.all': 'group',
    'media_player.tv': 'speaker', 'media_player.account': 'speaker', 'media_player.gone': 'speaker',
  });
  assert.deepEqual(cfg.music.players, ['media_player.one', 'media_player.two', 'media_player.all']);
  assert.deepEqual(cfg.music.members, { 'media_player.all': [] }, 'Home Assistant does not report members, so none are assumed');
});

test('group members come from the configuration only; capabilities from supported_features; no grouping without the capability', () => {
  const { d, cfg } = live(STATES, (c) => { c.music.members['media_player.all'] = ['media_player.one', 'media_player.two', 'media_player.nope']; });
  assert.deepEqual(target(d, cfg, 'media_player.all').members, ['media_player.one', 'media_player.two'], 'an unknown member is dropped');
  assert.deepEqual(d.speakers['media_player.one'].features.sort(), ['media', 'play', 'stop', 'volume'].sort());
  assert.ok(d.speakers['media_player.tv'].features.includes('next'), 'the TV reports next and previous; the speakers do not');
  assert.equal(can(d.speakers['media_player.gone'], 'group'), false, 'an unavailable player offers nothing');
  assert.equal(canGroup(d, cfg), false, 'no managed speaker reports grouping');
});

test('a member playing what its group plays is shown once, under the group', () => {
  const play = (s) => ({ ...s, s: 'playing', a: { ...s.a, media_title: 'Song', media_artist: 'Artist', volume_level: 0.3 } });
  const states = { ...STATES, 'media_player.all': play(STATES['media_player.all']), 'media_player.one': play(STATES['media_player.one']) };
  const { d, cfg } = live(states, (c) => { c.music.members['media_player.all'] = ['media_player.one']; });
  assert.deepEqual(sessions(d, cfg), ['media_player.all']);
  const alone = live(states).d;
  assert.deepEqual(sessions(alone, live(states).cfg).sort(), ['media_player.all', 'media_player.one'].sort(), 'without configured members nothing is inferred');
});

test('each speaker of a playing group has its own volume, and moving it is a command for that speaker only', () => {
  const play = (id, volume) => ({ ...STATES[id], s: 'playing', a: { ...STATES[id].a, media_title: 'Song', media_artist: 'Artist', volume_level: volume } });
  const states = { ...STATES, 'media_player.all': play('media_player.all', 0.29), 'media_player.one': play('media_player.one', 0.28), 'media_player.two': play('media_player.two', 0.3) };
  const { d, cfg } = live(states, (c) => { c.music.members['media_player.all'] = ['media_player.one', 'media_player.two']; });
  for (const layout of LAYOUTS) {
    const html = viewAll(context({ ...S0, lang: 'en', layout }, d, createI18n('en'), cfg));
    const shown = Object.fromEntries([...html.matchAll(/value="(\d+)" aria-label="[^"]*" data-input="volume" data-arg="([^"]+)"/g)].map((m) => [m[2], Number(m[1])]));
    assert.deepEqual(shown, { 'media_player.all': 29, 'media_player.one': 28, 'media_player.two': 30 }, layout);
    assert.ok(!html.includes('<img'), 'a name with markup is escaped');
  }
  assert.deepEqual(toCommand('volume', 'media_player.two', '35', d), { command: 'media_player.volume_set', entity: 'media_player.two', params: { volume_level: 0.35 } });
});

test('the cover of the song stands in place of the icon, which stays behind it for when it does not come', () => {
  const play = (id, a) => ({ ...STATES[id], s: 'playing', a: { ...STATES[id].a, media_title: 'Song', ...a } });
  const SRC = '/api/ha/cover/media_player.all?v=AbCdEfGhIj_-';
  const shown = (player, { state, show, id = 'media_player.all' } = {}) => {
    const { d, cfg } = live({ ...STATES, [id]: player }, (c) => { if (show) c.music.show = show; });
    return LAYOUTS.map((layout) => {
      const html = viewAll(context({ ...S0, lang: 'en', layout, ...state }, d, createI18n('en'), cfg));
      const boxes = [...html.matchAll(/<span class="cover[ "].*?<\/span>/g)].map((m) => m[0]);
      assert.ok(boxes.every((box) => box.includes('<svg')), `${layout}: the icon is always there`);
      return [...new Set(boxes.flatMap((box) => [...box.matchAll(/<img src="([^"]*)" alt=""/g)].map((m) => m[1])))].join();
    });
  };
  const all = (src) => LAYOUTS.map(() => src);
  const playing = play('media_player.all', { cover: 'AbCdEfGhIj_-' });
  assert.deepEqual(shown(playing), all(SRC));
  assert.deepEqual(shown(play('media_player.all', { cover: 'AbCdEfGhIj_0' })), all(SRC.replace(/-$/, '0')), 'every song has its own address');
  assert.deepEqual(shown(playing, { state: { picturesGone: [SRC] } }), all(''), 'it did not come');
  assert.deepEqual(shown(playing, { state: { picturesGone: [SRC.replace(/-$/, '0')] } }), all(SRC), 'the one of another song did not come');
  assert.deepEqual(shown(play('media_player.all')), all(''), 'the player has none');
  // The first speaker is the one on the card while nothing plays.
  const one = { ...play('media_player.one', { cover: 'AbCdEfGhIj_-' }), s: 'paused' };
  assert.deepEqual(shown(one, { id: 'media_player.one' }), all('/api/ha/cover/media_player.one?v=AbCdEfGhIj_-'));
  for (const s of ['off', 'idle', 'unavailable']) assert.deepEqual(shown({ ...one, s }, { id: 'media_player.one' }), all(''), s);
  assert.deepEqual(shown(playing, { show: ['artist', 'room'] }), all(''), 'artwork is switched off in the settings');
  for (const cover of ['', 7, `"${EVIL}`, 'https://covers.example.invalid/one']) assert.deepEqual(shown(play('media_player.all', { cover })), all(''), String(cover));
});

test('music in every layout and language: escaped, translated, no missing values, honest about Cast grouping', () => {
  const ODD = ['unavailable', 'unknown', '', 'None', 'playing', 'paused', 'buffering', 'standby', 'something_new'];
  for (const value of ODD) {
    const states = Object.fromEntries(Object.entries(STATES).map(([id, s]) => [id, { ...s, s: value, a: { ...s.a, volume_level: value === 'playing' ? 'loud' : null, media_title: value === 'playing' ? `T ${EVIL}` : null } }]));
    const { d, cfg } = live(states, (c) => { c.music.members['media_player.all'] = ['media_player.one']; });
    for (const lang of ['en', 'nl']) {
      for (const layout of LAYOUTS) {
        for (const extra of [{}, { grouping: true }, { settings: true }]) {
          const html = viewAll(context({ ...S0, lang, layout, ...extra }, d, createI18n(lang), cfg));
          const where = `${value} ${lang} ${layout} ${JSON.stringify(extra)}`;
          assert.ok(!html.includes('<img'), `unescaped ${where}`);
          assert.ok(!/NaN|undefined|Infinity|\[object/.test(html.replace(/<[^>]+>/g, ' ')), `missing value ${where}`);
          assert.ok(!/\[[a-z]+\.[a-zA-Z.]+\]/.test(html), `missing translation ${where}`);
          if (extra.grouping) assert.match(html, /Google Home/, `Cast limit stated ${where}`);
        }
      }
    }
  }
});

test('every music control is a command, so live mode answers read-only for now; the backend can send no service call', async () => {
  const { d, cfg } = live(STATES, (c) => { c.music.members['media_player.all'] = ['media_player.one']; });
  const html = viewAll(context({ ...S0, lang: 'en', layout: 'desktop', grouping: true }, d, createI18n('en'), cfg))
    + viewAll(context({ ...S0, lang: 'en', layout: 'desktop' }, d, createI18n('en'), cfg));
  const actions = [...new Set([...html.matchAll(/data-action="(music[a-z-]*|volume)"/g)].map((m) => m[1]))];
  assert.ok(actions.length, 'music controls are rendered');
  for (const name of actions) assert.equal(actionKind(name), 'control', name);
  const { READ } = await import('../../app/backend/ha.js');
  assert.ok(!READ.some((type) => /call_service|execute_script|fire_event/.test(type)), 'only read commands');
});
