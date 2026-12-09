import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";

const [checkoutArg, ...args] = process.argv.slice(2);
if (!checkoutArg) {
  throw new Error("Usage: bun run scripts/verify-lumiverse.mjs /path/to/Lumiverse [--upgrade-from <branch-or-tag>] [extension-checkout ...]");
}
const upgradeIndex = args.indexOf("--upgrade-from");
const upgradeFrom = upgradeIndex >= 0 ? args[upgradeIndex + 1] : undefined;
if (upgradeIndex >= 0) {
  if (!upgradeFrom || upgradeFrom.startsWith("-")) {
    throw new Error("--upgrade-from requires an earlier branch or tag.");
  }
  args.splice(upgradeIndex, 2);
}
const checkout = resolve(checkoutArg);
const extensionRoot = resolve(import.meta.dir, "..");
const dataDir = await mkdtemp(join(tmpdir(), "gcm-lumiverse-"));
process.env.DATA_DIR = dataDir;

const fromHost = path => import(pathToFileURL(join(checkout, "src", path)).href);
const [
  database, manager, lifecycle, frontend, chats, characters, presets, connections, generation,
  tokenizer, tokenizerSeed, pool, macros, ws, events,
] = await Promise.all([
  fromHost("db/connection.ts"), fromHost("spindle/manager.service.ts"),
  fromHost("spindle/lifecycle.ts"), fromHost("spindle/frontend-session.ts"),
  fromHost("services/chats.service.ts"), fromHost("services/characters.service.ts"),
  fromHost("services/presets.service.ts"), fromHost("services/connections.service.ts"),
  fromHost("services/generate.service.ts"), fromHost("services/tokenizer.service.ts"),
  fromHost("services/tokenizer-seed.ts"),
  fromHost("services/generation-pool.service.ts"), fromHost("macros/index.ts"),
  fromHost("ws/bus.ts"), fromHost("ws/events.ts"),
]);

const providerUrl = "https://gcm-integration.invalid";
const capture = [];
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const requestUrl = new URL(url instanceof Request ? url.url : String(url));
  assert.equal(requestUrl.origin, providerUrl, "the integration check uses a simulated provider");
  const body = JSON.parse(options.body);
  capture.push(body);
  const summaryRequest = body.messages.some(({ content }) =>
    typeof content === "string" && content.startsWith("Summarize a fictional character"));
  const lastMessage = body.messages.at(-1);
  const text = summaryRequest
    ? JSON.stringify({
        description: JSON.parse(lastMessage.content).description,
        personality: "", scenario: "",
      })
    : "A simulated narrative reply.";
  if (!body.stream) {
    return Response.json({ choices: [{ message: { role: "assistant", content: text }, finish_reason: "stop" }] });
  }
  const chunks = [
    { choices: [{ delta: { role: "assistant", content: text }, finish_reason: null }] },
    { choices: [{ delta: {}, finish_reason: "stop" }] },
  ];
  return new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join("") + "data: [DONE]\n\n", {
    headers: { "content-type": "text/event-stream" },
  });
};

const gcmId = "lumiverse_group_context_manager";
const optionalRoots = args.map(path => resolve(path));
const extensions = [];
const liveSessions = [];
const checks = [];
const availableReplies = new Map();
const finishedGenerations = new Map();
const marker = "<supporting_characters>";
const promptXml = messages => messages
  .map(message => message.content)
  .filter(content => typeof content === "string")
  .join("\n")
  .match(/<supporting_characters>[\s\S]*?<\/supporting_characters>/)?.[0] ?? "";
const check = message => { checks.push(message); console.log(`PASS ${message}`); };

async function copyCheckout(path) {
  const manifest = JSON.parse(await readFile(join(path, "spindle.json"), "utf8"));
  const destination = join(dataDir, "extensions", manifest.identifier, "repo");
  await mkdir(destination, { recursive: true });
  await cp(join(path, "spindle.json"), join(destination, "spindle.json"));
  await cp(join(path, "dist"), join(destination, "dist"), { recursive: true });
  for (const seed of manifest.storage_seed_files ?? []) {
    await cp(join(path, seed.from), join(destination, seed.from), { recursive: true });
  }
  return manifest;
}

function browserSession(userId) {
  const id = crypto.randomUUID().replaceAll("-", "");
  liveSessions.push(frontend.registerFrontendSession(userId, id, {
    send(message) {
      const payload = JSON.parse(message).payload;
      const reply = payload?.data;
      if (payload?.identifier === gcmId && reply?.type === "gcm-response") {
        availableReplies.get(reply.requestId)?.(reply, userId);
      }
    },
    close() {},
    closed() {},
  }));
  return id;
}

