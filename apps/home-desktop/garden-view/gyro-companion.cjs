// A paired client can use the active personal model. Model setup, credentials,
// export paths, attachment generation and raw owner commands stay on Home.
const off = { unavailable: true, error: "Gyro is off on Home." };
const disconnected = {
  unavailable: true,
  error: "The model changed or disconnected. Reopen Gyro to check Home.",
};
const operations = {
  list: [],
  topic: ["topicId", "revision"],
  send: ["session", "topicId", "revision", "text", "share"],
  plan: ["session", "text"],
  saveReply: ["session", "topicId", "revision"],
  choose: ["session", "token", "index"],
  confirm: ["session", "token"],
};
function validRequest(body) {
  const keys =
    typeof body?.op === "string" &&
    Object.hasOwn(operations, body.op) &&
    operations[body.op];
  return (
    !!keys &&
    Object.keys(body).length === keys.length + 1 &&
    keys.every((key) => {
      const value = body[key];
      if (key === "index") return Number.isSafeInteger(value) && value >= 0;
      if (key === "share") return typeof value === "boolean";
      return (
        typeof value === "string" &&
        value.length <= (key === "text" ? 2000 : 128) &&
        (value.trim() ||
          (["topicId", "revision"].includes(key) &&
            body.op === "send" &&
            !body.topicId &&
            !body.revision))
      );
    })
  );
}

// Keep the Atlas association in the local owner's index. Only the ordinary
// companion request reaches the model, with exactly the same consent checks.
function withLocations(request, { person, owner, run, chat, areaAllowed }) {
  return async (input, phone, valid) => {
    if (input?.scope === undefined) return request(input, phone, valid);
    const { scope, ...body } = input;
    const panel = owner.location?.panel?.(scope);
    const granted = () => valid() && (!panel || !!areaAllowed?.(panel, phone));
    const denied = { error: "Open a conversation for this item." };
    if (
      !person ||
      !granted() ||
      typeof scope !== "string" ||
      !scope ||
      scope.length > 128 ||
      !["list", "topic", "send"].includes(body.op) ||
      !validRequest(body)
    )
      return denied;
    if (!chat.companion()) return off;
    try {
      const titles = await run(() => owner.conversationTitles([scope], area => !!areaAllowed?.(area, phone)));
      if (!granted() || !titles.has(scope)) return denied;
      const ids = person.topicsAt(scope);
      if (body.topicId && !ids.has(body.topicId)) return denied;
      const reply = await request(body, phone, granted);
      if (!granted()) return denied;
      if (reply.topics)
        return { ...reply, topics: reply.topics.filter((t) => ids.has(t.id)) };
      if (reply.topic) {
        if (body.op === "send" && !body.topicId)
          person.linkTopic(reply.topic.id, scope);
        else if (reply.topic.id !== body.topicId) return denied;
      }
      return reply;
    } catch {
      return denied;
    }
  };
}

function companion({ chat, owner, run, changed }) {
  let serial = 0;
  return async (input, phone, valid) => {
    if (!validRequest(input))
      return { error: "Check this request and try again." };
    const { op, topicId, revision, text, token, index } = input;
    const status = chat.companion();
    if (!status) return off;
    // Access can change while a read waits on the owner or a reply is in flight.
    const unavailable = () => {
      if (!valid()) return { unavailable: true, error: "Access ended." };
      const current = chat.companion();
      if (!current) return off;
      if (current.session !== status.session) return disconnected;
    };
    const store = owner.conversations;
    if (op === "list" || op === "topic") {
      try {
        return await run(async () => {
          const denied = unavailable();
          if (denied) return denied;
          const reply = op === "list"
            ? { ...status, topics: await store.titles() }
            : { topic: await store.read(topicId, revision) };
          return unavailable() || reply;
        });
      } catch {
        return unavailable() || { error: "Open the latest conversation from History." };
      }
    }
    if (!status.session || status.session !== input.session)
      return disconnected;
    if (op === "send" && status.cloud && !input.share)
      return {
        error: "Review the cloud provider and recent messages before sharing.",
      };
    const packet = { id: --serial };
    if (op === "send") {
      Object.assign(packet, {
        op: "send",
        provider: status.provider,
        model: status.model,
        topicId,
        revision,
        prompt: text,
        name: text
          .trim()
          .replace(/[\x00-\x1f]/g, " ")
          .slice(0, 48),
        confirm: status.cloud && input.share,
        shareHistory: status.cloud && input.share,
      });
    } else if (op === "saveReply")
      Object.assign(packet, { op: "proposeReply", topicId, revision });
    else if (op === "plan")
      Object.assign(packet, { op: "proposeAction", text });
    else if (op === "choose")
      Object.assign(packet, { op: "chooseAction", token, index });
    else Object.assign(packet, { op: "confirmAction", token, confirm: true });
    if (phone && op !== "send" && !phone.manage) {
      if (
        op === "confirm" ||
        op === "saveReply" ||
        (op === "plan" &&
          require("./gyro-intent.cjs").parseIntent(text)?.action !== "navigate")
      )
        return {
          error: "Pair with Organize permission to change files through Gyro.",
        };
    }
    const result = await chat.handle(packet, undefined, {
      client: phone?.grant || "browser",
      valid,
    });
    if (result.fileChanged) {
      changed();
      return {
        ...(result.createdId && valid() && { createdId: result.createdId }),
        message: result.checkFailed
          ? "Change saved. Check the result in Library."
          : "Library updated.",
      };
    }
    const denied = unavailable();
    if (denied) return denied;
    if (result.destination) {
      const { places } = await run(() =>
        owner.navigate({ v: 1, op: "hello", id: 0 }),
      );
      const name =
        { files: "library", atlas: "home" }[result.destination] ||
        result.destination;
      const destination = result.focusId || places?.[name]?.id;
      return destination
        ? { destination }
        : { error: "This destination is unavailable here." };
    }
    if (result.topic) return { topic: result.topic };
    if (result.choice) return { choice: result.choice };
    if (result.proposal) {
      const {
        token,
        action,
        name,
        names,
        folder,
        value,
        previous,
        operation,
        destinationParent,
      } = result.proposal;
      const label =
        {
          newFolder: "Create folder",
          newNote: "Create note",
          editNote: "Replace note contents",
          untag: "Remove tag",
          star: "Favorite",
          unstar: "Remove favorite",
          trash: "Move to Trash",
          rename: "Rename",
          move: "Move",
          duplicate: "Duplicate",
          restore: "Restore",
          tag: "Add tag",
          undo: "Undo",
          batch: "Selected items",
        }[action] || action;
      return {
        review: {
          token,
          summary: [
            label,
            op === "saveReply" &&
              "Anyone with access to this Library can read the note.",
            previous,
            operation,
            name,
            ...(names || []),
            folder && "Folder: " + folder,
            destinationParent && "Destination: " + destinationParent,
            value,
          ]
            .filter(Boolean)
            .join("\n"),
        },
      };
    }
    return { error: result.error || "Reopen Gyro and try again." };
  };
}
module.exports = { companion, withLocations };
