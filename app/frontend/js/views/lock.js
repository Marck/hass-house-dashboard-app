// Child lock: the PIN pad. The lock control itself is in parts.js (lockControl).
import { icon } from '../icons.js';
import { PIN_LENGTH } from '../lock.js';
import { act, sheetBar } from './parts.js';

export function pinPad(c) {
  const { s, t } = c;
  const dots = Array.from({ length: PIN_LENGTH }, (_, i) => `<i class="${i < s.pinEntry.length ? 'is-on' : ''}"></i>`).join('');
  const key = (digit) => `<button type="button" class="pin-key" ${act('pin-digit', String(digit))}>${digit}</button>`;
  return `<div class="sheet-backdrop" data-action="pin-cancel"></div>
    <div class="sheet pinpad" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
      ${sheetBar(c, 'pin-cancel', { lock: false, handle: false })}
      <h2 id="sheet-title">${t('lock.enterPin')}</h2>
      <p class="pin-dots" role="status" aria-label="${t('lock.pinProgress', { n: s.pinEntry.length, total: PIN_LENGTH })}">${dots}</p>
      <div class="pin-keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(key).join('')}
        <span></span>${key(0)}<button type="button" class="pin-key is-plain" aria-label="${t('lock.pinBack')}" ${act('pin-back')}>${icon('back')}</button></div>
    </div>`;
}
