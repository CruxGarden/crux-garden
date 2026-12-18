// Exercise the sample through an isolated local API. List position is not identity.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const records = require('./sample.json');
const { LocalGraphRuntime } = require(path.resolve(process.argv[2]));
async function check() {
  const scratch = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'garden-view-'));
  try {
    const db = await LocalGraphRuntime.create(path.join(scratch, 'test.db'));
    try {
      const ids = [(await db.enterLocalGarden()).id];
      const s = Object.fromEntries((await db.listSettings()).map(x => [x.key, x.value]));
      const scope = {authorId:s['cruxgarden:local:authorId'], homeId:s['cruxgarden:local:homeId']};
      for (const item of records.slice(1)) {
        const id = randomUUID();
        await db.createCrux({...scope, id, slug:id, title:item.title, gardenId:ids[item.parent],
                             kind:item.garden ? 'garden' : 'page'});
        ids.push(id);
      }
      for (const [i, row] of records.entries()) {
        if (!row.garden) continue;
        let after;
        const seen = [];
        do {
          const page = await db.navigateGarden({gardenId:ids[i], limit:3, after}, scope);
          assert.equal(page.status, 'ready');
          for (const item of page.items) {
            const index = ids.indexOf(item.id);
            assert.equal(records[index].title, item.title);
            assert.equal(records[index].parent, i);
            assert.equal(item.kind, records[index].garden ? 'garden' : 'page');
            assert(!seen.includes(index));
            seen.push(index);
          }
          after = page.next;
        } while (after);
        assert.equal(seen.length, records.filter(x => x.parent === i).length);
      }
      console.log(ids.length, 'sample placements checked');
    } finally { await db.close(); }
  } finally { fs.rmSync(scratch, {recursive:true, force:true}); }
}
check().catch(error => {console.error(error); process.exitCode = 1;});