async function send(userId, sessionId, action, input = {}) {
  const requestId = crypto.randomUUID();
  const reply = Promise.withResolvers();
  const timer = setTimeout(() => reply.reject(new Error(`Timeout waiting for ${action}`)), 12_000);
  availableReplies.set(requestId, (value, routedUser) => {
    assert.equal(routedUser, userId);
    reply.resolve(value);
  });
  try {
    lifecycle.getWorkerHost(extensions[0].id).sendFrontendMessage(
      { type: "gcm-request", requestId, action, ...input }, userId, sessionId,
    );
    const result = await reply.promise;
    if (result.error) throw new Error(result.error);
    return result.result;
  } finally {
    clearTimeout(timer);
    availableReplies.delete(requestId);
  }
}

function block(id, content = "", extra = {}) {
  return {
    id, name: id, content, role: "system", enabled: true, position: "pre_history", depth: 0,
    marker: null, isLocked: false, color: null, injectionTrigger: [], group: null, ...extra,
  };
}

async function account(userId) {
  const sessionId = browserSession(userId);
  const card = name => characters.createCharacter(userId, { name, description: `Card source for ${name}.` });
  const one = card("Hazel");
  const two = card("Morgan");
  const narrator = card("Narrator");
  const utility = card("Stage cues");
  const groupIds = [one.id, two.id, narrator.id, utility.id];
  const createGroup = name => chats.createChat(userId, {
    character_id: one.id, name,
    metadata: { group: true, character_ids: groupIds, group_card_mode: "swap" },
  });
  const group = createGroup("Main scene");
  const second = createGroup("Other scene");
  const solo = chats.createChat(userId, { character_id: one.id, name: "Solo" });
  const preset = presets.createPreset(userId, {
    name: "GCM integration", provider: "custom",
    prompt_order: [
      block("Native card", "", { marker: "char_description" }),
      block("Supporting Characters", "{{groupContext}}"),
      block("Chat history", "", { marker: "chat_history" }),
    ],
  });
  const connection = await connections.createConnection(userId, {
    provider: "custom", api_url: `${providerUrl}/v1`, model: "gpt-4o-mini",
    is_default: true, name: "Local integration provider", preset_id: preset.id,
  });
  for (const chat of [group, second, solo]) {
    chats.createMessage(chat.id, { is_user: true, name: "User", content: "The scene begins." }, userId);
  }
  const request = (action, input) => send(userId, sessionId, action, input);
  const seal = (character, description) => request("save-summary", {
    characterId: character.id, expectedUpdatedAt: null,
    summary: { description, personality: "", scenario: "" },
  });
  return { userId, sessionId, one, two, narrator, utility, group, second, solo, preset, connection, request, seal };
}

function generationInput(account, chat, speaker, extra = {}) {
  return {
    userId: account.userId, frontendSessionId: account.sessionId, chat_id: chat.id,
    connection_id: account.connection.id, preset_id: account.preset.id,
    target_character_id: speaker.id, ...extra,
  };
}

async function waitForGeneration(id) {
  const deadline = Date.now() + 10_000;
  while (!finishedGenerations.has(id) && Date.now() < deadline) await Bun.sleep(10);
  const result = finishedGenerations.get(id);
  assert.ok(result, `Generation did not finish: ${id}`);
  assert.equal(result.event, events.EventType.GENERATION_ENDED, JSON.stringify(result.payload));
  return result.payload;
}

async function committed(account, chat, speaker, extra = {}) {
  const before = capture.length;
  const { generationId } = await generation.startGeneration(generationInput(account, chat, speaker, extra));
  await waitForGeneration(generationId);
  assert.equal(capture.length - before, 1, "expected a single narrative provider call");
  return promptXml(capture.at(-1).messages);
}

const listeners = [events.EventType.GENERATION_ENDED, events.EventType.GENERATION_STOPPED].map(type =>
  ws.eventBus.on(type, event => finishedGenerations.set(event.payload.generationId, event)));
