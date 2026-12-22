// Only the composer's direct request belongs here. Parsing neither resolves
// names nor grants access. The owner must review a proposal against live rows.
const { withoutPrefix } = require('./GyroRequests.js');
const destination =
  /^(?:open|show(?: me)?|go to|take me to|switch to|navigate to) (?:my |the )?(atlas|files|home|apps|library|settings|migrate|photos|music|films|books|calendar|games|gog)$/i;
// Unquoted titles must not contain clauses, implicit groups or second
// actions. Quote a literal title containing these words.
const clause =
  /\b(?:and|or|then|also|but|if|unless|except|after|before|when|while|instead|without|because|which|whose|where|including|not|never|forever|completely|permanent(?:ly)?|immediately|now|too|please)\b/i;
const reference =
  /\b(?:all|every|everything|both|them|those|these|it|this|that|from|to|into|with|in|on|as|named|called|saying|containing|titled)\b/i;
const actionWord =
  /\b(?:open|show|create|make|rename|move|trash|restore|tag|untag|delete|remove|erase|purge|empty|undo|send|share|duplicate|edit|replace|star|unstar)\b/i;
const qualifier =
  /^(?:(?:my|the) )?(?:file|folder|note|document|photo|video|song)(?: named| called)? /i;

function parseIntent(text) {
  if (
    typeof text !== 'string' ||
    text.length > 2000 ||
    /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/u.test(text)
  )
    return;

  // Reserve NUL (rejected above) for whole quoted arguments. A quoted
  // title such as “Road to Rome” cannot supply the delimiter of a move.
  const values = [];
  let doubleQuoted = true;
  const masked = text
    .trim()
    .replace(
      /"([^"]*)"|“([^“”]*)”|‘([^‘’]*)’|(?<!\S)'([^']*)'/gu,
      (_, a, b, c, d) => {
        if (a === undefined && b === undefined) doubleQuoted = false;
        values.push(a ?? b ?? c ?? d);
        return '\0' + (values.length - 1) + '\0';
      },
    );
  const line = withoutPrefix(masked.replace(/ +/g, ' '));
  const command = line.replace(/[.?!]$/, '');
  // Undo never accepts a title, token, history index or caller-supplied scope.
  if (/^undo(?: that| last (?:gyro )?change)?$/i.test(command))
    return { action: 'undo' };
  const quoted = (value) => {
    const match = /^\0(\d+)\0$/.exec(value);
    return match ? values[Number(match[1])] : undefined;
  };
  function title(value) {
    const literal = quoted(value);
    const name = literal ?? value;
    if (
      !name ||
      name.length > 120 ||
      name.trim() !== name ||
      /[\\/:*?"<>|\0]|^\.|\.$|\.\./u.test(name)
    )
      return;
    // Use quotes for conjunctions, punctuation or unusual titles. A
    // conservative miss is preferable to treating a clause as a name.
    if (
      literal === undefined &&
      (clause.test(name) ||
        reference.test(name) ||
        actionWord.test(name) ||
        /\. /.test(name) ||
        !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.() -]*(?:['’][\p{L}\p{M}\p{N}_.() -]+)*$/u.test(
          name,
        ) ||
        /^(?:my|the|an|(?:(?:my|the|a|an) )?(?:files?|folders?|notes?|documents?|photos?|videos?|songs?))$/i.test(
          name,
        ) ||
        name.split(' ').length > 7)
    )
      return;
    return name;
  }
  const source = (value) => title(value.replace(qualifier, ''));

  // Match whole quoted slots only. A comma or "to" inside a title is data.
  // Never infer a selection from a collection, range, or conjunction.
  const batch =
    /^(move|copy|trash) (\0\d+\0(?: ?, ?\0\d+\0){1,5})(?: to (\0\d+\0))?$/i.exec(
      command,
    );
  if (batch) {
    if (!doubleQuoted) return;
    const verb = batch[1].toLowerCase();
    const operation = verb === 'copy' ? 'duplicate' : verb;
    const names = batch[2].split(/ ?, ?/).map(title);
    const value = batch[3] && title(batch[3]);
    if (operation === 'trash' ? batch[3] : !value) return;
    const titles = value ? [...names, value] : names;
    if (titles.some((name) => !name)) return;
    const keys = titles.map((name) =>
      name.normalize('NFKC').replace(/\s+/gu, ' ').toUpperCase(),
    );
    if (new Set(keys).size !== keys.length) return;
    return { action: 'batch', operation, names, ...(value && { value }) };
  }

  if (/^(?:go|take me) home$/i.test(command))
    return { action: 'navigate', target: 'home' };
  const nav = destination.exec(command);
  if (nav) {
    // Show choices in Home. Opening an external app always needs a separate click.
    const area = nav[1].toLowerCase();
    return { action: 'navigate', target: area === 'gog' ? 'games' : area };
  }

  const focus = /^(?:show(?: me)?|locate) (.+) in atlas$/i.exec(command);
  if (focus) {
    if (/^(?:me|us|myself|here|there)$/i.test(focus[1])) return;
    const name = source(focus[1]);
    if (name) return { action: 'navigate', target: 'atlas', name };
    return;
  }

  function note(action, name, body) {
    if (!name) return;
    const literal = quoted(body);
    let value = literal ?? body;
    if (literal === undefined) {
      if (
        /[\0;"“”&|]|\b(?:then|also|unless|if|go|take|switch|navigate|copy)\b/i.test(
          body,
        ) ||
        actionWord.test(body)
      )
        return;
      // Punctuation belongs to an unquoted note body.
      value += line.slice(command.length);
    }
    if (value.trim()) return { action, name, value };
  }
  const create =
    /^(?:(?:create|make) (?:a )?(?:new )?|new )(folder|note) (?:named |called |titled )?(.+)$/i.exec(
      command,
    );
  if (create) {
    // “Can you create a folder for me?” has no name. Explicitly quoted
    // titles remain valid, including a folder literally called “for me”.
    if (/^for me$/i.test(create[2])) return;
    const folder = create[1].toLowerCase() === 'folder';
    const parts = folder
      ? null
      : /^(.+?)(?:: *| (?:saying|containing|with text) )(.+)$/.exec(create[2]);
    if (parts) return note('newNote', title(parts[1]), parts[2]);
    const name = title(create[2]);
    if (name) return { action: folder ? 'newFolder' : 'newNote', name };
    return;
  }
  const edit =
    /^edit (?:my |the )?note (?:called |named )?(.+?)(?:: *| (?:to say|with text|with) )(.+)$/i.exec(
      command,
    ) ??
    /^replace (?:the )?(?:contents? of )?(?:my |the )?note (?:called |named )?(.+?) with (.+)$/i.exec(
      command,
    );
  if (edit) return note('editNote', title(edit[1]), edit[2]);

  const change = /^(rename|move|duplicate|copy) (.+?) (to|into) (.+)$/i.exec(
    command,
  );
  if (change) {
    const verb = change[1].toLowerCase();
    const action = verb === 'copy' ? 'duplicate' : verb;
    const name = source(change[2]);
    if (!name || (action === 'rename' && change[3].toLowerCase() !== 'to'))
      return;
    if (action === 'move' && /^(?:the )?trash$/i.test(change[4]))
      return { action: 'trash', name };
    const value = title(
      action !== 'rename'
        ? change[4].replace(/^(?:the )?folder (?:named |called )?/i, '')
        : change[4],
    );
    if (value && name !== value) return { action, name, value };
    return;
  }
  function tagChange(action, item, label) {
    const name = source(item);
    const literal = quoted(label);
    if (
      action === 'untag' &&
      literal === undefined &&
      /^(?:all|every|everything|both|tags?)$/i.test(label)
    )
      return;
    const value = (literal ?? label).replace(/^#/, '').toLowerCase();
    if (name && /^[a-z0-9][a-z0-9-]{0,49}$/.test(value))
      return { action, name, value };
  }
  const remove =
    /^(?:untag|remove (?:the )?tag) ([^ ]+) from (.+)$/i.exec(command) ??
    /^remove (#[^ ]+) from (.+)$/i.exec(command);
  if (remove) return tagChange('untag', remove[2], remove[1]);
  const tag =
    /^(tag|untag) (.+?) (?:with |as )(.+)$/i.exec(command) ??
    /^(tag|untag) (.+?) (#[^ ]+)$/i.exec(command);
  if (tag) return tagChange(tag[1].toLowerCase(), tag[2], tag[3]);
  const single = /^(trash|restore|star|unstar) (.+)$/i.exec(command);
  if (single) {
    const action = single[1].toLowerCase();
    const name = source(
      action === 'restore'
        ? single[2].replace(/ from (?:the )?trash$/i, '')
        : single[2],
    );
    if (name) return { action, name };
  }
}

module.exports = { parseIntent };
