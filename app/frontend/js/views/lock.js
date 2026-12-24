// Child lock: the PIN pad, and how blocked controls look. The lock control itself is in parts.js (lockControl).
import { icon } from '../icons.js';
import { PIN_LENGTH, isBlocked } from '../lock.js';
import { act, sheetBar } from './parts.js';

/**
 * While the device is locked, every control that would only answer "locked" says so before the tap: dimmed
 * (app.css), aria-disabled and with a small lock. The same rule as the guard on the tap itself (isBlocked).
 */
export function markBlocked(scope, { lock, locked }) {
  if (!locked) return;
  scope.querySelectorAll('[data-action], [data-input]').forEach((el) => {
    if (!isBlocked(lock, locked, el.getAttribute('data-action') || el.getAttribute('data-input'))) return;
    el.setAttribute('aria-disabled', 'true');
    // The target slider is invisible, over a picture of a thermometer: its handle there is dimmed.
    if (el.matches('.thermo-input')) el.parentElement.classList.add('is-blocked');
    const at = el.querySelector('.toggle-knob') || (el.matches('.btn, .icon-btn, .light') ? el : null);
    if (at) at.insertAdjacentHTML('beforeend', `<span class="lock-mark" aria-hidden="true">${icon('lock')}</span>`);
  });
}

export function pinPad(c) {
  const { s, t } = c;
  const dots = Array.from({ length: PIN_LENGTH }, (_, i) => `<i class="${i < s.pinEntry.length ? 'is-on' : ''}"></i>`).join('');
  const key = (digit) => `<button type="button" class="pin-key" ${act('pin-digit', String(digit))}>${digit}</button>`;
  return `<div class="sheet-backdrop" data-action="pin-cancel"></div>
    <div class="sheet pinpad" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      ${sheetBar(c, 'pin-cancel', { lock: false, handle: false })}
      <h2 id="sheet-title">${t('lock.enterPin')}</h2>
      <p class="pin-dots${s.pinWrong ? ' is-wrong' : ''}" role="status" aria-label="${t('lock.pinProgress', { n: s.pinEntry.length, total: PIN_LENGTH })}">${dots}</p>
      <div class="pin-keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(key).join('')}
        <span></span>${key(0)}<button type="button" class="pin-key is-plain" aria-label="${t('lock.pinBack')}" ${act('pin-back')}>${icon('erase')}</button></div>
    </div>`;
}
