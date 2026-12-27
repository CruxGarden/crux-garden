const test = require('node:test');
const assert = require('node:assert/strict');
const { parseIntent } = require('./gyro-intent.cjs');

test('only direct navigation to a known Home view is proposed', () => {
  for (const [line, target] of [
    ['Open Atlas', 'atlas'],
    ['Gyro, could you please show me my files?', 'files'],
    ['Go home!', 'home'],
    ['Take me to Apps.', 'apps'],
    ['  PLEASE   go to the Library  ', 'library'],
    ['Navigate to Settings', 'settings'],
    ['Switch to Migrate', 'migrate'],
  ])
    assert.deepEqual(parseIntent(line), { action: 'navigate', target }, line);
});

test('direct actions preserve one named target and its explicit argument', () => {
  for (const [line, action, name, value] of [
    [
      'Rename my file Old plan.pdf to New plan.pdf',
      'rename',
      'Old plan.pdf',
      'New plan.pdf',
    ],
    [
      'Can you rename “Road to Rome” to “To Rome and back”?',
      'rename',
      'Road to Rome',
      'To Rome and back',
    ],
    [
      'Please move "Flowers" into the folder called "2026 Photos".',
      'move',
      'Flowers',
      '2026 Photos',
    ],
    [
      "Move 'April' to folder 'Back to school'",
      'move',
      'April',
      'Back to school',
    ],
    ['Move the note called Budget to the Trash', 'trash', 'Budget'],
    ['Move Budget to "Trash"', 'move', 'Budget', 'Trash'],
    ['Trash the document named Autumn.pdf', 'trash', 'Autumn.pdf'],
    ['Restore ‘Résumé’ from Trash', 'restore', 'Résumé'],
    ['Restore Sam’s album', 'restore', 'Sam’s album'],
    ['Create a new folder called Field trips', 'newFolder', 'Field trips'],
    ['Make a folder named 東京', 'newFolder', '東京'],
    ['New folder “Tea and coffee”', 'newFolder', 'Tea and coffee'],
    ['Tag my photo Moonrise with #After-Dark', 'tag', 'Moonrise', 'after-dark'],
    ['Tag "Party" as "Friends"', 'tag', 'Party', 'friends'],
    ['Tag Sunflower #summer', 'tag', 'Sunflower', 'summer'],
    ['Create a note titled Seeds', 'newNote', 'Seeds'],
    [
      'New note Shopping: Buy apples and milk.',
      'newNote',
      'Shopping',
      'Buy apples and milk.',
    ],
    [
      'Make a note called "Schedule" saying “Meet at 14:30.”',
      'newNote',
      'Schedule',
      'Meet at 14:30.',
    ],
    [
      'New note "To do": "Move boxes and open mail"',
      'newNote',
      'To do',
      'Move boxes and open mail',
    ],
  ])
    assert.deepEqual(
      parseIntent(line),
      { action, name, ...(value === undefined ? {} : { value }) },
      line,
    );
});

function reject(lines) {
  for (const line of lines)
    assert.equal(parseIntent(line), undefined, String(line));
}

test('direct batches keep two to six double-quoted titles in request order', () => {
  for (const [verb, operation] of [
    ['Move', 'move'],
    ['Copy', 'duplicate'],
  ]) {
    assert.deepEqual(parseIntent(verb + ' "Iris", "Rose" to "Pond"'), {
      action: 'batch',
      operation,
      names: ['Iris', 'Rose'],
      value: 'Pond',
    });
  }
  assert.deepEqual(
    parseIntent(
      'Gyro, could you please move “B, C”, "Road to Rome" to “My photos”?',
    ),
    {
      action: 'batch',
      operation: 'move',
      names: ['B, C', 'Road to Rome'],
      value: 'My photos',
    },
  );
  assert.deepEqual(
    parseIntent('Trash "B","A", “Tea and coffee”, "四", "五", "六".'),
    {
      action: 'batch',
      operation: 'trash',
      names: ['B', 'A', 'Tea and coffee', '四', '五', '六'],
    },
  );
  assert.deepEqual(parseIntent('Trash "Rose, Iris"'), {
    action: 'trash',
    name: 'Rose, Iris',
  });
  assert.deepEqual(parseIntent("Copy 'Rose' to 'Pond'"), {
    action: 'duplicate',
    name: 'Rose',
    value: 'Pond',
  });
});

