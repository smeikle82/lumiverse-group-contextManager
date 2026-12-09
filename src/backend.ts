import type { CharacterDTO, SpindleAPI } from "lumiverse-spindle-types";
import {
  hasSummaryText,
  isEntityId,
  isRecord,
  isSummaryFields,
  isSummarySettings,
  summaryFields,
  type CharacterDetail,
  type CharacterRow,
  type CharacterSummary,
  type GroupView,
  type SettingsView,
  type Requests,
  type StoredSummary,
  type SummaryRevision,
  type SummaryFields,
} from "./model";
import { UserStore } from "./storage";
import { groupIds, previewContext, registerGroupContextMacro } from "./group-context";
import {
  RequestError,
  approximateTokens,
  cardSource,
  defaultSummarySettings,
  estimateTokens,
  fingerprint,
  requestSummary,
  trimSummary,
} from "./summarization";

declare const spindle: SpindleAPI;

const writes = new Map<string, Promise<unknown>>();
const runningGenerations = new Map<string, { superseded: boolean }>();

async function serializeWrite<T>(key: string, work: () => Promise<T>): Promise<T> {
  const current = (writes.get(key) ?? Promise.resolve()).catch(() => {}).then(work);
  writes.set(key, current);
  try {
    return await current;
  } finally {
    if (writes.get(key) === current) writes.delete(key);
  }
}

function idFrom(value: unknown): string {
  if (!isEntityId(value)) throw new RequestError("Invalid chat or character identifier.");
  return value;
}

function rowFor(
  id: string,
  card: CharacterDTO | null,
  stored: StoredSummary,
  sourceHash: string | null,
): CharacterRow {
  const savedHash = stored.value?.metadata.sourceHash;
  let sourceStatus: CharacterRow["sourceStatus"] = null;
  if (stored.value) {
    if (!card) sourceStatus = "unavailable";
    else if (!savedHash) sourceStatus = "untracked";
    else sourceStatus = savedHash === sourceHash ? "current" : "stale";
  }
  return {
    id,
    name: card?.name || stored.value?.characterName || "Unavailable character",
    summaryStatus: stored.status,
    cardAvailable: card !== null,
    estimatedTokens: stored.value ? (stored.value.metadata.estimatedTokens ?? approximateTokens(stored.value.summary)) : null,
    sourceStatus,
  };
}

async function listedRow(id: string, card: CharacterDTO | null, stored: StoredSummary): Promise<CharacterRow> {
  const sourceHash = card && stored.value?.metadata.sourceHash ? await fingerprint(cardSource(card)) : null;
  return rowFor(id, card, stored, sourceHash);
}

async function detailFor(
  userId: string,
  id: string,
  card: CharacterDTO | null,
  stored: StoredSummary,
): Promise<CharacterDetail> {
  const source = card ? cardSource(card) : null;
  const sourceHash = source ? await fingerprint(source) : null;
  const row = rowFor(id, card, stored, sourceHash);
  const estimatedTokens = stored.value?.metadata.estimatedTokens ?? (stored.value
    ? await estimateTokens(spindle, userId, stored.value.summary)
    : null);
  return { ...row, estimatedTokens, summary: stored.value, source, sourceHash };
}

