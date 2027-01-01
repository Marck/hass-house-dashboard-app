import en from './en.js';
import nl from './nl.js';
import { esc } from '../util.js';

export const LANGS = ['en', 'nl'];
export const dictionaries = { en, nl };

const LOCALES = { en: 'en-GB', nl: 'nl-NL' };

/** Keys that were requested but not found. Tests assert this stays empty. */
export const missing = new Set();

function lookup(lang, key) {
  const value = dictionaries[lang][key];
  if (value === undefined) {
    missing.add(`${lang}:${key}`);
    return `[${key}]`;
  }
  return value;
}

const fill = (text, params, wrap) => text.replace(/\{(\w+)\}/g, (match, name) => (name in params ? wrap(params[name]) : match));

/**
 * Build the translation and formatting helpers for one language.
 * t and tn return HTML-escaped text, tx returns raw text for use as a
 * parameter of another call, rich wraps parameters in <b>.
 */
export function createI18n(lang) {
  const locale = LOCALES[lang];
  const formats = {};
  const num = (value, digits = 0) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '-'; // unknown, never NaN or Infinity
    if (!formats[digits]) {
      formats[digits] = new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits });
    }
    return formats[digits].format(value);
  };
  const plural = new Intl.PluralRules(locale);
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
  const day = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const wholeDay = new Intl.DateTimeFormat(locale, { weekday: 'long' });
  const dates = Object.fromEntries(['long', 'short'].map((month) => [month, new Intl.DateTimeFormat(locale, { day: 'numeric', month })]));
  const months = Object.fromEntries(['long', 'narrow'].map((month) => [month, new Intl.DateTimeFormat(locale, { month })]));

  // A moment that is not known is a dash: Intl throws on it, and that would take the card along.
  const moment = (format, at) => ((typeof at === 'number' || at instanceof Date) && Number.isFinite(Number(at)) ? format.format(at) : '-');

  // A key can also be a literal name from Home Assistant ({ text }), shown as is.
  const tx = (key, params = {}) => (key && typeof key === 'object' ? String(key.text) : fill(lookup(lang, key), params, String));
  const t = (key, params = {}) => esc(tx(key, params));
  const tn = (key, count, params = {}) => t(`${key}.${plural.select(count)}`, { n: num(count), ...params });
  const rich = (key, params = {}) => fill(esc(lookup(lang, key)), params, (value) => `<b>${esc(value)}</b>`);

  return {
    lang,
    locale,
    t,
    tx,
    tn,
    rich,
    num,
    temp: (value, digits = 1) => `${num(value, digits)}°`,
    unit: (value, unit, digits = 0) => `${num(value, digits)}\u00a0${unit}`,
    pct: (value, digits = 0) => `${num(value, digits)}%`,
    /** An amount in the currency the entity reports; never a fixed currency. A price can need more than two `digits`, a scale none. */
    money: (value, currency, digits = 2) => {
      if (!Number.isFinite(value)) return '-';
      const options = { minimumFractionDigits: Math.min(2, digits), maximumFractionDigits: digits };
      try {
        return new Intl.NumberFormat(locale, { style: 'currency', currency, ...options }).format(value);
      } catch (err) {
        const text = new Intl.NumberFormat(locale, options).format(value);
        return currency ? `${text} ${currency}` : text;
      }
    },
    // 4 January 2026 is a Sunday, which makes weekday(0) Sunday.
    time: (hours, minutes) => moment(clock, new Date(2026, 0, 4, hours, minutes)),
    weekday: (index) => moment(day, new Date(2026, 0, 4 + index)),
    weekdayLong: (index) => moment(wholeDay, new Date(2026, 0, 4 + index)),
    /** A moment in the dashboard's language, whatever the browser's is: 31-12-2026 19:08. */
    stamp: (at) => moment(new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }), at),
    /** A day and its month: 24 November, or 24 Nov (`month` short). */
    date: (at, month = 'long') => moment(dates[month], at),
    /** A month by its name, or by its first letter (`width` narrow). */
    month: (at, width = 'long') => moment(months[width], at),
  };
}
