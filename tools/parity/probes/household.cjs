// Observe the production owner modules. Isolate the clock, settings and
// loopback devices. UI checks and paired permissions are separate criteria.
const fs = require('node:fs');
const http = require('node:http');
const { once } = require('node:events');
const {
  createAgenda,
} = require('../../../apps/home-desktop/garden-view/agenda.cjs');
const {
  createLights,
} = require('../../../apps/home-desktop/garden-view/smart-lights.cjs');
const {
  temperature,
  timerRequest,
} = require('../../../apps/home-desktop/garden-view/GyroRequests.js');

function memoryStore() {
  const store = new Map();
  return {
    get: async (_, [key]) =>
      store.has(key) ? { value: store.get(key) } : undefined,
    putSetting: async (key, value) => store.set(key, value),
  };
}

async function sharedChime() {
  const db = memoryStore();
  let now = Date.UTC(2030, 0, 1);
  const owner = createAgenda({ db, profile: 'shared', now: () => now });
  const at = now + 2000;
  await owner.run({ op: 'timer', seconds: 2, nonce: '1234-2' });
  await owner.run({ op: 'add', kind: 'reminder', title: 'Water', at });
  now = at;
  const { due } = await owner.run({ op: 'tick' });
  const claim = ({ id, at }) =>
    owner.run({ op: 'chime', deadlines: [{ id, at }] });
  const first = await claim(due[0]);
  // Check the shutdown plan before the other view claims its reminder.
  const slots = await owner.quitDeadlines(at - 1);
  const second = await claim(due[1]);
  const { history } = await owner.run({ op: 'list' });
  return [first.play, slots.length, second.play, history.length];
}

async function timer() {
  const db = memoryStore();
  let now = Date.UTC(2030, 0, 1);
  const open = () => createAgenda({ db, profile: 'timer', now: () => now }).run;
  const { seconds } = timerRequest('Gyro, set a one-hour timer');
  const command = { op: 'timer', seconds, nonce: '1234-1' };
  const run = open();
  await Promise.all([run(command), run(command)]);
  now += 3599999;
  const before = await open()({ op: 'tick' });
  now++;
  const due = await open()({ op: 'tick' });
  const again = await open()({ op: 'tick' });
  return [
    seconds,
    before.items.length,
    before.due.length,
    due.due.length,
    again.history.length,
  ];
}

async function schedule() {
  const db = memoryStore();
  let time = Date.UTC(2030, 0, 1, 12);
  const open = () =>
    createAgenda({ db, profile: 'parity', now: () => time }).run;
  const first = await open()({
    op: 'add',
    kind: 'reminder',
    title: 'Orchids',
    at: time,
  });
  const run = open();
  const { due } = await run({ op: 'tick' });
  const { id, occurrence, revision } = due[0];
  const later = await run({ op: 'snooze', id, occurrence, revision, seconds: 600 });
  time += 600000;
  const again = await run({ op: 'tick' });
  const end = await run({ op: 'dismiss', id, occurrence });
  return [
    first.due.length,
    due.length,
    later.due.length,
    later.items[0].at - later.history[0].at,
    again.due.length,
    end.due.length,
    end.history[0].state,
  ];
}
async function probe() {
  const rows = [
    { entity_id: 'light.a', state: 'off', attributes: {} },
    { entity_id: 'light.b', state: 'off', attributes: {} },
    {
      entity_id: 'climate.hall',
      state: 'heat',
      attributes: {
        current_temperature: 65,
        temperature: 67,
        supported_features: 1,
        min_temp: 55,
        max_temp: 80,
        target_temp_step: 1,
        temperature_unit: '°F',
      },
    },
  ];
  const writes = [];
  let ignore = true;
  const service = http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      let data = '';
      for await (const chunk of req) data += chunk;
      const packet = JSON.parse(data);
      writes.push(packet.entity_id);
      const item = rows.find((r) => r.entity_id === packet.entity_id);
      if (req.url === '/api/services/climate/set_temperature')
        item.attributes.temperature = packet.temperature;
      else if (!(ignore && item === rows[1]))
        item.state = req.url.endsWith('turn_off') ? 'off' : 'on';
      res.end('[]');
    } else
      res.end(
        JSON.stringify(
          req.url === '/api/states'
            ? rows
            : rows.find((r) => req.url.endsWith('/' + r.entity_id)),
        ),
      );
  });
  service.listen(0, '127.0.0.1');
  await once(service, 'listening');
  try {
    const { run } = createLights();
    await run({
      op: 'inspect',
      endpoint: 'http://127.0.0.1:' + service.address().port,
      token: 'fixture-only',
    });
    const input = temperature('Gyro, set the temperature to 70 degrees');
    const before = writes.length;
    const result = await run({
      op: 'temperature',
      id: 'climate.hall',
      target: input.target,
    });
    const zone = result.thermostats[0];
    const scene = await run({ op: 'evening', ids: ['light.a', 'light.b'] });
    ignore = false;
    const start = writes.length;
    await run({ op: 'retry' });
    const retried = writes.slice(start);
    const single = await run({ op: 'setLight', id: 'light.a', on: false });
    return {
      due: await schedule(),
      timer: await timer(),
      'shared-chime': await sharedChime(),
      thermostat: [
        input.target,
        input.unit,
        input.name,
        before,
        writes[0],
        zone.target,
        zone.state,
        result.applied,
      ],
      lights: [
        scene.failedIds,
        retried,
        single.lights.find((l) => l.id === 'light.a').state,
      ],
    };
  } finally {
    service.close();
    service.closeAllConnections();
  }
}
const { tests } = JSON.parse(fs.readFileSync(0, 'utf8'));
probe().then((data) =>
  console.log(
    JSON.stringify(Object.fromEntries(tests.map((name) => [name, data[name]]))),
  ),
);
