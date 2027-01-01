// Lightweight SVG chart builders. They return markup strings and use CSS
// classes for colour, so both themes and a strict CSP work without inline styles.
import { clamp } from './util.js';

function scale(values, w, h, pad, lo, hi) {
  const min = lo ?? Math.min(...values);
  const max = hi ?? Math.max(...values);
  const span = max - min || 1;
  const step = (w - pad * 2) / Math.max(1, values.length - 1);
  return values.map((v, i) => [pad + i * step, h - pad - ((v - min) / span) * (h - pad * 2)]);
}

const toPath = (points) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');

export function sparkline(values, { w = 300, h = 80, lo, hi, cls = '', label = '' } = {}) {
  const points = scale(values, w, h, 8, lo, hi);
  const [lx, ly] = points[points.length - 1];
  return `<svg class="chart ${cls}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">
    <path class="chart-line" d="${toPath(points)}"/>
    <circle class="chart-halo" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="12"/>
    <circle class="chart-dot" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="4"/>
  </svg>`;
}

/** A day as a line, with a gap where nothing was measured (null). `least`: the smallest range that fills the height. */
export function dayLine(values, { label = '', least = 1 } = {}) {
  const [w, h, pad] = [480, 64, 5];
  const known = values.filter((v) => v !== null);
  const [lo, hi] = [Math.min(...known), Math.max(...known)];
  const span = Math.max(hi - lo, least);
  const base = (lo + hi) / 2 - span / 2;
  const at = (v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - pad - ((v - base) / span) * (h - pad * 2)).toFixed(1)}`;
  const d = values.map((v, i) => (v === null ? '' : `${i && values[i - 1] !== null ? 'L' : 'M'}${at(v, i)}`)).join('');
  return `<svg class="chart chart-day" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${label}"><path class="chart-line" d="${d}" vector-effect="non-scaling-stroke"/></svg>`;
}

/** Ping history with a dashed reference line. */
export function pingChart(values, limit, { label = '', limitLabel = '' } = {}) {
  const w = 900;
  const h = 150;
  const hi = Math.max(limit * 1.3, ...values);
  const points = scale(values, w, h, 6, 0, hi);
  const ly = h - 6 - (limit / hi) * (h - 12);
  return `<svg class="chart chart-wide" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="${label}">
    <path class="chart-ref" d="M0,${ly.toFixed(1)}H${w}" vector-effect="non-scaling-stroke"/>
    <path class="chart-line" d="${toPath(points)}" vector-effect="non-scaling-stroke"/>
  </svg><span class="chart-ref-label">${limitLabel}</span>`;
}

/** State of charge over a day: area up to "now" plus a dashed threshold. */
export function socChart(values, until, threshold, { label = '' } = {}) {
  const w = 720;
  const h = 130;
  const y = (v) => h - 6 - (v / 100) * (h - 12);
  const xEnd = (until / 24) * w;
  const points = values.map((v, i) => [(i / (values.length - 1)) * xEnd, y(v)]);
  const [lx, ly] = points[points.length - 1];
  const line = toPath(points);
  return `<svg class="chart chart-soc" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}">
    <defs><linearGradient id="soc-fill" x1="0" y1="0" x2="0" y2="1"><stop class="stop-teal-a" offset="0"/><stop class="stop-teal-b" offset="1"/></linearGradient></defs>
    <path class="chart-area" fill="url(#soc-fill)" d="${line}L${lx.toFixed(1)},${h}L0,${h}Z"/>
    <path class="chart-threshold" d="M0,${y(threshold).toFixed(1)}H${w}"/>
    <path class="chart-line" d="${line}"/>
    <circle class="chart-halo" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="16"/>
    <circle class="chart-dot" cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="5"/>
  </svg>`;
}

/** Concentric progress rings. rings: [{ value 0..100, cls }]. */
export function rings(rings, { label = '' } = {}) {
  const size = 220;
  const c = size / 2;
  const body = rings.map((ring, i) => {
    const r = 96 - i * 24;
    const len = 2 * Math.PI * r;
    const part = (clamp(ring.value, 0, 100) / 100) * len;
    return `<circle class="ring-track" cx="${c}" cy="${c}" r="${r}"/>
      <circle class="ring-value ${ring.cls}" cx="${c}" cy="${c}" r="${r}" stroke-dasharray="${part.toFixed(1)} ${len.toFixed(1)}" transform="rotate(-90 ${c} ${c})"/>`;
  }).join('');
  return `<svg class="rings" viewBox="0 0 ${size} ${size}" role="img" aria-label="${label}">${body}</svg>`;
}

