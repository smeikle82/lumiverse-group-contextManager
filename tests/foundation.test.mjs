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
  const root = await mkdtemp(join(tmpdir(), "gcm-extension-test-"));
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
  const profiles = {
    alice: [{ id: "alice-profile", name: "Alice", model: "some-model", has_api_key: true }],
    bob: [{ id: "bob-profile", name: "Bob", model: "other-model" }],
  };
  const llmRequests = [];
  const tokenRequests = [];
  let answer = async () => ({ content: JSON.stringify(fields), finish_reason: "stop" });
  let generationGranted = true;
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
      connections: {
        async list(userId) {
          if (!generationGranted) throw new Error("PERMISSION_DENIED: generation");
          return profiles[userId];
        },
        async get(id, userId) {
          if (!generationGranted) throw new Error("PERMISSION_DENIED: generation");
          return profiles[userId].find(profile => profile.id === id) ?? null;
        },
      },
      generate: {
        async quiet(input) {
          assert.ok(generationGranted);
          llmRequests.push(input);
          return answer();
        },
      },
      tokens: {
        async countText(text, options) {
          tokenRequests.push({ text, options });
          return { total_tokens: 19 };
        },
      },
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
    boot, cards, chats, path, profiles, llmRequests, tokenRequests,
    setAnswer(callback) { answer = callback; },
    allowGeneration(value) { generationGranted = value; },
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
  assert.equal(env.cards.alice[0].description, fields.description);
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

const generate = (call, expectedUpdatedAt = null, userId) =>
  call("generate-summary", { characterId: "char-a", expectedUpdatedAt }, userId);

async function configure(call, userId = "alice") {
  const { settings } = await call("settings", {}, userId);
  const updated = { ...settings, connectionId: `${userId}-profile`, instructions: "Use concise prose.", targetTokens: 250 };
  assert.deepEqual(await call("save-settings", { settings: updated }, userId), updated);
  return updated;
}

test("manual generation uses only the source fields and the requesting user’s configured profile", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  const start = await call("settings");
  assert.equal(start.settings.targetTokens, 400);
  assert.equal(start.settings.connectionId, null);
  assert.deepEqual(start.connections, [{ id: "alice-profile", name: "Alice", model: "some-model" }]);
  assert.match((await generate(call)).error, /select and save/i);
  assert.match((await call("save-settings", { settings: { ...start.settings, connectionId: "bob-profile" } })).error, /unavailable/i);
  const configured = await configure(call);
  await call("catalog");
  await call("group", { chatId: "chat-a" });
  await call("character", { characterId: "char-a" });
  assert.equal(env.llmRequests.length, 0);

  const restarted = await env.boot();
  assert.deepEqual((await restarted("settings")).settings, configured);
  assert.equal((await restarted("settings", { userId: "alice" }, "bob")).settings.connectionId, null);
  assert.match((await generate(restarted, null, "bob")).error, /select and save/i);
  const result = await generate(restarted);
  assert.equal(env.llmRequests.length, 1);
  const [request] = env.llmRequests;
  assert.equal(request.userId, "alice");
  assert.equal(request.type, "quiet");
  assert.equal(request.connection_id, "alice-profile");
  assert.equal(Object.hasOwn(request, "chatId"), false);
  assert.equal(Object.hasOwn(request, "tools"), false);
  assert.deepEqual(request.messages.map(msg => msg.role), ["system", "user"]);
  assert.match(request.messages[0].content, /Use concise prose/);
  assert.match(request.messages[0].content, /250 tokens/);
  assert.deepEqual(JSON.parse(request.messages[1].content), fields);
  assert.ok(result.summary.metadata.generatedAt);
  assert.equal(result.summary.metadata.estimatedTokens, 19);
  assert.equal(result.estimatedTokens, 19);
  assert.equal(result.sourceStatus, "current");
  const [count] = env.tokenRequests;
  assert.deepEqual(count.options, { userId: "alice", modelSource: "main" });
  assert.equal(count.text, Object.values(fields).join("\n"));
  assert.equal((await restarted("catalog")).find(row => row.id === "char-a").estimatedTokens, 19);
  assert.equal((await restarted("group", { chatId: "chat-b" })).members[0].summaryStatus, "saved");
});

