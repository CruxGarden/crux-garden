// Native Home and its local browser use separate instances. No disk state,
// discovery, redirects, OS proxies or caller-supplied service names. The
// token lives in this instance until disconnect, replacement or shutdown.
const { randomUUID } = require('node:crypto');
const { privateId, portable } = require('./portable-content.cjs');
const http = require('node:http');
const https = require('node:https');
const {
  lightRequest,
  resolveLight,
  temperature,
} = require('./GyroRequests.js');
const { isIP } = require('node:net');
const { setTimeout: delay } = require('node:timers/promises');

const inspectLimit = 8 * 1024 * 1024;
const entityId = /^(?:light|climate)\.[a-z0-9_]{1,120}$/;
const modes = new Set([
  'brightness',
  'color_temp',
  'hs',
  'xy',
  'rgb',
  'rgbw',
  'rgbww',
  'white',
]);

function localServer(endpoint) {
  // Validate the raw authority first. URL() also accepts numeric aliases,
  // embedded credentials and dot-segments which are not part of this UI.
  if (typeof endpoint !== 'string' || endpoint.length > 128) return;
  const match =
    /^(https?):\/\/(localhost|[0-9.]+|\[[0-9a-f:]+\])(?::([1-9][0-9]{0,4}))?\/?$/i.exec(
      endpoint,
    );
  if (!match) return;
  const secure = match[1].toLowerCase() === 'https';
  const port = match[3] ? Number(match[3]) : secure ? 443 : 80;
  if (port > 65535) return;
  let host = match[2].toLowerCase();
  if (host === 'localhost') host = '127.0.0.1';
  if (host.startsWith('[')) {
    host = host.slice(1, -1);
    if (
      isIP(host) !== 6 ||
      !(host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host))
    )
      return;
  } else {
    if (isIP(host) !== 4) return;
    const [a, b] = host.split('.').map(Number);
    if (
      !(
        a === 127 ||
        a === 10 ||
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168)
      )
    )
      return;
  }
  return { host, port, secure };
}

class Notice extends Error {
  constructor(message, code = 'REPLY') {
    super(message);
    this.code = 'LIGHTS_' + code;
    this.safeMessage = message;
  }
}
const unreachable =
  'Could not reach Home Assistant. Check the address and connection.';

function request(connection, path, body, signal, limit = 256 * 1024) {
  signal.throwIfAborted();
  if (connection.allowed && !connection.allowed())
    throw new Notice('Access ended.');
  const { host, port, secure, token } = connection;
  const payload = body && JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(
      {
        host,
        port,
        path,
        agent: false,
        rejectUnauthorized: true,
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
        method: payload ? 'POST' : 'GET',
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
          ...(payload && {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }),
        },
      },
      (res) => {
        res.on('error', () => reject(new Notice(unreachable, 'UNREACHABLE')));
        if (res.statusCode !== 200) {
          const denied = res.statusCode === 401 || res.statusCode === 403;
          reject(
            new Notice(
              denied ? 'Check your Home Assistant access token.' : unreachable,
              denied ? 'TOKEN' : 'UNREACHABLE',
            ),
          );
          res.destroy();
          return;
        }
        let size = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > limit) {
            reject(new Notice('The Home Assistant reply is too large.'));
            res.destroy();
          } else chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            reject(new Notice('Expected a Home Assistant response.'));
          }
        });
      },
    );
    req.on('error', () => reject(new Notice(unreachable, 'UNREACHABLE')));
    if (payload) connection.sent?.add(body.entity_id);
    req.end(payload);
  });
}

function stateOf(row) {
  return ['on', 'off', 'unavailable'].includes(row?.state)
    ? row.state
    : 'unknown';
}

// A per-lamp reading can omit capabilities or supply updated limits.
// Keep only the controls we use, never the entire attribute object.
function lampCapabilities(attributes, previous = {}) {
  const {
    supported_color_modes: supported,
    min_color_temp_kelvin: min = previous.min ?? 1000,
    max_color_temp_kelvin: max = previous.max ?? 40000,
  } = attributes ?? {};
  const reported = Array.isArray(supported) ? supported : [];
  return {
    dim: supported === undefined
      ? previous.dim
      : reported.some((mode) => modes.has(mode)),
    warm: supported === undefined
      ? previous.warm
      : reported.includes('color_temp'),
    min: Number.isInteger(min) ? min : NaN,
    max: Number.isInteger(max) ? max : NaN,
  };
}

