// Only the installation's profile index owns policy. The session ticket
// chooses the current person. No browser or phone can select another owner.
const flags = ['shared', 'homeChat', 'ai'];
const roles = ['admin', 'member', 'child'];
const choices = {
  light: ['night', 'dawn', 'day', 'twilight', 'midnight', 'local'],
  weather: ['local', 'clear', 'rain', 'storm', 'snow'],
};
const label = (value, length) =>
  typeof value === 'string' &&
  value.isWellFormed() &&
  value.trim() &&
  value.length <= length &&
  !/[\p{Cc}\p{Cf}]/u.test(value);
const invalid = { error: 'Check the profile settings.' };
const denied = { error: 'Enter an admin PIN.' };

function profilePolicy(db, checkPin) {
  // Upgrade the original installation owner exactly once. Missing rows in
  // an upgraded index must never confer a role or silently reset approvals.
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('PRAGMA user_version').get().user_version === 1) {
      db.exec(`CREATE TABLE policy(
        id TEXT PRIMARY KEY REFERENCES person,role TEXT NOT NULL CHECK(role IN ('admin','member','child')),
        shared INTEGER NOT NULL,homeChat INTEGER NOT NULL,ai INTEGER NOT NULL,
        homeName TEXT NOT NULL DEFAULT 'Home',mood TEXT NOT NULL DEFAULT '{}');
        INSERT INTO policy(id,role,shared,homeChat,ai)
        SELECT id,CASE original WHEN 1 THEN 'admin' ELSE 'member' END,1,1,1 FROM person;
        CREATE TABLE approved_contact(person TEXT NOT NULL REFERENCES person,contact TEXT NOT NULL,
          PRIMARY KEY(person,contact));
        CREATE TABLE subscription(singleton INTEGER PRIMARY KEY CHECK(singleton=1),account TEXT NOT NULL);
        PRAGMA user_version=2;`);
    }
    if (
      db
        .prepare(
          'SELECT 1 FROM person LEFT JOIN policy USING(id) WHERE role IS NULL LIMIT 1',
        )
        .get() ||
      db
        .prepare(
          "SELECT 1 FROM person WHERE NOT EXISTS(SELECT 1 FROM policy WHERE role='admin')",
        )
        .get()
    )
      throw Error('Restore the profile index.');
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  const admins = () =>
    db
      .prepare(
        "SELECT id,name FROM person JOIN policy USING(id) WHERE role='admin' ORDER BY person.rowid",
      )
      .all()
      .map((row) => ({ ...row }));
  const admin = (id, pin) =>
    admins().some((p) => p.id === id) && !!checkPin(id, pin);
  const permissions = ({ id, name, role, shared, homeChat, ai }) => ({
    id,
    name,
    role,
    shared: !!shared,
    homeChat: !!homeChat,
    ai: !!ai,
  });
  function profile(id) {
    const row = db
      .prepare(
        'SELECT policy.*,person.name FROM policy JOIN person USING(id) WHERE id=?',
      )
      .get(id);
    if (!row || !roles.includes(row.role)) throw Error('Locked');
    return {
      ...permissions(row),
      homeName: row.homeName,
      mood: JSON.parse(row.mood),
      external: row.role !== 'child',
      ...(row.role === 'child' && { admins: admins() }),
    };
  }
  function settings(input, role) {
    if (
      !roles.includes(role) ||
      flags.some(
        (key) => input[key] !== undefined && typeof input[key] !== 'boolean',
      )
    )
      return;
    return [
      role,
      ...flags.map((key) => Number(role !== 'child' || input[key] === true)),
    ];
  }
  function create(id, values) {
    db.prepare(
      'INSERT INTO policy(id,role,shared,homeChat,ai) VALUES(?,?,?,?,?)',
    ).run(id, ...values);
  }
  function command(id, input) {
    const me = profile(id);
    switch (input.op) {
      case 'profile':
        return { profile: me };
      case 'preferences': {
        const { homeName = me.homeName, mood = {} } = input;
        if (
          !label(homeName, 40) ||
          !mood ||
          typeof mood !== 'object' ||
          Array.isArray(mood) ||
          !Object.entries(mood).every(([key, value]) =>
            key === 'theme'
              ? label(value, 80)
              : Object.hasOwn(choices, key) && choices[key].includes(value),
          )
        )
          return invalid;
        db.prepare('UPDATE policy SET homeName=?,mood=? WHERE id=?').run(
          homeName.trim().normalize('NFC'),
          JSON.stringify({ ...me.mood, ...mood }),
          id,
        );
        return { profile: profile(id) };
      }
      case 'manage': {
        if (me.role !== 'admin' || !admin(id, input.pin)) return denied;
        const { target, role } = input;
        if (target !== undefined) {
          const values = settings(input, role);
          if (!values || typeof target !== 'string' || id === target)
            return invalid;
          const before = db
            .prepare('SELECT role FROM policy WHERE id=?')
            .get(target);
          if (!before) return invalid;
          db.prepare(
            'UPDATE policy SET role=?,shared=?,homeChat=?,ai=? WHERE id=?',
          ).run(...values, target);
          if (before.role !== role)
            db.prepare('DELETE FROM approved_contact WHERE person=?').run(
              target,
            );
        }
        return {
          profiles: db
            .prepare(
              'SELECT id,name,role,shared,homeChat,ai FROM person JOIN policy USING(id) ORDER BY person.rowid',
            )
            .all()
            .map(permissions),
        };
      }
      case 'approveContact': {
        const { contact, approved } = input;
        if (
          me.role !== 'child' ||
          typeof contact !== 'string' ||
          !/^[a-f0-9]{32}$/.test(contact) ||
          typeof approved !== 'boolean'
        )
          return invalid;
        if (!admin(input.authorizer, input.pin)) return denied;
        db.prepare(
          approved
            ? 'INSERT OR IGNORE INTO approved_contact VALUES(?,?)'
            : 'DELETE FROM approved_contact WHERE person=? AND contact=?',
        ).run(id, contact);
        return { ok: true };
      }
      default:
        return invalid;
    }
  }
  function bind(id, account) {
    if (
      typeof account !== 'string' ||
      !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(account)
    )
      return false;
    const me = profile(id);
    if (me.role === 'admin')
      db.prepare('INSERT OR IGNORE INTO subscription VALUES(1,?)').run(account);
    else if (!me.ai) return false;
    return (
      db.prepare('SELECT account FROM subscription WHERE singleton=1').get()
        ?.account === account
    );
  }
  function approved(id, contact) {
    return (
      typeof contact === 'string' &&
      !!db
        .prepare('SELECT 1 FROM approved_contact WHERE person=? AND contact=?')
        .get(id, contact)
    );
  }
  const linked = () =>
    !!db.prepare('SELECT 1 FROM subscription WHERE singleton=1').get();
  return {
    admins,
    admin,
    profile,
    settings,
    create,
    command,
    approved,
    bind,
    linked,
  };
}
module.exports = { profilePolicy };
