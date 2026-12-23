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
  const storageReads = [];
  const warnings = [];
  const previewResolves = [];
  let shouldFailRead = false;
  let answer = async () => ({ content: JSON.stringify(fields), finish_reason: "stop" });
  let generationGranted = true;
  let shouldFailMove = false;
  let permissionsGranted = true;
  let writes = 0;
  let requestNumber = 0;

  async function boot() {
    let handler;
    let macro;
    const replies = new Map();
    globalThis.spindle = {
      onFrontendMessage(callback) { handler = callback; },
      sendToFrontend(reply, userId, session) {
        replies.set(reply.requestId, { ...reply, userId, session });
      },
      log: { info() {}, warn(message) { warnings.push(message); } },
      registerMacro(def) { macro = def; },
      macros: {
        async resolve(template, input) {
          previewResolves.push({ template, input });
          const chat = chats[input.userId][input.chatId];
          const text = chat?.metadata.group
            ? (chat.metadata.effectiveMode ?? chat.metadata.group_card_mode ?? "swap")
            : "solo";
          return { text, diagnostics: [] };
        },
      },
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
          storageReads.push({ name, userId });
          if (shouldFailRead) throw new Error("Private account or filepath");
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

    const call = async (action, input = {}, userId = "alice") => {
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
    return Object.assign(call, { macro });
  }

  return {
    boot, cards, chats, path, profiles, llmRequests, tokenRequests, previewResolves, storageReads, warnings,
    failReads(value) { shouldFailRead = value; },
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
  assert.equal(request.parameters.max_tokens, 16384);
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

function macroEnv({
  userId = "alice", chatId = "chat-a", focused = "char-a",
  group = "yes", mode = "swap", generation = "normal", commit = true,
} = {}) {
  return {
    commit,
    env: {
      names: { isGroupChat: group, groupCardMode: mode },
      chat: { id: chatId },
      system: { lastGenerationType: generation },
      extra: { userId, groupFocusedCharacter: { id: focused }, characterId: "narrator" },
    },
  };
}

test("groupContext uses the resolved Swap mode and the actual focused UUID in Dry Run and committed calls", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  assert.equal(call.macro.name, "groupContext");
  assert.equal(call.macro.volatile, true);
  assert.equal(typeof call.macro.handler, "function");

  await save(call, "char-a", { ...fields, description: "Focused twin." });
  await save(call, "char-b", { ...fields, description: "Muted supporting twin." });
  await save(call, "narrator", { ...fields, description: "Utility profile." });
  await ignored(call, "chat-a", "narrator");

  const writes = env.writes();
  const reads = env.storageReads.length;
  env.chats.alice["chat-a"].metadata.group_card_mode = "merge";
  const committed = await call.macro.handler(macroEnv());
  assert.match(committed, /^<supporting_characters>/);
  assert.match(committed, /<character name="Same name">/);
  assert.match(committed, /<description>\nMuted supporting twin\.\n<\/description>/);
  assert.doesNotMatch(committed, /Focused twin|Utility profile|char-b|narrator/);
  assert.ok(!env.storageReads.slice(reads).some(read =>
    read.name === "characters/char-a.json" || read.name === "characters/narrator.json"));

  assert.equal(await call.macro.handler(macroEnv({ commit: false })), committed);
  const switchedFocus = await call.macro.handler(macroEnv({ focused: "char-b", generation: "regenerate" }));
  assert.match(switchedFocus, /Focused twin/);
  assert.doesNotMatch(switchedFocus, /Muted supporting twin/);

  const narrator = await call.macro.handler(macroEnv({ focused: "narrator", generation: "continue" }));
  assert.match(narrator, /name="Same name" profile="1"/);
  assert.match(narrator, /name="Same name" profile="2"/);
  assert.doesNotMatch(narrator, /Utility profile/);
  assert.equal(await call.macro.handler(macroEnv({ mode: "merge" })), "");
  assert.equal(await call.macro.handler(macroEnv({ mode: "merge_ignore_muted" })), "");
  assert.equal(await call.macro.handler(macroEnv({ group: "no", chatId: "solo" })), "");
  assert.equal(await call.macro.handler(macroEnv({ focused: "unknown-member" })), "");
  assert.equal(await call.macro.handler(macroEnv({ focused: "" })), "");
  assert.equal(await call.macro.handler(macroEnv({ generation: "impersonate" })), "");
  assert.equal(await call.macro.handler(macroEnv({ generation: "quiet" })), "");
  assert.equal(env.writes(), writes);
  assert.equal(env.llmRequests.length, 0);
  assert.equal(env.previewResolves.length, 0);
});

test("transient macro output is scoped by account and chat and escapes literal markup and macro syntax", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  env.cards.alice[1].name = 'R&D "Guest" <Other>';
  await save(call, "char-b", {
    description: 'Uses </description> {{char}} & keeps a radio.',
    personality: "",
    scenario: "",
  });
  await save(call, "char-b", { ...fields, description: "Bob-only text." }, null, "bob").then(reply => {
    assert.match(reply.error, /unavailable/);
  });
  await ignored(call, "chat-a", "char-b");
  assert.equal(await call.macro.handler(macroEnv()), "");
  const output = await call.macro.handler(macroEnv({ chatId: "chat-b" }));
  assert.match(output, /name="R&amp;D &quot;Guest&quot; &lt;Other&gt;"/);
  assert.match(output, /&lt;\/description&gt; &#123;&#123;char&#125;&#125; &amp;/);
  assert.doesNotMatch(output, /\{\{|Bob-only text|<personality>|<scenario>/);
  assert.equal(await call.macro.handler(macroEnv({ userId: "bob", chatId: "chat-b" })), "");
  env.chats.bob["chat-a"].metadata.character_ids.push("char-b");
  assert.equal(await call.macro.handler(macroEnv({ userId: "bob" })), "");

  env.chats.alice["chat-b"].metadata.character_ids = ["char-a"];
  assert.equal(await call.macro.handler(macroEnv({ chatId: "chat-b" })), "");
  env.chats.alice["chat-b"].metadata.character_ids.push("char-b");
  assert.equal(await call.macro.handler(macroEnv({ chatId: "chat-b" })), output);
});

test("preview shares macro filtering, resolves native mode without a commit, and counts formatted output", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  await save(call, "char-a");
  await save(call, "char-b");
  env.chats.alice["chat-a"].metadata.effectiveMode = "swap";
  env.chats.alice["chat-a"].metadata.group_card_mode = "merge";
  const input = { chatId: "chat-a", characterId: "char-a" };
  const preview = await call("context-preview", input);
  assert.deepEqual(env.previewResolves[0], {
    template: "{{groupCardMode}}",
    input: { chatId: "chat-a", characterId: "char-a", userId: "alice", commit: false },
  });
  assert.equal(preview.mode, "swap");
  assert.equal(preview.estimatedTokens, 19);
  assert.equal(env.tokenRequests.at(-1).text, preview.text);
  assert.equal(preview.text, await call.macro.handler(macroEnv()));
  assert.deepEqual(preview.members, [
    { id: "char-a", reason: "focused" },
    { id: "char-b", name: "Same name", reason: null },
    { id: "narrator", reason: "missing-summary" },
  ]);
  await ignored(call, "chat-a", "char-b");
  const ignoredMember = await call("context-preview", input);
  assert.equal(ignoredMember.members[1].reason, "ignored");
  assert.equal(ignoredMember.text, "");
  assert.equal(ignoredMember.estimatedTokens, 0);

  env.chats.alice["chat-a"].metadata.effectiveMode = "merge_ignore_muted";
  const merge = await call("context-preview", input);
  assert.equal(merge.mode, "merge_ignore_muted");
  assert.ok(merge.members.every(member => member.reason === "incompatible-mode"));
  assert.match((await call("context-preview", { ...input, chatId: "chat-b" }, "bob")).error, /current group/);
  assert.equal(env.llmRequests.length, 0);
});

test("stage 2 settings stay compatible and user-scoped disablement and read failures return empty context", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  const settings = await configure(call);
  const oldSettings = { ...settings };
  delete oldSettings.contextEnabled;
  await writeFile(env.path("alice", "config.json"), JSON.stringify(oldSettings));
  await save(call, "char-b");
  await save(call, "narrator");
  assert.match(await call.macro.handler(macroEnv()), /supporting_characters/);

  await call("save-settings", { settings: { ...oldSettings, contextEnabled: false } });
  const restarted = await env.boot();
  assert.equal(await restarted.macro.handler(macroEnv()), "");
  const previewInput = { chatId: "chat-a", characterId: "char-a" };
  const disabled = await restarted("context-preview", previewInput);
  assert.ok(disabled.members.every(member => member.reason === "disabled"));
  assert.equal((await restarted("settings", {}, "bob")).settings.contextEnabled, true);

  await restarted("save-settings", { settings: { ...oldSettings, contextEnabled: true } });
  await writeFile(env.path("alice", "characters/char-b.json"), '{"schemaVersion":99}');
  const invalid = await restarted("context-preview", previewInput);
  assert.equal(invalid.members[1].reason, "invalid-summary");
  assert.match(await restarted.macro.handler(macroEnv()), /supporting_characters/);
  assert.equal(env.warnings.filter(warning => warning.includes("unreadable saved summary")).length, 1);
  const writes = env.writes();
  env.failReads(true);
  assert.equal(await restarted.macro.handler(macroEnv()), "");
  assert.equal(await restarted.macro.handler(macroEnv()), "");
  assert.equal(await restarted.macro.handler(macroEnv({ userId: "" })), "");
  assert.equal(env.warnings.filter(warning => warning.includes("could not load")).length, 1);
  assert.ok(env.warnings.every(warning => !/alice|Private account/.test(warning)));
  assert.equal(env.writes(), writes);
});

test("a slow lookup returns empty before Spindle’s macro timeout", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  const blocked = Promise.withResolvers();
  globalThis.spindle.chats.get = () => blocked.promise;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = call.macro.handler(macroEnv());
  t.mock.timers.tick(3500);
  assert.equal(await pending, "");
  assert.equal(env.storageReads.length, 0);
  blocked.resolve(env.chats.alice["chat-a"]);
  await Promise.resolve();
  assert.equal(env.storageReads.length, 0);
  assert.match(env.warnings[0], /macro time limit/);
});

test("groupContext supports Spindle 1.3.0's projected characterId in Swap mode", async t => {
  const env = await fixture(t);
  const call = await env.boot();
  await save(call, "char-a", { ...fields, description: "Focused A marker." });
  await save(call, "char-b", { ...fields, description: "Supporting B marker." });
  await save(call, "narrator", { ...fields, description: "Utility marker." });
  await ignored(call, "chat-a", "narrator");

  // The host projects only these IDs, not the internal groupFocusedCharacter.
  const projected = (characterId, options = {}) => {
    const context = macroEnv(options);
    context.env.extra = { userId: context.env.extra.userId, characterId };
    return context;
  };
  const writes = env.writes();
  const preview = await call("context-preview", { chatId: "chat-a", characterId: "char-a" });
  assert.match(preview.text, /Supporting B marker/);
  const committed = await call.macro.handler(projected("char-a"));
  assert.equal(committed, preview.text);
  assert.doesNotMatch(committed, /Focused A marker|Utility marker/);
  assert.equal(await call.macro.handler(projected("char-a", { commit: false })), committed);

  const switched = await call.macro.handler(projected("char-b", { generation: "regenerate" }));
  assert.match(switched, /Focused A marker/);
  assert.doesNotMatch(switched, /Supporting B marker|Utility marker/);

  const narrator = await call.macro.handler(projected("narrator", { generation: "continue" }));
  assert.match(narrator, /Focused A marker/);
  assert.match(narrator, /Supporting B marker/);
  assert.doesNotMatch(narrator, /Utility marker/);

  for (const id of ["unknown-member", "", undefined]) {
    assert.equal(await call.macro.handler(projected(id)), "");
  }
  assert.equal(await call.macro.handler(projected("char-a", { mode: "merge" })), "");
  assert.equal(await call.macro.handler(projected("char-a", { mode: "merge_ignore_muted" })), "");
  assert.equal(await call.macro.handler(projected("char-a", { group: "no", chatId: "solo" })), "");
  assert.equal(await call.macro.handler(projected("char-a", { generation: "impersonate" })), "");
  assert.equal(await call.macro.handler(projected("char-a", { generation: "quiet" })), "");
  assert.equal(await call.macro.handler(projected("char-a", { userId: "" })), "");
  assert.equal(await call.macro.handler(projected("char-a", { userId: "bob" })), "");
  assert.equal(env.writes(), writes);
  assert.equal(env.llmRequests.length, 0);
});
