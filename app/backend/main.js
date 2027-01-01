// Starts the dashboard backend.
//
//   node app/backend/main.js
//
// Environment: PORT (default 8080), HOST (default all interfaces),
// DASHBOARD_MODE (demo or live; live reads Home Assistant, see ha.js, with
// HASS_URL and HASS_TOKEN_FILE or HASS_TOKEN),
// STATIC_DIR (default app/frontend), AUTH_MODE (none, oidc or hass), for hass
// HASS_PUBLIC_URL and PUBLIC_URL, and for oidc
// OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, PUBLIC_URL, SESSION_IDLE_DAYS, SESSION_MAX_DAYS,
// OIDC_ACCESS_GROUP (turns on the 15-minute identity check) and
// DATA_DIR (default /data: the paired devices and the household's configuration),
// COMMANDS_ENABLED (only "true" turns device commands on; anything else is off),
// COMMANDS_ENTITIES (which entities may be switched: ids with commas, or * for every one; nothing opens none).
// It logs no request data and no token.
import { createServer } from 'node:http';
import { createHandler, settings } from './app.js';
import { authSettings, createAuth, redirectOf, PROVIDER_TIMEOUT_MS } from './auth.js';
import { createHassLogin } from './hass-login.js';
import { createDevices, jsonFile } from './devices.js';
import { createSessions } from './sessions.js';
import { createHa, haSettings } from './ha.js';
import { costIds, createEnergy } from './energy.js';
import { createHistory } from './history.js';
import { createCostHistory } from './cost-history.js';
import { createAvatars } from './avatar.js';
import { createCameras } from './camera.js';
import { createCovers } from './cover.js';
import { createCalendars } from './calendar.js';
import { createConfigStore, machineIds, mappedIds, chosenIds } from './config-store.js';
import { createConfigHistory } from './config-history.js';
import { createCommands, openedEntities } from './commands.js';

let config;
let auth = null;
let ha = null;
let energy = null;
let avatars = null;
let cameras = null;
let covers = null;
let calendars = null;
let configStore = null;
let commands = null;
try {
  config = settings(process.env);
  const sign = authSettings(process.env);
  if (config.mode === 'live') {
    const haConfig = haSettings(process.env);
    // Hidden people never leave the backend (the household's configuration, Settings, People).
    const hiddenPeople = () => {
      const people = configStore && configStore.get().config && configStore.get().config.people;
      return new Set(people && Array.isArray(people.hidden) ? people.hidden.filter((id) => typeof id === 'string' && id.startsWith('person.')) : []);
    };
    // Read by the dashboard also when it is hidden in Home Assistant, or a helper: the Energy settings' sensors, the ones the household mapped, its machines, helpers and doorbell.
    const needed = (helpers) => {
      const own = configStore && configStore.get().config;
      return new Set([...(energy ? energy.ids() : []), ...mappedIds(own), ...chosenIds(own), ...machineIds(own, helpers)]);
    };
    ha = createHa({ ...haConfig, withhold: hiddenPeople, keep: needed });
    energy = createEnergy({ ha, onIds: () => ha.resend() });
    avatars = createAvatars(haConfig);
    cameras = createCameras(haConfig);
    covers = createCovers({ ...haConfig, mark: ha.playerCover });
    calendars = createCalendars(haConfig);
  }
  if (sign.mode === 'hass' && config.mode !== 'live') throw new Error('AUTH_MODE=hass needs DASHBOARD_MODE=live');
  if (sign.mode !== 'none') {
    const devices = createDevices({ store: jsonFile(`${sign.dataDir}/devices.json`) });
    const hass = sign.mode === 'hass' ? haSettings(process.env) : null;
    auth = createAuth({
      ...sign,
      // A new token for the dashboard also seals anew: everyone signs in again.
      ...(hass ? { secret: hass.token(), provider: createHassLogin({ ...hass, ...sign, redirectUri: redirectOf(sign.publicUrl), timeoutMs: PROVIDER_TIMEOUT_MS }) } : {}),
      devices,
      sessions: createSessions({ store: jsonFile(`${sign.dataDir}/sessions.json`), idleMs: sign.idleMs, maxMs: sign.maxMs }),
    });
    // The household's configuration; without sign-in it stays in each browser.
    configStore = createConfigStore({ store: jsonFile(`${sign.dataDir}/config.json`, console, { must: true }), history: createConfigHistory({ store: jsonFile(`${sign.dataDir}/config-history.json`) }), onSave: () => ha && ha.resend(), isPrivate: (id) => !commands || commands.isPrivate(id) });
    // The tablets' lock and private data, and the commands (off unless the chart says exactly true).
    commands = createCommands({
      ha, store: jsonFile(`${sign.dataDir}/commands.json`, console, { must: true }), enabled: process.env.COMMANDS_ENABLED === 'true', only: openedEntities(process.env.COMMANDS_ENTITIES), devices: () => devices.list(), devicesKnown: () => devices.known(),
      household: () => configStore.get().config || {},
      // The only holder of call_service; with commands off it is never used.
      call: ha ? ha.serviceCaller() : null,
    });
  }
} catch (error) {
  console.error(`Not started: ${error.message}`);
  process.exit(1);
}

// What the costs are made of: Home Assistant's Energy settings, and the sensors with an amount the household chose.
const costStats = () => {
  const snap = energy.snapshot();
  const own = Object.values((((configStore && configStore.get().config) || {}).costs || {}).map || {});
  return snap && [...new Set([...costIds(snap), ...own.filter((id) => typeof id === 'string' && id.startsWith('sensor.'))])];
};

const server = createServer(createHandler({ ...config, hsts: Boolean(auth), auth, ha, energy, costHistory: ha ? createCostHistory({ ha, ids: costStats }) : null, history: ha ? createHistory({ ha }) : null, avatars, covers, cameras, calendars, configStore, commands }));
server.headersTimeout = 10_000;
server.requestTimeout = 30_000;
server.listen(config.port, config.host, () => {
  console.log(`Dashboard backend listening on port ${config.port}, mode ${config.mode}, sign-in ${auth ? auth.mode : 'none'}, commands ${commands && commands.on() ? 'on' : 'off'}`);
  if (commands) commands.start();
  if (auth) auth.start();
  if (ha) ha.start();
  if (energy) energy.start();
});

// Kubernetes sends SIGTERM; finish open requests, then stop.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    if (energy) energy.stop();
    if (commands) commands.close();
    if (auth) auth.stop();
    if (ha) ha.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5_000).unref();
  });
}
