// Disposable, loopback-only Home fixture. Keep control and device credentials
// out of screenshots, console output and test reports.
const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { channel } = require('node:diagnostics_channel');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { kiwix, shores } = require('../../../home-runtime/kiwix-fixture.cjs');
const { startHome } = require(join(process.argv[2], 'home.cjs'));

// One minute of silent, mono 8 kHz PCM. Long enough to reopen mid-track.
function silentTrack() {
  const audio = Buffer.alloc(44 + 60 * 8000 * 2);
  audio.write('RIFF');
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(audio.length - 44, 40);
  return audio;
}

async function main() {
  const householdOnly = process.argv[4] === '--household-only';
  const accessOnly = process.argv[4] === '--access-only';
  const replayOnly = process.argv[4] === '--replay-only';
  const lightingOnly = process.argv[4] === '--lighting-only';
  const repeatedHour = process.argv[4] === '--repeated-hour';
  const calendarOnly = process.argv[4] === '--calendar-only';
  const appsOnly = process.argv[4] === '--apps-only';
  const previewOnly = process.argv[4] === '--preview-only';
  const reviewOnly = process.argv[4] === '--review-only';
  // Advance only this disposable owner process, never a phone or the system clock.
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  let articleReads = 0;
  function readArticle() {
    articleReads++;
    return shores();
  }
  let edition = kiwix(readArticle, 'Mountain lake');
  const launch = () =>
    startHome(process.argv[2], process.argv[3], {
      loopbackPairing: true,
      ...(appsOnly && {
        access: () => 'drafts',
        readKiwix: (path) => edition(path),
        localInference: {
          discoverModels: async () => ['Fixture'],
          streamChat: async ({onText}) => { onText('Clear skies'); return 'Clear skies'; },
        },
      }),
    });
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
      entity_id: 'light.den',
      state: 'off',
      attributes: { friendly_name: 'Den' },
    },
    {
      entity_id: 'light.private',
      state: 'off',
      attributes: { friendly_name: 'Private' },
    },
  ];
  const writes = [];
  const observed = {};
  let denAttempts = 0;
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
      // The first Den request succeeds over HTTP but does not change the light.
      if (
        req.url === '/api/services/light/turn_on' &&
        packet.entity_id === rows[2].entity_id &&
        ++denAttempts === 2
      )
        rows[2].state = 'on';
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
    const settings = appsOnly ? (await api('note-targets?query=Settings')).items[0] : null;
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
    let trackId;
    let revision = folder.revision;
    if (previewOnly) {
      const fs = require('node:fs');
      const scratch = fs.mkdtempSync(join(require('node:os').tmpdir(), 'phone-preview-'));
      try {
        const samples = [
          ['Cloud.txt', 'Garden field notes'],
          ['Sky.wav', silentTrack()], ['Lake.mp4', Buffer.of(2)], ['Fern.pdf', Buffer.of(3)],
          ['Leaf.png', Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            'base64',
          )],
        ];
        const urls = samples.map(([name, bytes]) => {
          const source = join(scratch, name);
          fs.writeFileSync(source, bytes);
          return require('node:url').pathToFileURL(source).href;
        });
        const plan = await home.request({ op: 'inspect', id, revision, value: { folder: false, urls } });
        assert.ifError(plan.error);
        const saved = await home.request({ op: 'migrate', id, revision: plan.revision });
        assert.ifError(saved.error);
        revision = saved.revision;
        trackId = saved.rows.find(row => row.title === 'Sky.wav').id;
        for (const [name] of samples)
          assert.ok(saved.rows.some(row => row.title === name && saved.rows[row.parent]?.id === id));
      } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
      }
    }
    let original, appPath;
    const builder = async (value) => {
      const {result} = await home.navigate({ v: 1, op: 'builder', id: 1, value, revision });
      assert.ifError(result.error);
      revision = result.revision;
      return result.project;
    };
    if (appsOnly) {
      for (const item of [note.focus, folder.focus]) {
        ({ revision } = await api('shelf', {
          op: 'syncTags', id: item, parent: id, text: 'mist', revision,
        }));
      }
      const { ids } = await home.navigate({ v:1, op:'hello', id:0 });
      const {result: saved} = await home.navigate({
        v: 1, id: 2, op: 'mark', cruxId: note.focus, title: 'Early light', revision,
      });
      assert.ok(saved.snapshotId);
      revision = (await api('shelf', {
        op: 'edit', id: note.focus, text: 'Blue', revision: (await api('shelf')).revision,
      })).revision;
      original = await builder({ action:'save', kind:'app', title:'Night sky',
        body:'# Game\n= Stars\n[ ] Ready\n> Rules\n# Rules\nCount the stars.\n> Game' });
      original = await builder({ action:'addToApps', id:original.id });
      assert.equal(original.pinned, true);
      appPath = '/garden/' + id + '/crux/' + original.id + '?gate=' + id + '&graft=' + ids.apps;
    }
    // Cross both the 24-connection Atlas page and the 96-hit search page.
    for (let i = 1; !householdOnly && !lightingOnly && !accessOnly && !replayOnly && !calendarOnly && !repeatedHour && !reviewOnly && !previewOnly && !appsOnly && i <= 98; i++) {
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
    if (!previewOnly && !appsOnly) finished.subscribe(afterRead);
    // Count only outcomes on the phone transport. Never inspect request
    // headers, pairing secrets or draft bodies.
    const shelfPosts = [];
    function afterPost({request, response}) {
      if (request.method === 'POST' && request.socket.encrypted && request.url === '/api/shelf')
        shelfPosts.push(response.statusCode);
    }
    if (replayOnly) finished.subscribe(afterPost);
    // Count refused encrypted requests by operation without reading tokens,
    // drafts or item IDs. Each withdrawal is a separate pairing.
    const refusals = new Set();
    function observeRefusal({ request, response }) {
      if (!request.socket.encrypted || response.statusCode !== 403) return;
      const path = new URL(request.url, home.url).pathname;
      if (request.method === 'POST' && path === '/api/shelf') refusals.add('save');
      if (request.method === 'GET' && path === '/api/atlas') refusals.add('inspection');
      if (request.method === 'GET' && path === '/api/shelf' && inspected) refusals.add('history');
    }
    if (accessOnly) finished.subscribe(observeRefusal);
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
        'timer-preview',
        async () => {
          const { items, history } = await api('agenda', { op: 'list' });
          observed.beforeStart = items.filter((i) => i.timerSeconds).length;
          assert.equal(observed.beforeStart, 0);
          assert.ok(!history.some((h) => h.title === '1-hour timer'));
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
          observed.hours = history
            .filter((h) => h.title === '1-hour timer')
            .map((h) => h.state);
          assert.deepEqual(observed.hours, ['cancelled']);
          observed.history = history.map((h) => h.state).sort();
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
          if (!appliances.listening)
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
          observed.calendar = !!phone.calendar;
          assert.ok(!phone.calendar && !phone.appliances);
          await api('devices', {
            op: 'appliances',
            id: phone.id,
            ids: ['light.study', 'light.den', 'climate.hall'],
            revision,
          });
        },
      ],
      [
        'light-preview',
        async () => {
          observed.beforeLight = [rows[0].state, writes.length];
          assert.deepEqual(observed.beforeLight, ['off', 0]);
        },
      ],
      [
        'preview',
        async () => {
          observed.afterLight = [rows[0].state, writes.length];
          assert.deepEqual(observed.afterLight, ['on', 1]);
          // Both clients pause on the Gyro proposal before pressing Set.
          observed.preview = [
            rows[1].attributes.temperature,
            writes.filter(
              ([path]) => path === '/api/services/climate/set_temperature',
            ).length,
          ];
          assert.deepEqual(observed.preview, [68, 0]);
        },
      ],
      [
        'expire',
        async () => {
          const turnOn = (room) => [
            '/api/services/light/turn_on',
            { entity_id: 'light.' + room },
          ];
          assert.deepEqual(writes.slice(0, 2), [
            turnOn('study'),
            [
              '/api/services/climate/set_temperature',
              { entity_id: 'climate.hall', temperature: 70 },
            ],
          ]);
          // Scene calls run concurrently. Retry may only target Den.
          assert.deepEqual(
            writes
              .slice(2, 4)
              .sort((a, b) => a[1].entity_id.localeCompare(b[1].entity_id)),
            [turnOn('den'), turnOn('study')],
          );
          assert.deepEqual(writes.slice(4), [turnOn('den')]);
          const {
            devices: [phone],
          } = await api('devices');
          assert.ok(phone.appliances.until > realNow());
          offset = phone.appliances.until - realNow();
          try {
            observed.expired = !!(await api('devices')).devices[0].appliances;
            assert.equal(observed.expired, false);
          } finally {
            offset = 0;
          }
        },
      ],
      [
        'regrant',
        async () => {
          const {
            devices: [phone],
          } = await api('devices');
          assert.ok(!phone.appliances);
          const { revision } = await api('lights', { op: 'status' });
          await api('devices', {
            op: 'appliances',
            id: phone.id,
            ids: ['light.study', 'light.den', 'climate.hall'],
            revision,
          });
        },
      ],
      [
        'unplug',
        async () => {
          assert.equal(writes.length, 5);
          const {
            devices: [phone],
          } = await api('devices');
          assert.ok(phone.appliances);
          await api('devices', { op: 'appliances', id: phone.id, ids: [] });
          observed.withdrawn = !!(await api('devices')).devices[0].appliances;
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
    async function grantStudy(device) {
      await new Promise((resolve, reject) =>
        appliances.once('error', reject).listen(0, '127.0.0.1', resolve),
      );
      const { revision } = await api('lights', {
        op: 'inspect', token: 'fixture-only',
        endpoint: 'http://127.0.0.1:' + appliances.address().port,
      });
      await api('devices', { op: 'appliances', id: device.id, ids: ['light.study'], revision });
    }
    const calendarAdds = [];
    if (repeatedHour) {
      steps.splice(1, steps.length - 1, ['hour-start', async () => {
        const { devices: [phone] } = await api('devices');
        assert.ok(!phone.calendar);
        await api('devices', { op: 'calendar', id: phone.id, enabled: true });
      }]);
    }
    // Keep every household checkpoint through the last withdrawal.
    if (householdOnly) steps.splice(steps.findIndex(([name]) => name === 'pause'));
    if (accessOnly) steps.splice(1, steps.findIndex(([name]) => name === 'second') - 1);
    if (lightingOnly) {
      steps.splice(1, steps.length - 1, ['lighting-calendar', async () => {
        const { devices: [phone] } = await api('devices');
        assert.ok(!phone.calendar && !phone.appliances);
        await api('devices', { op: 'calendar', id: phone.id, enabled: true });
        assert.ok(!(await api('devices')).devices[0].appliances);
        await grantStudy(phone);
      }]);
    }
    if (replayOnly) {
      steps.splice(1, steps.length - 1, ['replay-check', async () => {
        finished.unsubscribe(afterPost);
        assert.ok(concurrentEdit && !(await concurrentEdit).error);
        const saved = (await api('shelf')).items.find(item => item.id === note.focus);
        const sameNote = saved?.title === 'Dewdrop' && saved?.parent === id &&
          ['forestGolden', 'ForestGolden'].includes(saved.text);
        console.log('FILE_REPLAY_OWNER ' + JSON.stringify([shelfPosts, sameNote]));
      }]);
    }
    if (calendarOnly) {
      // The short UI trial uses UTC only on the disposable phone and in
      // this fixture. Keep the full paired task and its history unmodified.
      const now = new Date();
      const at = (month, day, hour) =>
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + month, day, hour);
      const first = now.getUTCDate() === 12 ? 10 : 12;
      steps.splice(1, steps.length - 1, [
        'calendar-view',
        async () => {
          const { devices } = await api('devices');
          assert.equal(devices.length, 1);
          const [phone] = devices;
          assert.ok(!phone.calendar);
          for (const [title, time] of [
            ['Prepare lanterns', at(0, first, 11)],
            ['Light lanterns', at(0, first, 15)],
            ['Collect lanterns', at(1, 14, 12)],
          ]) {
            await api('agenda', { op: 'add', kind: 'task', title, at: time });
          }
          await api('devices', { op: 'calendar', id: phone.id, enabled: true });
        },
      ]);
      let missed;
      steps.push(['skipped-start', async () => {
        const { items } = await api('agenda', { op: 'list' });
        assert.equal(items.length, 3);
        for (const { id, occurrence, revision } of items)
          await api('agenda', { op: 'cancel', id, occurrence, revision });
        const late = Date.now() - 3_600_000;
        await api('agenda', {
          op: 'add', kind: 'reminder', title: 'Return maps', at: late, missed: 'skip',
        });
        const { items: [walk] } = await api('agenda', {
          op: 'add', kind: 'event', title: 'Weekend walk', at: late, repeat: 'weekly', missed: 'skip',
        });
        // Only the schedule identity still connects the skipped occurrence
        // to its new title. A different event now uses the old title.
        await api('agenda', {
          op: 'edit', id: walk.id, occurrence: walk.occurrence, revision: walk.revision, title: 'Forest walk',
        });
        missed = await api('agenda', {
          op: 'add', kind: 'event', title: 'Weekend walk', at: Date.now() + 2 * 86_400_000,
        });
        assert.equal(missed.history.filter((event) => event.state === 'skipped').length, 2);
      }]);
      let dueAgenda;
      steps.push(['due-start', async () => {
        // Reviewing the next occurrence must leave schedules and history untouched.
        assert.deepEqual(await api('agenda', { op: 'list' }), missed);
        for (const { id, occurrence, revision } of missed.items)
          await api('agenda', { op: 'cancel', id, occurrence, revision });
        const base = Date.now();
        for (const [kind, title, minutes] of [
          ['reminder', 'Due fern', -30], ['task', 'Due moss', -10], ['event', 'Later seed', 90],
        ]) {
          dueAgenda = await api('agenda', { op: 'add', kind, title, at: base + minutes * 60_000 });
        }
        assert.deepEqual(dueAgenda.items.map(item => item.title), ['Due fern', 'Due moss', 'Later seed']);
        assert.deepEqual(dueAgenda.items.filter(item => item.due).map(item => item.title), ['Due fern', 'Due moss']);
      }]);
      for (const [step, enabled] of [['count-revoke', false], ['count-restore', true]]) {
        steps.push([step, async () => {
          const { devices: [phone] } = await api('devices');
          assert.equal(phone.calendar === true, !enabled);
          await api('devices', { op: 'calendar', id: phone.id, enabled });
          assert.deepEqual(await api('agenda', { op: 'list' }), dueAgenda);
        }]);
      }
      steps.push(['due-end', async () => {
        assert.deepEqual(await api('agenda', { op: 'list' }), dueAgenda);
        for (const { id, occurrence, revision } of dueAgenda.items)
          await api('agenda', { op: 'cancel', id, occurrence, revision });
      }]);
      let series, delivery;
      steps.push(['series-start', async () => {
        const added = await api('agenda', {
          op: 'add', kind: 'task', title: 'Water seedlings',
          repeat: 'daily', at: Date.now() - 3_600_000,
        });
        [series] = added.items;
        assert.ok(series.due);
      }]);
      steps.push(['series-snoozed', async () => {
        const { items: [item], history } = await api('agenda', { op: 'list' });
        assert.equal(item.id, series.id);
        assert.equal(item.occurrence, series.occurrence);
        assert.ok(!item.due && item.at > Date.now());
        const receipt = history.find((h) => h.id === series.id);
        assert.equal(receipt.state, 'snoozed');
        assert.equal(item.at - receipt.at, 600_000);
        delivery = item.at;
      }]);
      steps.push(['series-edited', async () => {
        const { items: [item] } = await api('agenda', { op: 'list' });
        assert.equal(item.title, 'Water seedlings today');
        assert.equal(item.id, series.id);
        observed.retained = !item.due && item.occurrence === series.occurrence && item.at === delivery;
      }]);
      // Lose two successful replies on this disposable TLS connection.
      // Observe only synthetic add packets, without consuming the owner's
      // request stream or logging any fields.
      steps.push(['retry-start', async () => {
        const { items: [item], history } = await api('agenda', { op: 'list' });
        const receipts = history.filter((h) => h.id === series.id);
        observed.completed = receipts.length === 1 && receipts[0].state === 'completed' &&
          receipts[0].occurrence === series.occurrence;
        const original = new Date(series.occurrence);
        const tomorrow = original.setDate(original.getDate() + 1);
        assert.equal(item.id, series.id);
        observed.advanced = !item.due && item.occurrence === tomorrow && item.at === tomorrow;
        await api('agenda', { op: 'cancel', id: item.id, occurrence: item.occurrence, revision: item.revision });
        channel('http.server.request.start').subscribe(({ request, response }) => {
          if (!request.socket.encrypted || request.url !== '/api/agenda') return;
          const read = request.read;
          let bytes = '';
          request.read = function (...args) {
            const chunk = read.apply(this, args);
            if (chunk) bytes += chunk;
            return chunk;
          };
          const end = response.end;
          response.end = function (...args) {
            if (response.statusCode === 200) {
              const packet = JSON.parse(bytes);
              if (packet.op === 'add') {
                calendarAdds.push(packet);
                if (calendarAdds.length === 1 || calendarAdds.length === 3) {
                  response.destroy();
                  return;
                }
              }
            }
            return end.apply(this, args);
          };
        });
      }]);
      steps.push(['retry-review', () => assert.equal(calendarAdds.length, 1)]);
      steps.push(['retry-revoke', async () => {
        assert.equal(calendarAdds.length, 3);
        assert.ok(calendarAdds[0].creationId);
        assert.deepEqual(calendarAdds[0], calendarAdds[1]);
        assert.notEqual(calendarAdds[0].creationId, calendarAdds[2].creationId);
        const { devices: [phone] } = await api('devices');
        await api('devices', { op: 'calendar', id: phone.id, enabled: false });
      }]);
    }
    if (reviewOnly) {
      // Only hold a successful proposal from the disposable owner's paired TLS route.
      // The user may leave the panel after Home prepares a response but before delivery.
      const started = channel('http.server.request.start');
      let held;
      function hold(path, matches) {
        const { promise, resolve } = Promise.withResolvers();
        held = promise;
        function capture({ request, response }) {
          if (!request.socket.encrypted || request.url !== path) return;
          const end = response.end;
          response.end = function (...args) {
            if (response.statusCode === 200 && matches(JSON.parse(args[0]))) {
              started.unsubscribe(capture);
              resolve(() => end.apply(this, args));
              return this;
            }
            return end.apply(this, args);
          };
        }
        started.subscribe(capture);
      }
      const ready = async () => {
        let timer;
        try {
          await Promise.race([
            held,
            new Promise((_, reject) => { timer = setTimeout(reject, 10000); }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      };
      const release = async () => {
        const send = await held;
        held = null;
        send();
      };
      const phone = async () => {
        const { devices } = await api('devices');
        assert.equal(devices.length, 1);
        return devices[0];
      };
      const reviews = [
        ['review-calendar', async () => {
          const device = await phone();
          assert.ok(!device.calendar && !device.appliances);
          await api('devices', { op: 'calendar', id: device.id, enabled: true });
          hold('/api/agenda', (value) => value.seconds === 3600);
        }],
        ['timer-held', ready],
        ['timer-revoke', async () => {
          const device = await phone();
          assert.ok(device.calendar && !device.appliances);
          await api('devices', { op: 'calendar', id: device.id, enabled: false });
        }],
        ['timer-release', release],
        ['review-light', async () => {
          const device = await phone();
          assert.ok(!device.calendar && !device.appliances);
          await grantStudy(device);
          hold('/api/lights', (value) =>
            value.kind === 'light' && value.id === 'light.study' && value.on === true);
        }],
        ['light-held', ready],
        ['light-revoke', async () => {
          const device = await phone();
          assert.ok(device.appliances && !device.calendar);
          await api('devices', { op: 'appliances', id: device.id, ids: [] });
        }],
        ['light-release', release],
        ['review-return', async () => {
          const device = await phone();
          assert.ok(!device.calendar && !device.appliances && !held);
          const { items, history } = await api('agenda', { op: 'list' });
          observed.review = [items.length + history.length, writes.length];
        }],
      ];
      steps.splice(1, steps.length - 1, ...reviews);
    }
    const previewReads = [];
    const originalReads = [];
    const playback = () => [
      originalReads.includes('describe 403'),
      originalReads.filter(read => read === 'describe 200').length >= 2,
      originalReads.includes('GET 206'),
      originalReads.includes('HEAD 403'),
    ];
    const categories = new Set();
    const successfulReads = () =>
      previewReads.filter(([method, status]) => method === 'GET' && status === 200).length;
    function observePreview({request, response}) {
      if (request.socket.encrypted && request.url.startsWith('/api/shelf?') && response.statusCode === 200) {
        const query = new URL(request.url, 'https://home.invalid').searchParams.get('query');
        if (query?.startsWith('media:')) categories.add(query);
      }
      if (request.socket.encrypted && request.url.startsWith('/api/original?')) {
        const params = new URL(request.url, 'https://home.invalid').searchParams;
        if (params.get('id') === trackId) {
          const operation = params.get('describe') === '1' ? 'describe' : request.method;
          originalReads.push(operation + ' ' + response.statusCode);
        }
      }
      if (request.socket.encrypted && request.url.startsWith('/api/preview?'))
        previewReads.push([request.method, response.statusCode]);
    }
    if (previewOnly) {
      finished.subscribe(observePreview);
      async function authorize(op, enabled) {
        const {devices: [phone]} = await api('devices');
        assert.equal(!!phone[op], !enabled);
        await api('devices', { op, id: phone.id, enabled });
      }
      steps.splice(1, steps.length - 1, ['allow-previews', () => authorize('previews', true)],
        ['allow-originals', () => {
          assert.deepEqual(playback(), [true, false, false, false]);
          return authorize('originals', true);
        }],
        ['stop-originals', () => {
          assert.deepEqual(playback(), [true, true, true, false]);
          return authorize('originals', false);
        }],
        ['at-meta', () => {
          assert.deepEqual([...categories].sort(), [
            'media:books', 'media:films', 'media:music', 'media:music Lake', 'media:photos',
          ]);
          assert.equal(successfulReads(), 2);
        }],
        ['stop-previews', () => {
          assert.equal(successfulReads(), 3);
          return authorize('previews', false);
        }]);
    }
    let addressReads = 0, nameReads = 0, gyro;
    function observeAddress({ request, response }) {
      if (!request.socket.encrypted || !request.url.startsWith('/api/atlas?') || response.statusCode !== 200) return;
      const params = new URL(request.url, 'https://home.invalid').searchParams;
      if (params.get('address') === gyro.path && params.get('id') === gyro.id) nameReads++;
      if (params.get('address') === appPath && (!params.get('id') || params.get('id') === original.id))
        addressReads++;
    }
    if (appsOnly) steps.splice(1, steps.length - 1, ['allow-versions', async () => {
      const [device] = (await api('devices')).devices;
      assert.ok(device.edit && !device.noteVersions && !device.appliances);
      await grantStudy(device);
      assert.ok(!device.gyroChat && !device.offlineBooks);
      await api('devices', { op: 'offlineBooks', id: device.id, enabled: true });
      await home.chat({op:'models', provider:'lmstudio'});
      assert.ok((await home.chat({op:'connect', provider:'lmstudio', model:'Fixture'})).connected);
      await api('devices', {op:'gyroChat', id:device.id, enabled:true});
      assert.ok(!device.buildApps);
      await api('devices', { op: 'buildApps', id: device.id, enabled: true });
      await api('devices', { op: 'noteVersions', id: device.id, enabled: true });
      await api('devices', { op: 'calendar', id: device.id, enabled: true });
      gyro = (await api('note-targets?query=Gyro')).items.find(item => item.title === 'Gyro');
      assert.equal(gyro.location, 'Home');
      finished.subscribe(observeAddress);
      return appPath;
    }], ['replace-books', () => {
      assert.equal(articleReads, 4, 'Read the article, turn forward and back, then reopen it');
      edition = kiwix(readArticle, 'New mountain lake', '12345678-89ab-cdef-0123-456789abcdef');
      return 'ok';
    }], ['revoke-books', async () => {
      const [device] = (await api('devices')).devices;
      assert.equal(articleReads, 5, 'Open the replacement only after searching again');
      await api('devices', { op: 'offlineBooks', id: device.id, enabled: false });
      return 'ok';
    }]);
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
        if (appsOnly) {
          finished.unsubscribe(observeAddress);
          assert.equal(devices[0].offlineBooks, false);
          assert.equal(articleReads, 5, 'Revoked page request never reached the local edition');
          assert.ok(nameReads >= 2, 'Recheck the selected Gyro identity and path on open and Forward');
          assert.ok(addressReads >= 2, 'Resolve the same Gate and Graft on initial open and Forward');
          assert.deepEqual(writes, [], 'Review and Cancel must leave the Study light alone');
          const versions = await api('atlas?compact=1&id=' + note.focus);
          const later = versions.items.find(item => item.title === 'Morning');
          assert.ok(later);
          const compared = await api('note-version', {
            op: 'version', cruxId: note.focus, snapshotId: later.id, revision: versions.revision,
          });
          assert.equal(compared.text, 'Blue');
          const saved = (await api('shelf?id=' + note.focus)).items.find(item => item.id === note.focus);
          assert.equal(saved.text, 'Silver\n[[' + settings.path + ']]');
          assert.equal(saved.links[0].id, settings.id);
          const matches = await api('note-targets?query=Lanterns');
          assert.deepEqual((await home.chat({op:'history'})).topic.turns, ['Forecast','Clear skies']);
          const replies = (await api('note-targets?query=Gyro%20reply')).items.filter(item => item.title === 'Gyro reply');
          assert.equal(replies.length, 1, 'Only one note saved from Gyro');
          const reply = (await api('shelf?id=' + replies[0].id)).items.find(item => item.id === replies[0].id);
          assert.equal(reply.text, 'Clear skies', 'The note contains only the reviewed answer');
          const lanterns = matches.items.filter(item => item.title === 'Lanterns');
          assert.equal(lanterns.length, 1, 'One saved Library app survives removing its shortcut');
          revision = (await api('shelf')).revision;
          const authored = await builder({ action: 'read', id: lanterns[0].id });
          assert.equal(authored.pinned, false);
          assert.ok(authored.body.includes('[ ] Pack binoculars'));
          assert.deepEqual(await builder({ action:'launch', id: original.id }),original);
          return;
        }
        if (previewOnly) {
          finished.unsubscribe(observePreview);
          assert.equal(!!devices[0].previews, false);
          assert.equal(!!devices[0].originals, false);
          assert.deepEqual(playback(), [true, true, true, true]);
          console.log('FILE_PLAYBACK_OWNER ' + JSON.stringify(playback()));
          const restricted = previewReads.some(([method, status]) => method === 'GET' && status === 403);
          const seen = successfulReads() >= 2;
          const revoked = previewReads.some(([method, status]) => method === 'HEAD' && status === 403);
          assert.ok(restricted && seen && revoked, JSON.stringify(previewReads));
          console.log('FILE_PREVIEW_OWNER ' + JSON.stringify([restricted, seen, revoked, successfulReads() === 3]));
          return;
        }
        if (accessOnly) {
          finished.unsubscribe(observeRefusal);
          assert.ok(concurrentEdit && !(await concurrentEdit).error && inspected);
          const saved = (await api('shelf')).items.find(item => item.id === note.focus);
          const unchanged = saved?.title === 'Dewdrop' && saved?.parent === id &&
            ['forestGolden', 'ForestGolden'].includes(saved.text);
          console.log('FILE_ACCESS_OWNER ' + JSON.stringify([
            refusals.has('save'), refusals.has('inspection'), refusals.has('history'), unchanged,
          ]));
          return;
        }
        if (lightingOnly) {
          assert.equal(devices[0].calendar, true);
          assert.ok(devices[0].appliances);
          assert.equal(writes.length, 0);
          const { items, history } = await api('agenda', { op: 'list' });
          assert.deepEqual([items, history], [[], []]);
          return;
        }
        if (repeatedHour) {
          const { items } = await api('agenda', { op: 'list' });
          assert.deepEqual(items.map(item => item.title), ['Early fern', 'Late fern']);
          console.log('CALENDAR_HOUR ' + JSON.stringify(items.map(item => new Date(item.at).toISOString())));
          return;
        }
        if (replayOnly) return;
        if (calendarOnly) {
          assert.ok(!devices[0].calendar);
          const { items } = await api('agenda', { op: 'list' });
          assert.equal(items.length, 2);
          assert.equal(calendarAdds.length, 3);
          console.log('CALENDAR_SNOOZE ' + JSON.stringify([
            observed.retained, observed.completed, observed.advanced,
          ]));
          console.log('CALENDAR_RETRY ' + JSON.stringify([
            calendarAdds.length, items.length, !!devices[0].calendar,
          ]));
          return;
        }
        if (reviewOnly) {
          console.log('REVIEW_OWNER ' + JSON.stringify(observed.review));
          return;
        }
        assert.ok(concurrentEdit);
        assert.ok(!(await concurrentEdit).error);
        const row = (await api('shelf')).items.find((i) => i.id === note.focus);
        assert.equal(row.parent, id);
        assert.equal(row.text.toLowerCase(), 'forestgolden');
        // Home omits tags for a note that has never been tagged.
        if (householdOnly) assert.equal(row.tags, undefined);
        else assert.deepEqual(row.tags, ['dawn']);
        // Only synthetic outcomes leave this fixture. Never log the invitation.
        console.log(
          'HOUSEHOLD_PAIR ' +
            JSON.stringify({
              grant: [
                observed.calendar,
                observed.expired,
                observed.withdrawn,
                observed.history,
              ],
              'timer-review': [observed.beforeStart, observed.hours],
              'light-review': [...observed.beforeLight, ...observed.afterLight],
              'gyro-review': [
                ...observed.preview,
                rows[1].attributes.temperature,
              ],
              'scene-retry': [
                rows[1].attributes.temperature,
                rows[0].state,
                rows[2].state,
                rows[3].state,
                writes.length,
                writes.at(-1)[1].entity_id,
              ],
            }),
        );
        return;
      }
      throw Error('Trial interrupted');
    }
  } finally {
    appliances.close();
    appliances.closeAllConnections();
    control.close();
    control.closeAllConnections();
    Date.now = realNow;
    await home?.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
