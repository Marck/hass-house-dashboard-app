// Home Assistant's scenes and scripts: the buttons a person chose, and the settings to choose them.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { entityOption } from '../config.js';
import { chosenScenes, isScript } from '../model.js';
import { act, toggle, eyebrow, showId } from './parts.js';

const iconOf = (id) => (isScript(id) ? 'play' : 'star');
/** "Scene" or "Script", for the lists in the settings. */
export const kindName = (t, id) => t(isScript(id) ? 'entity.kind.script' : 'entity.kind.scene');

/**
 * Buttons in order of their name; in a room (inRoom) without that room's name in front. A script that runs says so and waits:
 * most scripts ignore a second start.
 */
function buttons(c, ids, inRoom) {
  const nameOf = (id) => c.tx((inRoom && c.d.scenes[id].shortKey) || c.d.scenes[id].nameKey);
  return [...ids].sort((a, b) => nameOf(a).localeCompare(nameOf(b))).map((id) => {
    const scene = c.d.scenes[id];
    const name = nameOf(id);
    return `<button type="button" class="btn"${scene.reachable && !scene.running ? '' : ' disabled'} ${act('ha-scene', id)}>${icon(iconOf(id))}<span>${scene.running ? c.t('scenes.running', { name }) : esc(name)}</span></button>`;
  }).join('');
}

/** Every chosen scene, on the lights card of the home screen. */
export function homeScenes(c) {
  const ids = chosenScenes(c.d);
  return ids.length ? `<p class="field-label">${c.t('scenes.title')}</p><div class="btn-row">${buttons(c, ids, false)}</div>` : '';
}

/** The chosen scenes of one room, in its sheet. */
export function roomScenes(c, roomId) {
  const ids = chosenScenes(c.d, c.d.rooms[roomId].scenes);
  return ids.length ? `<section>${eyebrow(c.t('scenes.title'))}<div class="btn-row">${buttons(c, ids, true)}</div></section>` : '';
}

/**
 * Settings, Scenes and scripts: which ones get a button. That is also what allows them (the backend refuses any
 * other). Choosing is one tap: only a signed-in person gets here, and starting one asks for a second tap.
 */
export function sceneSettings(c) {
  const { d, cfg, t } = c;
  const name = (id) => c.tx(d.scenes[id].nameKey);
  const ids = Object.keys(d.scenes || {}).sort((a, b) => isScript(a) - isScript(b) || name(a).localeCompare(name(b)));
  if (!ids.length) return '';
  const rows = ids.map((id) => `<li class="tile ed-row"><span class="ic-box">${icon(iconOf(id))}</span>
      <span class="ed-name"><b>${esc(name(id))}</b><small>${kindName(t, id)} · <span class="mono">${showId(id)}</span></small></span>
      ${toggle({ on: entityOption(cfg, id, 'commands'), label: t('scenes.show', { name: name(id) }), action: 'entity-commands', arg: id })}</li>`).join('');
  return `<section id="set-scenes">${eyebrow(t('scenes.setTitle'))}<p class="muted">${t('scenes.hint')}</p>
    ${ids.some(isScript) ? `<p class="muted">${t('scenes.scriptHint')}</p>` : ''}<ul class="ed-list">${rows}</ul></section>`;
}
