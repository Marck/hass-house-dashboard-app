import { piece, sheetPiece } from './parts.js';
import { shell } from './shell.js';
import { homeView } from './home.js';
import { energyView } from './energy.js';
import { networkView } from './network.js';
import { roomSheet } from './room.js';
import { roomConfigSheet, settingsSheet } from './editor.js';
import { pinPad } from './lock.js';
import { pin6Pad } from './tablet.js';
import { groupSheet } from './music.js';
import { leaveSheet } from './leave.js';
import { timerSheet } from './timer.js';
import { onboardSheet } from './onboard.js';

export const VIEWS = { home: homeView, energy: energyView, network: networkView };

/** What is open over the page, as [name, draw]; nothing when only the page shows. */
function overlayOf(c) {
  const { s, d } = c;
  if (s.pin6) return ['pin6', () => pin6Pad(c)];
  if (s.pinPad) return ['pin', () => pinPad(c)];
  if (s.onboard && !s.locked) return ['setup', () => onboardSheet(c)];
  if (s.settings && !s.locked) return ['settings', () => settingsSheet(c)];
  if (s.grouping) return ['speakers', () => groupSheet(c)];
  if (s.leaving) return ['leave', () => leaveSheet(c)];
  if (s.timing) return ['timer', () => timerSheet(c)];
  if (s.room && d.rooms[s.room]) return s.roomCfg && !s.locked ? ['room settings', () => roomConfigSheet(c, s.room)] : ['room', () => roomSheet(c, s.room)];
  return null;
}

/** Render the whole app for a context { s, d, cfg, t, tx, tn, rich, f }. The navigation stays, whatever fails in the page or the sheet. */
export function appView(c) {
  const { view } = c.s;
  const overlay = overlayOf(c);
  return shell(c, piece(c, view, () => VIEWS[view](c)), overlay ? sheetPiece(c, ...overlay) : '');
}

/** Build the render context from state, data, an i18n instance and the configuration. */
export const context = (s, d, i18n, cfg) => ({ s, d, cfg, t: i18n.t, tx: i18n.tx, tn: i18n.tn, rich: i18n.rich, f: i18n });
