// Synthetic local responses for the bundled reader. No daemon, network listener
// or downloaded edition is needed for the browser and paired phone journeys.
const assert = require('node:assert/strict');

function shores() {
  return (
    '<p>First shore</p><p>' +
    'lake '.repeat(2397) +
    '</p><p>Second shore</p><p>' +
    'water '.repeat(500) +
    '</p>'
  );
}

function kiwix(content = shores, title = 'Lake', id = '01234567-89ab-cdef-0123-456789abcdef') {
  return async (path) => {
    if (path.startsWith('/catalog/'))
      return `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>urn:uuid:${id}</id><title>English</title><category>wikipedia</category><tags>_ftindex:yes</tags><link type="text/html" href="/content/encyclopedia" /></entry></feed>`;
    if (path.startsWith('/search?') && path.endsWith('&pattern=Lake'))
      return `<rss><channel><item><title>${title}</title><link>/content/encyclopedia/Lake</link></item></channel></rss>`;
    assert.equal(path, '/raw/encyclopedia/content/Lake');
    return content();
  };
}

module.exports = { kiwix, shores };