/** Weekly outage bars. A day without outages gets a short dash instead of a bar. */
export function outageBars(values, labels) {
  const w = 420;
  const h = 80;
  const max = Math.max(1, ...values);
  const slot = w / values.length;
  const bars = values.map((v, i) => {
    const x = i * slot + slot / 2;
    if (!v) return `<rect class="bar-none" x="${(x - 16).toFixed(1)}" y="${h - 8}" width="32" height="4" rx="2"/>`;
    const bh = 14 + (v / max) * 44;
    return `<rect class="bar-out" x="${(x - 16).toFixed(1)}" y="${(h - 4 - bh).toFixed(1)}" width="32" height="${bh.toFixed(1)}" rx="8"/>`;
  }).join('');
  // The days are text of the page, so they stay readable however narrow the chart is.
  const days = labels.map((l) => `<span>${l}</span>`).join('');
  return `<svg class="chart chart-bars" viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false">${bars}</svg><div class="chart-days" aria-hidden="true">${days}</div>`;
}

const STEPS = [1, 2, 3, 4, 5, 6, 8, 10];
/** The round number a scale ends on: 0, or the first of 1, 2, 3 ... 10, 20, 30 ... that `v` fits under. */
export function roundTop(v) {
  if (!(v > 0)) return 0;
  const ten = 10 ** Math.floor(Math.log10(v));
  return STEPS.find((step) => step * ten >= v * 0.9999) * ten;
}

/**
 * Columns that stand on zero, or hang below it. `bars`: [{ value, part, before: { value, part } }], a value is null for
 * none; `part` is one that is not whole. `on` is the chosen one. `tap(i)`: the attributes of the strip over column i,
 * as wide as its place and as high as the chart.
 */
export function columns(bars, { on = null, label = '', tap = () => '' } = {}) {
  const w = 360;
  const h = 112;
  const all = bars.flatMap((b) => [b, b.before]).filter((b) => b && Number.isFinite(b.value)).map((b) => b.value);
  const top = roundTop(Math.max(0, ...all));
  const low = 0 - Math.max(0, ...all.map((v) => 0 - v));
  const y = (v) => 1 + ((top - v) / (top - low || 1)) * (h - 2);
  const slot = w / bars.length;
  const pair = bars.some((b) => b.before);
  const wide = Math.min(18, pair ? (slot - 6) / 2 : slot - Math.max(2, slot * 0.28));
  // Round where the value ends, flat on zero.
  const column = (b, x, cls) => {
    if (!b || !Number.isFinite(b.value) || !b.value) return '';
    const end = y(b.value);
    const r = Math.min(3, wide / 2, Math.abs(end - y(0)));
    const inside = end + (b.value > 0 ? r : 0 - r);
    return `<path class="col${cls}${b.part ? ' is-part' : ''}" d="M${x.toFixed(1)} ${y(0).toFixed(1)}V${inside.toFixed(1)}Q${x.toFixed(1)} ${end.toFixed(1)} ${(x + r).toFixed(1)} ${end.toFixed(1)}H${(x + wide - r).toFixed(1)}Q${(x + wide).toFixed(1)} ${end.toFixed(1)} ${(x + wide).toFixed(1)} ${inside.toFixed(1)}V${y(0).toFixed(1)}Z"/>`;
  };
  const marks = bars.map((b, i) => {
    const mid = (i + 0.5) * slot;
    const chosen = i === on ? ' is-on' : '';
    return pair ? column(b.before, mid - wide - 1, ` is-before${chosen}`) + column(b, mid + 1, chosen) : column(b, mid - wide / 2, chosen);
  }).join('');
  const strips = bars.map((b, i) => `<rect class="col-tap" x="${(i * slot).toFixed(1)}" y="0" width="${slot.toFixed(1)}" height="${h}" ${tap(i)}/>`).join('');
  return `<svg class="chart chart-cols" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}" focusable="false">
    <line class="col-top" x1="0" x2="${w}" y1="${y(top).toFixed(1)}" y2="${y(top).toFixed(1)}"/>${marks}<line class="col-zero" x1="0" x2="${w}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>${strips}</svg>`;
}

/** Horizontal meter, used for data volume and consumer shares. */
export function meter(value, max, cls = '') {
  const pct = clamp((value / max) * 100, 0, 100);
  return `<svg class="meter ${cls}" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true" focusable="false">
    <rect class="meter-track" width="100" height="4" rx="2"/><rect class="meter-value" width="${pct.toFixed(1)}" height="4" rx="2"/></svg>`;
}

