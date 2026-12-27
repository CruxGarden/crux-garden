// Preflight a small original before sending any bytes to a client. Keep
// decompression and pixel validation in the asynchronous image decoder.
const { crc32 } = require('node:zlib');
const maxPreviewBytes = 128 * 1024;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const pngDepths = new Map([
  [0, [1, 2, 4, 8, 16]],
  [2, [8, 16]],
  [3, [1, 2, 4, 8]],
  [4, [8, 16]],
  [6, [8, 16]],
]);

function preview(bytes, format, width, height) {
  if (!width || !height) return null;
  const detail = { pixelWidth: width, pixelHeight: height };
  // Bound both thin strips and the total surface. Keep dimensions useful
  // for larger originals without handing them to the image loader.
  if (width <= 4096 && height <= 4096 && width * height <= 4 * 1024 * 1024)
    detail.image =
      'data:image/' + format + ';base64,' + bytes.toString('base64');
  return detail;
}

function dimensions(width, height) {
  if (!width || !height || width > 0x7fffffff || height > 0x7fffffff)
    return null;
  return { pixelWidth: width, pixelHeight: height };
}

function png(bytes, headerOnly = false) {
  let palette = false;
  let data = 0;
  let ended = false;
  for (let at = 8; at + 12 <= bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const end = at + 8 + length;
    if (
      end + 4 > bytes.length ||
      crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)
    )
      return null;
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (at === 8) {
      if (
        type !== 'IHDR' ||
        length !== 13 ||
        !pngDepths.get(bytes[25])?.includes(bytes[24]) ||
        bytes[26] ||
        bytes[27] ||
        bytes[28] > 1
      )
        return null;
      if (headerOnly)
        return dimensions(bytes.readUInt32BE(16), bytes.readUInt32BE(20));
    } else if (type === 'IDAT') {
      if (ended || (bytes[25] === 3 && !palette)) return null;
      data += length;
    } else if (type === 'IEND') {
      if (length || data < 8 || end + 4 !== bytes.length) return null;
      return preview(
        bytes,
        'png',
        bytes.readUInt32BE(16),
        bytes.readUInt32BE(20),
      );
    } else if (type === 'PLTE') {
      if (palette || data || !length || length > 768 || length % 3) return null;
      palette = true;
    } else {
      // Decline unknown critical chunks, animation and separately
      // compressed metadata whose expansion is unrelated to pixel count.
      if (
        !/^[a-z][A-Za-z][A-Z][A-Za-z]$/.test(type) ||
        ['acTL', 'fcTL', 'fdAT', 'zTXt', 'iTXt', 'iCCP'].includes(type)
      )
        return null;
      if (data) ended = true;
    }
    at = end + 4;
  }
  return null;
}

function jpeg(bytes, headerOnly = false) {
  // Walk marker lengths, including scans in progressive JPEGs. A byte
  // pattern inside EXIF or escaped scan data cannot define a frame.
  let width, height, components;
  let scans = 0;
  let quantization = false,
    huffman = false;
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at++] !== 0xff) return null;
    while (bytes[at] === 0xff) at++;
    const marker = bytes[at++];
    if (marker === 0xd9)
      return scans && at === bytes.length
        ? preview(bytes, 'jpeg', width, height)
        : null;
    if (at + 2 > bytes.length) return null;
    const length = bytes.readUInt16BE(at);
    const end = at + length;
    if (length < 2 || end > bytes.length) return null;
    if (marker === 0xc0 || marker === 0xc2) {
      if (components || length < 11 || bytes[at + 2] !== 8) return null;
      height = bytes.readUInt16BE(at + 3);
      width = bytes.readUInt16BE(at + 5);
      components = bytes[at + 7];
      if (![1, 3, 4].includes(components) || length !== 8 + 3 * components)
        return null;
      if (headerOnly) return dimensions(width, height);
    } else if (marker === 0xdb) {
      if (length < 67) return null;
      quantization = true;
    } else if (marker === 0xc4) {
      if (length < 20) return null;
      huffman = true;
    } else if (marker === 0xda) {
      const count = bytes[at + 2];
      if (
        !components ||
        !quantization ||
        !huffman ||
        !count ||
        count > components ||
        length !== 6 + count * 2 ||
        ++scans > 32
      )
        return null;
      at = end;
      while (at < bytes.length) {
        at = bytes.indexOf(0xff, at);
        if (at < 0) return null;
        const next = bytes[at + 1];
        if (next !== 0 && !(next >= 0xd0 && next <= 0xd7)) break;
        at += 2;
      }
      if (at === end) return null;
      continue;
    } else if (
      marker !== 0xfe &&
      !(marker >= 0xe0 && marker <= 0xef) &&
      !(marker === 0xdd && length === 4)
    )
      return null;
    at = end;
  }
  return null;
}

function imagePreview(bytes) {
  if (bytes.length > maxPreviewBytes) return null;
  if (bytes.subarray(0, 8).equals(pngSignature)) return png(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes);
  return null;
}

// Only the size declared by a complete header. A JPEG with long metadata
// before its frame gets no dimensions. Never decode or return partial pixels.
function imageHeader(bytes, format) {
  if (format !== 'jpeg' && bytes.subarray(0, 8).equals(pngSignature))
    return png(bytes, true);
  if (format !== 'png' && bytes[0] === 0xff && bytes[1] === 0xd8)
    return jpeg(bytes, true);
  return null;
}
function imageName(title) {
  if (/\.png$/i.test(title)) return 'png';
  if (/\.jpe?g$/i.test(title)) return 'jpeg';
}
module.exports = { imagePreview, imageHeader, imageName, maxPreviewBytes };
