import { icon, FLAGS } from '../icons.js';
import { LANGS } from '../i18n/index.js';
import { THEMES, SUN_STATES, themeChoice } from '../theme.js';
import { netViews } from '../config.js';
import { act, seg, canEditConfig, lockControl } from './parts.js';
import { editBar } from './editor.js';

const NAV = [['home', 'home'], ['energy', 'bolt'], ['network', 'network']];
const TITLES = { home: 'home.title', energy: 'energy.title', network: 'net.title' };

function langMenu({ s, t }) {
  const items = LANGS.map((lang) => {
    const on = s.lang === lang;
    const code = lang.toUpperCase();
    return `<button type="button" class="menu-item${on ? ' is-on' : ''}" aria-pressed="${on}" aria-label="${code}, ${t(`lang.name.${lang}`)}" ${act('lang', lang)}>${FLAGS[lang]}<span>${code}</span>${on ? icon('check') : ''}</button>`;
  }).join('');
  return `<div class="menu" role="group" aria-label="${t('lang.button')}">${items}</div>`;
}

function themeMenu({ s, t }) {
  const choice = themeChoice(s.theme);
  const modes = THEMES.map((id) => `<button type="button" class="menu-item mode${choice === id ? ' is-on' : ''}" role="radio" aria-checked="${choice === id}" ${act('theme', id)}>
    <span class="radio"></span><span class="mode-text"><b>${t(`theme.${id}`)}</b><small>${t(`theme.desc.${id}`)}</small></span></button>`).join('');
  let extra = '';
  if (choice === 'auto' && s.sunLive) {
    extra = `<p class="menu-note${s.sun === 'unavailable' ? ' is-warn' : ''}">${t('theme.sun.live', { state: t(`theme.sun.${s.sun}`) })}</p>
      ${s.sun === 'unavailable' ? `<p class="menu-note is-warn">${t('theme.sun.fallback')}</p>` : ''}`;
  } else if (choice === 'auto') {
    extra = `<p class="menu-note">${t('theme.sun.title')}</p>
      ${seg(t('theme.sun.title'), SUN_STATES.map((v) => ({ label: t(`theme.sun.${v}`), on: s.sun === v, attrs: act('sun', v) })), 'seg-full')}
      ${s.sun === 'unavailable' ? `<p class="menu-note is-warn">${t('theme.sun.fallback')}</p>` : ''}`;
  }
  return `<div class="menu menu-wide"><p class="menu-title">${t('theme.title')}</p>
    <div role="radiogroup" aria-label="${t('theme.title')}">${modes}</div>${extra}</div>`;
}

export function shell(c, body, overlay) {
  const { s, cfg, t } = c;
  // The network screen exists only while a network source is configured.
  const nav = NAV.filter(([id]) => id !== 'network' || netViews(cfg).length)
    .map(([id, ic]) => `<a class="seg-item${s.view === id ? ' is-on' : ''}" href="#/${id}"${s.view === id ? ' aria-current="page"' : ''} data-fid="nav:${id}">${icon(ic)}<span>${t(`nav.${id}`)}</span></a>`).join('');
  const hidden = overlay ? ' aria-hidden="true"' : '';
  // While the device is locked only the lock control stays (lockControl).
  const editLayout = canEditConfig(s) ? `<button type="button" class="btn btn-compact${s.edit ? ' is-on' : ''}" aria-pressed="${s.edit}" aria-label="${t('layout.edit')}" ${act('edit-layout')}>${icon('edit')}<span>${t('layout.edit')}</span></button>` : '';
  // A phone has no room for these two; they are the first choices in the settings there.
  const phone = s.layout === 'phone';
  const menus = phone ? '' : `<div class="menu-root" data-menu-root>
          <button type="button" class="btn" aria-haspopup="true" aria-expanded="${s.menu === 'lang'}" ${act('menu', 'lang')}>${icon('globe')}<span>${t('lang.button')}</span></button>
          ${s.menu === 'lang' ? langMenu(c) : ''}
        </div>
        <div class="menu-root" data-menu-root>
          <button type="button" class="btn btn-compact" aria-haspopup="true" aria-expanded="${s.menu === 'theme'}" aria-label="${t('theme.button')}" ${act('menu', 'theme')}>${icon('theme')}<span>${t('theme.button')}</span></button>
          ${s.menu === 'theme' ? themeMenu(c) : ''}
        </div>`;
  const actions = s.locked ? '' : `${editLayout}
        ${menus}
        <button type="button" class="icon-btn" aria-label="${t('settings.title')}" ${act('settings')}>${icon('gear')}</button>
`;
  return `<div class="page"${hidden}>
    <a class="skip" href="#main">${t('a11y.skip')}</a>
    <header class="top">
      ${phone ? `<h1 class="top-title">${t(TITLES[s.view])}</h1>` : ''}
      <nav class="seg nav" aria-label="${t('nav.label')}">${nav}</nav>
      <div class="top-actions">
        ${c.d.live ? '' : `<span class="chip chip-demo">${t('mock.badge')}</span>`}
        ${actions}${lockControl(c)}
      </div>
    </header>
    ${s.edit && !s.locked ? editBar(c) : ''}
    <main id="main" tabindex="-1">${body}</main>
  </div>${overlay}`;
}