test('batches reject guesses, mixed quotes, duplicate names and additional clauses', () => {
  reject([
    'Move "A", B to "C"',
    'Move A, "B" to "C"',
    'Move "A", "B" to C',
    'Move "A", "B" to the folder "C"',
    'Move "A", "B" to Trash',
    'Move "A", "B"',
    'Copy "A", "B" to ""',
    'Copy "A", "B" to "../C"',
    'Copy "A", "B" to "b"',
    'Copy "A", “a” to "C"',
    'Copy "A", "A" to "C"',
    'Copy "A", "B" to "C" and "D"',
    'Move "A", "B" to "C" then trash "D"',
    'Move "A", "B" to \'C\'',
    'Trash "A", \'B\'',
    'Trash ‘A’, “B”',
    'Trash "A" and "B"',
    'Trash "A", "B" to "C"',
    'Trash "A", "B",',
    'Trash "A",, "B"',
    'Trash "A", ""',
    'Trash "A", " B"',
    'Trash "A", "B/C"',
    'Trash "A", "B\u202eC"',
    'Trash "É", "E\u0301"',
    'Trash "A", "B", "C", "D", "E", "F", "G"',
    'Trash "A", "' + 'B'.repeat(121) + '"',
    'Restore "A", "B"',
    'Delete "A", "B"',
    'Rename "A", "B" to "C"',
    'Tag "A", "B" with #red',
  ]);
});

test('questions, prose, multiple actions, uncertain references and permanent deletions stay unparsed', () => {
  reject([
    'Atlas',
    'Can you tell me how to open Atlas?',
    'Open my photo Moonrise',
    'Open Atlas if possible',
    'Please do not open Apps',
    '"Open Files"',
    'I would like to rename a file',
    'If I say trash Autumn, what happens?',
    'Delete Autumn',
    'Permanently delete "A"',
    'Trash A permanently',
    'Trash all files',
    'Erase A',
    'Empty the Trash',
    'Restore everything',
    'Restore those',
    'Trash the file',
    'Trash my notes',
    'Rename it to Budget',
    'Move them to Home',
    'Rename Budget to Budget',
    'Rename File1 to New to Old',
    'Move Budget to Travel or Work',
    'Trash X and Y',
    'Trash "X" and "Y"',
    'Trash X; restore Y',
    'Open Apps, then open Atlas',
    'Move Budget to Trash and empty it',
    'Trash X. Restore Y',
    'Restore X from Trash then delete it',
    'New folder Work if possible',
    'New note Shopping: Remember milk and go home',
    'New note Agenda: Confirm tasks; delete A',
    'Tag X with travel and #personal',
    'New note Agenda: "hello" and trash X',
    'Trash X after lunch',
    'Rename “a” to "b" then open Files',
    'New note X saying',
  ]);
});

test('reject invalid syntax, paths, invisible separators, excess input and malformed arguments', () => {
  reject([
    null,
    undefined,
    {},
    123,
    [],
    '',
    '   ',
    'Open Settings\nTrash X',
    'Trash Bill\u0000',
    'Trash “A\u202eB”',
    'Move “a\u200b” to B',
    'Create a folder ../outside',
    'Move Photo to /etc',
    'Rename "Document" to "C:\\folder"',
    'Restore https://example.com',
    'New folder ""',
    'New folder “mismatch"',
    'Tag X with #a_b',
    'Tag X with #',
    'Trash “A”extra',
    'Rename "" to New',
    'New note X: ',
    'Move X to',
    'New folder ' + 'X'.repeat(121),
    'Tag X with ' + 'a'.repeat(51),
    'New note X: ' + 'a'.repeat(2000),
  ]);
});

test('copy, star and note replacement preserve the explicit destination, title and new text', () => {
  for (const [text, action, name, value] of [
    ['Duplicate Sunrise to Outings', 'duplicate', 'Sunrise', 'Outings'],
    [
      'Could you copy the photo called “Beach day” into the folder “Dawn to dusk”?',
      'duplicate',
      'Beach day',
      'Dawn to dusk',
    ],
    ['Edit note Picnic: Bring pears.', 'editNote', 'Picnic', 'Bring pears.'],
    [
      'Edit my note called "Team" to say "Send the week’s plan."',
      'editNote',
      'Team',
      'Send the week’s plan.',
    ],
    [
      'Replace the contents of note Picnic with ‘Bring pears’',
      'editNote',
      'Picnic',
      'Bring pears',
    ],
    [
      'Replace note "April" with Fresh flowers',
      'editNote',
      'April',
      'Fresh flowers',
    ],
    ['Star the document named "Bright star"', 'star', 'Bright star'],
    ['Unstar my photo Horizon', 'unstar', 'Horizon'],
    ['Rename A to B', 'rename', 'A', 'B'],
  ])
    assert.deepEqual(
      parseIntent(text),
      { action, name, ...(value === undefined ? {} : { value }) },
      text,
    );
  reject([
    'Duplicate Sunrise',
    'Copy Sunrise to Trash',
    'Copy Sunrise to an external drive and delete it',
    'Copy Sunrise to Trips to More',
    'Copy Sunrise to /tmp',
    'Copy Sunrise to Sunrise',
    'Edit Sunrise: More',
    'Edit file Sunrise: More',
    'Edit note Sunrise',
    'Edit note Sunrise: ""',
    'Edit note "Picnic": First\nSecond',
    'Edit note Picnic: Keep milk and unstar Picnic',
    'Edit note Picnic: "X" and "Y"',
    'Edit note Picnic: Milk & copy Sunrise to Trips',
    'Star everything',
    'Star photos',
    'Star Sunrise. Unstar Moonrise',
    'Unstar Sunrise then open Apps',
    'Star "A" "B"',
    'Unstar my folder',
    'Star Sunrise and Moonrise',
  ]);
  const prefix = 'Edit note Picnic: ';
  const body = 'x'.repeat(2000 - prefix.length);
  assert.equal(parseIntent(prefix + body).value, body);
  reject([prefix + body + 'x']);
});