function supportsKelvin({ warm, min, max }, kelvin) {
  return warm && min >= 1000 && min <= kelvin && kelvin <= max && max <= 40000;
}

function evening(id, capabilities) {
  const data = { entity_id: id };
  if (capabilities.dim) data.brightness_pct = 35;
  const kelvin = Math.max(capabilities.min, Math.min(2700, capabilities.max));
  if (supportsKelvin(capabilities, kelvin)) data.color_temp_kelvin = kelvin;
  return data;
}

function label(row, token) {
  const friendly = row.attributes?.friendly_name;
  const name =
    typeof friendly === 'string' && !friendly.includes(token)
      ? friendly
          .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
          .replace(/\s+/gu, ' ')
          .trim()
          .slice(0, 96)
      : '';
  return name && !name.includes(token) ? name : row.entity_id;
}

// Climate values are normally in Home Assistant's configured units. Read
// only the unit from config, never retain the location or other metadata.
async function temperatureUnit(connection, signal) {
  try {
    const config = await request(connection, '/api/config', null, signal);
    return config?.unit_system?.temperature;
  } catch {
    // Missing or inaccessible units leave the thermostat read-only.
    signal.throwIfAborted();
    return undefined;
  }
}

function thermostat(id, name, row, configuredUnit) {
  const attrs = row?.attributes || {};
  const state = [
    'heat',
    'cool',
    'off',
    'auto',
    'heat_cool',
    'fan_only',
    'dry',
    'unavailable',
  ].includes(row?.state)
    ? row.state
    : 'unknown';
  const scale = attrs.temperature_unit ?? configuredUnit;
  const unit = ['°C', '°F'].includes(scale) ? scale : '';
  const number = (v) => (Number.isFinite(v) ? v : null);
  const min = number(attrs.min_temp);
  const max = number(attrs.max_temp);
  const current = number(attrs.current_temperature);
  const target = number(attrs.temperature);
  const step =
    attrs.target_temp_step === undefined ? 1 : number(attrs.target_temp_step);
  const flags = attrs.supported_features;
  // Home Assistant flags 1 and 2 mean single target and target range.
  // Never infer support from a displayed reading or switch HVAC modes.
  const adjustable =
    !!unit &&
    (state === 'heat' || state === 'cool') &&
    (attrs.hvac_modes === undefined ||
      (Array.isArray(attrs.hvac_modes) && attrs.hvac_modes.includes(state))) &&
    Number.isSafeInteger(flags) &&
    flags >= 0 &&
    (flags & 3) === 1 &&
    attrs.target_temp_low == null &&
    attrs.target_temp_high == null &&
    min !== null &&
    max !== null &&
    min < max &&
    target !== null &&
    target >= min &&
    target <= max &&
    step !== null &&
    step > 0 &&
    step <= max - min;
  return {
    id,
    name,
    state,
    current,
    target,
    min,
    max,
    step,
    unit,
    adjustable,
    failed: false,
  };
}

async function inventory(rows, connection, signal) {
  if (!Array.isArray(rows))
    throw new Notice('Expected a Home Assistant device list.');
  const { token } = connection;
  const missingUnit = rows.some(
    (row) =>
      typeof row?.entity_id === 'string' &&
      row.entity_id.startsWith('climate.') &&
      entityId.test(row.entity_id) &&
      row.attributes?.temperature_unit == null,
  );
  const unit = missingUnit
    ? await temperatureUnit(connection, signal)
    : undefined;
  const lights = new Map();
  const thermostats = new Map();
  for (const row of rows) {
    const id = row?.entity_id;
    if (typeof id !== 'string' || !entityId.test(id)) continue;
    if (token.length >= 8 && id.includes(token)) continue;
    const name = label(row, token);
    if (id.startsWith('climate.')) {
      if (thermostats.has(id) || thermostats.size === 64)
        throw new Notice(
          'Check the Home Assistant thermostat list. Up to 64 unique thermostats are supported.',
        );
      thermostats.set(id, thermostat(id, name, row, unit));
    } else {
      if (lights.has(id) || lights.size === 512)
        throw new Notice(
          'Check the Home Assistant light list. Up to 512 unique lights are supported.',
        );
      lights.set(id, {
        id,
        name,
        state: stateOf(row),
        capabilities: lampCapabilities(row.attributes),
      });
    }
  }
  return { lights, thermostats };
}

