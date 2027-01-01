// Screen C: energy and property overview.
import { icon } from '../icons.js';
import { anchors, chipStyle, propertyArt } from '../art/property.js';
import { sparkline, socChart, rings, meter, batteryArt, columns, roundTop } from '../charts.js';
import { costBars } from '../cost-bars.js';
import { costsIn, givenCost, spanDays, spanStart, usedIn } from '../costs.js';
import { COST_PERIODS } from '../config.js';
import { esc } from '../util.js';
import { NIGHT } from '../energy-live.js';
import { act, canEditConfig, cardGrid, pageTitle, seg, weatherText, piece } from './parts.js';
import { evCard } from './ev.js';
import { houseButton, houseEditor, plotRoom } from './house.js';
import { sunHint } from './machines.js';

/**
 * Live: only what Home Assistant provides; irrigation and the generator are not live, so they are left out.
 * Without a power sensor (W) for the house or the sun, today's total (kWh) stands in, labelled as today's.
 */
function liveFlowItems({ d, t, f }) {
  const e = d.energy;
  const items = [];
  const now = (key, ic, tone, watts, kwh) => {
    if (watts !== null) items.push({ key, icon: ic, tone, value: f.unit(watts, 'W'), label: t(`energy.${key}`) });
    else if (kwh !== null && kwh !== undefined) items.push({ key, icon: ic, tone, value: f.unit(kwh, 'kWh', 1), label: t(`energy.${key}Today`) });
  };
  now('house', 'home', 'blue', e.house, e.today.consumed);
  now('solar', 'sun', 'amber', e.solar, e.today.solar);
  if (e.battery && e.battery.soc !== null) {
    items.push({ key: 'battery', icon: 'battery', tone: 'teal', value: f.pct(e.battery.soc), label: e.battery.power === null ? t('battery.title') : t(e.battery.power < 0 ? 'energy.charging' : 'energy.discharging', { watts: f.unit(Math.abs(e.battery.power), 'W') }) });
  }
  return items;
}

/** The values shown as callouts on the artwork, and as tiles on phones. */
function flowItems(c) {
  const { d, t, f } = c;
  if (d.energy.live) return liveFlowItems(c);
  const e = d.energy;
  const zone = (z) => ({
    key: z.id, icon: 'drop', tone: 'blue', value: t(z.nameKey),
    label: t(d.irrigation.running === z.id ? 'irr.running' : 'energy.idle'), slim: true,
  });
  return [
    { key: 'house', icon: 'home', tone: 'blue', value: f.unit(e.house, 'W'), label: t('energy.house') },
    { key: 'solar', icon: 'sun', tone: 'amber', value: f.unit(e.solar, 'W'), label: t('energy.solar') },
    { key: 'battery', icon: 'battery', tone: 'teal', value: f.pct(e.battery.soc), label: t('energy.charging', { watts: f.unit(e.battery.power, 'W') }) },
    { key: 'generator', icon: 'bolt', tone: 'red', value: t(`energy.generator.${e.generator}`), label: t('energy.generator') },
    zone(d.irrigation.zones[0]),
    zone(d.irrigation.zones[1]),
  ];
}

/** The card that says more about a value on the drawing. */
const CARD_OF = { house: 'consumption', solar: 'balance', battery: 'battery' };

/** A value on the drawing: a button when its card is on the screen, else only the value. */
function callout(c, item, style) {
  const card = CARD_OF[item.key];
  const leads = card && c.cfg.cards.energy.includes(card) && ENERGY_CARDS[card](c);
  const [tag, extra] = leads ? ['button', ` type="button" ${act('flow', card)}`] : ['div', ''];
  return `<${tag} class="callout${item.slim ? ' is-slim' : ''} tone-${item.tone}"${style ? ` data-style="${style}"` : ''}${extra}>
  <span class="ic-box">${icon(item.icon)}</span><span class="callout-text"><b>${item.value}</b><small>${item.label}</small></span></${tag}>`;
}

