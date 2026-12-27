// Private, single-use entry point for the installed Home owner. No command
// channel, graph editor, HTTP listener or data returned to the renderer.
const { workerData, parentPort } = require('node:worker_threads');
const { isDeepStrictEqual } = require('node:util');
const SQLite = require('better-sqlite3');
const { atlasPages } = require('./atlas-pages.cjs');

async function build() {
  const { filename, scope, shell } = workerData;
  const file = new SQLite(filename, { fileMustExist: true });
  try {
    if (file.pragma('journal_mode', { simple: true }) !== 'wal')
      throw Error('Expected the Home owner to have opened WAL');
    // Bound the page cache and bulk index sorter on this private connection
    // without shrinking the interactive owner's cache.
    file.pragma('cache_size=-4096');
    // The original connection may still point at a moved installation.
    // Never prepare tables in a different Home now occupying that path.
    const setting = file
      .prepare('SELECT value FROM settings WHERE key=?')
      .pluck();
    const plan = JSON.parse(setting.get('home:destinations:1'));
    if (
      setting.get('cruxgarden:local:authorId') !== scope.authorId ||
      setting.get('cruxgarden:local:homeId') !== scope.homeId ||
      !isDeepStrictEqual(plan.ids, shell.ids) ||
      plan.filesRoot !== shell.filesRoot
    )
      throw Error('Atlas preparation belongs to a different Home');
    // Match the runtime's JSON binding of the installed route list to
    // json_each(). The cache can also upgrade its guards in one transaction.
    const bind = (arg) => (Array.isArray(arg) ? JSON.stringify(arg) : arg);
    // The same insert and keyset lookup alternate for every source
    // batch. Retain just the most recent statement for each method.
    const statement = (method) => {
      let stmt;
      return (sql, args = []) => {
        if (stmt?.source !== sql) stmt = file.prepare(sql);
        return stmt[method](args.map(bind));
      };
    };
    const db = {
      installation: (operation) => operation(file),
      run: statement('run'),
      all: statement('all'),
      get: statement('get'),
    };
    await atlasPages(
      db,
      scope,
      shell,
      undefined,
      true,
      true,
      false,
      () => new Promise((resolve) => setImmediate(resolve)),
    );
  } finally {
    file.close();
  }
}

build().then(() => parentPort.postMessage('complete'));
