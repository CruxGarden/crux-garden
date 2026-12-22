// Disposable, loopback-only Home fixture. Keep control and device credentials
// out of screenshots, console output and test reports.
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { channel } = require('node:diagnostics_channel');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { startHome } = require(join(process.argv[2], 'home.cjs'));

async function main() {
  const launch = () =>
    startHome(process.argv[2], process.argv[3], { loopbackPairing: true });
  let home = await launch();
  const rows = [
    {
      entity_id: 'light.study',
      state: 'off',
      attributes: { friendly_name: 'Study' },
    },
    {
      entity_id: 'climate.hall',
      state: 'heat',
      attributes: {
        friendly_name: 'Hall',
        temperature_unit: '°F',
        temperature: 68,
        current_temperature: 66,
        min_temp: 55,
        max_temp: 80,
        target_temp_step: 1,
        supported_features: 1,
      },
    },
    {
      entity_id: 'light.private',
      state: 'off',
      attributes: { friendly_name: 'Private' },
    },
  ];
  const writes = [];
  const appliances = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer fixture-only')
      return res.writeHead(401).end();
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const packet = JSON.parse(body);
      writes.push([req.url, packet]);
      if (
        req.url === '/api/services/light/turn_on' &&
        packet.entity_id === rows[0].entity_id
      )
        rows[0].state = 'on';
      if (
        req.url === '/api/services/climate/set_temperature' &&
        packet.entity_id === rows[1].entity_id
      )
        rows[1].attributes.temperature = packet.temperature;
      return res.end('[]');
    }
    res.end(
      JSON.stringify(
        req.url === '/api/states'
          ? rows
          : rows.find((row) => req.url === '/api/states/' + row.entity_id),
      ),
    );
  });
  const control = createServer({ requestTimeout: 10000, headersTimeout: 5000 });
  try {
    async function api(path, body) {
      const url = new URL(home.url);
      const response = await fetch(url.origin + '/api/' + path, {
        headers: {
          Authorization: 'Bearer ' + url.hash.slice(1),
          'Content-Type': 'application/json',
        },
        method: body ? 'POST' : 'GET',
        body: body && JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      return response.json();
    }
    const initial = await api('shelf');
    const id = initial.items[0].id;
    const note = await api('shelf', {
      op: 'create',
      id,
      garden: false,
      revision: initial.revision,
      title: 'Dewdrop',
      text: 'Silver',
    });
    const folder = await api('shelf', {
      op: 'create',
      id,
      garden: true,
      revision: note.revision,
      title: 'Observatory',
      text: '',
    });
    let revision = folder.revision;
    // Cross both the 24-connection Atlas page and the 96-hit search page.
    for (let i = 1; i <= 98; i++) {
      const entry = await api('shelf', {
        op: 'create',
        id: folder.focus,
        garden: false,
        revision,
        title: i <= 7 ? 'Trail ' + i : 'Wind ' + String(i).padStart(2, '0'),
        text: 'Observation ' + i,
      });
      ({ revision } = await api('shelf', {
        op: 'syncTags',
        id: entry.focus,
        parent: folder.focus,
        revision: entry.revision,
        text: 'mist',
      }));
    }
    // Only the isolated test process observes the phone's first read. Once
    // the response has left Home, make a real second write on the same Note.
    // No sleeps or hooks in the production server.
    let concurrentEdit;
    const finished = channel('http.server.response.finish');
    function afterRead({ request, response }) {
      if (
        request.method !== 'GET' ||
        !request.socket.encrypted ||
        response.statusCode !== 200
      )
        return;
      const address = new URL(request.url, home.url);
      if (
        address.pathname !== '/api/shelf' ||
        address.searchParams.get('id') !== note.focus
      )
        return;
      finished.unsubscribe(afterRead);
      concurrentEdit = home.request({
        op: 'edit',
        id: note.focus,
        value: 'Golden',
        revision,
      });
    }
    finished.subscribe(afterRead);
    // The UI runner can advance only this one script, on a disposable
    // loopback owner. The phone app never receives the control credential.
    const key = randomBytes(32).toString('hex');
    const invite = async (name, write) =>
      (
        await api('devices', {
          op: 'invite',
          name,
          host: '127.0.0.1',
          edit: write,
          manage: write,
        })
      ).code;
    const revoke = async (name) => {
      const { devices } = await api('devices');
      assert.equal(devices.length, 2);
      const device = devices.find((d) => d.name === name);
      assert.ok(device);
      if (name === 'Reader') assert.ok(!device.edit && !device.manage);
      const after = await api('devices', { op: 'revoke', id: device.id });
      assert.deepEqual(
        after.devices.map((d) => d.name),
        ['Trial'],
      );
    };
    // Stop the disposable owner at the same read as the service regression.
    // The phone must receive a refusal while the other grant stays active.
    let inspected = false;
    function revokeDuringInspection() {
      const prototype = require(process.argv[2]).LocalGraphRuntime.prototype;
      const get = prototype.get;
      prototype.get = async function (sql, values) {
        const row = await get.call(this, sql, values);
        if (row?.title === 'Dewdrop' && Object.hasOwn(row, 'descendants')) {
          prototype.get = get;
          await revoke('Reader');
          inspected = true;
        }
        return row;
      };
    }
    const steps = [
      ['invite', () => invite('Trial', true)],
      [
        'calendar',
        async () => {
          const { devices } = await api('devices');
          assert.equal(devices.length, 1);
          const [phone] = devices;
          assert.ok(!phone.calendar);
          await api('agenda', {
            op: 'add',
            kind: 'task',
            title: 'Water herbs',
            at: Date.now() - 1000,
          });
          await api('devices', { op: 'calendar', id: phone.id, enabled: true });
        },
      ],
      [
        'unshare',
        async () => {
          const { history } = await api('agenda', { op: 'list' });
          assert.ok(
            history.some(
              (h) => h.title === 'Water herbs' && h.state === 'completed',
            ),
          );
          const {
            devices: [phone],
          } = await api('devices');
          assert.equal(phone.calendar, true);
          await api('devices', {
            op: 'calendar',
            id: phone.id,
            enabled: false,
          });
        },
      ],
      [
        'appliances',
        async () => {
          await new Promise((resolve, reject) =>
            appliances.once('error', reject).listen(0, '127.0.0.1', resolve),
          );
          const { revision } = await api('lights', {
            op: 'inspect',
            token: 'fixture-only',
            endpoint: 'http://127.0.0.1:' + appliances.address().port,
          });
          const {
            devices: [phone],
          } = await api('devices');
          assert.ok(!phone.calendar && !phone.appliances);
          await api('devices', {
            op: 'appliances',
            id: phone.id,
            ids: ['light.study', 'climate.hall'],
            revision,
          });
        },
      ],
      [
        'unplug',
        async () => {
          assert.deepEqual(writes, [
            ['/api/services/light/turn_on', { entity_id: 'light.study' }],
            [
              '/api/services/climate/set_temperature',
              { entity_id: 'climate.hall', temperature: 70 },
            ],
          ]);
          const {
            devices: [phone],
          } = await api('devices');
          assert.ok(phone.appliances);
          await api('devices', { op: 'appliances', id: phone.id, ids: [] });
        },
      ],
      [
        'pause',
        async () => {
          await home.close();
          home = null;
        },
      ],
      [
        'resume',
        async () => {
          home = await launch();
          assert.ok((await api('devices')).active);
        },
      ],
      // Forgetting on the phone leaves the first grant at the owner. Keep
      // that grant so revoking the second one returns 403 instead of closing
      // the listener, which would look like another network interruption.
      ['second', () => invite('Replacement', true)],
      ['revoke', () => revoke('Replacement')],
      ['reader', () => invite('Reader', false)],
      ['inspect', revokeDuringInspection],
      [
        'history',
        () => {
          assert.ok(inspected);
          return invite('Reader', false);
        },
      ],
      ['revoke-history', () => revoke('Reader')],
    ];
    let pending = false;
    control.on('request', async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      if (
        req.method !== 'POST' ||
        req.headers.origin ||
        req.headers.authorization !== 'Bearer ' + key ||
        pending ||
        !steps.length ||
        req.url !== '/' + steps[0][0]
      ) {
        res.writeHead(403);
        res.end();
        return;
      }
      pending = true;
      try {
        const value = await steps[0][1]();
        steps.shift();
        res.end(value || 'ok');
      } catch {
        res.writeHead(500);
        res.end();
      } finally {
        pending = false;
      }
    });
    await new Promise((resolve, reject) => {
      control.once('error', reject);
      control.listen(0, '127.0.0.1', resolve);
    });
    process.stdout.write(
      'CONTROL ' + control.address().port + ' ' + key + '\n',
    );
    for await (const message of process.stdin) {
      if (message.toString().trim() === 'check') {
        assert.equal(steps.length, 0);
        const { devices } = await api('devices');
        assert.deepEqual(
          devices.map((d) => d.name),
          ['Trial'],
        );
        assert.ok(concurrentEdit);
        assert.ok(!(await concurrentEdit).error);
        const row = (await api('shelf')).items.find((i) => i.id === note.focus);
        assert.equal(row.parent, id);
        assert.equal(row.text.toLowerCase(), 'forestgolden');
        assert.deepEqual(row.tags, ['dawn']);
        return;
      }
      throw Error('Trial interrupted');
    }
  } finally {
    appliances.close();
    appliances.closeAllConnections();
    control.close();
    control.closeAllConnections();
    await home?.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