/** The status comes first: what to do now reads before the artwork. A desktop has them side by side. */
function hero(c) {
  const { s, d, t, f } = c;
  const e = d.energy;
  const items = flowItems(c).filter((item) => !item.key.startsWith('zone_') || anchors(c.cfg.house)[item.key]);
  const art = s.layout === 'phone'
    ? `<div class="flow-grid">${items.map((item) => callout(c, item, '')).join('')}</div>`
    : `<div class="property-art">${propertyArt(t('energy.artLabel'), c.cfg.house, items.map((item) => item.key), true, plotRoom(c))}${items.map((item) => callout(c, item, chipStyle(c.cfg.house, item.key))).join('')}</div>`;
  if (e.live) {
    return `<section class="card hero">
    ${liveStatus(c)}
    <div class="hero-art"><div class="chips">${d.weather ? `<span class="chip">${weatherText(c)}</span>` : ''}${houseButton(c)}</div>${art}</div>
    ${houseEditor(c, items.map((item) => item.key))}
  </section>`;
  }
  return `<section class="card hero">
    <aside class="tile status">
      <div class="status-main">
        <header><span class="ic-box">${icon('star')}</span><h2>${t('energy.status')}</h2><time>${f.time(d.now.h, d.now.m)}</time></header>
        <h3>${t('energy.status.headline')}</h3>
        <p>${t('energy.status.body', { hz: f.num(e.frequency, 2), watts: f.unit(e.solar, 'W'), potential: f.unit(e.solarPotential, 'kW', 2) })}</p>
      </div>
      <div class="status-side">
        <div class="pair">
          <div class="tile"><small>${t('energy.free')}</small><b>≈ ${f.unit(e.free, 'kW', 2)}</b></div>
          <div class="tile"><small>${t('energy.untilSunset')}</small><b>≈ ${f.unit(e.untilSunset, 'kWh', 1)}</b></div>
        </div>
        <p class="tip">${icon('bulb')}<span>${t('energy.tip')}</span></p>
      </div>
    </aside>
    <div class="hero-art">
      <div class="chips"><span class="chip">${icon('sun')}${weatherText(c)}</span>${houseButton(c)}</div>
      ${art}
    </div>
    ${houseEditor(c, items.map((item) => item.key))}
  </section>`;
}

/** Live: today's totals from Home Assistant's statistics, each only when it is known. */
function liveStatus({ d, t, f }) {
  const x = d.energy.today;
  const b = d.energy.balance;
  const { grid } = d.energy;
  const now = grid === null || grid === undefined ? '' : `<div class="tile"><small>${t(grid < 0 ? 'energy.now.exported' : 'energy.now.imported')}</small><b>${f.unit(Math.abs(grid), 'W')}</b></div>`;
  const hint = sunHint({ d, t, f });
  const tiles = now + [
    ['energy.today.solar', x.solar], ['energy.today.imported', x.imported], ['energy.today.exported', x.exported],
    ['energy.today.forecast', b.forecastTotal],
  ].filter(([, v]) => v !== null).map(([key, v]) => `<div class="tile"><small>${t(key)}</small><b>${f.unit(v, 'kWh', 1)}</b></div>`).join('');
  return `<aside class="tile status">
      <div class="status-main">
        <header><span class="ic-box">${icon('star')}</span><h2>${t('energy.status')}</h2><time>${f.time(d.now.h, d.now.m)}</time></header>
        <h3>${t('energy.today.title')}</h3>
        ${tiles ? '' : `<p class="muted">${t('energy.today.none')}</p>`}
        ${d.energy.house === null && d.energy.solar === null ? `<p class="muted">${t(d.energy.silent ? 'energy.powerSilent' : 'energy.noPower')}</p>` : ''}
      </div>
      ${tiles ? `<div class="status-side"><div class="pair">${tiles}</div>${hint ? `<p class="tip">${icon('sun')}<span>${hint}</span></p>` : ''}</div>` : ''}
    </aside>`;
}

function liveBatteryCard({ d, t, f }) {
  const b = d.energy.battery;
  if (!b) return '';
  return `<section class="card" id="card-battery">
    <header class="card-head"><span class="ic-box">${icon('battery')}</span><h2>${t('battery.title')}</h2>${b.capacity ? `<span class="muted">${t('battery.model', { kwh: f.unit(b.capacity, 'kWh') })}</span>` : ''}</header>
    <div class="batt">
      ${b.soc === null ? '' : batteryArt(b.soc, [])}
      <div class="batt-main">
        ${b.soc === null ? '' : `<p class="big">${f.num(b.soc)}<sup>%</sup></p>`}
        ${b.power === null ? '' : `<p><span class="chip is-teal">${t(b.power < 0 ? 'battery.charging' : 'battery.discharging', { watts: f.unit(Math.abs(b.power), 'W') })}</span></p>`}
      </div>
    </div>
  </section>`;
}

