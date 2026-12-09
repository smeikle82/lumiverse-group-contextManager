import type { CharacterDTO, ChatDTO, SpindleAPI } from "lumiverse-spindle-types";
import {
  hasSummaryText,
  isEntityId,
  isRecord,
  isSummaryFields,
  summaryFields,
  type CharacterDetail,
  type CharacterRow,
  type CharacterSummary,
  type GroupView,
  type Requests,
  type StoredSummary,
  type SummaryFields,
} from "./model";
import { UserStore } from "./storage";

declare const spindle: SpindleAPI;

class RequestError extends Error {}

const writes = new Map<string, Promise<unknown>>();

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

function groupIds(chat: ChatDTO | null): string[] | null {
  if (chat?.metadata?.group !== true) return null;
  const ids: unknown = chat.metadata.character_ids;
  return Array.isArray(ids) ? [...new Set(ids.filter(isEntityId))] : [];
}

function rowFor(id: string, card: CharacterDTO | null, stored: StoredSummary): CharacterRow {
  return {
    id,
    name: card?.name || stored.value?.characterName || "Unavailable character",
    summaryStatus: stored.status,
    cardAvailable: card !== null,
  };
}

function detailFor(id: string, card: CharacterDTO | null, stored: StoredSummary): CharacterDetail {
  return {
    ...rowFor(id, card, stored),
    summary: stored.value,
    source: card ? {
      description: card.description,
      personality: card.personality,
      scenario: card.scenario,
    } : null,
  };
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
  return [...new Set([...cards.keys(), ...storedIds])].map(id => rowFor(
    id,
    cards.get(id) ?? null,
    stored.get(id) ?? { status: "missing", value: null },
  )).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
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
    return { ...rowFor(id, card, summary), muted: muted.has(id), ignored: ignored.has(id) };
  }));
  return { chatId, name: chat.name, members };
}

function checkSummaryRevision(stored: StoredSummary, expectedUpdatedAt: string | null): void {
  if (stored.status === "invalid") {
    throw new RequestError("The saved summary is unreadable. Its file was preserved.");
  }
  if ((stored.value?.metadata.updatedAt ?? null) !== expectedUpdatedAt) {
    throw new RequestError("This summary changed in another view. Reopen it before saving or deleting.");
  }
}

async function saveSummary(
  userId: string,
  store: UserStore,
  id: string,
  fields: SummaryFields,
  expectedUpdatedAt: string | null,
): Promise<CharacterDetail> {
  const summary = {
    description: fields.description.trim(),
    personality: fields.personality.trim(),
    scenario: fields.scenario.trim(),
  };
  return serializeWrite(`${userId}/characters/${id}`, async () => {
    const [card, stored] = await Promise.all([spindle.characters.get(id, userId), store.readSummary(id)]);
    checkSummaryRevision(stored, expectedUpdatedAt);
    if (!card && !stored.value) throw new RequestError("This character card is unavailable.");
    const characterName = card?.name || stored.value?.characterName || "Unavailable character";
    const existing = stored.value;
    if (existing?.characterName === characterName &&
        summaryFields.every(field => existing.summary[field] === summary[field])) {
      return detailFor(id, card, stored);
    }
    const previous = stored.value?.metadata;
    const updatedAt = new Date(Math.max(Date.now(), previous ? Date.parse(previous.updatedAt) + 1 : 0));
    const value: CharacterSummary = {
      schemaVersion: 1,
      characterId: id,
      characterName,
      summary,
      metadata: {
        generatedAt: previous?.generatedAt ?? null,
        updatedAt: updatedAt.toISOString(),
        sourceHash: previous?.sourceHash ?? null,
        estimatedTokens: null,
      },
    };
    await store.writeSummary(value);
    return detailFor(id, card, { status: "saved", value });
  });
}

async function deleteSummary(
  userId: string,
  store: UserStore,
  id: string,
  expectedUpdatedAt: string,
): Promise<CharacterDetail> {
  return serializeWrite(`${userId}/characters/${id}`, async () => {
    const [card, stored] = await Promise.all([spindle.characters.get(id, userId), store.readSummary(id)]);
    if (stored.status === "missing") return detailFor(id, card, stored);
    checkSummaryRevision(stored, expectedUpdatedAt);
    await store.deleteSummary(id);
    return detailFor(id, card, { status: "missing", value: null });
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
    case "catalog":
      return catalog(userId, store);
    case "group":
      return group(userId, store, idFrom(payload.chatId));
    case "character": {
      const id = idFrom(payload.characterId);
      const [card, summary] = await Promise.all([spindle.characters.get(id, userId), store.readSummary(id)]);
      if (!card && summary.status === "missing") throw new RequestError("This character card is unavailable.");
      return detailFor(id, card, summary);
    }
    case "save-summary":
      if (!isSummaryFields(payload.summary) || !hasSummaryText(payload.summary) ||
          !(payload.expectedUpdatedAt === null || typeof payload.expectedUpdatedAt === "string")) {
        throw new RequestError("Enter text in at least one summary field.");
      }
      return saveSummary(userId, store, idFrom(payload.characterId), payload.summary, payload.expectedUpdatedAt);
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

function errorMessage(error: unknown): string {
  if (error instanceof RequestError) return error.message;
  if (error instanceof Error) {
    if (error.message.startsWith("PERMISSION_DENIED:")) {
      return "Grant the Characters and Chats permissions in Lumiverse Extensions, then refresh.";
    }
    if (error.message === "UNREADABLE_PREFERENCES") {
      return "This chat’s Ignore preferences could not be read. Its file was preserved.";
    }
  }
  return "Group Context Manager could not complete the request. Try again.";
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

spindle.log.info("Group Context Manager foundation loaded.");
