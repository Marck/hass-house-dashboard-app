// Step 10, device commands: the contract, and for now a stub that refuses
// everything. The tests (tests/backend/commands.test.js) are written against
// this contract before the commands exist (design: docs/phase-2-architecture.md,
// step 10). Nothing here sends a Home Assistant service call.
//
// createCommands({ ha, household, store, enabled, now, random, log }):
//   ha         connected(), registry(), states(), callService(domain, service, data) -> { context }
//   household  () => the household configuration (entity options: read-only, enabled for commands)
//   store      jsonFile() for each tablet's lock settings, rights, PIN hashes and failed tries
//   enabled    commands.enabled from the chart: only the boolean true turns commands on
//
// A caller is what auth.session() returns: null, { kind: 'person', sub, signedIn, key }
// or { kind: 'device', id, key }. Every method answers { status, body }:
//   run(caller, { command, entity, params?, confirm? })   200 { outcome } | 428 { confirm } | 4xx/503 { error }
//   lock(caller, { action: 'unlock', method: 'hold' } | { action: 'unlock', pin } | { action: 'household', pin } | { action: 'lock', device? })
//                                                       a person may lock any tablet (device: its id)
//   rights(caller, deviceId, rights)                    person with a sign-in within 10 minutes
//   pin(caller, deviceId, which ('unlock'|'household'), pin or null)   same
//   stop(caller) / resume(caller)                       person; resume needs a recent sign-in
// privateData(caller) says whether calendar events, people and network data may
// be sent; filterStates(caller, states) leaves out what may not.

export const RECENT_SIGN_IN_MS = 10 * 60_000;
export const HOUSEHOLD_IDLE_MS = 5 * 60_000;

const OFF = Object.freeze({ status: 503, body: { error: 'commands are off' } });
const NO_SESSION = Object.freeze({ status: 401, body: { error: 'sign in' } });

// Person states and what follows from them (trackers, zones) stay with a person or an open household window.
const PRIVATE_DOMAINS = ['person', 'device_tracker', 'zone'];

export function createCommands({ enabled } = {}) {
  const on = enabled === true;
  const refuse = (caller) => (caller ? OFF : NO_SESSION);
  return {
    on: () => on,
    run: async (caller) => refuse(caller),
    lock: (caller) => refuse(caller),
    rights: (caller) => refuse(caller),
    pin: (caller) => refuse(caller),
    stop: (caller) => refuse(caller),
    resume: (caller) => refuse(caller),
    // Until the household PIN exists, only a signed-in person sees private data.
    privateData: (caller) => Boolean(caller && caller.kind === 'person'),
    filterStates(caller, states) {
      if (caller && caller.kind === 'person') return states;
      const out = {};
      Object.keys(states).forEach((id) => { if (!PRIVATE_DOMAINS.includes(id.split('.')[0])) out[id] = states[id]; });
      return out;
    },
  };
}
