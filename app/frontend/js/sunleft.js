// Solar power the house does not use now: it goes back to the grid, so it is a good moment to start a machine.
// No DOM, so the rule is tested in Node.

export const LEFT_FROM_W = 500; // worth a word from here on
export const LEFT_UNTIL_W = 200; // and until here, so it does not come and go with every cloud
const HOLD_MS = 60_000;

/**
 * `was` is the last answer, `grid` the power from the grid (negative goes back) and `solar` what the panels make, both in
 * watts or null. Gives { on, watts, from }: `on` when there has been enough for a minute.
 */
export function sunLeft(was, { grid, solar }, now = Date.now()) {
  const back = Number.isFinite(grid) ? Math.max(0, 0 - grid) : 0;
  // What a battery gives to the grid is not the sun's.
  const watts = Number.isFinite(solar) ? Math.min(back, Math.max(0, solar)) : back;
  const on = Boolean(was && was.on);
  if (on) return watts >= LEFT_UNTIL_W ? { on, watts, from: was.from } : { on: false, watts, from: null };
  if (watts < LEFT_FROM_W) return { on: false, watts, from: null };
  const from = was && was.from ? was.from : now;
  return { on: now - from >= HOLD_MS, watts, from };
}