test('untag names exactly one label and one item', () => {
  for (const text of [
    'Remove tag #Summer from “Lunch plan”',
    'Please remove the tag "summer" from my note called "Lunch plan".',
    'Remove #summer from Lunch plan',
    'Untag #summer from Lunch plan',
    'Untag "Lunch plan" #summer',
    'Could you untag the note Lunch plan with summer?',
  ])
    assert.deepEqual(
      parseIntent(text),
      { action: 'untag', name: 'Lunch plan', value: 'summer' },
      text,
    );
  assert.deepEqual(parseIntent('Remove tag #all from “Letters from Oxford”'), {
    action: 'untag',
    name: 'Letters from Oxford',
    value: 'all',
  });
  reject([
    'Untag Lunch plan',
    'Untag #summer',
    'Remove summer from Lunch plan',
    'Remove tag from Lunch plan',
    'Remove all tags from Lunch plan',
    'Untag all from Lunch plan',
    'Untag Lunch plan with everything',
    'Remove tag #summer and #winter from Lunch plan',
    'Remove tag #summer from Lunch plan and Dinner',
    'Untag #summer from Lunch plan then open Apps',
    'Remove #summer from "Lunch plan" "Dinner"',
    'Remove tag #summer from ../Lunch',
    'Untag #* from Lunch',
    'Untag Lunch #summer,#winter',
    'Remove tag #' + 'a'.repeat(51) + ' from Lunch',
  ]);
});

test('named Atlas navigation requires one explicit title distinct from a built-in destination', () => {
  for (const target of ['Photos', 'Music', 'Films', 'Books', 'Calendar'])
    assert.deepEqual(parseIntent('Open ' + target), {
      action: 'navigate',
      target: target.toLowerCase(),
    });
  for (const [text, name] of [
    ['Show Sunrise in Atlas', 'Sunrise'],
    ['Locate my note called "Road to Rome" in Atlas.', 'Road to Rome'],
    ['Could you show me “Summer in Atlas” in Atlas?', 'Summer in Atlas'],
    ['Please locate 東京 in Atlas', '東京'],
  ])
    assert.deepEqual(
      parseIntent(text),
      { action: 'navigate', target: 'atlas', name },
      text,
    );
  reject([
    'Show in Atlas',
    'Show me in Atlas',
    'Locate myself in Atlas',
    'Locate in Atlas',
    'Show "" in Atlas',
    'Show it in Atlas',
    'Show all files in Atlas',
    'Locate notes in Atlas',
    'Show A or B in Atlas',
    'Locate A in Atlas and trash it',
    'Locate "../X" in Atlas',
    'Locate X in Atlas in Atlas',
    'How do I show an item in Atlas?',
  ]);
});

test('Undo requests only the most recent Gyro change and takes no arguments', () => {
  for (const text of [
    'Undo',
    'Undo last change',
    'Undo that',
    'Undo last Gyro change',
    'Gyro, could you please undo that?',
    '  UNDO  LAST  CHANGE! ',
  ])
    assert.deepEqual(parseIntent(text), { action: 'undo' }, text);
  reject([
    'Redo',
    'Redo that',
    'Redo last Gyro change',
    'Undo everything',
    'Undo all',
    'Undo the last two changes',
    'Undo twice',
    'Undo 2',
    'Undo #1',
    'Undo rename',
    'Undo "that"',
    'Undo my last edit',
    'Undo last Files change',
    'Undo last Gyro change to Garden',
    'Undo last change if possible',
    'Undo then open Files',
    'Undo that and redo',
    'Undo; trash Garden',
    'Do not undo',
    'Can you explain Undo?',
    '“Undo”',
    'Undo\nUndo',
  ]);
});
