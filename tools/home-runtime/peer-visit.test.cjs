const { visitBrowser, limitRequests, closeVisitBrowser } = require('./visit-fixtures.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { startHome } = require(process.env.HOME_RUNTIME + '/home.cjs');

function visitDiagnostic(states, category) {
  return 'VISIT_STATE ' + states.join(' ') + ' ' + category;
}

test('Parity preserves the visit failure category and omits private data', (t) => {
  // Exercise the actual TAP reporter and adapter with a failed scratch test.
  const cwd = fs.mkdtempSync(join(tmpdir(), 'visit-diagnostic-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'tools/home-runtime');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(join(dir, 'peer-contacts.test.cjs'), '');
  const states = ['have-local-offer/complete/new/new/none', 'unavailable'];
  const diagnostic = visitDiagnostic(states, 'invalid');
  fs.writeFileSync(
    join(dir, 'peer-visit.test.cjs'),
    `require('node:test')('comparison', (t) => {
      t.diagnostic('VISIT_STATE unavailable unavailable invitationsecret');
      t.diagnostic('${diagnostic}');
      t.diagnostic('CONTACT_STATE meet 7 route/1/stable/failed/failed unavailable secret');
      t.diagnostic('CONTACT_STATE meet 7 route/1/stable/failed/failed unavailable');
      t.diagnostic('VISIT_CLOSE Enter closed input secret');
      t.diagnostic('VISIT_CLOSE Enter open timeout');
      const error = Error('replysecret 1234 5678');
      error.name = 'TimeoutError';
      error.stack = 'TimeoutError: replysecret\\n    at async /private/peer-contacts.test.cjs:42:19\\n    at answer (/secret/peer-contacts.test.cjs:200:21)\\n    at async /private/peer-contacts.test.cjs:3456:8';
      throw error;
    });`,
  );
  const result = require('node:child_process').spawnSync(
    process.execPath,
    [join(__dirname, '../parity/garden-visits.cjs')],
    {
      cwd,
      // The fixture starts its own test runner.
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
      encoding: 'utf8',
      input: JSON.stringify({
        feature: 'garden-visits',
        level: 'ui',
        target: 'web',
        tests: ['direct', 'saved-display', 'tv-link', 'groups', 'review', 'chat', 'calls', 'group-tv', 'group-meeting', 'group-files', 'private-review', 'review-route', 'early-packets', 'host-review', 'host-probe', 'host-upload', 'host-local', 'room-consent', 'regroup', 'inbox'],
      }),
    },
  );
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes('TimeoutError peer-contacts.test.cjs:42:19 peer-contacts.test.cjs:200:21 peer-contacts.test.cjs:3456:8'));
  assert.ok(result.stderr.includes(states.join(' ') + ' invalid'));
  assert.ok(result.stderr.includes('meet 7 route/1/stable/failed/failed unavailable'));
  assert.ok(result.stderr.includes('Enter open timeout'));
  assert.ok(!result.stderr.includes('Enter closed input'));
  assert.doesNotMatch(result.stderr, /secret|1234 5678/);
});

// Two independent local services, ephemeral profiles, synthetic media. Only
// the codes displayed by Visit cross from one browser context to the other.
test(
  'two Homes visit, chat, share a file and make calls by consent',
  { timeout: 90000 },
  async (t) => {
    const split = process.env.CG_SPLIT_VISIT;
    if (split) assert.match(split, /^cg-visit-[a-f0-9]{16}$/);
    const relay = split ? split + '-turn:3478' : process.env.CG_TEST_RELAY;
    if (relay && !split) assert.match(relay, /^127\.0\.0\.1:\d+$/);
    const browsers = [];
    async function launch() {
      if (!split && browsers.length) return browsers[0];
      const browser = await visitBrowser(t, split, browsers.length ? 'b' : 'a');
      browsers.push(browser);
      return browser;
    }
    const errors = [];
    const origins = new Set();
    const homes = new Map();
    const captures = (page) =>
      page.evaluate(
        () => window.probe.tracks.filter((x) => x.readyState === 'live').length,
      );
    const button = (page, name) =>
      page.getByRole('dialog').getByRole('button', { name, exact: true });
    async function saveReceived(page) {
      // Report only a status code on failure. Never retry a possibly completed import.
      let status = 'no-response';
      const record = response => {
        if (new URL(response.url()).pathname === '/api/drop') status = response.status();
      };
      page.on('response', record);
      try {
        await button(page, 'Save file').click();
        await page.getByText('Saved to Files.').waitFor();
      } catch {
        throw Error('Visit file save was not confirmed (' + status + ')');
      } finally {
        page.off('response', record);
      }
    }
    const prompts = [];
    async function open(width, personal = false) {
      const dir = fs.mkdtempSync(join(tmpdir(), 'garden-visit-'));
      let directory = join(dir, 'home'), people, profile, home;
      t.after(async () => {
        await home?.close();
        people?.close();
        fs.rmSync(dir, { recursive: true, force: true });
      });
      if (personal) {
        people = require('../../apps/home-desktop/garden-view/people.cjs').openPeople(dir);
        profile = people.control({ op: 'create', name: 'Anna', pin: '312843' });
        assert.equal(profile.directory, join(dir, 'Home-v1'));
        directory = profile.directory;
      }
      fs.mkdirSync(directory, { mode: 0o700 });
      home = await startHome(process.env.HOME_RUNTIME, directory, personal ? {
        person: people.session(directory, profile.ticket),
        access: () => 'drafts',
        localInference: {
          discoverModels: async () => ['fern'],
          streamChat: async ({messages, onText}) => {
            prompts.push(messages.filter(m => m.role !== 'system'));
            onText('Private reply');
            return 'Private reply';
          },
        },
      } : {});
      if (personal) {
        await home.chat({op:'models', provider:'ollama'});
        assert.ok((await home.chat({op:'connect', provider:'ollama', model:'fern'})).connected);
      }
      const url = new URL(home.url);
      origins.add(url.origin);
      const browser = await launch();
      const page = await browser.newPage({
        // A headless runner cannot answer Chromium's local-network prompt.
        // Limit these grants to this temporary profile and simulated devices.
        permissions: ['local-network-access', 'microphone', 'camera'],
        viewport: { width, height: 760 },
        // Match browser.test.cjs for software Plasma on CI. Keep CSS layout,
        // media capture, decoding and playback at their original sizes.
        deviceScaleFactor: 0.35,
        reducedMotion: 'reduce',
      });
      page.setDefaultTimeout(9000);
      page.on('pageerror', (e) => errors.push(e.message));
      await limitRequests(page, url.origin, split, errors);
      await page.addInitScript((relayOnly) => {
        const probe = (window.probe = { tracks: [], peers: [] });
        window.RTCPeerConnection = class extends RTCPeerConnection {
          constructor(config) {
            super(config);
            probe.peers.push(this);
          }
          visitState() {
            return [
              this.signalingState,
              this.iceGatheringState,
              this.iceConnectionState,
              this.connectionState,
              this.sctp?.state || 'none',
            ].join('/');
          }
          close() {
            // GardenPeer closes the transport before rendering the alert.
            this.beforeClose ??= this.visitState();
            super.close();
          }
          // Withhold unreachable direct candidates at the test boundary.
          // Both browsers still gather and choose paths with production policy.
          setRemoteDescription(description) {
            // The health probe trickles its candidates and has no media.
            if (!relayOnly || !description.sdp.includes('m=audio'))
              return super.setRemoteDescription(description);
            const sdp = description.sdp
              .split('\r\n')
              .filter(
                (line) =>
                  !line.startsWith('a=candidate:') ||
                  line.includes(' typ relay'),
              )
              .join('\r\n');
            if (!sdp.includes(' typ relay'))
              throw Error('Missing loopback relay candidate');
            return super.setRemoteDescription({ ...description, sdp });
          }
        };
        const devices = navigator.mediaDevices;
        const capture = devices.getUserMedia.bind(devices);
        devices.getUserMedia = async (request) => {
          const stream = await capture(request);
          probe.tracks.push(...stream.getTracks());
          return stream;
        };
      }, !!relay && !split);
      // As in browser.test.cjs, wait for the first software Plasma frame
      // separately. Keep every interaction at the normal action timeout.
      if(width>800) {
        await page.goto(url.href.replace('#','#visit:'));
        await page.getByRole('dialog',{name:'Visit'}).waitFor({timeout:30000});
        assert(!page.url().includes('#'));
      } else {
        await page.goto(url.href);
        const openGyro = page.getByRole('button', { name: 'Open Gyro', exact: true });
        await openGyro.waitFor({timeout:30000});
        await openGyro.click();
        const drawer = page.getByRole('dialog', {name:'Gyro'});
        await drawer.getByRole('button', {name:'Connected people'}).click();
        await drawer.getByRole('dialog', {name:'Visit'}).waitFor();
      }
      homes.set(page, { home, dir });
      return page;
    }
    try {
      const a = await open(1180, !relay),
        b = await open(390);
      assert.equal(origins.size, 2);
      const health = (page) => page.getByText('Connection health',{exact:true});
      if (!relay) {
        for (const page of [a,b]) {
          await health(page).click();
          assert.equal(await page.evaluate(() => window.probe.peers.length),0);
          await button(page,'Check this device').click();
          await page.getByText(/exchanged test data locally/).waitFor();
          assert.deepEqual(await page.evaluate(() => window.probe.peers.map(p =>
            [p.signalingState,p.getConfiguration().iceServers.length,p.getTransceivers().length])),[['closed',0,0],['closed',0,0]]);
          assert.equal(await page.evaluate(() => window.probe.tracks.length),0);
          await health(page).click();
        }
      }
      await b.getByPlaceholder('Paste invitation').fill('bad invite');
      await button(b, 'Join visit').click();
      await b.getByText(/invalid or expired/).waitFor();
      await button(b, 'Start over').click();
      if (split) {
        // This server only accepts TCP. An explicit UDP-only choice must
        // remain unavailable, and restarting must drop the credentials.
        await a.getByText('Family relay', { exact: true }).click();
        await a.getByLabel('Allow a relay for this visit').check();
        await a.getByLabel('Relay address').fill('turn:' + relay + '?transport=udp');
        await a.getByLabel('Relay user').fill('visit');
        await a.getByLabel('Relay password').fill(process.env.CG_VISIT_FIXTURE_PASS);
        await button(a, 'Create invitation').click();
        await a.getByText(/relay didn’t provide a route/).waitFor();
        await button(a, 'Start over').click();
        assert.equal(await a.getByLabel('Relay password').count(), 0);
        assert.equal(await a.evaluate(() => window.probe.peers[0].signalingState), 'closed');
      }
      if (!relay) {
        for(const page of [a,b]) {
          await health(page).click();
          await page.getByLabel('Direct only for this visit').check();
          await health(page).click();
        }
      }
      const passes = process.env.CG_PASS_FIXTURE;
      if (passes) {
        assert(relay && !split);
        for (const [page,side] of [[a,'a'],[b,'b']]) {
          await button(page,'Use a family pass').click();
          await page.getByLabel('Family connection pass').setInputFiles(join(passes,side+'.family-relay'));
          await button(page,'Use for this visit').click();
          await page.getByText(/Family connection ready/).waitFor();
          await health(page).click();
          const count = await page.evaluate(() => window.probe.peers.length);
          await button(page,'Test family relay').click();
          await page.getByText(/Local relay passed/).waitFor({timeout:17000});
          assert.deepEqual(await page.evaluate(i => window.probe.peers.slice(i).map(p =>
            [p.signalingState,p.getConfiguration().iceTransportPolicy,p.getTransceivers().length]),count),
            [['closed','relay',0],['closed','relay',0]]);
          assert.equal(await page.evaluate(() => window.probe.tracks.length),0);
          await health(page).click();
          assert.equal(await page.getByLabel('Relay password').count(),0);
        }
      } else if (relay)
        for (const page of [a, b]) {
          await page.getByText('Family relay', { exact: true }).click();
          await page.getByLabel('Allow a relay for this visit').check();
          await page.getByLabel('Relay address').fill('turn:' + relay);
          await page.getByLabel('Relay user').fill('visit');
          await page
            .getByLabel('Relay password')
            .fill(process.env.CG_VISIT_FIXTURE_PASS);
        }
      await button(a, 'Create invitation').click();
      const code = await a.getByLabel('Your invitation').inputValue();
      if (passes) {
        const pass=JSON.parse(fs.readFileSync(join(passes,'a.family-relay'),'utf8'));
        for(const field of [pass.user,pass.credential])assert(!atob(code.split('.')[1]).includes(field));
      } else if (relay)
        assert(
          !atob(code.split('.')[1]).includes(process.env.CG_VISIT_FIXTURE_PASS),
        );
      assert(!/[a-f0-9]{64}/i.test(atob(code.split('.')[1])));
      await b.getByPlaceholder('Paste invitation').fill(code);
      await button(b, 'Join visit').click();
      await a
        .getByPlaceholder('Paste reply')
        .fill(await b.getByLabel('Your reply').inputValue());
      await button(a, 'Connect').click();
      // Respect the full connection window on both sides. Capture only
      // state names and a bounded category before close erases the cause.
      async function comparison(page) {
        return page
          .locator('dialog.visit .visit-number, dialog.visit [role="alert"]')
          .evaluate(
            (el) => {
              if (el.matches('.visit-number')) return { digits: el.innerText };
              const text = el.textContent;
              const category = text.includes('No working route')
                ? 'route'
                : text.includes('invalid or expired')
                  ? 'invalid'
                  : text.includes('cannot negotiate')
                    ? 'media'
                    : text.includes('reconnect')
                      ? 'interrupted'
                      : 'closed';
              return { category };
            },
            undefined,
            { timeout: 32000 },
          )
          .then((result) => {
            if (!result.digits) throw Error('Visit failed: ' + result.category);
            return result.digits;
          });
      }
      try {
        const [one, two] = await Promise.all([comparison(a), comparison(b)]);
        assert.ok(
          /^\d{4} \d{4}$/.test(one) && one === two,
          'Comparison mismatch',
        );
      } catch (error) {
        const state = await Promise.all(
          [a, b].map((page) =>
            page
              .evaluate(() => {
                const pc = window.probe.peers.at(-1);
                return pc.beforeClose || pc.visitState();
              })
              .catch(() => 'unavailable'),
          ),
        );
        const category =
          error.message.match(/^Visit failed: ([a-z]+)$/)?.[1] ||
          (error.name === 'TimeoutError'
            ? 'timeout'
            : error.code === 'ERR_ASSERTION'
              ? 'mismatch'
              : 'comparison');
        t.diagnostic(visitDiagnostic(state, category));
        throw Error('Could not compare visits');
      }
      await button(a, 'Numbers match').click();
      await a.getByText('Waiting for the other person…').waitFor();
      assert.equal(
        await a.getByLabel('Visit message', { exact: true }).count(),
        0,
      );
      await button(b, 'Numbers match').click();
      for (const page of [a, b]) {
        await button(page, 'Video call').waitFor();
        if (!relay)
          assert.deepEqual(
            await page.evaluate(
              () => window.probe.peers.at(-1).getConfiguration().iceServers,
            ),
            [],
          );
        await page
          .getByText(relay ? 'Connected · Via relay' : 'Connected · Direct')
          .waitFor();
        await health(page).click();
        await page.getByText(relay ? /This visit uses a relay/ : /No relay is needed/).waitFor();
        await health(page).click();
        if (split) {
          // A route label alone cannot prove that both browsers used TCP.
          const actual = await page.evaluate(async () => {
            const stats = await window.probe.peers.at(-1).getStats();
            const transport = [...stats.values()].find((s) => s.selectedCandidatePairId);
            const selected = stats.get(transport.selectedCandidatePairId);
            const local = stats.get(selected.localCandidateId);
            return [local.candidateType, local.relayProtocol];
          });
          assert.deepEqual(actual, ['relay', 'tcp']);
        }
        assert.equal(await captures(page), 0);
      }
      // Hold the first receipt. Successful local enqueue is not delivery.
      await b.evaluate(() => {
        const send = RTCDataChannel.prototype.send;
        RTCDataChannel.prototype.send = function (data) {
          if (this.label === 'messages' && data === 'a:1') {
            window.releaseReceipt = () => send.call(this, data);
            RTCDataChannel.prototype.send = send;
          } else send.call(this, data);
        };
      });
      let receipts = 0;
      const hello = 'Hello 🌿\n<em>From home</em>';
      for (const [source, target, text] of [
        [a, b, hello],
        [b, a, 'Hi!'],
      ]) {
        await source.getByLabel('Visit message', { exact: true }).fill(text);
        await button(source, 'Send').click();
        await target.getByRole('log').getByText(text).waitFor();
        assert.equal(await target.getByRole('log').locator('em').count(), 0);
        const log = source.getByRole('log');
        if (source === a) {
          assert.equal(await log.locator('.mine small').innerText(), 'You · Sending…');
          await b.evaluate(() => window.releaseReceipt());
        }
        await log.getByText('You · Delivered', { exact: true }).waitFor();
        receipts++;
      }
      if (!relay) {
        assert.equal(await button(b,'Ask agents').count(), 0);
        const input = a.getByLabel('Visit message', {exact:true});
        await input.fill('Unsent');
        await button(a,'Ask agents').click();
        const picker = a.getByRole('group', {name:'Ask agents'});
        await picker.getByLabel(/Hi!/).check();
        await button(a,'Choose agents').click();
        await picker.getByLabel(/fern.*Local/).check();
        await button(a,'Review').click();
        assert.equal(await picker.getByLabel('Selected messages').textContent(), 'Hi!');
        assert.deepEqual(prompts, []);
        await picker.getByRole('button', {name:'Send',exact:true}).click();
        await picker.getByText('Private reply').waitFor();
        assert.deepEqual(prompts, [[{role:'user', content:'Hi!'}]]);
        assert.equal(await input.inputValue(), 'Unsent');
        await button(a,'Copy to draft').click();
        await button(a,'Done').click();
        assert.equal(await input.inputValue(), 'Unsent\n\nollama · fern: Private reply');
        assert.equal(await b.getByText(/Private reply/).count(), 0);
        await input.clear();
      }
      // Exercise disk staging, approval, local import and streaming back
      // from Files above the old cap, including a short final block.
      const payload = Buffer.alloc((relay ? 1 : 17) * 1024 * 1024 + 7, 123);
      for (let n = 0; n < payload.length; n += 16384) payload[n] = n / 16384 % 251;
      const file = {
        name: 'sample.bin',
        mimeType: 'application/octet-stream',
        buffer: payload,
      };
      await a.getByLabel('Send file', { exact: true }).setInputFiles(file);
      await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
      await button(b, 'Decline file').click();
      await a.getByText('File declined.').waitFor();
      await a.getByLabel('Send file', { exact: true }).setInputFiles(file);
      await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
      if (!relay) {
        // Stall one disk write so the credit window fills even on loopback.
        await b.evaluate(() => {
          const proto = FileSystemWritableFileStream.prototype;
          const write = proto.write;
          proto.write = async function (bytes) {
            proto.write = write;
            await new Promise(resolve => { window.resumeDisk = resolve; });
            return write.call(this, bytes);
          };
        });
      }
      await button(b, 'Accept file').click();
      if (!relay) {
        await b.waitForFunction(() => !!window.resumeDisk);
        await button(a, 'Pause send').click();
        await b.getByText(/Paused by sender/).waitFor();
        await button(b, 'Pause receipt').click();
        await a.getByText(/Paused by both/).waitFor();
        await b.evaluate(() => window.resumeDisk());
        await button(a, 'Resume send').click();
        await a.getByText(/Paused by recipient/).waitFor();
        await button(b, 'Resume receipt').click();
      }
      const download = b.waitForEvent('download');
      await b.getByRole('link', { name: 'Download file' }).click();
      assert(fs.readFileSync(await (await download).path()).equals(payload));
      const copies = async (page) =>
        (await homes.get(page).home.request({ op: 'read' })).rows.filter(
          (row) => row.file === 'original' && row.title === file.name,
        ).length;
      // Acceptance and a browser download never grant permission to import.
      assert.equal(await button(b, 'Save to Files').count(), 1);
      await button(b, 'Save to Files').click();
      await button(b, 'Cancel save').click();
      assert.equal(await copies(b), 0);
      await button(b, 'Save to Files').click();
      await b.getByRole('dialog').getByText('Library', { exact: true }).waitFor();
      // A new offer must not replace the first download or its save review.
      const followUp = { ...file, name: 'next.bin', buffer: Buffer.from('next') };
      await a.getByText('File delivered.').waitFor();
      await a.getByLabel('Send file', { exact: true }).setInputFiles(followUp);
      await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
      await button(b, 'Accept file').waitFor();
      assert(await button(b, 'Accept file').isDisabled());
      await a.getByText('Waiting for acceptance · next.bin').waitFor();
      // Simulate paused background polling across the first import. The
      // second review must refresh the folder even after the visitor leaves.
      await b.evaluate(() =>
        Object.defineProperty(document, 'hidden', { value: true, configurable: true }),
      );
      await saveReceived(b);
      const localCopies = await Promise.all([copies(a), copies(b)]);
      assert.deepEqual(localCopies, [0, 1]);
      const { home, dir } = homes.get(b);
      const savedFiles = await home.request({ op: 'read' });
      const destination = join(dir, 'roundtrip.bin');
      const exported = await home.request({
        op: 'export',
        id: savedFiles.rows.find((row) => row.title === file.name).id,
        revision: savedFiles.revision,
        value: require('node:url').pathToFileURL(destination).href,
      });
      assert.ifError(exported.error);
      assert(fs.readFileSync(destination).equals(payload));
      await button(b, 'Dismiss').click();
      await button(b, 'Accept file').click();
      await a.getByText('File delivered.').waitFor();
      const nextDownload = b.waitForEvent('download');
      await b.getByRole('link', { name: 'Download file' }).click();
      assert(fs.readFileSync(await (await nextDownload).path()).equals(followUp.buffer));
      await button(b, 'Save to Files').click();
      await saveReceived(b);
      await button(b, 'Dismiss').click();
      // The receiving Home can now offer the saved original back without
      // exporting a copy or sharing a folder. Browsing is local to that Home.
      const originalReads = [];
      b.on('request', (request) => {
        if (
          request.url().endsWith('/api/visit-file') &&
          ['read','prepare'].includes(request.postDataJSON().op)
        )
          originalReads.push(request.postDataJSON().id);
      });
      await button(b, 'Choose from Files').click({ timeout: 5000 });
      await b.getByLabel('Find a file').fill('sample.bin');
      await button(b, 'Find').click();
      await button(b, 'sample.bin').click();
      await button(b, 'Cancel offer').click();
      assert.equal(await button(a, 'Accept file').count(), 0);
      assert.equal(originalReads.length, 0);
      await button(b, 'sample.bin').click();
      await button(b, 'Offer file').click();
      await button(a, 'Accept file').waitFor();
      assert.deepEqual(originalReads, [
        savedFiles.rows.find((row) => row.title === file.name).id,
      ]);
      await button(a, 'Accept file').click();
      const returned = a.waitForEvent('download');
      await a.getByRole('link', { name: 'Download file' }).click();
      const returnCopy = fs.readFileSync(await (await returned).path());
      assert(returnCopy.equals(payload));
      await button(a, 'Dismiss').click();
      await b.getByText('File delivered.').waitFor();
      assert.deepEqual(await Promise.all([copies(a), copies(b)]), localCopies);
      // Review two originals across searches. Only the current file may
      // be read, and the next upload must wait for a fresh acceptance.
      const libraryBatch = [];
      originalReads.length = 0;
      await button(b, 'Choose from Files').click();
      await button(b, 'Select several').click();
      for (const item of [followUp, file]) {
        await b.getByLabel('Find a file').fill(item.name);
        await button(b, 'Find').click();
        await button(b, item.name).click();
      }
      await button(b, 'Review 2 files').click();
      assert.deepEqual(originalReads, []);
      await button(b, 'Offer 2 files').click();
      for (const [i, item] of [followUp, file].entries()) {
        await button(a, 'Accept file').waitFor();
        assert.equal(originalReads.length, i + 1);
        await button(a, 'Accept file').click();
        const saving = a.waitForEvent('download');
        await a.getByRole('link', { name: 'Download file' }).click();
        const saved = await saving;
        assert.equal(saved.suggestedFilename(), item.name);
        const bytes = fs.readFileSync(await saved.path());
        assert.ok(bytes.equals(item.buffer));
        libraryBatch.push(bytes.length);
        await button(a, 'Dismiss').click();
      }
      await b.getByText('2 of 2 delivered.').waitFor();
      assert.equal(new Set(originalReads).size, 2);
      assert.deepEqual(await Promise.all([copies(a), copies(b)]), localCopies);
      if (!relay) {
        const pixel=Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPgTNQEAAEKAJRDd0sCAAAAAElFTkSuQmCC','base64');
        await a.getByLabel('Send file',{exact:true}).setInputFiles({name:'leaf.png',mimeType:'image/png',buffer:pixel});
        await button(a,'Offer 1 file').click();
        await button(b,'Accept file').waitFor();
        assert.equal(await button(b,'View image').count(),0);
        await button(b,'Accept file').click();
        const image=b.getByRole('img',{name:'leaf.png'});
        await button(b,'View image').waitFor();
        assert.equal(await image.count(),0);
        await button(b,'View image').click();
        await image.waitFor();
        assert.equal(await image.evaluate(async img=>{await img.decode();return img.naturalWidth}),1);
        await button(b,'Dismiss').click();
        await image.waitFor({state:'detached'});
      }
      let camerasBeforeConsent = 0;
      const afterSwitch = [];
      const afterCameraLoss = [];
      for (const [invitation, answer, kind, disconnect] of [
        ['Audio', 'Accept', 'Audio'],
        ['Video', 'Audio only', 'Audio'],
        ['Video', 'Answer with video', 'Video'],
        ['Video', 'Answer with video', 'Video', true],
      ]) {
        await button(a, invitation + ' call').click();
        const accept = button(b, answer);
        await accept.waitFor();
        for (const page of [a, b]) assert.equal(await captures(page), 0);
        await accept.click();
        for (const page of [a, b]) {
          await page.getByText(kind + ' call connected').waitFor();
          assert.equal(await captures(page), kind === 'Video' ? 2 : 1);
          if (answer === 'Audio only') {
            // Count even a camera that opened briefly and then stopped.
            camerasBeforeConsent += await page.evaluate(() =>
              window.probe.tracks.filter((t) => t.kind === 'video').length,
            );
          }
          await page.waitForFunction((video) => {
            const media = document.querySelector(
              '.peer-call [aria-label="Remote participant"]',
            );
            return (
              media && media.currentTime > 0 && (!video || media.videoWidth > 0)
            );
          }, kind === 'Video');
        }
        const media = a.locator('.peer-call [aria-label="Remote participant"]');
        const original = await media.elementHandle();
        await button(a, 'Focus call').click();
        assert.equal(await a.locator('[role="log"]').isVisible(), false);
        assert.equal(await a.locator(':focus').innerText(), 'Mute');
        await a.keyboard.press('ArrowLeft');
        assert.equal(await a.locator(':focus').innerText(), 'End call');
        await a.keyboard.press('ArrowRight');
        await a.keyboard.press('Enter');
        await button(a, 'Unmute').waitFor();
        await button(a, 'Show visit').click();
        await a.getByRole('log').waitFor();
        assert.ok(await original.evaluate((el) => el.isConnected && !el.paused));
        await button(a, 'Unmute').click();
        if (kind === 'Video') {
          // Check the codecs carrying real packets in each direction. Keep
          // connection IDs, network addresses and raw statistics out of CI.
          for (const page of [a, b]) {
            const codecs = await page.evaluate(async () => {
              const stats = await window.probe.peers.at(-1).getStats();
              return [...stats.values()]
                .filter((row) => row.type === 'inbound-rtp' && row.bytesReceived > 0)
                .map((row) => stats.get(row.codecId)?.mimeType)
                .filter((name) => /^(audio|video)\/[a-z0-9.-]+$/i.test(name));
            });
            assert.ok(codecs.some((name) => name.startsWith('audio/')));
            assert.ok(codecs.some((name) => name.startsWith('video/')));
            t.diagnostic('VISIT_CODECS ' + codecs.sort().join(' '));
          }
          await button(b, 'Pause video').click();
          await button(b, 'Resume video').click();
          await button(b, 'Mute').click();
          if (disconnect) {
            // stop() alone does not fire the browser's hardware removal event.
            await b.evaluate(() => {
              const camera = window.probe.tracks.find(
                (t) => t.kind === 'video' && t.readyState === 'live',
              );
              camera.stop();
              camera.dispatchEvent(new Event('ended'));
            });
          } else {
            await button(a, 'Switch to audio').click();
          }
          const outcome = disconnect ? afterCameraLoss : afterSwitch;
          for (const page of [a, b]) {
            await page.getByText(disconnect && page === b
              ? 'Camera disconnected. Audio call continues.'
              : 'Audio call connected').waitFor();
            outcome.push(await page.evaluate(() =>
              window.probe.tracks
                .filter((t) => t.readyState === 'live')
                .map((t) => [t.kind, t.enabled]),
            ));
            assert.equal(await page.locator('.peer-call video').count(), 0);
          }
          await button(b, 'Unmute').click();
        }
        await button(a, 'End call').click();
        for (const page of [a, b]) {
          await button(page, 'Audio call').waitFor();
          assert.equal(await captures(page), 0);
        }
      }
      assert.equal(camerasBeforeConsent, 0);
      assert.deepEqual(afterSwitch, [[['audio', true]], [['audio', false]]]);
      assert.deepEqual(afterCameraLoss, afterSwitch);
      const tracks = (await captures(a)) + (await captures(b));
      await a.getByText('Save conversation', { exact: true }).click();
      await a.getByLabel('Conversation name').fill('Family weekend');
      // Commit on the owner's Home but lose the reply. Only the owner's
      // second click may try again, and it must find the same local copy.
      let firstSave;
      await a.route(new URL('/api/visits', a.url()).href, async (route) => {
        const response = await route.fetch({ maxRedirects: 0 });
        firstSave = (await response.json()).id;
        await route.abort();
      }, { times: 1 });
      await button(a, 'Save on this Home').click();
      await a.getByText(/Save not confirmed/).waitFor();
      assert.ok(firstSave);
      await a.getByLabel('Conversation name').fill('Another name');
      await a.getByText(/Saving now creates a separate copy/).waitFor();
      await a.getByLabel('Conversation name').fill('Family weekend');
      await a.getByText(/keep just one copy/).waitFor();
      const result = a.waitForResponse((r) => r.url().endsWith('/api/visits'));
      await button(a, 'Save on this Home').click();
      const confirmation = await result;
      assert.equal(confirmation.status(), 200);
      assert.equal((await confirmation.json()).id, firstSave);
      await a.getByText('Conversation saved.').waitFor();
      assert.equal(await button(a, 'Save on this Home').isDisabled(), true);
      // A completed file can still be saved after the sender hangs up.
      await a.getByLabel('Send file', { exact: true }).setInputFiles({
        ...file, name: 'last.bin', buffer: Buffer.from('goodbye'),
      });
      await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
      await button(b, 'Accept file').click();
      await button(b, 'Save to Files').waitFor();
      await a.getByText('File delivered.').waitFor();
      await a.getByLabel('Send file', { exact: true }).setInputFiles(followUp);
      await a.getByRole('button', { name: 'Offer 1 file', exact: true }).click();
      await button(b, 'Decline file').waitFor();
      // Lose a receipt right before the recipient leaves. The sender must
      // know delivery is uncertain, even though text actually arrived.
      await a.evaluate(() => {
        const send = RTCDataChannel.prototype.send;
        RTCDataChannel.prototype.send = function (data) {
          if (this.label !== 'messages' || data !== 'a:2') send.call(this, data);
        };
      });
      await b.getByLabel('Visit message', { exact: true }).fill('See you soon');
      await button(b, 'Send').click();
      await a.getByRole('log').getByText('See you soon').waitFor();
      const draft = 'Private draft\nfor this visit only';
      await b.getByLabel('Visit message', { exact: true }).fill(draft);
      await button(a, 'Leave visit').click();
      await button(b, 'Start over').waitFor();
      await b.getByText(/Some messages are unconfirmed/).waitFor();
      assert.equal(await button(b, 'Accept file').count(), 0);
      assert.equal(await button(b, 'Decline file').count(), 0);
      const log = b.getByRole('log', { name: 'Visit messages' });
      assert.equal(await log.getByText('See you soon').count(), 1);
      assert.equal(await log.getByText(/Delivery unknown/).count(), 1);
      assert.equal(await log.getByText(/Sending/).count(), 0);
      const unsent = b.getByLabel('Unsent draft', { exact: true });
      assert.equal(await unsent.inputValue(), draft);
      assert.equal(await unsent.isEditable(), false);
      assert.equal(await button(b, 'Send').count(), 0);
      await button(b, 'Save to Files').click();
      await saveReceived(b);
      await b.evaluate(() => { delete document.hidden; });
      // Save on the sender's own Home after the interruption. Neither the
      // draft nor the private title may cross into the other Home's history.
      await b.getByText('Save conversation', { exact: true }).click();
      await b.getByLabel('Conversation name').fill('Local notes');
      await button(b, 'Save on this Home').click();
      await b.getByText('Conversation saved.').waitFor();
      await button(b, 'Start over').click();
      assert.equal(await log.count(), 0);
      assert.equal(await b.getByRole('link', { name: 'Download file' }).count(), 0);
      assert.equal(await unsent.count(), 0);
      assert.equal(await b.getByPlaceholder('Paste invitation').inputValue(), '');
      await b.getByPlaceholder('Paste invitation').fill('invalid');
      await button(b, 'Join visit').click();
      await button(b, 'Start over').waitFor();
      assert.equal(await b.getByText('Save conversation').count(), 0);
      assert.equal(await b.getByText(/Some messages are unconfirmed/).count(), 0);
      for (const page of [b, a]) {
        await page.reload();
        await page.getByRole('button', { name: 'Visit', exact: true }).click();
        await button(page, 'Saved conversations').click();
        await button(page, 'Show saved conversations').click();
      }
      await button(b, 'Local notes').click();
      const saved = b.getByRole('log', { name: 'Saved messages' });
      await saved.getByText('See you soon').waitFor();
      assert.deepEqual(await saved.locator('[dir=auto]').allTextContents(), [
        hello, 'Hi!', 'See you soon',
      ]);
      b.once('dialog', (d) => d.accept());
      await button(b, 'Delete conversation').click();
      await b.getByText('No saved conversations.').waitFor();
      await button(a, 'Family weekend').click();
      await a.getByRole('log').getByText(hello).waitFor();
      assert.equal(await a.getByRole('log').locator('small').count(), 2);
      a.once('dialog', (d) => d.accept());
      await button(a, 'Delete conversation').click();
      await a.getByText('No saved conversations.').waitFor();
      t.diagnostic(
        'VISIT_RESULT ' +
          JSON.stringify({
            homes: origins.size,
            bytes: payload.length,
            localCopies,
            offeredFromFiles: returnCopy.length,
            libraryBatch,
            route: relay ? 'relay' : 'direct',
            receipts,
            camerasBeforeConsent,
            afterSwitch,
            afterCameraLoss,
            tracks,
          }),
      );
      assert.deepEqual(errors, []);
    } finally {
      await Promise.all(browsers.map(closeVisitBrowser));
    }
  },
);

test('history stays within its personal Home and survives service restart', async (t) => {
  const root = fs.mkdtempSync(join(tmpdir(), 'visit-privacy-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  async function local(folder, config, run) {
    const dir = join(root, folder);
    fs.mkdirSync(dir, { recursive: true });
    const home = await startHome(process.env.HOME_RUNTIME, dir, config);
    const { origin, hash } = new URL(home.url);
    try {
      await run((input, access = hash.slice(1), path = '/api/visits') =>
        fetch(origin + path, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + access,
          },
          body: JSON.stringify(input),
        }),
      );
    } finally {
      await home.close();
    }
  }
  const list = { op: 'list' };
  const attempt = {
    op: 'save',
    nonce: 'c'.repeat(32),
    title: 'Family',
    lines: [{ at: Date.now(), mine: false, body: 'Hello' }],
  };
  let id;
  await local('personal', {}, async (request) => {
    assert.equal((await request(list, 'wrong')).status, 401);
    const result = await request(attempt);
    assert.equal(result.status, 200);
    id = (await result.json()).id;
  });
  await local('personal', {}, async (request) => {
    // The browser missed the first reply and explicitly retries after restart.
    const retry = await request(attempt);
    assert.equal(retry.status, 200);
    assert.deepEqual(await retry.json(), { id });
    assert.equal((await (await request(list)).json()).items.length, 1);
    const saved = await (await request({ op: 'open', id })).json();
    assert.equal(saved.lines[0].body, 'Hello');
  });
  await local('another', {}, async (request) => {
    assert.equal((await request({ op: 'open', id })).status, 404);
  });
  for (const mode of ['demo', 'device'])
    await local(mode, { [mode]: true }, async (request) => {
      assert.equal((await request(list)).status, 403);
      assert.equal(
        (await request(list, undefined, '/api/visit-file')).status,
        403,
      );
    });
});
