import {
  isSummarySettings,
  maxInstructionsLength,
  maxTargetTokens,
  minTargetTokens,
  type Requests,
  type SettingsView,
  type SummarySettings,
} from "./model";
import { button, element, message, statusNode } from "./ui";

type SettingsRequest = <K extends "settings" | "save-settings">(
  action: K, input: Requests[K]["input"],
) => Promise<Requests[K]["result"]>;

export function createSummarySettings(request: SettingsRequest, onSaved: () => void): HTMLDetailsElement {
  const section = element("details");
  section.className = "gcm-settings";
  const heading = element("summary", "Group Context Manager settings");
  const form = element("form");
  const state = statusNode();
  const connection = element("select");
  const instructions = element("textarea");
  instructions.required = true;
  instructions.maxLength = maxInstructionsLength;
  const target = element("input");
  target.type = "number";
  target.min = String(minTargetTokens);
  target.max = String(maxTargetTokens);
  target.step = "1";
  target.required = true;

  const enable = element("input");
  enable.type = "checkbox";
  const enableLabel = element("label");
  enableLabel.className = "gcm-checkbox";
  enableLabel.append(enable, document.createTextNode(" Enable group context macro"));

  const connectionLabel = element("label", "Lumiverse connection");
  connectionLabel.append(connection);
  const instructionsLabel = element("label", "Summarization instructions");
  instructionsLabel.append(instructions);
  const targetLabel = element("label", "Target tokens");
  targetLabel.append(target);
  const actions = element("div");
  actions.className = "gcm-actions";
  const save = element("button", "Save settings");
  save.type = "submit";
  const refresh = button("Refresh profiles", () => void load());
  actions.append(save, refresh);
  form.append(enableLabel, connectionLabel, instructionsLabel, targetLabel, actions);
  section.append(heading, form, state);

  let loaded = false;
  let dirty = false;
  let busy = false;
  const controls = [connection, instructions, target, enable, save];
  for (const control of controls) control.disabled = true;

  function setBusy(value: boolean) {
    busy = value;
    for (const control of controls) control.disabled = value || !loaded;
    refresh.disabled = value;
  }

  function updateProfiles(view: SettingsView, selected: string) {
    const empty = element("option", "Select a connection");
    empty.value = "";
    connection.replaceChildren(empty);
    for (const profile of view.connections) {
      const option = element("option", profile.model ? `${profile.name} · ${profile.model}` : profile.name);
      option.value = profile.id;
      connection.append(option);
    }
    const unavailable = selected && !view.connections.some(profile => profile.id === selected);
    if (unavailable) {
      const option = element("option", "Saved connection unavailable");
      option.value = selected;
      connection.append(option);
    }
    connection.value = selected;

    if (view.connectionError) state.textContent = view.connectionError;
    else if (unavailable) state.textContent = "Select another connection to generate summaries.";
    else if (!view.connections.length) state.textContent = "Add a connection profile in Lumiverse to enable generation.";
    else state.textContent = "";
  }

  async function load() {
    if (busy) return;
    setBusy(true);
    state.textContent = "Loading summarization settings…";
    try {
      const view = await request("settings", {});
      updateProfiles(view, dirty ? connection.value : view.settings.connectionId ?? "");
      if (!dirty) {
        instructions.value = view.settings.instructions;
        target.value = String(view.settings.targetTokens);
        enable.checked = view.settings.contextEnabled !== false;
      }
      loaded = true;
    } catch (error) {
      state.textContent = message(error);
    } finally {
      setBusy(false);
    }
  }

  section.addEventListener("toggle", () => {
    if (section.open && !loaded) void load();
  });
  form.addEventListener("input", () => { dirty = true; });
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (busy || !loaded) return;
    const settings: SummarySettings = {
      schemaVersion: 1,
      connectionId: connection.value || null,
      instructions: instructions.value.trim(),
      targetTokens: target.valueAsNumber,
      contextEnabled: enable.checked,
    };
    if (!isSummarySettings(settings)) {
      state.textContent = "Enter summarization instructions and a valid target length.";
      return;
    }
    setBusy(true);
    state.textContent = "Saving summarization settings…";
    try {
      const saved = await request("save-settings", { settings });
      instructions.value = saved.instructions;
      dirty = false;
      state.textContent = "Settings saved.";
      onSaved();
    } catch (error) {
      state.textContent = message(error);
    } finally {
      setBusy(false);
    }
  });

  return section;
}
