import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const fields = {
  description: "A quiet mechanic.",
  personality: "Direct when pressed.",
  scenario: "Shares a workshop.",
};

let bootNumber = 0;

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "gcm-stage-1-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = (userId, name) => join(root, userId, name);
  const card = id => ({ ...fields, id, name: "Same name", creator_notes: "private card notes" });
  const cards = {
    alice: [card("char-a"), card("char-b"), { ...card("narrator"), name: "Narrator" }],
    bob: [card("char-a")],
  };
  const chat = (id, ids) => ({
    id,
    name: id,
    metadata: { group: true, character_ids: ids, muted_character_ids: ["char-b"] },
  });
  const chats = {
    alice: {
      "chat-a": chat("chat-a", ["char-a", "char-b", "narrator"]),
      "chat-b": chat("chat-b", ["char-a", "char-b"]),
      solo: { id: "solo", metadata: {} },
    },
    bob: { "chat-a": chat("chat-a", ["char-a"]) },
  };
  let shouldFailMove = false;
  let permissionsGranted = true;
  let writes = 0;
  let requestNumber = 0;

  async function boot() {
    let handler;
    const replies = new Map();
    globalThis.spindle = {
      onFrontendMessage(callback) { handler = callback; },
      sendToFrontend(reply, userId, session) {
        replies.set(reply.requestId, { ...reply, userId, session });
      },
      log: { info() {} },
      characters: {
        async list({ userId, offset, limit }) {
          if (!permissionsGranted) throw new Error("PERMISSION_DENIED: characters");
          return { data: cards[userId].slice(offset, offset + limit), total: cards[userId].length };
        },
        async get(id, userId) {
          return cards[userId].find(card => card.id === id) ?? null;
        },
      },
      chats: { async get(id, userId) { return chats[userId][id] ?? null; } },
      userStorage: {
        async list(directory, userId) {
          try {
            return await readdir(path(userId, directory));
          } catch (error) {
            if (error.code === "ENOENT") return [];
            throw error;
          }
        },
        async read(name, userId) {
          try {
            return await readFile(path(userId, name), "utf8");
          } catch (error) {
            if (error.code === "ENOENT") throw new Error("File not found");
            throw error;
          }
        },
        async setJson(name, value, { userId }) {
          writes++;
          const filename = path(userId, name);
          await mkdir(dirname(filename), { recursive: true });
          await writeFile(filename, JSON.stringify(value));
        },
        async move(from, to, userId) {
          if (shouldFailMove) throw new Error("Rename failed");
          await rename(path(userId, from), path(userId, to));
        },
        async delete(name, userId) {
          await rm(path(userId, name), { force: true });
        },
      },
    };
    await import(`../dist/backend.js?boot=${++bootNumber}`);

    return async (action, input = {}, userId = "alice") => {
      const requestId = `request-${++requestNumber}`;
      await handler({ type: "gcm-request", action, requestId, ...input }, userId, "originating-tab");
      const reply = replies.get(requestId);
      if (userId === "") {
        assert.equal(reply, undefined);
        return;
      }
      assert.equal(reply.userId, userId);
      assert.deepEqual(reply.session, { frontendSessionId: "originating-tab" });
      return reply.error ? { error: reply.error } : reply.result;
    };
  }

  return {
    boot, cards, chats, path,
    failMove(value) { shouldFailMove = value; },
    grantPermissions(value) { permissionsGranted = value; },
    writes() { return writes; },
  };
}

const save = (call, characterId, summary = fields, expectedUpdatedAt = null, userId) =>
  call("save-summary", { characterId, summary, expectedUpdatedAt }, userId);

const ignored = (call, chatId, characterId, ignored = true, userId) =>
  call("set-ignored", { chatId, characterId, ignored }, userId);

test("manual summaries are keyed by card ID, reusable, and survive a backend restart", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  const source = await call("character", { characterId: "char-a" });
  assert.deepEqual(source.source, fields);
  assert.equal(source.summaryStatus, "missing");
  assert.match((await save(call, "char-a", { description: "", personality: " ", scenario: "" })).error, /at least one/i);

  const added = await save(call, "char-a");
  assert.equal(added.summary.metadata.generatedAt, null);
  const update = await save(call, "char-a", { ...fields, personality: "Wry." }, added.summary.metadata.updatedAt);
  assert.notEqual(update.summary.metadata.updatedAt, added.summary.metadata.updatedAt);
  assert.match((await save(call, "char-a", fields, added.summary.metadata.updatedAt)).error, /changed in another view/);

  const restarted = await env.boot();
  for (const chatId of ["chat-a", "chat-b"]) {
    const group = await restarted("group", { chatId });
    assert.deepEqual(group.members.slice(0, 2).map(member => [member.name, member.summaryStatus]), [
      ["Same name", "saved"],
      ["Same name", "missing"],
    ]);
  }
  const found = await restarted("character", { characterId: "char-a" });
  assert.equal(found.summary.summary.personality, "Wry.");
  await restarted("delete-summary", { characterId: "char-a", expectedUpdatedAt: found.summary.metadata.updatedAt });
  assert.equal((await restarted("character", { characterId: "char-a" })).summaryStatus, "missing");
  assert.deepEqual(env.cards.alice[0].description, fields.description);
});

