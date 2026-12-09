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

export interface SummarySettings {
  schemaVersion: 1;
  connectionId: string | null;
  instructions: string;
  targetTokens: number;
  contextEnabled?: boolean;
}

export interface SummaryConnection {
  id: string;
  name: string;
  model: string;
}

export interface SettingsView {
  settings: SummarySettings;
  connections: SummaryConnection[];
  connectionError: string | null;
}

export const minTargetTokens = 1;
export const maxTargetTokens = 4000;
export const maxInstructionsLength = 16000;
export const generationTimeoutMs = 120_000;

export function isSummarySettings(value: unknown): value is SummarySettings {
  return isRecord(value) && value.schemaVersion === 1 &&
    (value.connectionId === null || isEntityId(value.connectionId)) &&
    (value.contextEnabled === undefined || typeof value.contextEnabled === "boolean") &&
    typeof value.instructions === "string" && value.instructions.trim() !== "" &&
    value.instructions.length <= maxInstructionsLength &&
    typeof value.targetTokens === "number" && Number.isInteger(value.targetTokens) &&
    value.targetTokens >= minTargetTokens && value.targetTokens <= maxTargetTokens;
}

export type SourceStatus = "current" | "stale" | "untracked" | "unavailable";

export interface CharacterRow {
  id: string;
  name: string;
  summaryStatus: SummaryStatus;
  cardAvailable: boolean;
  estimatedTokens: number | null;
  sourceStatus: SourceStatus | null;
}

export interface CharacterDetail extends CharacterRow {
  summary: CharacterSummary | null;
  source: SummaryFields | null;
  sourceHash: string | null;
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

export type ContextExclusion = "focused" | "ignored" | "missing-summary" | "invalid-summary" |
  "incompatible-mode" | "disabled" | "focus-unavailable";

export type ContextMember = { id: string; reason: ContextExclusion } | { id: string; name: string; reason: null };

export interface ContextPreview {
  text: string;
  members: ContextMember[];
  estimatedTokens: number;
  mode: string;
}

export interface SummaryRevision {
  characterId: string;
  expectedUpdatedAt: string | null;
}

export interface Requests {
  "context-preview": { input: { chatId: string; characterId: string }; result: ContextPreview };
  settings: { input: Record<never, never>; result: SettingsView };
  "save-settings": { input: { settings: SummarySettings }; result: SummarySettings };
  "generate-summary": { input: SummaryRevision; result: CharacterDetail };
  catalog: { input: Record<never, never>; result: CharacterRow[] };
  group: { input: { chatId: string }; result: GroupView | null };
  character: { input: { characterId: string }; result: CharacterDetail };
  "save-summary": {
    input: SummaryRevision & { summary: SummaryFields; expectedSourceHash?: string | null };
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
