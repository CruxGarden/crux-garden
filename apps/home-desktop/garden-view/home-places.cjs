// Owner-only routes. These locations use the same address vocabulary as
// Atlas without putting private tools into general search or navigation.
const { randomUUID } = require('node:crypto');
const { privateGraph } = require('./content-graph.cjs');
const { atlasPath } = require('./atlas-address.cjs');
const panels = {
  account: 'settings',
  devices: 'settings',
  people: 'home',
  shared: 'home',
  offline: 'books',
  visits: 'visit',
};
const tools = {
  agenda: 'calendar',
  lights: 'smartHome',
  scopedGyro: 'gyro',
  gyro: 'gyro',
  'visit-contacts': 'visit',
  'atlas-app': 'builder',
  shelf: 'library',
  files: 'library',
};

function homePlaces(db, scope, shell) {
  const { ids, builtins } = shell;
  return db.installation((c) =>
    c.transaction(() => {
      const g = privateGraph(c, scope);
      const addresses = new Map();
      for (const [area, parentRole] of Object.entries(panels)) {
        const parent = ids[parentRole];
        const rows = g
          .list(parent, 'panel')
          .filter((row) => row.value.area === area);
        if (rows.length > 1) throw Error('Ambiguous installation destination.');
        const id = rows[0]?.id ?? randomUUID();
        if (!rows.length) g.write(parent, 'panel', id, { area });
        addresses.set(area, atlasPath({ gardenId: parent, cruxId: id }));
      }
      for (const [area, role] of Object.entries(tools)) {
        const node = builtins.get(ids[role]);
        addresses.set(
          area,
          atlasPath({ gardenId: node.parentId, cruxId: node.id }),
        );
      }
      return (area) => addresses.get(area);
    })(),
  );
}
module.exports = { homePlaces };
