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
const names = {
  account: 'Account', devices: 'Devices', people: 'Profile', shared: 'Shared',
  offline: 'Offline Wikipedia', visits: 'Saved conversations',
};
const tools = {
  agenda: 'calendar',
  lights: 'smartHome',
  scopedGyro: 'gyro',
  gyro: 'gyro',
  'visit-contacts': 'visit',
  'atlas-app': 'builder',
  'agenda/changes': 'calendar',
  'builder-project': 'builder',
  shelf: 'library',
  files: 'library',
};

function homePlaces(db, scope, shell) {
  const { ids, builtins } = shell;
  return db.installation((c) =>
    c.transaction(() => {
      const g = privateGraph(c, scope);
      const addresses = new Map();
      // Calendar and Smart Home are discoverable in Atlas, but a paired
      // conversation at either tool still needs the live panel grant.
      const panelsById = new Map([[ids.calendar, 'agenda'], [ids.smartHome, 'lights']]);
      for (const [role, id] of Object.entries(ids)) {
        const node = builtins.get(id);
        if (!node) continue;
        addresses.set(role, atlasPath(role === 'home' ? { gardenId: id }
          : { gardenId: node.parentId, cruxId: id }));
      }
      for (const [area, parentRole] of Object.entries(panels)) {
        const parent = ids[parentRole];
        const rows = g
          .list(parent, 'panel')
          .filter((row) => row.value.area === area);
        if (rows.length > 1) throw Error('Ambiguous installation destination.');
        const id = rows[0]?.id ?? randomUUID();
        if (!rows.length) g.write(parent, 'panel', id, { area });
        addresses.set(area, atlasPath({ gardenId: parent, cruxId: id }));
        panelsById.set(id, area);
      }
      for (const [area, role] of Object.entries(tools)) {
        const node = builtins.get(ids[role]);
        addresses.set(
          area,
          atlasPath({ gardenId: node.parentId, cruxId: node.id }),
        );
      }
      function location(area) { return addresses.get(area); }
      location.panel = id => panelsById.get(id);
      location.directory = (allowed) => Object.fromEntries(
        [...addresses].filter(([area]) => allowed(area)),
      );
      location.addTitles = (ids, titles, allowed) => {
        for (const id of ids) {
          const area = location.panel(id);
          if (!area) continue;
          if (!allowed(area)) titles.delete(id);
          else if (Object.hasOwn(names, area)) titles.set(id, names[area]);
        }
        return titles;
      };
      return location;
    })(),
  );
}
module.exports = { homePlaces };