function batteryCard(c) {
  if (c.d.energy.live) return liveBatteryCard(c);
  const { d, t, f } = c;
  const b = d.energy.battery;
  return `<section class="card" id="card-battery">
    <header class="card-head"><span class="ic-box">${icon('battery')}</span><h2>${t('battery.title')}</h2><span class="muted">${t('battery.model', { kwh: f.unit(b.capacity, 'kWh') })}</span></header>
    <div class="batt">
      ${batteryArt(b.soc, [75, b.startAt])}
      <div class="batt-main">
        <p class="big">${f.num(b.soc)}<sup>%</sup></p>
        <p>${t('battery.stored', { stored: f.num(b.stored, 1), capacity: f.unit(b.usable, 'kWh', 1) })}</p>
        <p class="muted">${t('battery.health', { pct: f.pct(b.health), kwh: f.unit(b.capacity, 'kWh') })}</p>
        <p><span class="chip is-teal">↑ ${t('battery.charging', { watts: f.unit(b.power, 'W') })}</span></p>
        <div class="pair">
          <div class="tile"><small>${t('battery.lasts')}</small><b>${t('battery.lastsValue', { d: f.num(b.lastsDays), h: f.num(b.lastsHours) })}</b></div>
          <div class="tile"><small>${t('battery.temp')}</small><b>${f.unit(b.temp, '°C')}</b></div>
        </div>
      </div>
    </div>
    <div class="chart-head"><b>${t('battery.today')}</b><span class="muted">${t('battery.generatorAt', { pct: f.pct(b.startAt) })}</span></div>
    ${socChart(b.history, b.historyUntil, b.startAt, { label: t('battery.chartLabel', { pct: f.pct(b.soc) }) })}
    <div class="axis" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
  </section>`;
}

const row = (cls, title, sub, value) => `<li><i class="dot ${cls}"></i><span><b>${title}</b><small>${sub}</small></span><strong>${value}</strong></li>`;
const nightRow = (b, t, f) => row('is-purple', t('balance.night'), t('balance.nightSub', { from: f.time(NIGHT.from, 0), to: f.time(NIGHT.to, 0) }), f.unit(b.night, 'kWh', 1));

function liveBalanceCard({ d, t, f }) {
  const b = d.energy.balance;
  const rows = [
    b.autarky !== null && row('is-teal', t('balance.autarky'), t('balance.autarkyLive', { own: f.num(b.own, 1), total: f.unit(b.consumed, 'kWh', 1) }), f.pct(b.autarky)),
    b.solarUsed !== null && row('is-amber', t('balance.solarUsed'), t('balance.solarUsedLive', { own: f.num(b.solarHome, 1), total: f.unit(d.energy.today.solar, 'kWh', 1) }), f.pct(b.solarUsed)),
    b.forecastPct !== null && row('is-blue', t('balance.forecast'), t('balance.forecastSub', { done: f.num(d.energy.today.solar, 1), total: f.unit(b.forecastTotal, 'kWh', 1) }), f.pct(b.forecastPct)),
    b.consumed !== null && row('is-muted', t('balance.consumed'), t('balance.consumedSub'), f.unit(b.consumed, 'kWh', 1)),
    b.night !== null && nightRow(b, t, f),
  ].filter(Boolean);
  if (!rows.length) return '';
  const ringList = [[b.autarky, 'is-teal'], [b.solarUsed, 'is-amber'], [b.forecastPct, 'is-blue']].filter(([v]) => v !== null).map(([value, cls]) => ({ value, cls }));
  return `<section class="card" id="card-balance">
    <header class="card-head"><span class="ic-box">${icon('ring')}</span><h2>${t('balance.title')}</h2><span class="muted">${t('balance.until', { time: f.time(d.now.h, d.now.m) })}</span></header>
    <div class="balance">
      ${ringList.length ? `<div class="rings-wrap">${rings(ringList, { label: t('balance.chartLabel') })}
        ${b.autarky !== null ? `<p class="rings-center"><b>${f.num(b.autarky)}<sup>%</sup></b><span class="sr-only">${t('balance.selfSufficient')}</span></p>` : ''}</div>` : ''}
      <ul class="balance-list">${rows.join('')}</ul>
    </div>
  </section>`;
}