test("invalid or incomplete regeneration and unavailable profiles preserve the existing summary", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  await configure(call);
  const original = await save(call, "char-a");
  const revision = original.summary.metadata.updatedAt;
  const path = env.path("alice", "characters/char-a.json");
  const expected = await readFile(path, "utf8");
  for (const [content, finish_reason, pattern] of [
    ["not JSON", "stop", /invalid JSON/],
    [JSON.stringify({ ...fields, greeting: "Hi" }), "stop", /invalid summary/],
    [JSON.stringify({ ...fields, scenario: [] }), "stop", /invalid summary/],
    [JSON.stringify({ description: "", personality: "", scenario: " " }), "stop", /invalid summary/],
    [JSON.stringify(fields), "length", /ran out of output tokens/],
  ]) {
    env.setAnswer(async () => ({ content, finish_reason }));
    assert.match((await generate(call, revision)).error, pattern);
    assert.equal(await readFile(path, "utf8"), expected);
  }
  env.cards.alice[0].scenario = "";
  env.setAnswer(async () => ({ content: JSON.stringify(fields), finish_reason: "stop" }));
  assert.match((await generate(call, revision)).error, /invalid summary/);
  env.cards.alice[0].scenario = fields.scenario;

  env.setAnswer(async () => { throw new Error("Provider failed with a private upstream error"); });
  assert.match((await generate(call, revision)).error, /selected connection could not generate/);
  env.setAnswer(async () => { throw new DOMException("Aborted", "AbortError"); });
  assert.match((await generate(call, revision)).error, /timed out/);

  env.allowGeneration(false);
  assert.match((await call("settings")).connectionError, /Grant Generation permission/);
  assert.match((await generate(call, revision)).error, /Grant Generation permission/);
  env.allowGeneration(true);
  const [profile] = env.profiles.alice.splice(0);
  assert.match((await generate(call, revision)).error, /saved connection is unavailable/);
  env.profiles.alice.push(profile);
  assert.equal(await readFile(path, "utf8"), expected);

  const replacement = { ...fields, description: "Keeps to themself in the workshop." };
  env.setAnswer(async () => ({ content: ["\x60\x60\x60json", JSON.stringify(replacement), "\x60\x60\x60"].join("\n"), finish_reason: "stop" }));
  const regenerated = await generate(call, revision);
  assert.deepEqual(regenerated.summary.summary, replacement);
  assert.notEqual(regenerated.summary.metadata.updatedAt, revision);
});

test("legacy summaries retain their data and source changes only flag staleness", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  const legacy = {
    schemaVersion: 1, characterId: "char-a", characterName: "Same name", summary: fields,
    metadata: { generatedAt: null, updatedAt: "2026-12-08T10:00:00.000Z", sourceHash: null, estimatedTokens: null },
  };
  const path = env.path("alice", "characters/char-a.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(legacy));
  assert.equal((await call("catalog")).find(row => row.id === "char-a").sourceStatus, "untracked");
  const detail = await call("character", { characterId: "char-a" });
  assert.equal(detail.estimatedTokens, 19);
  assert.deepEqual(detail.summary, legacy);
  assert.equal(env.writes(), 0);

  const saved = await call("save-summary", {
    characterId: "char-a", summary: fields,
    expectedSourceHash: detail.sourceHash, expectedUpdatedAt: legacy.metadata.updatedAt,
  });
  assert.equal(saved.sourceStatus, "current");
  env.cards.alice[0].creator_notes = "An edited greeting note.";
  assert.equal((await call("character", { characterId: "char-a" })).sourceStatus, "current");
  env.cards.alice[0].personality = "More reserved after the move.";
  assert.equal((await call("character", { characterId: "char-a" })).sourceStatus, "stale");
  assert.equal((await call("group", { chatId: "chat-a" })).members[0].sourceStatus, "stale");
  assert.match((await call("save-summary", {
    characterId: "char-a", summary: fields,
    expectedSourceHash: saved.sourceHash, expectedUpdatedAt: saved.summary.metadata.updatedAt,
  })).error, /source fields changed/);
  assert.equal(env.llmRequests.length, 0);
  assert.equal(env.writes(), 1);
});

test("in-flight generation cannot overwrite an edit or a changed character source", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  await configure(call);
  const saved = await save(call, "char-a");
  const revision = saved.summary.metadata.updatedAt;

  async function pendingGeneration(expectedUpdatedAt) {
    const entered = Promise.withResolvers();
    const finish = Promise.withResolvers();
    env.setAnswer(() => {
      entered.resolve();
      return finish.promise;
    });
    const result = generate(call, expectedUpdatedAt);
    await entered.promise;
    return { result, release: () => finish.resolve({ content: JSON.stringify(fields), finish_reason: "stop" }) };
  }

  let pending = await pendingGeneration(revision);
  assert.match((await generate(call, revision)).error, /already being generated/);
  const edit = await save(call, "char-a", { ...fields, description: "A manual edit." }, revision);
  pending.release();
  assert.match((await pending.result).error, /changed in another view/);

  pending = await pendingGeneration(edit.summary.metadata.updatedAt);
  env.cards.alice[0].personality = "Patient.";
  pending.release();
  assert.match((await pending.result).error, /source fields changed during generation/);
  assert.equal((await call("character", { characterId: "char-a" })).summary.summary.description, "A manual edit.");

  await call("delete-summary", { characterId: "char-a", expectedUpdatedAt: edit.summary.metadata.updatedAt });
  pending = await pendingGeneration(null);
  const temporary = await save(call, "char-a");
  await call("delete-summary", { characterId: "char-a", expectedUpdatedAt: temporary.summary.metadata.updatedAt });
  pending.release();
  assert.match((await pending.result).error, /changed while generation ran/);
  assert.equal((await call("character", { characterId: "char-a" })).summaryStatus, "missing");
});