try {
  const db = database.initDatabase(join(dataDir, "integration.db"));
  db.run("PRAGMA foreign_keys = OFF");
  db.run(await readFile(join(checkout, "src", "db", "baseline.sql"), "utf8"));
  tokenizerSeed.seedTokenizers();
  macros.initMacros();

  const expectedManifest = JSON.parse(await readFile(join(extensionRoot, "spindle.json"), "utf8"));
  const roots = upgradeFrom ? optionalRoots : [extensionRoot, ...optionalRoots];
  const manifests = await Promise.all(roots.map(copyCheckout));
  const result = await manager.importLocalExtensions();
  if (upgradeFrom) {
    const installed = await manager.install(expectedManifest.github, {
      installScope: "operator",
      branch: upgradeFrom,
    });
    assert.notEqual(installed.version, expectedManifest.version, "Choose a branch or tag with an earlier version.");
    manifests.unshift(await manager.getManifest(gcmId));
    result.imported.unshift(installed);
  }
  for (const manifest of manifests) {
    const installed = result.imported.find(item => item.identifier === manifest.identifier);
    assert.ok(installed, JSON.stringify(result.skipped));
    extensions.push(installed);
    manager.enable(installed.identifier);
    for (const permission of manifest.permissions) manager.grantPermission(installed.identifier, permission);
  }
  const [gcm, ...others] = extensions;
  await lifecycle.startExtension(gcm.id);
  check(`Spindle scanned, installed, and started GCM ${gcm.version}`);

  const alice = await account("fixture-alice");
  const bob = await account("fixture-bob");
  const view = await alice.request("settings");
  await alice.request("save-settings", { settings: { ...view.settings, connectionId: alice.connection.id } });
  assert.equal((await bob.request("settings")).settings.connectionId, null);
  await assert.rejects(() => bob.request("character", { characterId: alice.one.id }), /unavailable/);
  const initialMessages = chats.getMessages(alice.userId, alice.group.id);
  const generated = await alice.request("generate-summary", { characterId: alice.one.id, expectedUpdatedAt: null });
  assert.equal(generated.summary.summary.description, "Card source for Hazel.");
  assert.ok(generated.estimatedTokens > 0);
  assert.deepEqual(chats.getMessages(alice.userId, alice.group.id), initialMessages);
  assert.equal(capture.length, 1);
  await alice.seal(alice.two, "Alice supporting Morgan.");
  await alice.seal(alice.narrator, "Alice narrator description.");
  await alice.seal(alice.utility, "Alice utility description.");
  await bob.seal(bob.two, "Bob private Morgan.");
  await alice.request("set-ignored", {
    chatId: alice.group.id, characterId: alice.narrator.id, ignored: true,
  });
  await alice.request("set-ignored", {
    chatId: alice.group.id, characterId: alice.utility.id, ignored: true,
  });
  chats.setGroupMute(alice.userId, alice.group.id, alice.two.id, true);
  if (upgradeFrom) {
    await lifecycle.stopExtension(gcm.id);
    await lifecycle.settleRuntimeBoundary();
    const upgraded = await manager.switchBranch(gcmId, "main");
    assert.equal(upgraded.id, gcm.id);
    assert.equal(upgraded.version, expectedManifest.version);
    await lifecycle.settleRuntimeBoundary();
    await lifecycle.startExtension(gcm.id);
    check(`Switched the installed extension to ${upgraded.version} without reinstalling`);
  } else {
    await lifecycle.restartExtension(gcm.id);
  }
  const firstGroup = await alice.request("group", { chatId: alice.group.id });
  const secondGroup = await alice.request("group", { chatId: alice.second.id });
  assert.equal(firstGroup.members.find(item => item.id === alice.narrator.id).ignored, true);
  assert.equal(secondGroup.members.find(item => item.id === alice.narrator.id).ignored, false);
  assert.equal(firstGroup.members.find(item => item.id === alice.two.id).muted, true);
  assert.equal(secondGroup.members.find(item => item.id === alice.one.id).summaryStatus, "saved");
  check("Two accounts and independent chat preferences, summaries, and settings across a Spindle restart");

  const dry = await generation.dryRunGeneration(generationInput(alice, alice.group, alice.one));
  const dryText = promptXml(dry.messages);
  assert.match(dryText, /Alice supporting Morgan/);
  assert.doesNotMatch(dryText, /Card source for Hazel|Alice narrator|Alice utility|Bob private/);
  const preview = await alice.request("context-preview", { chatId: alice.group.id, characterId: alice.one.id });
  assert.equal(preview.text, dryText);
  assert.equal(capture.length, 1);
  check("Native Dry Run and preview agree, including a muted member and ignoring utility cards");

  const normal = await committed(alice, alice.group, alice.narrator);
  assert.match(normal, /Card source for Hazel/);
  assert.match(normal, /Alice supporting Morgan/);
  assert.doesNotMatch(normal, /Alice narrator|Alice utility/);
  const reply = chats.getLastAssistantMessage(alice.userId, alice.group.id);
  assert.equal(reply.name, "Narrator");
  for (const type of ["regenerate", "continue", "swipe"]) {
    const text = await committed(alice, alice.group, alice.one, { generation_type: type, message_id: reply.id });
    assert.match(text, /Card source for Hazel/);
    assert.match(text, /Alice supporting Morgan/);
    assert.doesNotMatch(text, /Alice narrator|Alice utility/);
  }
  const impersonation = await committed(alice, alice.group, alice.one, {
    generation_type: "impersonate", impersonate_mode: "prompts", impersonate_draft: true,
  });
  assert.equal(impersonation, "");
  check("Ignored narrator can speak, regenerate, continue, and swipe. Impersonation omits context.");

  const morganRemoved = alice.group.metadata.character_ids.filter(id => id !== alice.two.id);
  chats.updateChat(alice.userId, alice.group.id, {
    metadata: { ...chats.getChat(alice.userId, alice.group.id).metadata, character_ids: morganRemoved },
  });
  const afterRemove = await generation.dryRunGeneration(generationInput(alice, alice.group, alice.one));
  assert.equal(promptXml(afterRemove.messages), "");
  chats.updateChat(alice.userId, alice.group.id, {
    metadata: { ...chats.getChat(alice.userId, alice.group.id).metadata, character_ids: [...morganRemoved, alice.two.id] },
  });
  const afterAdd = await generation.dryRunGeneration(generationInput(alice, alice.group, alice.one));
  assert.match(promptXml(afterAdd.messages), /Alice supporting Morgan/);
  const priorSummary = await alice.request("character", { characterId: alice.two.id });
  await alice.request("save-summary", {
    characterId: alice.two.id, expectedUpdatedAt: priorSummary.summary.metadata.updatedAt,
    summary: { description: "A new Morgan reference.", personality: "", scenario: "" },
  });
  const edited = await generation.dryRunGeneration(generationInput(alice, alice.group, alice.one));
  assert.match(promptXml(edited.messages), /A new Morgan reference/);
  assert.equal(characters.getCharacter(alice.userId, alice.two.id).description, "Card source for Morgan.");
  assert.deepEqual(presets.getPreset(alice.userId, alice.preset.id).prompt_order, alice.preset.prompt_order);
  const otherAccount = await generation.dryRunGeneration(generationInput(bob, bob.group, bob.one));
  assert.match(promptXml(otherAccount.messages), /Bob private Morgan/);
  assert.doesNotMatch(promptXml(otherAccount.messages), /Alice supporting Morgan/);
  check("Group membership changes take effect immediately and assembled prompts stay account-scoped");

  for (const mode of ["merge", "merge_ignore_muted"]) {
    chats.updateChat(alice.userId, alice.group.id, {
      metadata: { ...chats.getChat(alice.userId, alice.group.id).metadata, group_card_mode: mode },
    });
    const merged = await generation.dryRunGeneration(generationInput(alice, alice.group, alice.one));
    assert.equal(promptXml(merged.messages), "");
  }
  const solo = await generation.dryRunGeneration(generationInput(alice, alice.solo, alice.one));
  assert.equal(promptXml(solo.messages), "");
  check("Native Merge, Merge Ignore Muted, and solo chat prompts omit the Group Context Manager block");

  const stored = await readdir(join(dataDir, "users", alice.userId, "extensions", gcmId), { recursive: true });
  assert.ok(stored.filter(name => name.endsWith(".json")).every(name =>
    name === "config.json" || /^(characters|chats)[/\\]/.test(name)));
  assert.ok(chatContents(alice).every(message => !message.content.includes(marker)));
  check("Assembled context appears in the prompt and is absent from saved messages and extension data");

  const perf = await benchmark(alice);
  check(`Benchmark, ${perf.members} cards (o200k): Swap ${perf.swap}, Swap + GCM ${perf.withContext}, Merge ${perf.merge} prompt tokens.
     Warm macro median ${perf.medianMs.toFixed(1)} ms, maximum ${perf.maxMs.toFixed(1)} ms over ${perf.samples} runs.`);

  if (others.length) {
    for (const extension of others) await lifecycle.startExtension(extension.id);
    const before = capture.length;
    const alongside = await committed(alice, alice.second, alice.one);
    assert.match(alongside, /A new Morgan reference/);
    assert.equal(capture.length - before, 1);
    const alongsideReply = chats.getLastAssistantMessage(alice.userId, alice.second.id);
    const swiped = await committed(alice, alice.second, alice.one, {
      generation_type: "swipe", message_id: alongsideReply.id,
    });
    assert.match(swiped, /A new Morgan reference/);
    check(`Committed generation and swipe alongside ${others.map(item => item.name).join(", ")}`);
  }

  console.log(`\n${checks.length} Spindle integration checks passed.`);
} finally {
  for (const remove of listeners) remove();
  for (const disconnect of liveSessions) disconnect();
  await lifecycle.stopAllExtensions();
  generation.stopAllGenerations();
  generation.stopGenerationSweep();
  pool.stopPoolSweep();
  pool.clearAllPoolEntries();
  database.closeDatabase();
  globalThis.fetch = originalFetch;
  await rm(dataDir, { recursive: true, force: true });
}