function balanceCard(c) {
  if (c.d.energy.live) return liveBalanceCard(c);
  const { d, t, f } = c;
  const b = d.energy.balance;
  return `<section class="card" id="card-balance">
    <header class="card-head"><span class="ic-box">${icon('ring')}</span><h2>${t('balance.title')}</h2><span class="muted">${t('balance.until', { time: f.time(d.now.h, d.now.m) })}</span></header>
    <div class="balance">
      <div class="rings-wrap">${rings([{ value: b.autarky, cls: 'is-teal' }, { value: b.solarUsed, cls: 'is-amber' }, { value: b.forecastPct, cls: 'is-blue' }], { label: t('balance.chartLabel') })}
        <p class="rings-center"><b>${f.num(b.autarky)}<sup>%</sup></b><span class="sr-only">${t('balance.selfSufficient')}</span></p></div>
      <ul class="balance-list">
        ${row('is-teal', t('balance.autarky'), t('balance.autarkySub'), f.pct(b.autarky))}
        ${row('is-amber', t('balance.solarUsed'), t('balance.solarUsedSub', { kwh: f.unit(b.curtailed, 'kWh', 1) }), f.pct(b.solarUsed))}
        ${row('is-blue', t('balance.forecast'), t('balance.forecastSub', { done: f.num(b.forecastDone, 1), total: f.unit(b.forecastTotal, 'kWh', 1) }), f.pct(b.forecastPct))}
        ${row('is-muted', t('balance.consumed'), t('balance.consumedSub'), f.unit(b.consumed, 'kWh', 1))}
        ${nightRow(b, t, f)}
      </ul>
    </div>
  </section>`;
}