// A renamed or replacement lamp can still have the reviewed entity ID.
function observeLight(connection, light, row) {
  light.state =
    label(row, connection.token) === light.name ? stateOf(row) : 'unknown';
  if (light.state !== 'on' && light.state !== 'off') return false;
  light.capabilities = lampCapabilities(row.attributes, light.capabilities);
  return true;
}

function matchesSettings(row, data, capabilities) {
  // A switch can report On even if it no longer supports the settings sent.
  if (data.brightness_pct && !capabilities.dim) return false;
  if (data.color_temp_kelvin && !supportsKelvin(capabilities, data.color_temp_kelvin))
    return false;
  const { brightness, color_temp_kelvin: kelvin } = row.attributes || {};
  // Some integrations round device levels. If they expose the readings,
  // a lamp that was already on at the wrong setting hasn't succeeded yet.
  if (
    data.brightness_pct &&
    Number.isFinite(brightness) &&
    Math.abs(brightness - 89) > 5
  )
    return false;
  if (
    data.color_temp_kelvin &&
    Number.isFinite(kelvin) &&
    Math.abs(kelvin - data.color_temp_kelvin) > 100
  )
    return false;
  return true;
}

async function read(connection, id, signal) {
  const row = await request(connection, '/api/states/' + id, null, signal);
  if (row?.entity_id !== id)
    throw new Notice(
      'Device changed. Refresh Home Assistant first.',
      'SELECTION',
    );
  return row;
}

async function apply(connection, service, data, signal, observe) {
  let accepted = false;
  try {
    const reply = await request(
      connection,
      '/api/services/' + service,
      data,
      signal,
    );
    accepted = Array.isArray(reply);
  } catch {
    // Even a timed-out write can reach the device. Do not repeat it.
  }
  // Ignore unrelated state changes in the service response.
  for (const wait of [0, 250, 600]) {
    try {
      if (wait) await delay(wait, undefined, { signal });
      const row = await read(connection, data.entity_id, signal);
      const verified = await observe(row);
      if (!accepted || verified) return accepted && verified;
    } catch {
      return false;
    }
  }
  return false;
}

async function controlLight(session, id, on, signal) {
  const light = session.lights.get(id);
  if (!light?.capabilities || typeof on !== 'boolean')
    throw new Notice('Choose an available light and On or Off.', 'SELECTION');
  const before = await read(session.connection, id, signal);
  const next = { ...light };
  if (!observeLight(session.connection, next, before))
    throw new Notice(
      'Light changed or unavailable. Refresh Home Assistant first.',
      'SELECTION',
    );
  next.state = 'unknown';
  const ok = await apply(
    session.connection,
    on ? 'light/turn_on' : 'light/turn_off',
    { entity_id: id },
    signal,
    (row) => {
      observeLight(session.connection, next, row);
      return next.state === (on ? 'on' : 'off');
    },
  );
  // An individual request supersedes this light's prior evening intent.
  // In particular Retry must never turn a manually switched-off light on.
  session.failed.delete(id);
  session.lights.set(id, { ...next, failed: !ok });
  session.applied = ok ? 1 : 0;
}

function sameControl(a, b) {
  return (
    b.adjustable &&
    a.state === b.state &&
    a.unit === b.unit &&
    a.min === b.min &&
    a.max === b.max &&
    a.step === b.step
  );
}

function checkTarget(device, target) {
  if (
    !device?.adjustable ||
    !Number.isFinite(target) ||
    target < device.min ||
    target > device.max
  )
    throw new Notice(
      'Choose an adjustable thermostat and a temperature in range.',
      'SELECTION',
    );
  const steps = (target - device.min) / device.step;
  if (
    !Number.isSafeInteger(Math.round(steps)) ||
    Math.abs(steps - Math.round(steps)) > 1e-7
  )
    throw new Notice(
      'Choose a temperature on the thermostat scale.',
      'SELECTION',
    );
}

