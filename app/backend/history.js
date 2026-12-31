// The last 24 hours of the air in a room, for its sheet: temperature, humidity and CO2, as the means of 5 minutes that
// Home Assistant keeps itself. Read-only, and nothing is stored here but the last answer, for five minutes.
export const HISTORY_CLASSES = Object.freeze(['temperature', 'humidity', 'carbon_dioxide']);
export const HISTORY_IDS = 6; // sensors in one question
export const SPAN_MS = 24 * 60 * 60_000;
export const STEP_MS = 15 * 60_000;
const KEEP_MS = 5 * 60_000;
const classOf = (st) => ((st || {}).a || {}).device_class;
const RETRY_MS = 30_000;

/** Rows of 5 minutes as one number for each quarter of an hour since `from`; null where there was none. */
export function quarters(rows, from) {
  const cells = Array.from({ length: SPAN_MS / STEP_MS }, () => []);
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    const cell = row && Number.isFinite(row.mean) ? cells[Math.floor((Number(row.start) - from) / STEP_MS)] : null;
    if (cell) cell.push(row.mean);
  });
  return cells.map((all) => (all.length ? Math.round((all.reduce((sum, v) => sum + v, 0) / all.length) * 10) / 10 : null));
}

/** `ha` is from createHa(). read(ids, states) answers { from, step, series: { id: [value or null] } }, or null without an answer. */
export function createHistory({ ha, now = Date.now }) {
  const kept = new Map(); // id -> { until, answer (a promise of { from, values }, or null) }

  function one(id) {
    const at = now();
    const old = kept.get(id);
    if (old && old.until > at) return old.answer;
    const from = Math.floor(at / STEP_MS) * STEP_MS + STEP_MS - SPAN_MS;
    const entry = { until: at + KEEP_MS };
    entry.answer = ha.command('recorder/statistics_during_period', {
      start_time: new Date(from).toISOString(), statistic_ids: [id], period: '5minute', types: ['mean'], units: { temperature: '°C' },
    }).then((body) => ({ from, values: quarters(body && body[id], from) }), () => {
      entry.until = at + RETRY_MS;
      return null;
    });
    kept.set(id, entry);
    return entry.answer;
  }

  return {
    /**
     * `states` are the ones this caller may see: another id, or one of another kind, is left out of the answer. So is CO2
     * for who may not see the household's own data: its line tells when somebody was in the room.
     */
    async read(ids, states, full = true) {
      const good = [...new Set(ids)].filter((id) => id.startsWith('sensor.') && Object.hasOwn(states, id)
        && HISTORY_CLASSES.includes(classOf(states[id])) && (full || classOf(states[id]) !== 'carbon_dioxide')).slice(0, HISTORY_IDS);
      kept.forEach((entry, id) => { if (entry.until <= now()) kept.delete(id); });
      const answers = await Promise.all(good.map(one));
      if (good.length && answers.every((answer) => !answer)) return null;
      const series = {};
      // A sensor that Home Assistant keeps no means of (no state class) has no line.
      good.forEach((id, i) => { if (answers[i] && answers[i].values.some((v) => v !== null)) series[id] = answers[i]; });
      return { step: STEP_MS, series };
    },
  };
}
