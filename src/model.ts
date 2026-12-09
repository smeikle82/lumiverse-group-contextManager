export const summaryFields = ["description", "personality", "scenario"] as const;

export type SummaryFields = Record<(typeof summaryFields)[number], string>;

export interface CharacterSummary {
  schemaVersion: 1;
  characterId: string;
  characterName: string;
  summary: SummaryFields;
  metadata: {
    generatedAt: string | null;
    updatedAt: string;
    sourceHash: string | null;
    estimatedTokens: number | null;
  };
}

export type SummaryStatus = "missing" | "saved" | "invalid";
export type StoredSummary =
  | { status: "missing" | "invalid"; value: null }
  | { status: "saved"; value: CharacterSummary };

export interface ChatPreferences {
  schemaVersion: 1;
  chatId: string;
  ignoredCharacterIds: string[];
}

export interface CharacterRow {
  id: string;
  name: string;
  summaryStatus: SummaryStatus;
  cardAvailable: boolean;
}

export interface CharacterDetail extends CharacterRow {
  summary: CharacterSummary | null;
  source: SummaryFields | null;
}

export interface GroupMember extends CharacterRow {
  muted: boolean;
  ignored: boolean;
}

export interface GroupView {
  chatId: string;
  name: string;
  members: GroupMember[];
}

export interface Requests {
  catalog: { input: Record<never, never>; result: CharacterRow[] };
  group: { input: { chatId: string }; result: GroupView | null };
  character: { input: { characterId: string }; result: CharacterDetail };
  "save-summary": {
    input: { characterId: string; expectedUpdatedAt: string | null; summary: SummaryFields };
    result: CharacterDetail;
  };
  "delete-summary": {
    input: { characterId: string; expectedUpdatedAt: string };
    result: CharacterDetail;
  };
  "set-ignored": {
    input: { chatId: string; characterId: string; ignored: boolean };
    result: boolean;
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Spindle uses UUIDs for new entities. Existing imports can carry opaque IDs.
export function isEntityId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}

export function isSummaryFields(value: unknown): value is SummaryFields {
  return isRecord(value) && summaryFields.every(field => typeof value[field] === "string");
}

export function hasSummaryText(value: SummaryFields): boolean {
  return summaryFields.some(field => value[field].trim() !== "");
}
