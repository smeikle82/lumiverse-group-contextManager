import type { ContextExclusion, ContextPreview, GroupView, Requests } from "./model";
import { element, message, statusNode } from "./ui";

const reasons: Record<ContextExclusion, string> = {
  focused: "Selected speaker",
  ignored: "Ignored in this chat",
  "missing-summary": "No saved summary",
  "invalid-summary": "Unreadable summary",
  "incompatible-mode": "Requires Swap mode",
  disabled: "Group context macro is disabled",
  "focus-unavailable": "Speaker unavailable in this group",
};

const modes: Record<string, string> = {
  swap: "Swap",
  merge: "Merge",
  merge_ignore_muted: "Merge Ignore Muted",
  solo: "Solo",
};

export function createContextPreview(
  request: (input: Requests["context-preview"]["input"]) => Promise<ContextPreview>,
  getChatId: () => string | null,
) {
  const root = element("details");
  root.hidden = true;
  root.className = "gcm-preview";
  const state = statusNode();
  const select = element("select");
  const label = element("label", "Preview speaker");
  label.append(select);
  const result = element("div");
  root.append(
    element("summary", "Supporting context preview"),
    element("p", "This preview uses the speaker you choose. Generation uses Lumiverse’s actual focused character."),
    label,
    state,
    result,
  );

  let group: GroupView | null = null;
  let revision = 0;
  let chatId: string | null = null;

  function show(view: ContextPreview, currentGroup: GroupView) {
    const names = new Map(currentGroup.members.map(member => [member.id, member.name]));
    const included = element("ul");
    const excluded = element("ul");
    for (const entry of view.members) {
      if (entry.reason === null) included.append(element("li", entry.name));
      else excluded.append(element("li", `${names.get(entry.id) ?? "Group member"} · ${reasons[entry.reason]}`));
    }
    if (!included.children.length) included.append(element("li", "None"));
    if (!excluded.children.length) excluded.append(element("li", "None"));

    result.append(
      element("p", `${modes[view.mode] ?? view.mode} mode · about ${view.estimatedTokens} tokens`),
      element("h3", "Included"), included,
      element("h3", "Excluded"), excluded,
    );
    if (view.text) result.append(element("h3", "Macro output"), element("pre", view.text));
  }

  async function refresh() {
    const call = ++revision;
    result.replaceChildren();
    state.textContent = "";
    const currentGroup = group;
    if (!root.open || !currentGroup || getChatId() !== currentGroup.chatId) return;

    const characterId = select.value;
    if (!characterId) {
      state.textContent = "Choose a group member to preview their turn.";
      return;
    }
    state.textContent = "Loading context preview…";
    try {
      const view = await request({ chatId: currentGroup.chatId, characterId });
      if (call !== revision || !root.open || getChatId() !== currentGroup.chatId) return;
      state.textContent = "";
      show(view, currentGroup);
    } catch (error) {
      if (call === revision && getChatId() === currentGroup.chatId) state.textContent = message(error);
    }
  }

  function setGroup(currentChat: string | null, value: GroupView | null) {
    const previousSpeaker = chatId === currentChat ? select.value : "";
    chatId = currentChat;
    group = value;
    root.hidden = !value || !value.members.length;
    const empty = element("option", "Choose a group member");
    empty.value = "";
    select.replaceChildren(empty);
    const nameCounts = new Map<string, number>();
    for (const member of value?.members ?? []) {
      nameCounts.set(member.name, (nameCounts.get(member.name) ?? 0) + 1);
    }
    for (const member of value?.members ?? []) {
      const suffix = (nameCounts.get(member.name) ?? 0) > 1 ? ` · ${member.id}` : "";
      const option = element("option", member.name + suffix);
      option.value = member.id;
      select.append(option);
    }
    if (value?.members.some(member => member.id === previousSpeaker)) select.value = previousSpeaker;
    void refresh();
  }

  root.addEventListener("toggle", () => void refresh());
  select.addEventListener("change", () => void refresh());
  return { root, setGroup, refresh };
}
