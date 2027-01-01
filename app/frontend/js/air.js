// The last 24 hours of the air in a room (backend: history.js). Pure, so it is tested in Node.
const STEP_MS = 15 * 60_000;
const CELLS = 96;

/** What the backend answered as { id: { from, step, values } }, or null when it is no such answer. */
export function readAir(body) {
  if (!body || typeof body.series !== 'object' || !body.series || !(body.step > 0)) return null;
  const good = Object.entries(body.series).filter(([, line]) => line && Number.isFinite(line.from) && Array.isArray(line.values)
    && line.values.length > 1 && line.values.every((v) => v === null || Number.isFinite(v)) && line.values.some((v) => v !== null));
  return Object.fromEntries(good.map(([id, line]) => [id, { from: line.from, step: body.step, values: line.values }]));
}

/** A made-up day for the demo that ends with the value of now: warmer in the evening, damp and stale in the morning. */
export function demoAir(air, now = Date.now()) {
  const from = Math.floor(now / STEP_MS) * STEP_MS - (CELLS - 1) * STEP_MS;
  const swing = { temp: 1.4, humidity: 6, co2: 260 };
  return Object.fromEntries(air.map(({ id, kind, value }) => {
    const wave = (i) => Math.sin((i / CELLS) * Math.PI * 2 + (kind === 'temp' ? 0 : 2)) + Math.sin(i / 7) / 5;
    const round = kind === 'co2' ? 1 : 10;
    return [id, { from, step: STEP_MS, values: Array.from({ length: CELLS }, (_, i) => Math.round((value + swing[kind] * (wave(i) - wave(CELLS - 1))) * round) / round) }];
  }));
}
