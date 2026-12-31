// The washing machine, the dryer and the dishwasher on the home screen, and which ones, in the settings.
import { esc } from '../util.js';
import { icon } from '../icons.js';
import { MACHINES_MAX, machineName } from '../machines.js';
import { act, cardHead, canEditConfig, eyebrow, select, sinceText } from './parts.js';

const ICONS = { washer: 'washer', dryer: 'dryer', dishwasher: 'dishes' };
const calledOf = ({ t }, m) => (m.kind ? t(`machine.${m.kind}`) : esc(m.name));

/** What it does now, in words. */
function doing({ t, f }, m) {
  if (m.state === 'other') return esc(m.text);
  if (m.state === 'running' && m.watts !== undefined) return t('machine.running.watts', { watts: f.unit(m.watts, 'W') });
  if (['running', 'done'].includes(m.state) && m.since) return t(`machine.${m.state}.since`, { at: sinceText(f, m.since) });
  return t(`machine.${m.state}`);
}

/** Solar power that is left over, with what to do with it. */
export const sunHint = ({ d, t, f }) => (d.sunLeft && d.sunLeft.on ? t('sun.left.hint', { watts: f.unit(d.sunLeft.watts / 1000, 'kW', 1) }) : '');

export function machinesCard(c) {
  const { s, d, t } = c;
  const all = d.machines || [];
  if (!all.length) {
    return s.edit && canEditConfig(s) ? `<section class="card mini">${cardHead('washer', t('machine.title'))}<p class="muted">${t('machine.none')}</p>
      <div class="btn-row"><button type="button" class="btn" ${act('settings', 'machines')}>${icon('gear')}<span>${t('machine.choose')}</span></button></div></section>` : '';
  }
  const busy = all.filter((m) => m.state !== 'idle');
  const rows = busy.map((m) => `<li class="is-${m.state}">${icon(ICONS[m.kind || m.icon] || 'plug')}<span><b>${calledOf(c, m)}</b><small>${doing(c, m)}</small></span>${['running', 'done'].includes(m.state) ? `<i class="dot is-${m.state === 'running' ? 'ok' : 'warn'}"></i>` : ''}</li>`).join('');
  const off = all.length - busy.length;
  const hint = off ? sunHint(c) : ''; // only when there is one to start
  return `<section class="card mini" id="card-machines">${cardHead('washer', t('machine.title'))}
    ${rows ? `<ul class="state-list machine-list">${rows}</ul>` : `<p class="muted">${t('machine.allOff')}</p>`}
    ${hint ? `<p class="note-line sun-line">${icon('sun')}<span>${hint}</span></p>` : ''}</section>`;
}

/** Settings: the machines of the card. Found by themselves until the household chooses. */
export function machineSettings(c) {
  const { d, cfg, t, tn, f } = c;
  const own = Array.isArray(cfg.machines);
  const list = d.machines || [];
  const rows = list.map((m) => `<li class="tile ed-row"><span class="ic-box">${icon(ICONS[m.kind || m.icon] || 'plug')}</span>
      <span class="ed-name"><b>${calledOf(c, m)}</b><small>${doing(c, m)}</small></span>
      <button type="button" class="icon-btn" aria-label="${t('machine.remove', { name: m.kind ? c.tx(`machine.${m.kind}`) : m.name })}" ${act('machine-remove', m.id)}>${icon('trash')}</button></li>`).join('');
  const options = [{ value: '', label: t('machine.add'), selected: true }]
    .concat((d.machineChoices || []).filter((x) => !list.some((m) => m.id === x.id)).map((x) => ({ value: x.id, label: `${esc(machineName(x.name))} (${esc(x.id)})` })));
  return `<section id="set-machines">${eyebrow(t('machine.title'), list.length ? tn('machine.count', list.length) : f.num(0))}<p class="muted">${t(own ? 'machine.hint' : 'machine.hintAuto')}</p>
    ${rows ? `<ul class="ed-list">${rows}</ul>` : ''}
    ${options.length > 1 && list.length < MACHINES_MAX ? `<div class="ed-gap">${select({ label: t('machine.add'), input: 'machine-add', options })}</div>` : ''}
    ${own ? `<div class="btn-row"><button type="button" class="btn" ${act('machine-auto')}><span>${t('machine.auto')}</span></button></div>` : ''}</section>`;
}