// Resolve a single command against the phone's visible snapshot only. A
// review performs no I/O and grants no authority to the later write.
function reviewAppliance(text, snapshot) {
  const request =
    typeof text === 'string' && text.length <= 240 && lightRequest(text);
  if (!request)
    return { kind: 'temperature', ...reviewTemperature(text, snapshot) };
  const lamp = resolveLight(request, snapshot.lights);
  if (!lamp)
    throw new Notice(
      'Name one available shared light and choose on or off.',
      'SELECTION',
    );
  return {
    kind: 'light',
    id: lamp.id,
    on: request.on,
    revision: snapshot.revision,
  };
}

function reviewTemperature(text, snapshot) {
  const request =
    typeof text === 'string' && text.length <= 240 && temperature(text);
  if (!request || request.invalid)
    throw new Notice('Ask for one temperature change.', 'SELECTION');
  const name = request.name.toLowerCase();
  const matches = snapshot.thermostats.filter(
    (device) =>
      !name ||
      device.name.toLowerCase() === name ||
      device.id.toLowerCase() === name,
  );
  if (matches.length !== 1)
    throw new Notice('Name one shared thermostat.', 'SELECTION');
  const [device] = matches;
  if (request.unit && request.unit !== device.unit)
    throw new Notice('Check the thermostat unit.', 'SELECTION');
  checkTarget(device, request.target);
  return {
    id: device.id,
    target: request.target,
    unit: device.unit,
    revision: snapshot.revision,
  };
}

async function controlTemperature(session, id, target, signal) {
  const device = session.thermostats.get(id);
  checkTarget(device, target);
  // Re-read the scale on each observation. A unit change invalidates the
  // reviewed target, even when the numeric ranges happen to overlap.
  async function observed(row) {
    const unit =
      row.attributes?.temperature_unit == null
        ? await temperatureUnit(session.connection, signal)
        : undefined;
    return thermostat(id, label(row, session.connection.token), row, unit);
  }
  const fresh = await observed(await read(session.connection, id, signal));
  if (
    !sameControl(device, fresh) ||
    fresh.name !== device.name ||
    fresh.target !== device.target
  )
    throw new Notice(
      'Thermostat changed. Refresh Home Assistant first.',
      'SELECTION',
    );
  let next = thermostat(id, device.name);
  const ok = await apply(
    session.connection,
    'climate/set_temperature',
    { entity_id: id, temperature: target },
    signal,
    async (row) => {
      next = await observed(row);
      return (
        sameControl(fresh, next) &&
        next.name === fresh.name &&
        next.target !== null &&
        Math.abs(next.target - target) < 1e-7
      );
    },
  );
  session.thermostats.set(id, { ...next, failed: !ok });
  session.applied = ok ? 1 : 0;
}

