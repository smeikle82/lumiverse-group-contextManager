import type { ChatDTO, MacroDefinitionDTO, MacroInvocationContextDTO, SpindleAPI } from "lumiverse-spindle-types";
import {
  isEntityId,
  isRecord,
  summaryFields,
  type ContextExclusion,
  type ContextMember,
  type ContextPreview,
  type SummaryFields,
} from "./model";
import { UserStore } from "./storage";
import { RequestError, defaultSummarySettings, estimateTextTokens } from "./summarization";

export function groupIds(chat: ChatDTO | null): string[] | null {
  if (chat?.metadata?.group !== true) return null;
  const ids: unknown = chat.metadata.character_ids;
  return Array.isArray(ids) ? [...new Set(ids.filter(isEntityId))] : [];
}

interface ContextSelection {
  text: string;
  members: ContextMember[];
}

interface SupportingCharacter {
  name: string;
  fields: SummaryFields;
}

function escapeXml(text: string): string {
  // The host expands macro syntax found in a macro's returned text. Encode
  // paired braces as literal XML entities so card text stays reference data.
  return text
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("{{", "&#123;&#123;")
    .replaceAll("}}", "&#125;&#125;");
}

function formatContext(characters: SupportingCharacter[]): string {
  if (!characters.length) return "";
  const counts = new Map<string, number>();
  const positions = new Map<string, number>();
  for (const { name } of characters) counts.set(name, (counts.get(name) ?? 0) + 1);
  const lines = [
    "<supporting_characters>",
    "These profiles describe supporting characters. Scene presence follows the established roleplay context.",
  ];
  for (const { name, fields } of characters) {
    const position = (positions.get(name) ?? 0) + 1;
    positions.set(name, position);
    const duplicate = (counts.get(name) ?? 0) > 1 ? ` profile="${position}"` : "";
    lines.push(`<character name="${escapeXml(name).replaceAll('"', "&quot;")}"${duplicate}>`);
    for (const field of summaryFields) {
      const text = fields[field].trim();
      if (text) lines.push(`<${field}>`, escapeXml(text), `</${field}>`);
    }
    lines.push("</character>");
  }
  lines.push("</supporting_characters>");
  return lines.join("\n");
}

async function selectContext(
  store: UserStore,
  chatId: string,
  ids: string[],
  focusId: string,
  mode: string,
  signal?: AbortSignal,
): Promise<ContextSelection> {
  const excludeAll = (reason: ContextExclusion): ContextSelection => ({
    text: "",
    members: ids.map(id => ({ id, reason })),
  });
  if (mode !== "swap") return excludeAll("incompatible-mode");
  if (!ids.includes(focusId)) return excludeAll("focus-unavailable");

  const settings = await store.readSettings(defaultSummarySettings);
  signal?.throwIfAborted();
  if (settings.contextEnabled === false) return excludeAll("disabled");
  const { ignoredCharacterIds } = await store.readPreferences(chatId);
  signal?.throwIfAborted();
  const ignored = new Set(ignoredCharacterIds);
  const members: ContextMember[] = [];
  const characters: SupportingCharacter[] = [];
  const readBatchSize = 32;

  for (let offset = 0; offset < ids.length; offset += readBatchSize) {
    const rows = await Promise.all(ids.slice(offset, offset + readBatchSize).map(async id => {
      if (id === focusId) return { member: { id, reason: "focused" } } as const;
      if (ignored.has(id)) return { member: { id, reason: "ignored" } } as const;
      const record = await store.readSummary(id);
      if (!record.value) {
        const reason = record.status === "missing" ? "missing-summary" : "invalid-summary";
        return { member: { id, reason } } as const;
      }
      const name = record.value.characterName.trim() || "Unnamed character";
      return { member: { id, name, reason: null }, character: { name, fields: record.value.summary } };
    }));
    signal?.throwIfAborted();
    for (const row of rows) {
      members.push(row.member);
      if (row.character) characters.push(row.character);
    }
  }
  return { text: formatContext(characters), members };
}

