// Native owner only. No private folder paths, original bytes or source
// identities are written to Shared or returned as part of a Shared page.
const { shareable } = require('./shared-folder.cjs');
const { advanced } = require('./library-search.cjs');

const unavailable = { error: 'File unavailable. Refresh and try again.' };
const fields = {
  originals: ['query', 'start'],
  shareFile: [
    'id',
    'revision',
    'privateId',
    'privateRevision',
    'title',
    'size',
  ],
  copyFile: ['id', 'revision'],
};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

async function sharedTransfer({ owner, folder, input, person, valid }) {
  try {
    if (
      valid() !== true ||
      !input ||
      Object.getPrototypeOf(input) !== Object.prototype
    )
      return unavailable;
    const {
      op,
      query,
      start,
      id,
      revision,
      privateId,
      privateRevision,
      title,
      size,
    } = input;
    if (
      typeof op !== 'string' ||
      !Object.hasOwn(fields, op) ||
      Object.keys(input).length !== fields[op].length + 1 ||
      !fields[op].every((key) => Object.hasOwn(input, key))
    )
      return unavailable;
    if (op === 'originals') {
      // Limit searches to file titles. Never scan note bodies or originals.
      if (
        typeof query !== 'string' ||
        query.length > 120 ||
        advanced(query) ||
        /(^|\s)#/.test(query) ||
        !Number.isSafeInteger(start) ||
        start < 0
      )
        return unavailable;
      const expected = owner.currentRevision();
      const page = await owner.request({
        op: 'read',
        windowed: true,
        browser: true,
        revision: expected,
        shelf: { project: true, query: 'type:file ' + query.trim(), start },
      });
      const { shelf } = page;
      if (
        page.error ||
        page.migration ||
        !shelf ||
        shelf.unavailable ||
        page.revision !== expected ||
        owner.currentRevision() !== expected ||
        valid() !== true
      )
        return unavailable;
      const byId = new Map(page.rows.map((row) => [row.id, row]));
      const rows = [];
      for (const id of shelf.ids) {
        const row = byId.get(id);
        if (
          row?.file === 'original' &&
          !row.trashed &&
          !row.garden &&
          !row.version &&
          shareable(row.title, row.size)
        )
          rows.push({ id, title: row.title, size: row.size });
      }
      return {
        privateRevision: expected,
        rows,
        start: shelf.start,
        limit: shelf.limit,
        more: shelf.start + shelf.limit < shelf.total,
      };
    }
    if (
      typeof id !== 'string' ||
      !uuid.test(id) ||
      typeof revision !== 'string' ||
      !uuid.test(revision)
    )
      return unavailable;
    if (op === 'copyFile') {
      const file = await folder.exportOriginal({ id, revision }, person, valid);
      if (file.error) return file;
      return valid() === true &&
        (await owner.receiveShared(file.title, file.bytes, valid)) &&
        valid() === true
        ? { ok: true }
        : unavailable;
    }
    if (
      typeof privateId !== 'string' ||
      !uuid.test(privateId) ||
      !shareable(title, size)
    )
      return unavailable;
    const active = () =>
      valid() === true && owner.currentRevision() === privateRevision;
    if (!active()) return unavailable;
    const bytes = await owner.visitOriginal(
      privateId,
      privateRevision,
      title,
      size,
    );
    if (!active() || bytes?.length !== size) return unavailable;
    return await folder.importOriginal(
      { id, revision, title, bytes },
      person,
      active,
    );
  } catch {
    return unavailable;
  }
}
module.exports = { sharedTransfer };