/** Upright battery with a fill level and two dashed markers. */
export function batteryArt(soc, markers, uid = 'home') {
  const top = 26;
  const height = 190;
  const fill = (clamp(soc, 0, 100) / 100) * (height - 16);
  const marks = markers.map((m) => {
    const y = top + 8 + (height - 16) * (1 - m / 100);
    return `<path class="batt-mark" d="M18,${y.toFixed(1)}H102"/><text class="chart-text" x="24" y="${(y - 5).toFixed(1)}">${m}</text>`;
  }).join('');
  return `<svg class="batt-art" viewBox="0 0 120 226" aria-hidden="true" focusable="false">
    <defs><linearGradient id="batt-fill-${uid}" x1="0" y1="0" x2="0" y2="1"><stop class="stop-teal-c" offset="0"/><stop class="stop-teal-d" offset="1"/></linearGradient></defs>
    <rect class="batt-cap" x="44" y="8" width="32" height="20" rx="6"/>
    <rect class="batt-shell" x="8" y="${top - 6}" width="104" height="${height + 12}" rx="30"/>
    <rect class="batt-level" fill="url(#batt-fill-${uid})" x="16" y="${(top + height - 8 - fill).toFixed(1)}" width="88" height="${fill.toFixed(1)}" rx="24"/>
    ${marks}
  </svg>`;
}

/** Sun path arc for the "tonight" card. progress 0..1 along the day. */
export function sunArc(progress) {
  const p = clamp(progress, 0, 1);
  const angle = Math.PI * (1 - p);
  const x = 150 + Math.cos(angle) * 120;
  const y = 78 - Math.sin(angle) * 62;
  return `<svg class="sun-arc" viewBox="0 0 300 86" aria-hidden="true" focusable="false">
    <path class="arc-path" d="M30,78A120,62 0 0 1 270,78"/><path class="arc-base" d="M20,78H280"/>
    <circle class="arc-sun" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7"/>
  </svg>`;
}

/**
 * Thermostat scale: tick marks that grow near the target, a baseline that
 * bulges under the handle, and a marker for the current temperature.
 */
export function thermoScale(c, f, nowLabel, uid) {
  const w = 400;
  const x = (v) => 24 + ((v - c.min) / (c.max - c.min)) * 352;
  const xt = x(clamp(c.target, c.min, c.max));
  const base = 84;
  const bump = (px) => base - 26 * Math.exp(-(((px - xt) / 30) ** 2));
  let ticks = '';
  for (let v = c.min; v <= c.max; v += 1) {
    const tall = 6 + 22 * Math.exp(-(((v - c.target) / 1.8) ** 2));
    const y = bump(x(v)) - 8;
    ticks += `<path class="thermo-tick" d="M${x(v).toFixed(1)},${y.toFixed(1)}v${(-tall).toFixed(1)}"/>`;
  }
  let curve = '';
  for (let px = 12; px <= w - 12; px += 4) curve += `${px === 12 ? 'M' : 'L'}${px},${bump(px).toFixed(1)}`;
  let labels = '';
  for (let v = c.min; v <= c.max; v += 2) {
    // The target stands in this row too, larger: a number it would touch goes.
    if (Math.abs(x(v) - xt) > 40) labels += `<text class="chart-text" x="${x(v).toFixed(1)}" y="14" text-anchor="middle">${f.num(v)}</text>`;
  }
  const xc = x(clamp(c.current, c.min, c.max));
  const anchor = xc < 60 ? 'start' : xc > w - 60 ? 'end' : 'middle';
  return `<svg class="thermo" viewBox="0 0 ${w} 112" aria-hidden="true" focusable="false">
    <defs><linearGradient id="thermo-glow-${uid}" gradientUnits="userSpaceOnUse" x1="${(xt - 90).toFixed(1)}" y1="0" x2="${(xt + 90).toFixed(1)}" y2="0">
      <stop class="stop-accent-0" offset="0"/><stop class="stop-accent-1" offset="0.5"/><stop class="stop-accent-0" offset="1"/></linearGradient></defs>
    ${labels}<text class="thermo-target" x="${xt.toFixed(1)}" y="16" text-anchor="middle">${f.temp(c.target)}</text>
    ${ticks}<path class="thermo-base" d="${curve}"/><path class="thermo-glow" stroke="url(#thermo-glow-${uid})" d="${curve}"/>
    <circle class="thermo-now" cx="${xc.toFixed(1)}" cy="${bump(xc).toFixed(1)}" r="5.5"/>
    <text class="chart-text" x="${xc.toFixed(1)}" y="108" text-anchor="${anchor}">${nowLabel}</text>
    <circle class="thermo-handle" cx="${xt.toFixed(1)}" cy="${(base - 26).toFixed(1)}" r="15"/>
    <path class="thermo-grip" d="M${(xt - 3).toFixed(1)},${base - 31}l-5,5 5,5zM${(xt + 3).toFixed(1)},${base - 31}l5,5 -5,5z"/>
  </svg>`;
}
