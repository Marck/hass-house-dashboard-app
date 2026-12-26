// What the house on the Energy screen looks like: the editor under the drawing.
import { icon } from '../icons.js';
import { propertyArt } from '../art/property.js';
import { HOUSE_CHOICES } from '../house.js';
import { plotGrid } from './plangrid.js';
import { act, canEditConfig, seg } from './parts.js';

/** A phone starts editing in one place, the pencil in the top bar; this button follows it. */
export function houseButton({ s, t }) {
  if (!canEditConfig(s) || s.locked || (s.layout === 'phone' && !s.edit && !s.houseEdit)) return '';
  const label = t(s.houseEdit ? 'common.done' : 'house.edit');
  return `<button type="button" class="btn house-edit${s.houseEdit ? ' is-on' : ''}" aria-pressed="${Boolean(s.houseEdit)}" ${act('house-edit')}>${icon('edit')}<span>${label}</span></button>`;
}

export function houseEditor(c, shown) {
  const { s, t, cfg } = c;
  if (!s.houseEdit || s.locked || !canEditConfig(s)) return '';
  const h = cfg.house;
  const choice = (key) => `<div><p class="field-label">${t(`house.${key}`)}</p>
    ${seg(t(`house.${key}`), HOUSE_CHOICES[key].map((v) => ({ label: key === 'roof' ? t(`house.roof.${v}`) : c.f.num(v), on: h[key] === v, attrs: act('house', key, String(v)) })))}</div>`;
  return `<div class="editor house-editor" role="group" aria-label="${t('house.title')}">
    <div class="editor-head"><h2>${t('house.title')}</h2><button type="button" class="btn btn-solid" ${act('house-edit', 'done')}><span>${t('common.done')}</span></button></div>
    <p class="muted">${t('house.hint')}</p>
    ${s.layout === 'phone' ? `<div class="property-art">${propertyArt(t('energy.artLabel'), h, shown, false)}</div>` : ''}
    <div class="house-choices">${choice('floors')}${choice('roof')}
      <div><p class="field-label">${t('house.view')}</p><div class="btn-row"><button type="button" class="btn" ${act('house', 'turn')}>${icon('auto')}<span>${t('house.turn')}</span></button></div></div></div>
    ${plotGrid(c, shown)}</div>`;
}