export async function previewContext(
  spindle: SpindleAPI,
  userId: string,
  store: UserStore,
  chatId: string,
  focusId: string,
): Promise<ContextPreview> {
  const ids = groupIds(await spindle.chats.get(chatId, userId));
  if (!ids?.includes(focusId)) {
    throw new RequestError("Choose a speaker from the current group.");
  }
  const resolved = await spindle.macros.resolve("{{groupCardMode}}", {
    chatId, characterId: focusId, userId, commit: false,
  });
  const mode = resolved.text.trim();
  if (mode !== "swap" && mode !== "merge" && mode !== "merge_ignore_muted" && mode !== "solo") {
    throw new RequestError("Lumiverse could not resolve the group’s card mode.");
  }
  const selection = await selectContext(store, chatId, ids, focusId, mode);
  const estimatedTokens = await estimateTextTokens(spindle, userId, selection.text);
  return { ...selection, estimatedTokens, mode };
}

export function registerGroupContextMacro(spindle: SpindleAPI): void {
  const warningTimes = new Map<string, number>();
  function warn(message: string) {
    const now = Date.now();
    const prior = warningTimes.get(message);
    if (prior !== undefined && now - prior < 60_000) return;
    warningTimes.set(message, now);
    spindle.log.warn(message);
  }

  async function render(context: MacroInvocationContextDTO, signal: AbortSignal): Promise<string> {
    const env = context.env;
    if (!isRecord(env) || !isRecord(env.names) ||
        (env.names.isGroupChat !== "yes" && env.names.isGroupChat !== true) ||
        env.names.groupCardMode !== "swap" || !isRecord(env.chat) || !isEntityId(env.chat.id)) return "";
    const generation = isRecord(env.system) ? env.system.lastGenerationType : undefined;
    if (generation !== undefined && generation !== "normal" && generation !== "continue" &&
        generation !== "regenerate" && generation !== "swipe") return "";
    const extra = isRecord(env.extra) ? env.extra : {};
    const userId = extra.userId;
    if (!isEntityId(userId)) {
      warn("Group Context Manager skipped a macro call without a user scope.");
      return "";
    }
    const focused = extra.groupFocusedCharacter;
    // Newer Spindle hosts project characterId, not the internal focused-card
    // object. In Swap mode, characterId is the active speaker's card ID.
    // Keep the explicit focused ID authoritative when an older host provides it.
    const focusId = isRecord(focused) ? focused.id : extra.characterId;
    if (!isEntityId(focusId)) return "";
    const chatId = env.chat.id;
    const ids = groupIds(await spindle.chats.get(chatId, userId));
    signal.throwIfAborted();
    if (!ids?.includes(focusId)) return "";
    const store = new UserStore(spindle.userStorage, userId);
    const selection = await selectContext(store, chatId, ids, focusId, "swap", signal);
    if (selection.members.some(member => member.reason === "invalid-summary")) {
      warn("Group Context Manager skipped an unreadable saved summary.");
    }
    return selection.text;
  }

  const definition = {
    name: "groupContext",
    category: "extension:lumiverse_group_context_manager",
    description: "Supporting-character summaries for the current Swap-mode group.",
    returnType: "string" as const,
    volatile: true,
    async handler(context: MacroInvocationContextDTO) {
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<string>(resolve => {
        // Spindle's host callback limit is five seconds.
        timer = setTimeout(() => {
          controller.abort();
          warn("Group Context Manager reached the macro time limit.");
          resolve("");
        }, 3500);
      });
      try {
        return await Promise.race([render(context, controller.signal), deadline]);
      } catch {
        if (!controller.signal.aborted) warn("Group Context Manager could not load supporting context.");
        return "";
      } finally {
        clearTimeout(timer);
      }
    },
  };
  // The published DTO describes the serialized registration. Spindle accepts
  // the callable handler in the worker and strips it before sending metadata.
  spindle.registerMacro(definition as unknown as MacroDefinitionDTO);
}
