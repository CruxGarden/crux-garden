// A project is a Library note. Its kind only selects a built-in renderer.
// Only a private owner command can add the kind during the original create.
const projectKind = Symbol('builder');
const fromConnect = Symbol('fromConnect');
const kinds = ['file', 'website', 'quiz', 'art', 'music'];
const pageSize = 16;
const voices = ['soft', 'pluck', 'bell'];

// Personal Connect can ask to keep a copy. Construct a fresh create command
// from a closed set of fields. No update, target ID or link is accepted.
function confirmedProject(input) {
  if (
    !input ||
    Array.isArray(input) ||
    input.action !== 'save' ||
    input.confirm !== true
  )
    return;
  const { title, body, kind } = input;
  const music = kind === 'music';
  const keys = ['action', 'confirm', 'kind', 'title', 'body'];
  if (music) keys.push('voice');
  if (
    Object.keys(input).some((key) => !keys.includes(key)) ||
    typeof title !== 'string' ||
    !title.isWellFormed() ||
    !title.trim() ||
    title.length > 120 ||
    /[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(
      title,
    ) ||
    !validSource(kind, body)
  )
    return;
  const voice = voices.indexOf(input.voice);
  if (music && voice < 0) return;
  return {
    action: 'save',
    [fromConnect]: true,
    kind,
    title,
    body,
    ...(music && { voice }),
  };
}

function validSource(kind, body) {
  if (
    !kinds.includes(kind) ||
    typeof body !== 'string' ||
    body.length > 12000 ||
    !body.trim() ||
    !body.isWellFormed() ||
    body.includes('\0')
  )
    return false;
  if (kind === 'quiz') {
    const lines = body.split(/\r\n?|\n/).filter((line) => line.trim());
    return (
      lines.length <= 50 &&
      lines.every((line) => {
        const [question, ...answers] = line
          .split('|')
          .map((part) => part.trim().toLowerCase());
        return (
          question &&
          answers.length >= 2 &&
          answers.length <= 6 &&
          answers.every(Boolean) &&
          new Set(answers).size === answers.length
        );
      })
    );
  }
  if (kind === 'art' || kind === 'music') {
    const rows = body.split('\n');
    if (kind === 'art')
      return rows.length === 16 && rows.every((row) => /^[0-7]{16}$/.test(row));
    if (rows.length !== 8 || !rows.every((row) => /^[01]{16}$/.test(row)))
      return false;
    for (let col = 0; col < 16; col++)
      if (rows.filter((row) => row[col] === '1').length > 1) return false;
  }
  return true;
}

// Use the authorized, live projection. Do not walk the full Files tree or
// read note bodies for a page of titles. The source always comes from the
// current note head, even after a Library edit or a Growth restore.
async function builderProjects(
  packet,
  { db, scope, root, library, projection, request, revision, nameOf },
) {
  const unavailable = {
    error: 'This project is unavailable. Check Library and try again.',
  };
  const { action, offset = 0, id, body, kind } = packet.value || {};
  if (packet.browser || !['save', 'read', 'list'].includes(action))
    return unavailable;
  if (action === 'save' && packet.revision !== revision)
    return { error: 'Library changed. Reopen Builder before saving.' };
  const atlas = await projection();
  const select = `SELECT n.id, c.title, n.parent AS parentId, json_extract(c.meta,'$.files.builder') AS kind,
    json_extract(c.meta,'$.files.fromConnect') AS origin
    FROM atlas_nodes n CROSS JOIN cruxes c ON c.id=n.id
    WHERE n.note=1 AND n.version=0 AND c.kind='page' AND c.deleted IS NULL
    AND c.author_id=? AND c.home_id=? AND json_extract(c.meta,'$.files.file')='note.txt'`;
  const args = [scope.authorId, scope.homeId];
  const projectInfo = ({ origin, ...fields }) =>
    origin === 1 ? { ...fields, fromConnect: true } : fields;
  if (action === 'list') {
    if (!Number.isSafeInteger(offset) || offset < 0) return unavailable;
    const items = await db.all(
      select +
        ` AND json_extract(c.meta,'$.files.builder') IN (SELECT value FROM json_each(?))
        ORDER BY n.seq DESC LIMIT ? OFFSET ?`,
      [...args, kinds, pageSize + 1, offset],
    );
    const visible = await atlas.membersWithin(
      items.map((item) => item.id),
      root,
    );
    if (visible.length !== items.length) return unavailable;
    return {
      projects: items.slice(0, pageSize).map(projectInfo),
      ...(items.length > pageSize ? { next: offset + pageSize } : {}),
    };
  }

  let existing;
  if (action === 'read' || Object.hasOwn(packet.value, 'id')) {
    if (typeof id !== 'string' || !(await atlas.visibleOriginal(id)))
      return unavailable;
    const item = await db.get(select + ' AND n.id=?', [...args, id]);
    if (!item) return unavailable;
    existing = projectInfo(item);
    existing.kind ??= 'file';
    if (!kinds.includes(existing.kind)) return unavailable;
  }
  if (action === 'read') {
    const saved = await request({
      op: 'preview',
      id,
      revision,
      windowed: true,
      contentOnly: true,
    });
    if (saved.error || saved.focus !== id || typeof saved.text !== 'string')
      return unavailable;
    let content = saved.text;
    if (existing.kind === 'music') {
      const instrument = /^instrument: (soft|pluck|bell)\n/.exec(content);
      existing.voice = instrument ? voices.indexOf(instrument[1]) : 0;
      if (instrument) content = content.slice(instrument[0].length);
    }
    if (existing.kind !== 'file' && !validSource(existing.kind, content))
      return {
        error: 'Check the source in Library before opening this project.',
      };
    return { project: { ...existing, body: content } };
  }
  if (!validSource(kind, body))
    return { error: 'Check the project contents before saving.' };
  // Only the native New Crux command can choose a folder. The regular
  // create command also checks the folder is writable inside this profile.
  const parentId = Object.hasOwn(packet.value, 'parentId') ? packet.value.parentId : library;
  if (Object.hasOwn(packet.value, 'parentId') &&
      (existing || typeof parentId !== 'string' || !(await atlas.visibleWithin(parentId, library))))
    return unavailable;
  const title = nameOf(packet.value.title);
  if (!title.isWellFormed()) return unavailable;
  if (existing && (existing.kind !== kind || existing.title !== title))
    return unavailable;
  // Store an instrument change in the same versioned note as its notes.
  // A grid without a header is soft. Jam only ever receives the grid.
  const { voice = 0 } = packet.value;
  if (
    kind === 'music' &&
    (!Number.isInteger(voice) || voice < 0 || voice >= voices.length)
  )
    return unavailable;
  const content =
    kind === 'music' && voice
      ? 'instrument: ' + voices[voice] + '\n' + body
      : body;
  const result = await request({
    revision,
    windowed: true,
    ...(existing
      ? { op: 'edit', id, value: content }
      : {
          op: 'create',
          id: parentId,
          value: {
            garden: false,
            title,
            description: content,
            [projectKind]: kind,
            [fromConnect]: packet.value[fromConnect] === true,
          },
        }),
  });
  const savedId = result.commandFocus ?? result.focus;
  if (result.error || !savedId) return unavailable;
  return {
    project: {
      id: savedId,
      parentId: existing?.parentId ?? parentId,
      ...((existing?.fromConnect || packet.value[fromConnect]) && {
        fromConnect: true,
      }),
      title,
      kind,
      body,
      ...(kind === 'music' && { voice }),
    },
  };
}
module.exports = {
  builderProjects,
  projectKind,
  fromConnect,
  validSource,
  voices,
  confirmedProject,
};
