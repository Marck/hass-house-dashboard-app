// Home Assistant's scenes: the buttons a person chose, and the settings to choose them.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { entityOption } from '../config.js';
import { chosenScenes } from '../model.js';
import { act, toggle, eyebrow, showId } from './parts.js';

/** Buttons for scenes, by their name; in a room (inRoom) without that room's name in front. */
function buttons({ d, t }, ids, inRoom) {
  return ids.map((id) => {
    const scene = d.scenes[id];
    return `<button type="button" class="btn"${scene.reachable ? '' : ' disabled'} ${act('ha-scene', id)}>${icon('star')}<span>${t((inRoom && scene.shortKey) || scene.nameKey)}</span></button>`;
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
 * Settings, Scenes: which ones get a button. That is also what allows them (the backend refuses any other), and
 * a scene can switch anything, so it takes a second tap.
 */
export function sceneSettings(c) {
  const { s, d, cfg, t } = c;
  const ids = Object.keys(d.scenes || {});
  if (!ids.length) return '';
  const rows = ids.map((id) => {
    const name = c.tx(d.scenes[id].nameKey);
    const on = entityOption(cfg, id, 'commands');
    const enabling = !on && s.confirm === `cmd:${id}`;
    return `<li class="tile ed-row"><span class="ic-box">${icon('star')}</span>
      <span class="ed-name"><b>${esc(name)}</b><small>${enabling ? t('scenes.confirm') : `<span class="mono">${showId(id)}</span>`}</small></span>
      ${toggle({ on, label: t('scenes.show', { name }), action: 'entity-commands', arg: id, tone: enabling ? 'amber' : 'teal' })}</li>`;
  }).join('');
  return `<section id="set-scenes">${eyebrow(t('scenes.title'))}<p class="muted">${t('scenes.hint')}</p><ul class="ed-list">${rows}</ul></section>`;
}
