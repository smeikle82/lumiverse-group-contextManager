import type { SpindleAPI } from "lumiverse-spindle-types";
import {
  hasSummaryText,
  isEntityId,
  isRecord,
  isSummaryFields,
  isSummarySettings,
  type CharacterSummary,
  type ChatPreferences,
  type StoredSummary,
  type SummarySettings,
} from "./model";

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isCharacterSummary(value: unknown, characterId: string): value is CharacterSummary {
  if (!isRecord(value) || value.schemaVersion !== 1 || value.characterId !== characterId ||
      typeof value.characterName !== "string" || !isSummaryFields(value.summary) ||
      !hasSummaryText(value.summary) || !isRecord(value.metadata)) {
    return false;
  }
  const { generatedAt, updatedAt, sourceHash, estimatedTokens } = value.metadata;
  return (generatedAt === null || isTimestamp(generatedAt)) && isTimestamp(updatedAt) &&
    (sourceHash === null || typeof sourceHash === "string") &&
    (estimatedTokens === null || (Number.isSafeInteger(estimatedTokens) && Number(estimatedTokens) >= 0));
}

export class UserStore {
  constructor(
    private readonly storage: SpindleAPI["userStorage"],
    private readonly userId: string,
  ) {}

  async readSettings(fallback: SummarySettings): Promise<SummarySettings> {
    const raw = await this.read("config.json");
    if (raw === null) return fallback;
    try {
      const value: unknown = JSON.parse(raw);
      if (isSummarySettings(value)) return value;
    } catch {
      // Preserve unreadable settings until the file is repaired.
    }
    throw new Error("UNREADABLE_SETTINGS");
  }

  async writeSettings(settings: SummarySettings): Promise<void> {
    await this.replace("config.json", settings);
  }

  async summaryIds(): Promise<string[]> {
    const files = await this.storage.list("characters", this.userId);
    return files
      .filter(file => file.endsWith(".json"))
      .map(file => file.slice(0, -5))
      .filter(isEntityId);
  }

  async readSummary(characterId: string): Promise<StoredSummary> {
    const raw = await this.read(`characters/${characterId}.json`);
    if (raw === null) return { status: "missing", value: null };
    try {
      const value: unknown = JSON.parse(raw);
      if (isCharacterSummary(value, characterId)) return { status: "saved", value };
    } catch {
      // The sidebar reports unreadable records without exposing stored contents.
    }
    return { status: "invalid", value: null };
  }

  async writeSummary(summary: CharacterSummary): Promise<void> {
    await this.replace(`characters/${summary.characterId}.json`, summary);
  }

  async deleteSummary(characterId: string): Promise<void> {
    await this.storage.delete(`characters/${characterId}.json`, this.userId);
  }

  async readPreferences(chatId: string): Promise<ChatPreferences> {
    const raw = await this.read(`chats/${chatId}.json`);
    if (raw === null) return { schemaVersion: 1, chatId, ignoredCharacterIds: [] };
    try {
      const value: unknown = JSON.parse(raw);
      if (isRecord(value) && value.schemaVersion === 1 && value.chatId === chatId &&
          Array.isArray(value.ignoredCharacterIds) && value.ignoredCharacterIds.every(isEntityId)) {
        return { schemaVersion: 1, chatId, ignoredCharacterIds: value.ignoredCharacterIds };
      }
    } catch {
      // Preserve the file when parsing or validation fails.
    }
    throw new Error("UNREADABLE_PREFERENCES");
  }

  async writePreferences(preferences: ChatPreferences): Promise<void> {
    await this.replace(`chats/${preferences.chatId}.json`, preferences);
  }

  private async read(path: string): Promise<string | null> {
    try {
      return await this.storage.read(path, this.userId);
    } catch (error) {
      if (error instanceof Error && error.message === "File not found") return null;
      throw error;
    }
  }

  private async replace(path: string, value: CharacterSummary | ChatPreferences | SummarySettings): Promise<void> {
    // The Spindle host implements move with a filesystem rename. Stage the
    // write next to its destination so a failed write leaves the old data intact.
    const staged = `${path}.pending`;
    try {
      await this.storage.setJson(staged, value, { userId: this.userId });
      await this.storage.move(staged, path, this.userId);
    } catch (error) {
      await this.storage.delete(staged, this.userId).catch(() => {});
      throw error;
    }
  }
}