test("Ignore is independent of native mute, chat switches, and simultaneous writes", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  assert.deepEqual((await call("group", { chatId: "chat-a" })).members.map(member => member.id),
    ["char-a", "char-b", "narrator"]);

  await Promise.all([ignored(call, "chat-a", "char-a"), ignored(call, "chat-a", "narrator")]);
  const restarted = await env.boot();
  const group = await restarted("group", { chatId: "chat-a" });
  assert.deepEqual(group.members.map(({ id, ignored, muted }) => [id, ignored, muted]), [
    ["char-a", true, false],
    ["char-b", false, true],
    ["narrator", true, false],
  ]);
  assert.deepEqual(JSON.parse(await readFile(env.path("alice", "chats/chat-a.json"), "utf8")), {
    schemaVersion: 1, chatId: "chat-a", ignoredCharacterIds: ["char-a", "narrator"],
  });
  assert.ok((await restarted("group", { chatId: "chat-b" })).members.every(member => !member.ignored));
  assert.equal(await restarted("group", { chatId: "solo" }), null);

  const writes = env.writes();
  await ignored(restarted, "chat-a", "char-a");
  assert.equal(env.writes(), writes);
  await ignored(restarted, "chat-a", "char-a", false);
  assert.equal((await restarted("group", { chatId: "chat-a" })).members[0].ignored, false);

  env.chats.alice["chat-a"].metadata.character_ids.pop();
  assert.match((await ignored(restarted, "chat-a", "narrator", false)).error, /no longer in that group/);
});

test("the authenticated account scopes reads, writes, and replies even with matching IDs", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  await save(call, "char-a");
  await ignored(call, "chat-a", "char-a");
  assert.equal((await call("catalog", { userId: "alice" }, "bob"))[0].summaryStatus, "missing");
  const group = await call("group", { chatId: "chat-a", userId: "alice" }, "bob");
  assert.equal(group.members[0].ignored, false);
  assert.equal(await call("group", { chatId: "chat-b", userId: "alice" }, "bob"), null);
  assert.match((await call("character", { characterId: "../alice" }, "bob")).error, /identifier/);

  assert.equal(await call("catalog", {}, ""), undefined);
  await save(call, "char-a", { ...fields, description: "Bob’s summary." }, null, "bob");
  assert.equal((await call("character", { characterId: "char-a" })).summary.summary.description, fields.description);
  assert.equal((await call("character", { characterId: "char-a" }, "bob")).summary.summary.description, "Bob’s summary.");
});

test("failed writes preserve existing data and an unreadable record is reported", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  const added = await save(call, "char-a");
  await ignored(call, "chat-a", "char-a");
  env.failMove(true);
  assert.match((await save(call, "char-a", { ...fields, scenario: "Changed." }, added.summary.metadata.updatedAt)).error, /could not complete/);
  assert.match((await ignored(call, "chat-a", "char-b")).error, /could not complete/);
  env.failMove(false);
  assert.equal((await call("character", { characterId: "char-a" })).summary.summary.scenario, fields.scenario);
  assert.equal((await call("group", { chatId: "chat-a" })).members[1].ignored, false);
  assert.deepEqual(await readdir(dirname(env.path("alice", "characters/char-a.json"))), ["char-a.json"]);

  const file = env.path("alice", "characters/char-a.json");
  await writeFile(file, "{\"schemaVersion\":2}");
  assert.equal((await call("catalog")).find(row => row.id === "char-a").summaryStatus, "invalid");
  assert.match((await save(call, "char-a")).error, /file was preserved/);
  assert.equal(await readFile(file, "utf8"), "{\"schemaVersion\":2}");
  env.grantPermissions(false);
  assert.match((await call("catalog")).error, /Grant the Characters and Chats permissions/);
});