function liveConsumptionCard({ d, t, f }) {
  const e = d.energy;
  const top = e.consumption.top;
  if (e.house === null && e.consumption.today === null && !top.length) return '';
  const max = Math.max(...top.map((x) => x.kwh), 0.001) * 1.2;
  return `<section class="card" id="card-consumption">
    <header class="card-head"><span class="ic-box">${icon('home')}</span><h2>${t('cons.title')}</h2></header>
    ${e.house === null ? '' : `<p class="big">${f.num(e.house)}<sup>W</sup></p>`}
    ${e.consumption.today === null ? '' : `<p class="muted">${t('cons.todayLive', { kwh: f.unit(e.consumption.today, 'kWh', 1) })}</p>`}
    ${top.length ? `<p class="muted">${t('cons.topToday')}</p><ul class="meter-list">${top.map((x) => `<li><span>${esc(x.name)}</span><b>${f.unit(x.kwh, 'kWh', 2)}</b>${meter(x.kwh, max)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

/** Gas and water today, from the Energy settings. */
function utilitiesCard({ d, t, f }) {
  const u = d.utilities;
  if (!u) return '';
  const tile = (key, ic, today, unit, extra = '') => `<div class="tile"><small>${icon(ic)} ${t(key)}</small><b>${today === null ? t('state.unavailable') : f.unit(today, unit, unit === 'm³' ? 2 : 1)}</b>${extra}</div>`;
  const flow = u.water && u.water.flow ? `<small>${t('util.flow', { value: f.num(u.water.flow.value, 1), unit: esc(u.water.flow.unit) })}</small>` : '';
  return `<section class="card" id="card-utilities">
    <header class="card-head"><span class="ic-box">${icon('drop')}</span><h2>${t('util.title')}</h2><span class="muted">${t('util.today')}</span></header>
    <div class="pair">${u.gas ? tile('util.gas', 'flame', u.gas.today, u.gas.unit) : ''}${u.water ? tile('util.water', 'drop', u.water.today, u.water.unit, flow) : ''}</div>
  </section>`;
}

const COST_DOTS = { power: 'is-blue', feed: 'is-teal', fee: 'is-muted', gas: 'is-amber', water: 'is-blue', fixed: 'is-muted' };

/** The days a span covers until now: "24 November", "1 to 24 November" or "1 Jan to 24 Nov 2026". */
export function spanText({ t, f }, span, now) {
  const one = spanDays(span, now) === 1;
  if (span !== 'year') return one ? f.date(now) : t('costs.range', { from: '1', to: f.date(now) });
  const to = `${f.date(now, 'short')} ${now.getFullYear()}`;
  return one ? to : t('costs.range', { from: f.date(spanStart(span, now), 'short'), to });
}

/** What went into an amount: the kWh or m³ of the span, from which day when that is later, and whether one price counts for all of it. */
function costUse({ d, cfg, t, tn, f }, item, span, now) {
  const { slot, only, since } = item;
  if (only) return t(`costs.only.${only}`);
  if (slot === 'fixed' || (slot === 'fee' && givenCost(d, cfg.costs.fee).per !== 'kwh')) return span === 'day' ? t('costs.fixedSub') : tn('costs.fixedDays', spanDays(span, now));
  const used = usedIn(d, slot, span);
  // Costs that began later than their meter: its kWh are of more days than the amount.
  const same = used && Number.isFinite(used.value) && used.since === since;
  return [same && f.unit(used.value, used.unit, used.unit === 'm³' ? 2 : 1), since && t('costs.since', { date: f.date(since, 'short') }), item.now && t('costs.priceNow')].filter(Boolean).join(', ');
}

/** The days or months before as bars, under the amount (cost-bars.js). Tap one, or step to it, and it says what it cost. */
function costChart(c, span, now, currency) {
  const { s, d, cfg, t, f } = c;
  const got = costBars(d, cfg, span, now);
  if (!got) return '';
  const { bars, mean, past } = got;
  const money = (b) => (b.value === null ? t('state.unavailable') : `<b>${f.money(b.value, currency)}</b>${b.since ? ` ${t('costs.since', { date: f.date(b.since, 'short') })}` : ''}`);
  const on = bars[s.costBar] ? s.costBar : null;
  const name = ({ at, running }) => {
    if (span === 'day') return running ? t('costs.span.day') : `${f.weekday(at.getDay())} ${f.date(at, 'short')}`;
    return span === 'month' ? `${f.month(at)} ${at.getFullYear()}` : f.month(at);
  };
  const say = () => {
    if (on !== null) {
      const { ahead, before } = bars[on];
      const last = before ? `${t('costs.bars.before')} ${money(before)}` : '';
      return `${name(bars[on])}${ahead ? '' : `: ${money(bars[on])}`}${last && `, ${last}`}`;
    }
    if (mean !== null) return f.rich('costs.bars.mean', { money: f.money(mean, currency) });
    return past ? `${f.rich('costs.bars.past', { money: f.money(past.value, currency) })} (${spanText(c, span, past.end)})` : t('costs.bars.tap');
  };
  // The buttons pass by what is not known, and the running one: that is the amount above.
  const stops = bars.flatMap((b, i) => ((b.value !== null && !b.running) || (b.before && b.before.value !== null) ? [i] : []));
  const back = stops.filter((i) => on === null || i < on).pop();
  const next = on === null ? undefined : stops.find((i) => i > on);
  const step = (to, off, key, name) => `<button type="button" class="icon-btn is-small" aria-label="${t(key)}" ${act('cost-bar', to === undefined ? '' : String(to))}${off ? ' disabled' : ''}>${icon(name)}</button>`;
  const label = t(`costs.bars.${span}`);
  const drawn = bars.map((b) => ({ value: b.value, part: Boolean(b.running || b.since), before: b.before && { value: b.before.value, part: Boolean(b.before.since) } }));
  const top = roundTop(Math.max(0, ...drawn.flatMap((b) => [b.value, b.before ? b.before.value : null]).filter(Number.isFinite)));
  const under = span === 'day'
    ? `<div class="col-ends" aria-hidden="true"><span>${f.date(bars[0].at, 'short')}</span><span>${f.date(bars[15].at, 'short')}</span><span>${t('costs.span.day')}</span></div>`
    : `<div class="chart-days" aria-hidden="true">${bars.map((b) => `<span>${f.month(b.at, 'narrow')}</span>`).join('')}</div>`;
  const years = span === 'year' ? `<span class="col-key"><i class="is-before"></i>${now.getFullYear() - 1}<i></i>${now.getFullYear()}</span>` : '';
  return `<div class="cost-bars">
    <p class="col-head"><span>${label}</span>${years}${top ? `<span>${f.money(top, currency, Number.isInteger(top) ? 0 : 2)}</span>` : ''}</p>
    ${columns(drawn, { on, label: `${t('costs.title')}, ${label}`, tap: (i) => act('cost-bar', String(i)) })}${under}
    <div class="col-step">${step(back, back === undefined, 'costs.bars.back', 'back')}<p aria-live="polite">${say()}</p>${step(next, on === null, 'costs.bars.next', 'chevron')}</div>
  </div>`;
}

/** What today, this month or this year cost. Only with an amount from Home Assistant; while the layout is edited it says how to get one. */
function costsCard(c) {
  const { s, d, cfg, t, f } = c;
  const now = d.countedAt || new Date(); // the day the amounts are of
  const span = COST_PERIODS.includes(s.costSpan) ? s.costSpan : 'day';
  const costs = costsIn(d, cfg, span, now);
  if (!costs && !s.edit) return '';
  const gear = canEditConfig(s) ? `<button type="button" class="icon-btn is-small" aria-label="${t('costs.configure')}" ${act('settings', 'costs')}>${icon('gear')}</button>` : '';
  const head = `<header class="card-head"><span class="ic-box">${icon('coins')}</span><h2>${t('costs.title')}</h2>${costs ? `<span class="muted">${spanText(c, span, now)}</span>` : ''}${gear}</header>`;
  if (!costs) return `<section class="card" id="card-costs">${head}<p class="muted">${t('costs.empty')}</p></section>`;
  const money = (v) => (v === null ? t('state.unavailable') : f.money(v, costs.currency));
  const rows = costs.rows.map((item) => row(COST_DOTS[item.slot], t(`costs.${item.slot}`), costUse(c, item, span, now), item.only ? '-' : money(item.value)));
  const spans = COST_PERIODS.map((p) => ({ label: t(`costs.span.${p}`), on: p === span, attrs: act('cost-span', p) }));
  return `<section class="card" id="card-costs">${head}
    ${seg(t('costs.span'), spans, 'seg-full')}
    ${costs.total === null ? '' : `<p class="big">${money(costs.total)}</p>`}
    <ul class="balance-list">${rows.join('')}</ul>
    ${costChart(c, span, now, costs.currency)}
    ${costs.rows.some((r) => r.since) ? `<p class="muted">${t('costs.partly')}</p>` : ''}
    ${costs.rows.every((r) => r.slot !== 'fixed') ? `<p class="muted">${t('costs.useOnly')}</p>` : ''}
  </section>`;
}

function consumptionCard(c) {
  if (c.d.energy.live) return liveConsumptionCard(c);
  const { d, t, f } = c;
  const e = d.energy;
  const max = Math.max(...e.consumption.top.map((x) => x.watts)) * 1.6;
  const top = e.consumption.top.map((x) => `<li><span>${t(x.nameKey)}</span><b>${f.unit(x.watts, 'W')}</b>${meter(x.watts, max)}</li>`).join('');
  return `<section class="card" id="card-consumption">
    <header class="card-head"><span class="ic-box">${icon('home')}</span><h2>${t('cons.title')}</h2></header>
    <p class="big">${f.num(e.house)}<sup>W</sup></p>
    <p class="muted">${t('cons.today', { kwh: f.unit(e.consumption.today, 'kWh', 1), base: f.unit(e.consumption.base, 'W') })}</p>
    ${sparkline(e.consumption.series, { w: 320, h: 90, lo: 0, label: t('cons.chartLabel') })}
    <ul class="meter-list">${top}</ul>
  </section>`;
}

const ENERGY_CARDS = { battery: batteryCard, balance: balanceCard, costs: costsCard, consumption: consumptionCard, utilities: utilitiesCard, ev: evCard };

export function energyView(c) {
  const { t } = c;
  return `<div class="page-head"><div>${pageTitle(c)}<p class="lead">${t(c.d.live ? 'energy.leadLive' : 'energy.lead')}</p></div></div>
    ${piece(c, 'energy/house', () => hero(c), 'card is-lead')}
    ${cardGrid(c, 'energy', ENERGY_CARDS, 'grid-energy')}`;
}