function createLights({ requireReview = false } = {}) {
  let session,
    active,
    revision = 0;
  const grants = require('./appliance-grants.cjs').applianceGrants();
  function share({ id, ids, revision: seen }) {
    if (
      !requireReview ||
      !Array.isArray(ids) ||
      (ids.length && (!session || active || seen !== revision))
    )
      throw Error();
    grants.share(id, ids, session);
  }
  function deviceAddress(kind, row) {
    const id = privateId(session.garden + ':' + row.id);
    return portable(session.garden, kind, id, { name: row.name }).address;
  }
  function snapshot(scope, applied = 0) {
    const failed = scope?.failed ?? session?.failed;
    const visible = (row) => !scope || scope.selected.has(row.id);
    const failedIds = failed ? [...failed] : [];
    // A new connection starts a fresh device namespace. Revisions and grants
    // still authorize every command. Never include an unshared device.
    const locations = {};
    if (session) {
      for (const [kind, rows] of [
        ['light', session.lights],
        ['thermostat', session.thermostats],
      ]) {
        for (const row of rows.values())
          if (visible(row)) locations[row.id] = deviceAddress(kind, row);
      }
    }
    return {
      connected: !!session,
      ...(session && { locations }),
      ...(scope
        ? { revision: scope.revision(revision), until: scope.until }
        : requireReview
          ? { revision }
          : {}),
      lights: Array.from(session?.lights.values() || [])
        .filter(visible)
        .map(({ id, name, state, failed: single }) => ({
          id,
          name,
          state,
          failed: !!single || failed.has(id),
        })),
      thermostats: Array.from(session?.thermostats.values() || [])
        .filter(visible)
        .map((row) => ({ ...row })),
      failedIds,
      applied: scope ? applied : session?.applied || 0,
    };
  }
  async function run(packet, scope) {
    if (scope && !scope.permits(packet)) throw new Notice('Access ended.');
    const op = packet?.op;
    if (op === 'status') return snapshot(scope);
    // Tabs share a single browser connection. Never apply a target reviewed
    // on another connection or before a refresh, even for the same entity ID.
    if (
      requireReview &&
      [
        'temperature',
        'setLight',
        'retry',
        'evening',
        'reviewAppliance',
        'reviewTemperature',
      ].includes(op) &&
      packet.revision !== (scope ? scope.revision(revision) : revision)
    )
      throw new Notice(
        'Devices changed. Refresh and review the settings again.',
        'SELECTION',
      );
    if (op === 'disconnect') {
      grants.clear();
      revision++;
      session = undefined;
      active?.abort();
      active = undefined;
      return snapshot();
    }
    if (active) throw new Notice('Wait for the light check to finish.', 'BUSY');
    if (scope && op === 'reviewAppliance')
      return reviewAppliance(packet.text, snapshot(scope));
    if (scope && op === 'reviewTemperature')
      return reviewTemperature(packet.text, snapshot(scope));
    const job = new AbortController();
    active = job;
    const signal = AbortSignal.any([
      job.signal,
      AbortSignal.timeout(12000),
      ...(scope ? [scope.controller.signal] : []),
    ]);
    try {
      if (op === 'refresh') {
        const current = session;
        if (!current)
          throw new Notice('Connect to Home Assistant first.', 'DISCONNECTED');
        const rows = await request(
          current.connection,
          '/api/states',
          null,
          signal,
          inspectLimit,
        );
        const { lights, thermostats } = await inventory(
          rows,
          current.connection,
          signal,
        );
        // Keep failures visible while a device is missing. No writes to a
        // vanished entity until it appears in another inspection or refresh.
        for (const id of current.failed) {
          if (!lights.has(id))
            lights.set(id, {
              id,
              name: current.lights.get(id).name,
              state: 'unavailable',
            });
        }
        signal.throwIfAborted();
        // A refresh can expose a replacement at the same ID. Retire the
        // previous retry instead of silently transferring it to that lamp.
        const replaced = [];
        for (const [id, light] of current.lights) {
          if (lights.get(id)?.name === light.name) continue;
          current.failed.delete(id);
          replaced.push(id);
        }
        grants.forgetFailures(replaced);
        revision++;
        current.lights = lights;
        current.thermostats = thermostats;
        current.applied = 0;
        return snapshot(scope);
      }
      if (op === 'inspect') {
        grants.clear();
        session = undefined;
        const server = localServer(packet.endpoint);
        if (!server)
          throw new Notice(
            'Use a local IP address with http:// or https:// and an optional port.',
            'ADDRESS',
          );
        const token = packet.token;
        if (
          typeof token !== 'string' ||
          token.length > 4096 ||
          !/^[a-zA-Z0-9._~+/-]+=*$/.test(token)
        )
          throw new Notice('Enter your Home Assistant access token.', 'TOKEN');
        const connection = { ...server, token };
        const rows = await request(
          connection,
          '/api/states',
          null,
          signal,
          inspectLimit,
        );
        const { lights, thermostats } = await inventory(
          rows,
          connection,
          signal,
        );
        signal.throwIfAborted();
        revision++;
        session = { connection, lights, thermostats, failed: new Set(), garden: randomUUID() };
        return snapshot();
      }
      if (!['evening', 'retry', 'setLight', 'temperature'].includes(op))
        throw new Notice('Unknown Home Assistant action.', 'ACTION');
      if (!session)
        throw new Notice('Connect to Home Assistant first.', 'DISCONNECTED');
      if (packet.address !== undefined) {
        const light = op === 'setLight';
        const row = (light ? session.lights : session.thermostats).get(packet.id);
        if (!row || (!light && op !== 'temperature') ||
            deviceAddress(light ? 'light' : 'thermostat', row) !== packet.address)
          throw new Notice('Devices changed. Review this device again.', 'SELECTION');
      }
      // An operation may span multiple reads and writes. Work on a snapshot
      // and check the same grant immediately before every service request.
      const sent = new Set();
      const current = scope
        ? {
            ...session,
            lights: new Map(session.lights),
            thermostats: new Map(session.thermostats),
            failed: new Set(scope.failed),
            connection: { ...session.connection, allowed: scope.allowed, sent },
          }
        : session;
      function checkAccessAfterControl() {
        job.signal.throwIfAborted();
        if (!scope || scope.allowed()) return;
        // Revocation stops observations, but a dispatched write may already
        // have reached the device. Invalidate old reviews and retry intents
        // only for attempted changes, never for preflight reads or queued lamps.
        if (sent.size) {
          revision++;
          session.applied = 0;
          grants.forgetFailures(sent);
          for (const id of sent) {
            session.failed.delete(id);
            const light = session.lights.get(id);
            if (light) {
              session.lights.set(id, {
                id,
                name: light.name,
                state: 'unknown',
                failed: true,
              });
            } else {
              const device = session.thermostats.get(id);
              session.thermostats.set(id, {
                ...thermostat(id, device.name),
                failed: true,
              });
            }
          }
        }
        throw new Notice('Access ended.');
      }
      if (op === 'setLight' || op === 'temperature') {
        if (op === 'setLight')
          await controlLight(current, packet.id, packet.on, signal);
        else
          await controlTemperature(current, packet.id, packet.target, signal);
        checkAccessAfterControl();
        session.lights = current.lights;
        session.thermostats = current.thermostats;
        if (op === 'setLight') {
          grants.forgetFailures([packet.id]);
          session.failed.delete(packet.id);
        }
        revision++;
        return snapshot(scope, current.applied);
      }
      const ids = op === 'retry' ? [...current.failed] : packet.ids;
      if (op === 'retry' && !ids.length)
        throw new Notice('No failed lights to retry.', 'SELECTION');
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length > 16 ||
        new Set(ids).size !== ids.length ||
        ![...ids].every((id) => current.lights.has(id))
      )
        throw new Notice(
          'Choose 1 to 16 different lights from this connection.',
          'SELECTION',
        );
      // Publish one consistent snapshot after all selected lamps settle.
      const lights = new Map(current.lights);
      const queue = [...ids];
      const failed = new Set(queue);
      const requested = queue.length;
      async function worker() {
        while (queue.length && !signal.aborted) {
          const id = queue.shift();
          const light = { ...current.lights.get(id), failed: false };
          if (!light.capabilities) continue;
          light.state = 'unknown';
          lights.set(id, light);
          // A scene or retry may have waited in the queue. Recheck each
          // lamp at its turn without blocking the other selected lights.
          let before;
          try {
            before = await read(current.connection, id, signal);
          } catch {
            continue;
          }
          if (!observeLight(current.connection, light, before)) continue;
          // Build the payload at dispatch, including on Retry. Only a
          // post-write observation can supply the resulting power state.
          const data = evening(id, light.capabilities);
          light.state = 'unknown';
          if (
            await apply(
              current.connection,
              'light/turn_on',
              data,
              signal,
              (row) => {
                observeLight(current.connection, light, row);
                return light.state === 'on' &&
                  matchesSettings(row, data, light.capabilities);
              },
            )
          )
            failed.delete(id);
        }
      }
      await Promise.all(
        Array.from({ length: Math.min(queue.length, 4) }, worker),
      );
      checkAccessAfterControl();
      revision++;
      // A later lamp decision supersedes earlier retry intents everywhere.
      grants.forgetFailures(ids);
      for (const id of ids) session.failed.delete(id);
      if (scope) scope.failed = failed;
      else {
        session.failed = failed;
        session.applied = requested - failed.size;
      }
      session.lights = lights;
      return snapshot(scope, requested - failed.size);
    } catch (error) {
      if (job.signal.aborted)
        throw new Notice('Home Assistant disconnected.', 'DISCONNECTED');
      if (error instanceof Notice) throw error;
      throw new Notice(unreachable, 'UNREACHABLE');
    } finally {
      if (active === job) active = undefined;
    }
  }
  return {
    run,
    appliances: {
      share,
      revoke: grants.revoke,
      clear: grants.clear,
      lookup: grants.lookup,
      summary: grants.summary,
    },
  };
}

module.exports = { createLights };
