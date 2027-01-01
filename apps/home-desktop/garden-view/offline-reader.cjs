// Read the same indexed Wikipedia editions as KiwixSearch.h. Neither request
// paths nor markup cross the client boundary. Results expire after ten minutes.
const { article } = require('./portable-content.cjs');
const { randomUUID } = require('node:crypto');

async function local(path) {
  const response = await fetch('http://127.0.0.1:8080' + path, {
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error();
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    if ((total += chunk.byteLength) > 4 * 1024 * 1024) throw Error();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
function plain(value) {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^<>]*>/g, ' ')
    .replace(
      /&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[a-f0-9]{1,6});/gi,
      (_, entity) =>
        ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' })[
          entity
        ] ??
        String.fromCodePoint(
          Math.min(0x10ffff, Number(entity.slice(1).replace(/^x/, '0x')) || 32),
        ),
    )
    .replace(/\s+/g, ' ')
    .trim();
}
function elements(source, name, limit = 24) {
  const re = new RegExp(
    '<(?:[a-z]+:)?' +
      name +
      '(?:\\s[^<>]*)?>([\\s\\S]*?)</(?:[a-z]+:)?' +
      name +
      '>',
    'gi',
  );
  const result = [];
  for (const match of source.matchAll(re)) {
    result.push(match[1]);
    if (result.length === limit) break;
  }
  return result;
}
const field = (source, name) => plain(elements(source, name, 1)[0] || '');
function safe(path) {
  return (
    path.length <= 2048 &&
    !/[\\?#%\x00-\x1f\x7f]/.test(path) &&
    path.startsWith('/content/') &&
    path
      .slice(1)
      .split('/')
      .every((x) => x && x !== '.' && x !== '..')
  );
}
function editions(xml) {
  if (!/<feed\b/.test(xml) || !xml.includes('http://www.w3.org/2005/Atom'))
    throw Error();
  return elements(xml, 'entry')
    .flatMap((entry) => {
      const link = Array.from(entry.matchAll(/<link\s[^<>]*>/g)).find(([s]) =>
        /\btype=["']text\/html["']/.test(s),
      );
      const path = link?.[0].match(/\bhref=["']([^"']+)["']/)?.[1];
      const id = field(entry, 'id').match(/^urn:uuid:([a-f0-9-]{36})$/i)?.[1];
      if (
        !path ||
        !id ||
        !safe(path) ||
        path.split('/').length !== 3 ||
        field(entry, 'category') !== 'wikipedia' ||
        !field(entry, 'tags').split(';').includes('_ftindex:yes')
      )
        return [];
      return [
        {
          path,
          id,
          title: field(entry, 'title').slice(0, 96),
          language: field(entry, 'language').slice(0, 18),
          date: field(entry, 'issued').slice(0, 10),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(b.language === 'eng') - Number(a.language === 'eng') ||
        b.date.localeCompare(a.date),
    );
}
// Derive pages from the current local edition. Keep only the existing selection
// on Home, never a cache of the article for each paired device.
function paginate(text) {
  const pages = [];
  const size = 12000;
  let start = 0;
  while (text.length - start > size) {
    const window = text.slice(start, start + size);
    const paragraph = window.lastIndexOf('\n\n');
    const space = window.lastIndexOf(' ');
    let length =
      paragraph >= size / 2
        ? paragraph + 2
        : space >= size / 2
          ? space + 1
          : size;
    if (/[\uD800-\uDBFF]/.test(window[length - 1])) length--;
    pages.push(window.slice(0, length));
    start += length;
  }
  pages.push(text.slice(start));
  return pages;
}
function reader(get = local) {
  const offered = new Map();
  function editionChanged(client, id) {
    // Never follow a replacement silently or revive this client's old hits.
    for (const [token, item] of offered)
      if (item.client === client && item.book.id === id) offered.delete(token);
    return {
      editionChanged: true,
      error: 'That edition changed. Search again to use an available edition.',
    };
  }
  return async function lookup(input, client, valid) {
    try {
      const { op, text, token } = input;
      if (!['search', 'article'].includes(op) || !valid()) throw Error();
      for (const [k, v] of offered)
        if (v.until <= performance.now()) offered.delete(k);
      const books = editions(
        await get('/catalog/v2/entries?category=wikipedia&count=24'),
      );
      if (!valid()) throw Error();
      if (op === 'article') {
        const { page = 1 } = input;
        if (!Number.isSafeInteger(page) || page < 1) throw Error();
        const item = offered.get(token);
        if (!item || client !== item.client) throw Error();
        // An address locates the selected article. Only a live grant can open it.
        if (input.address !== undefined && input.address !== item.record.address)
          throw Error();
        if (!books.some((x) => x.id === item.book.id && x.path === item.book.path))
          return editionChanged(client, item.book.id);
        const html = await get(
          '/raw/' +
            item.book.path.slice(9) +
            '/content' +
            item.path.slice(item.book.path.length),
        );
        const text = html
          .replace(
            /<(script|style|noscript|svg|nav)\b[^>]*>[\s\S]*?<\/\1>/gi,
            '',
          )
          .split(/<\/(?:p|li|h[1-6])>/i)
          .map(plain)
          .filter(Boolean)
          .join('\n\n');
        if (
          !text ||
          !valid() ||
          offered.get(token) !== item ||
          item.until <= performance.now()
        )
          throw Error();
        const pages = paginate(text);
        if (page > pages.length) throw Error();
        item.until = performance.now() + 600000;
        return {
          article: {
            title: item.record.value.title,
            address: item.record.address,
            text: pages[page - 1],
            ...(pages.length > 1 ? { token, page, pages: pages.length } : {}),
          },
        };
      }
      const book = input.edition
        ? books.find((x) => x.id === input.edition)
        : books[0];
      if (input.edition && !book) return editionChanged(client, input.edition);
      if (!book)
        return { error: 'Set up an indexed Wikipedia edition on Home.' };
      if (typeof text !== 'string' || !text.trim() || text.length > 160)
        return { error: 'Enter a search up to 160 characters.' };
      const result = await get(
        '/search?format=xml&pageLength=5&books.id=' +
          book.id +
          '&pattern=' +
          encodeURIComponent(text),
      );
      if (!valid() || !/<rss\b/.test(result)) throw Error();
      const hits = [];
      for (const item of elements(result, 'item', 5)) {
        const title = field(item, 'title').slice(0, 160);
        const path = decodeURIComponent(field(item, 'link'));
        if (!title || !safe(path) || !path.startsWith(book.path + '/'))
          continue;
        const key = randomUUID();
        if (offered.size >= 256) offered.delete(offered.keys().next().value);
        offered.set(key, {
          record: article(book.id, path, title),
          book,
          path,
          client,
          until: performance.now() + 600000,
        });
        hits.push({
          title,
          detail: field(item, 'description').slice(0, 220),
          token: key,
          address: offered.get(key).record.address,
        });
      }
      return {
        edition: book.id,
        editions: books.map(({ id, title, language, date }) => ({
          id,
          title: [title, language, date].filter(Boolean).join(' · '),
        })),
        hits,
      };
    } catch {
      return { error: 'Check Kiwix Serve on Home and search again.' };
    }
  };
}
module.exports = { reader };