async function catalog(userId: string, store: UserStore): Promise<CharacterRow[]> {
  const cards = new Map<string, CharacterDTO>();
  const limit = 50;
  let offset = 0;
  while (true) {
    const { data, total } = await spindle.characters.list({ userId, offset, limit });
    for (const card of data) {
      if (isEntityId(card.id)) cards.set(card.id, card);
    }
    offset += data.length;
    if (data.length === 0 || offset >= total) break;
  }
  const storedIds = await store.summaryIds();
  const stored = new Map<string, StoredSummary>();
  for (let index = 0; index < storedIds.length; index += limit) {
    await Promise.all(storedIds.slice(index, index + limit).map(async id => {
      stored.set(id, await store.readSummary(id));
    }));
  }
  const rows = await Promise.all([...new Set([...cards.keys(), ...storedIds])].map(id => listedRow(
    id,
    cards.get(id) ?? null,
    stored.get(id) ?? { status: "missing", value: null },
  )));
  return rows.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

async function group(userId: string, store: UserStore, chatId: string): Promise<GroupView | null> {
  const chat = await spindle.chats.get(chatId, userId);
  if (!chat) return null;
  const memberIds = groupIds(chat);
  if (!memberIds) return null;

  const { ignoredCharacterIds } = await store.readPreferences(chatId);
  const ignored = new Set(ignoredCharacterIds);
  const nativeMuted = chat.metadata.muted_character_ids;
  const muted = new Set(Array.isArray(nativeMuted) ? nativeMuted : []);
  const members = await Promise.all(memberIds.map(async id => {
    const [card, summary] = await Promise.all([
      spindle.characters.get(id, userId),
      store.readSummary(id),
    ]);
    return { ...await listedRow(id, card, summary), muted: muted.has(id), ignored: ignored.has(id) };
  }));
  return { chatId, name: chat.name, members };
}

function checkSummaryRevision(stored: StoredSummary, expectedUpdatedAt: string | null): void {
  if (stored.status === "invalid") {
    throw new RequestError("The saved summary is unreadable. Its file was preserved.");
  }
  if ((stored.value?.metadata.updatedAt ?? null) !== expectedUpdatedAt) {
    throw new RequestError("This summary changed in another view. Reopen it before making changes.");
  }
}

function buildSummary(
  id: string,
  characterName: string,
  summary: SummaryFields,
  previous: CharacterSummary | null,
  details: { sourceHash: string | null; estimatedTokens: number; generated: boolean },
): CharacterSummary {
  const prior = previous?.metadata;
  const now = new Date(Math.max(Date.now(), prior ? Date.parse(prior.updatedAt) + 1 : 0)).toISOString();
  return {
    schemaVersion: 1,
    characterId: id,
    characterName,
    summary,
    metadata: {
      generatedAt: details.generated ? now : prior?.generatedAt ?? null,
      updatedAt: now,
      sourceHash: details.sourceHash,
      estimatedTokens: details.estimatedTokens,
    },
  };
}

function supersedeGeneration(key: string): void {
  const pending = runningGenerations.get(key);
  if (pending) pending.superseded = true;
}

async function saveSummary(
  userId: string,
  store: UserStore,
  { characterId: id, summary: fields, expectedUpdatedAt, expectedSourceHash }: Requests["save-summary"]["input"],
): Promise<CharacterDetail> {
  const summary = trimSummary(fields);
  const key = `${userId}/characters/${id}`;
  return serializeWrite(key, async () => {
    const [card, stored] = await Promise.all([spindle.characters.get(id, userId), store.readSummary(id)]);
    checkSummaryRevision(stored, expectedUpdatedAt);
    const existing = stored.value;
    if (!card && !existing) throw new RequestError("This character card is unavailable.");
    const source = card ? cardSource(card) : null;
    const sourceHash = source ? await fingerprint(source) : null;
    if (expectedSourceHash !== undefined && expectedSourceHash !== sourceHash) {
      throw new RequestError("The card’s source fields changed. Reopen the summary to review them before saving.");
    }
    const savedHash = sourceHash ?? existing?.metadata.sourceHash ?? null;
    const characterName = card?.name || existing?.characterName || "Unavailable character";
    const sameText = existing && summaryFields.every(field => existing.summary[field] === summary[field]);
    if (sameText && existing.characterName === characterName && existing.metadata.sourceHash === savedHash &&
        existing.metadata.estimatedTokens !== null) {
      return detailFor(userId, id, card, stored);
    }
    const estimatedTokens = sameText && existing.metadata.estimatedTokens !== null
      ? existing.metadata.estimatedTokens
      : await estimateTokens(spindle, userId, summary);
    const value = buildSummary(id, characterName, summary, existing, {
      sourceHash: savedHash, estimatedTokens, generated: false,
    });
    await store.writeSummary(value);
    supersedeGeneration(key);
    return detailFor(userId, id, card, { status: "saved", value });
  });
}

async function settingsView(userId: string, store: UserStore): Promise<SettingsView> {
  const settings = await store.readSettings(defaultSummarySettings);
  try {
    const connections = (await spindle.connections.list(userId))
      .map(({ id, name, model }) => ({ id, name, model }));
    return { settings, connections, connectionError: null };
  } catch (error) {
    return { settings, connections: [], connectionError: errorMessage(error, "Connection profiles could not be loaded. Try again.") };
  }
}

async function generateSummary(
  userId: string,
  store: UserStore,
  { characterId: id, expectedUpdatedAt }: SummaryRevision,
): Promise<CharacterDetail> {
  const key = `${userId}/characters/${id}`;
  if (runningGenerations.has(key)) throw new RequestError("A summary is already being generated for this character.");
  const pending = { superseded: false };
  runningGenerations.set(key, pending);
  try {
    const [card, stored, settings] = await Promise.all([
      spindle.characters.get(id, userId),
      store.readSummary(id),
      store.readSettings(defaultSummarySettings),
    ]);
    checkSummaryRevision(stored, expectedUpdatedAt);
    if (!card) throw new RequestError("This character card is unavailable.");
    const source = cardSource(card);
    if (!hasSummaryText(source)) throw new RequestError("Add text to the card’s Description, Personality, or Scenario before generating a summary.");
    if (!settings.connectionId) throw new RequestError("Select and save a Lumiverse connection in Summarization settings.");
    const connection = await spindle.connections.get(settings.connectionId, userId);
    if (!connection) throw new RequestError("The saved connection is unavailable. Select another profile in Summarization settings.");
    const sourceHash = await fingerprint(source);
    const summary = await requestSummary(spindle, userId, connection.id, settings, source);
    const estimatedTokens = await estimateTokens(spindle, userId, summary);

    return await serializeWrite(key, async () => {
      const [latestCard, latestSummary] = await Promise.all([
        spindle.characters.get(id, userId),
        store.readSummary(id),
      ]);
      checkSummaryRevision(latestSummary, expectedUpdatedAt);
      if (pending.superseded) throw new RequestError("The summary was changed while generation ran. The generated result was discarded.");
      if (!latestCard || await fingerprint(cardSource(latestCard)) !== sourceHash) {
        throw new RequestError("The card’s source fields changed during generation. Generate again to use the current card.");
      }
      const value = buildSummary(id, latestCard.name, summary, latestSummary.value, {
        sourceHash, estimatedTokens, generated: true,
      });
      await store.writeSummary(value);
      return detailFor(userId, id, latestCard, { status: "saved", value });
    });
  } finally {
    runningGenerations.delete(key);
  }
}

async function deleteSummary(
  userId: string,
  store: UserStore,
  id: string,
  expectedUpdatedAt: string,
): Promise<CharacterDetail> {
  const key = `${userId}/characters/${id}`;
  return serializeWrite(key, async () => {
    const [card, stored] = await Promise.all([spindle.characters.get(id, userId), store.readSummary(id)]);
    if (stored.status === "missing") return detailFor(userId, id, card, stored);
    checkSummaryRevision(stored, expectedUpdatedAt);
    await store.deleteSummary(id);
    supersedeGeneration(key);
    return detailFor(userId, id, card, { status: "missing", value: null });
  });
}

async function setIgnored(
  userId: string,
  store: UserStore,
  { chatId, characterId, ignored }: Requests["set-ignored"]["input"],
): Promise<boolean> {
  return serializeWrite(`${userId}/chats/${chatId}`, async () => {
    const ids = groupIds(await spindle.chats.get(chatId, userId));
    if (!ids?.includes(characterId)) {
      throw new RequestError("This character is no longer in that group chat. Refresh the group and retry.");
    }
    const preferences = await store.readPreferences(chatId);
    const current = new Set(preferences.ignoredCharacterIds);
    if (current.has(characterId) === ignored) return ignored;
    if (ignored) current.add(characterId);
    else current.delete(characterId);
    preferences.ignoredCharacterIds = [...current];
    await store.writePreferences(preferences);
    return ignored;
  });
}

async function handleRequest(payload: Record<string, unknown>, userId: string) {
  const store = new UserStore(spindle.userStorage, userId);
  switch (payload.action) {
    case "context-preview":
      return previewContext(spindle, userId, store, idFrom(payload.chatId), idFrom(payload.characterId));
    case "settings":
      return settingsView(userId, store);
    case "save-settings": {
      if (!isSummarySettings(payload.settings)) throw new RequestError("Enter summarization instructions and a valid target length.");
      const { connectionId, instructions, targetTokens, contextEnabled } = payload.settings;
      return serializeWrite(`${userId}/config`, async () => {
        const current = await store.readSettings(defaultSummarySettings);
        const wasEnabled = current.contextEnabled !== false;
        const settings = {
          schemaVersion: 1 as const, connectionId, instructions: instructions.trim(), targetTokens,
          contextEnabled: contextEnabled ?? wasEnabled,
        };
        if (connectionId !== current.connectionId && connectionId && !await spindle.connections.get(connectionId, userId)) {
          throw new RequestError("This connection profile is unavailable. Refresh and select another profile.");
        }
        if (current.connectionId !== connectionId || current.instructions !== settings.instructions ||
            current.targetTokens !== targetTokens || wasEnabled !== settings.contextEnabled) {
          await store.writeSettings(settings);
        }
        return settings;
      });
    }
    case "generate-summary":
      return generateSummary(userId, store, summaryRevision(payload));
    case "catalog":
      return catalog(userId, store);
    case "group":
      return group(userId, store, idFrom(payload.chatId));
    case "character": {
      const id = idFrom(payload.characterId);
      const [card, summary] = await Promise.all([spindle.characters.get(id, userId), store.readSummary(id)]);
      if (!card && summary.status === "missing") throw new RequestError("This character card is unavailable.");
      return detailFor(userId, id, card, summary);
    }
    case "save-summary":
      if (!isSummaryFields(payload.summary) || !hasSummaryText(payload.summary)) {
        throw new RequestError("Enter text in at least one summary field.");
      }
      if (!(payload.expectedSourceHash === undefined || payload.expectedSourceHash === null ||
            typeof payload.expectedSourceHash === "string")) {
        throw new RequestError("Reopen the summary before saving it.");
      }
      return saveSummary(userId, store, {
        ...summaryRevision(payload), summary: payload.summary, expectedSourceHash: payload.expectedSourceHash,
      });
    case "delete-summary":
      if (typeof payload.expectedUpdatedAt !== "string") throw new RequestError("Reopen the summary before deleting it.");
      return deleteSummary(userId, store, idFrom(payload.characterId), payload.expectedUpdatedAt);
    case "set-ignored":
      if (typeof payload.ignored !== "boolean") throw new RequestError("Invalid Ignore preference.");
      return setIgnored(userId, store, {
        chatId: idFrom(payload.chatId),
        characterId: idFrom(payload.characterId),
        ignored: payload.ignored,
      });
    default:
      throw new RequestError("Unknown Group Context Manager request.");
  }
}

function summaryRevision(payload: Record<string, unknown>): SummaryRevision {
  if (!(payload.expectedUpdatedAt === null || typeof payload.expectedUpdatedAt === "string")) {
    throw new RequestError("Reopen the summary before making changes.");
  }
  return { characterId: idFrom(payload.characterId), expectedUpdatedAt: payload.expectedUpdatedAt };
}

function errorMessage(error: unknown, fallback = "Group Context Manager could not complete the request. Try again."): string {
  if (error instanceof RequestError) return error.message;
  if (error instanceof Error) {
    if (/^PERMISSION_DENIED:\s*generation\b/.test(error.message)) {
      return "Grant Generation permission in Lumiverse Extensions, then refresh.";
    }
    if (error.message.startsWith("PERMISSION_DENIED:")) {
      return "Grant the Characters and Chats permissions in Lumiverse Extensions, then refresh.";
    }
    if (error.message === "UNREADABLE_PREFERENCES") {
      return "This chat’s Ignore preferences could not be read. Its file was preserved.";
    }
    if (error.message === "UNREADABLE_SETTINGS") {
      return "Saved summarization settings could not be read. The settings file was preserved.";
    }
  }
  return fallback;
}

spindle.onFrontendMessage(async (payload, userId, frontendSessionId) => {
  if (!isEntityId(userId) || !isRecord(payload) || payload.type !== "gcm-request" ||
      !isEntityId(payload.requestId)) return;

  const reply = (response: Record<string, unknown>) => spindle.sendToFrontend(
    { type: "gcm-response", requestId: payload.requestId, ...response },
    userId,
    frontendSessionId ? { frontendSessionId } : undefined,
  );
  try {
    reply({ result: await handleRequest(payload, userId) });
  } catch (error) {
    reply({ error: errorMessage(error) });
  }
});

registerGroupContextMacro(spindle);
spindle.log.info("Group Context Manager loaded.");
