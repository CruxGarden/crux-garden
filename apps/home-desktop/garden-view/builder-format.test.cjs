const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const format = vm.createContext({});
vm.runInContext(readFileSync(join(__dirname, 'BuilderFormat.js'), 'utf8'), format);

test('Builder preserves text and enforces title and content limits', () => {
  const body = '# Input\r\n\n  <b>never markup</b>\n';
  assert.equal(format.parse('file', 'My note', body).sections[0].text, body);
  assert.equal(format.parse('file', 'a'.repeat(120), 'x'.repeat(12000)).problem, undefined);
  for (const title of [' ', '\0', 'a'.repeat(121), 'line\nbreak', '\ud800'])
    assert.ok(format.parse('website', title, body).problem);
  for (const text of ['', '  ', '\0', 'abc\udfff', 'x'.repeat(12001)])
    assert.ok(format.parse('file', 'My note', text).problem);
  assert.ok(format.parse('script', 'Hello', body).problem);
});

test('A website is standalone text even with attempted markup in every field', () => {
  const title = '</title><script>alert(1)</script>';
  const body = '## Hello & goodbye </h2><iframe>\r\nA line\nnext line\n\n<img src=x> &lt;div&gt;';
  const { sections } = format.parse('website', title, body);
  assert.equal(sections.length, 3);
  const page = format.page(title, sections);
  assert.doesNotMatch(page, /<(?:iframe|script|img|a|link)\b/i);
  assert.match(page, /default-src 'none'/);
  assert.ok(page.includes('<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>'));
  assert.ok(page.includes('<h2 dir="auto">Hello &amp; goodbye &lt;/h2&gt;&lt;iframe&gt;</h2>'));
  assert.ok(page.includes('<p dir="auto">A line\nnext line</p>'));
  assert.ok(page.includes('&lt;img src=x&gt; &amp;lt;div&amp;gt;'));
});

test('Quiz trims choices, skips blank lines and shuffles a copy of the answers', () => {
  const { questions } = format.parse('quiz', 'Animals', '  Birds? | Robin | Fox \r\n\nBarks? | Dog | Cat | Frog | Snake | Finch | Owl');
  assert.equal(questions.length, 2);
  assert.equal(questions[0].prompt, 'Birds?');
  const answers = questions[1].answers;
  assert.equal(answers.length, 6);
  vm.runInContext('Math.random = () => 0', format);
  const shuffled = format.shuffled(answers);
  assert.equal(answers[0], 'Dog');
  assert.equal(shuffled[5], 'Dog');
  assert.deepEqual([...shuffled].sort(), [...answers].sort());
});

test('Quiz requires a prompt and 2–6 distinct nonempty answers on up to 50 lines', () => {
  for (const line of ['|a|b', 'q|a', 'q|a|b|', 'q|a|A ', 'q|a||b', 'q|a|b|c|d|e|f|g'])
    assert.match(format.parse('quiz', 'Questions', '\n' + line).problem, /line 2/i);
  const body = 'q|a|b\n'.repeat(50);
  assert.equal(format.parse('quiz', 'Quiz', body).questions.length, 50);
  assert.ok(format.parse('quiz', 'Quiz', body + 'q|a|b').problem);
});

test('App pages only link locally and share the owner grammar', () => {
  const { appPages } = require('./BuilderFormat.js');
  const source = '# Play\n= North\n> Finish\n# Finish\n[ ] Save score\n<b>literal</b>';
  const result = format.parse('app', 'Game', source);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), appPages(source));
  assert.equal(result.pages[0].blocks[1].target, 1);
  assert.equal(result.pages[1].blocks[1].type, 'copy');
  for (const body of ['hello', '# Start\n= ', '# Start\n> https://example.com',
    '# A\n= A\n# A\n= B', '# A\n> B\n# B', '# A\n' + '= x\n'.repeat(101)])
    assert.ok(format.parse('app', 'Game', body).problem);
});
