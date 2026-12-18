// Disposable host for tests only. Always create a new private database.
const {
  openFiles,
} = require('../../apps/home-desktop/garden-view/file-owner.cjs');
const fs = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');

async function fixture() {
  const dir = fs.mkdtempSync(join(tmpdir(), 'garden-remote-'));
  let owner;
  async function close() {
    try {
      await owner?.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  try {
    owner = await openFiles(
      resolve(
        process.env.FILES_API ||
          join(__dirname, '../../../api/build/local-runtime'),
      ),
      dir,
    );
    const { rows } = await owner.request({ op: 'read' });
    async function mutate(op, id, value) {
      const before = await owner.request({ op: 'read' });
      const item = before.rows.find((r) => r.id === id);
      const result = await owner.request({
        op,
        id,
        value,
        revision: before.revision,
        expectedParent: before.rows[item.parent]?.id,
      });
      if (result.error) throw Error(result.error);
      return result.focus;
    }
    const draft = await mutate('create', rows[1].id, {
      title: 'Draft',
      description: fs
        .readFileSync(join(__dirname, 'draft.txt'), 'utf8')
        .trimEnd(),
    });
    return { owner, rows, draft, mutate, close };
  } catch (e) {
    await close();
    throw e;
  }
}
module.exports = { fixture };
