// Incomplete uploads live only in the unlocked owner. Only a successful
// message transaction makes any bytes readable, under that message's audience.
const chunk = 48 * 1024;
const maxSize = 16 * 1024 * 1024;
const invalid = { error: "Choose the photo or clip again." };
const kind = {
  "image/png": "Photo",
  "image/jpeg": "Photo",
  "audio/wav": "Audio",
  "audio/mpeg": "Audio",
  "audio/webm": "Audio",
  "audio/mp4": "Audio",
  "video/mp4": "Video",
  "video/quicktime": "Video",
  "video/webm": "Video",
};
function matches(bytes, mime) {
  const ascii = (at, s) => bytes.toString("latin1", at, at + s.length) === s;
  switch (mime) {
    case "image/png":
      return ascii(0, "\x89PNG\r\n\x1a\n") && ascii(12, "IHDR");
    case "image/jpeg":
      return ascii(0, "\xff\xd8\xff");
    case "audio/wav":
      return ascii(0, "RIFF") && ascii(8, "WAVE");
    case "audio/mpeg":
      return (
        ascii(0, "ID3") || (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0)
      );
    case "audio/webm":
    case "video/webm":
      return (
        ascii(0, "\x1aE\xdf\xa3") && bytes.subarray(0, 512).includes("webm")
      );
    case "audio/mp4":
    case "video/mp4":
    case "video/quicktime":
      return ascii(4, "ftyp");
    default:
      return false;
  }
}
function mediaSession(db, person, uuid, homeChat, content) {
  const pending = new Map();
  const validId = (id) => typeof id === "string" && uuid.test(id);
  function discard(id) {
    clearTimeout(pending.get(id)?.timer);
    pending.delete(id);
  }
  function upload(input, source) {
    const { upload: id, mime, bytes, offset, data } = input;
    if (
      Object.keys(input).some(
        (k) => !["op", "upload", "mime", "bytes", "offset", "data"].includes(k),
      ) ||
      !validId(id) ||
      typeof mime !== "string" ||
      !Object.hasOwn(kind, mime) ||
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > maxSize ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= bytes ||
      offset % chunk ||
      typeof data !== "string" ||
      data.length > (chunk * 4) / 3
    )
      return invalid;
    const raw = Buffer.from(data, "base64");
    if (
      raw.length !== Math.min(bytes - offset, chunk) ||
      raw.toString("base64") !== data ||
      (!offset && !matches(raw, mime))
    )
      return invalid;
    let item = pending.get(id);
    if (!item) {
      for (const [key, other] of pending)
        if (!other.source.valid()) discard(key);
      if (
        offset ||
        pending.size >= 4 ||
        db
          .prepare("SELECT 1 FROM attachment WHERE owner=? AND upload=?")
          .get(person, id)
      )
        return invalid;
      item = { mime, bytes, source, offset: 0, parts: [] };
      pending.set(id, item);
    }
    if (
      item.mime !== mime ||
      item.bytes !== bytes ||
      item.source.id !== source.id ||
      !item.source.valid() ||
      offset > item.offset
    )
      return invalid;
    if (offset === item.offset) {
      item.parts.push(raw);
      item.offset += raw.length;
    } else if (!item.parts[offset / chunk].equals(raw)) return invalid;
    clearTimeout(item.timer);
    item.timer = setTimeout(() => discard(id), 5 * 60 * 1000);
    item.timer.unref();
    return { offset: offset + raw.length };
  }
  function ready(id, source) {
    const item = pending.get(id);
    return (
      item &&
      item.bytes === item.offset &&
      item.source.id === source.id &&
      item.source.valid()
    );
  }
  function save(id, message) {
    const item = pending.get(id);
    db.prepare(
      "INSERT INTO attachment(message,owner,upload) VALUES(?,?,?)",
    ).run(message, person, id);
    // Persist in transfer-sized pieces. Seeking a block never has to load
    // a whole clip, including when a grant is revoked mid-transfer.
    const insert = db.prepare(
      "INSERT INTO attachment_part(message,offset,part) VALUES(?,?,?)",
    );
    item.parts.forEach((part, i) => insert.run(message, i * chunk, part));
    return { mime: item.mime, bytes: item.bytes };
  }
  function download(input) {
    const { message, offset } = input;
    if (
      Object.keys(input).some(
        (k) => !["op", "message", "offset"].includes(k),
      ) ||
      !validId(message) ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      offset >= maxSize ||
      offset % chunk
    )
      return invalid;
    const row = db
      .prepare(
        `SELECT m.thread,coalesce(r.audience,m.thread) audience FROM attachment a
      JOIN message m ON a.message=m.id LEFT JOIN room r ON m.thread='@'||r.id
      WHERE a.message=? AND ((?=1 AND coalesce(r.audience,m.thread)='home')
        OR instr('/'||coalesce(r.audience,m.thread)||'/','/'||?||'/')>0)`,
      )
      .get(message, Number(homeChat), person);
    if (!row) return invalid;
    const room = content.roomId(row.thread, row.audience);
    const media = content.message(room, message).attachment;
    if (!media || offset >= media.bytes) return invalid;
    const part = db
      .prepare("SELECT part FROM attachment_part WHERE message=? AND offset=?")
      .get(media.blob, offset)?.part;
    if (part?.length !== Math.min(chunk, media.bytes - offset)) return invalid;
    return {
      offset: offset + part.length,
      data: Buffer.from(part).toString("base64"),
    };
  }
  return { upload, download, ready, save, discard };
}
module.exports = { mediaSession, kind };