// This standalone harness owns its process. Some host services leave timers
// running after local teardown, so exit once cleanup and assertions finish.
process.exit(0);

async function benchmark(account) {
  const members = 24;
  const cast = [];
  for (let index = 1; index <= members; index++) {
    const label = `Benchmark member ${index}`;
    const source = Array.from({ length: 10 }, (_, fact) =>
      `${label} maintains a workshop and keeps a detailed record of repair ${fact + 1}.`).join(" ");
    const card = characters.createCharacter(account.userId, { name: label, description: source });
    cast.push(card);
    await account.seal(card, `${label} is a meticulous workshop mechanic.`);
  }
  const [speaker] = cast;
  const chat = chats.createChat(account.userId, {
    character_id: speaker.id, name: "Synthetic performance group",
    metadata: { group: true, character_ids: cast.map(item => item.id), group_card_mode: "swap" },
  });
  chats.createMessage(chat.id, { is_user: true, name: "User", content: "The workshop opens." }, account.userId);
  const plain = presets.createPreset(account.userId, {
    name: "Baseline Swap", provider: "custom",
    prompt_order: [
      block("Native card", "", { marker: "char_description" }),
      block("Chat history", "", { marker: "chat_history" }),
    ],
  });
  const request = generationInput(account, chat, speaker);
  const baseline = await generation.dryRunGeneration({ ...request, preset_id: plain.id, force_preset_id: true });
  assert.equal(promptXml(baseline.messages), "");
  const swap = await generation.dryRunGeneration(request);
  const output = promptXml(swap.messages);
  assert.equal((output.match(/<character name=/g) ?? []).length, members - 1);

  const env = {
    commit: false, names: { isGroupChat: "yes", groupCardMode: "swap" },
    chat: { id: chat.id }, system: { lastGenerationType: "normal" },
    variables: { local: new Map(), global: new Map(), chat: new Map() },
    dynamicMacros: {}, extra: { userId: account.userId, groupFocusedCharacter: { id: speaker.id } },
  };
  const samples = 20;
  const timings = [];
  for (let index = -1; index < samples; index++) {
    const start = performance.now();
    const result = await macros.evaluate("{{groupContext}}", env, macros.registry);
    const elapsed = performance.now() - start;
    assert.equal(result.text, output);
    assert.deepEqual(result.diagnostics, []);
    if (index >= 0) timings.push(elapsed);
  }
  const mergeChat = chats.getChat(account.userId, chat.id);
  chats.updateChat(account.userId, chat.id, {
    metadata: { ...mergeChat.metadata, group_card_mode: "merge" },
  });
  const merge = await generation.dryRunGeneration(request);
  assert.equal(promptXml(merge.messages), "");
  const count = result => tokenizer.countMessagesForModel("gpt-4o-mini", result.messages);
  const [baselineTokens, contextTokens, mergeTokens] = await Promise.all([
    count(baseline), count(swap), count(merge),
  ]);
  assert.ok(baselineTokens > 0 && baselineTokens < contextTokens && contextTokens < mergeTokens,
    JSON.stringify({ baselineTokens, contextTokens, mergeTokens }));
  timings.sort((a, b) => a - b);
  return {
    members, samples, swap: baselineTokens, withContext: contextTokens, merge: mergeTokens,
    medianMs: (timings[samples / 2 - 1] + timings[samples / 2]) / 2, maxMs: timings.at(-1),
  };
}

function chatContents(account) {
  return [account.group, account.second, account.solo].flatMap(chat => chats.getMessages(account.userId, chat.id));
}
