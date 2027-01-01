// Somebody rings: the door over everything else, and in the settings which doorbell and which camera that are.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { bellBeside, bellCamera, bellOf } from '../doorbell.js';
import { ringsAloud } from '../start.js';
import { act, eyebrow, select, showId, toggle } from './parts.js';

/** `ring`: { at (ms), camera, test }. */
export function ringScreen({ s, d, t, tx, f }, ring) {
  const at = new Date(ring.at);
  const cam = ring.camera && d.cameras[ring.camera];
  const picture = !cam ? '' : `<div class="ring-cam"><img src="/api/ha/camera/${esc(ring.camera)}?w=1280&amp;t=${s.camTick}" alt="${t('ring.picture', { name: tx(cam.nameKey) })}" data-cam="${esc(ring.camera)}"><p>${t('ring.noPicture')}</p></div>`;
  return `<div class="ring-in"><p class="ring-title">${icon('bell')}<b id="ring-title">${t(ring.test ? 'ring.test' : 'ring.title')}</b><span>${f.time(at.getHours(), at.getMinutes())}</span></p>
    ${picture}<button type="button" class="btn btn-solid ring-close" data-action="ring-close">${icon('close')}<span>${t('common.close')}</span></button></div>`;
}

/** Settings, This device: whether it rings aloud. */
export function bellSound({ s, t }) {
  return `<section id="set-bell-sound">${eyebrow(t('ring.setTitle'))}
    <div class="tile ed-row"><span class="ed-name"><b>${t('settings.ringSound')}</b><small>${t('settings.ringSound.hint')}</small></span>
      ${toggle({ on: ringsAloud(s), label: t('settings.ringSound'), action: 'ring-sound' })}</div></section>`;
}

/** Settings: what tells that somebody rings, and the camera that shows the door. */
export function bellSettings(c) {
  const { d, cfg, t, tx } = c;
  const own = cfg.doorbell || {};
  const bell = bellOf(d.bellStates || {}, cfg);
  const choices = d.bellChoices || [];
  const cameras = Object.keys(d.cameras || {});
  if (!choices.length && !cameras.length && !bell) return '';
  const known = !own.bell || choices.some((x) => x.id === own.bell);
  const bells = [{ value: 'auto', label: t('ring.auto'), selected: own.bell === undefined }, { value: '', label: t('ring.none'), selected: own.bell === null }]
    .concat(choices.map((x) => ({ value: x.id, label: `${esc(x.name)} (${showId(x.id)})`, selected: x.id === own.bell })))
    .concat(known ? [] : [{ value: own.bell, label: showId(own.bell), selected: true }]);
  const camera = bellCamera(d, cfg, bell);
  const cams = [{ value: 'auto', label: t('ring.cameraAuto'), selected: own.camera === undefined }, { value: '', label: t('ring.cameraNone'), selected: own.camera === null }]
    .concat(cameras.map((id) => ({ value: id, label: esc(tx(d.cameras[id].nameKey)), selected: id === own.camera })));
  const nameOf = (id) => (choices.find((x) => x.id === id) || {}).name || id;
  const beside = bellBeside(d.bellStates || {}, cfg);
  const found = beside ? `<p class="menu-note is-warn">${t('ring.beside', { name: nameOf(beside) })}</p>` : own.bell === undefined ? `<p class="muted">${bell ? t('ring.found', { name: nameOf(bell) }) : t('ring.notFound')}</p>` : '';
  return `<section id="set-bell">${eyebrow(t('ring.setTitle'))}<p class="muted">${t('ring.hint')}</p>
    <label class="field ed-gap"><span>${t('ring.bell')}</span>${select({ label: t('ring.bell'), input: 'bell', options: bells })}</label>${found}
    <label class="field ed-gap"><span>${t('ring.camera')}</span>${select({ label: t('ring.camera'), input: 'bell-camera', options: cams })}</label>
    ${bell && !camera && own.camera !== null ? `<p class="menu-note is-warn">${t('ring.noCamera')}</p>` : ''}
    <div class="btn-row"><button type="button" class="btn" ${act('ring-test')}>${icon('bell')}<span>${t('ring.try')}</span></button></div></section>`;
}
