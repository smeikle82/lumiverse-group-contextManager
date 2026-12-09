// src/model.ts
var summaryFields = ["description", "personality", "scenario"];
var minTargetTokens = 1;
var maxTargetTokens = 4e3;
var maxInstructionsLength = 16e3;
var generationTimeoutMs = 12e4;
function isSummarySettings(value) {
  return isRecord(value) && value.schemaVersion === 1 && (value.connectionId === null || isEntityId(value.connectionId)) && (value.contextEnabled === void 0 || typeof value.contextEnabled === "boolean") && typeof value.instructions === "string" && value.instructions.trim() !== "" && value.instructions.length <= maxInstructionsLength && typeof value.targetTokens === "number" && Number.isInteger(value.targetTokens) && value.targetTokens >= minTargetTokens && value.targetTokens <= maxTargetTokens;
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isEntityId(value) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
}
function hasSummaryText(value) {
  return summaryFields.some((field) => value[field].trim() !== "");
}

// src/ui.ts
function element(tag, content = "") {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}
function button(label, action) {
  const node = element("button", label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}
function statusNode() {
  const node = element("p");
  node.setAttribute("role", "status");
  return node;
}
function message(error) {
  return error instanceof Error ? error.message : "The request failed. Try again.";
}

// src/settings-ui.ts
function createSummarySettings(request, onSaved) {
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
  function setBusy(value) {
    busy = value;
    for (const control of controls) control.disabled = value || !loaded;
    refresh.disabled = value;
  }
  function updateProfiles(view, selected) {
    const empty = element("option", "Select a connection");
    empty.value = "";
    connection.replaceChildren(empty);
    for (const profile of view.connections) {
      const option = element("option", profile.model ? `${profile.name} \xB7 ${profile.model}` : profile.name);
      option.value = profile.id;
      connection.append(option);
    }
    const unavailable = selected && !view.connections.some((profile) => profile.id === selected);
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
    state.textContent = "Loading summarization settings\u2026";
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
  form.addEventListener("input", () => {
    dirty = true;
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy || !loaded) return;
    const settings = {
      schemaVersion: 1,
      connectionId: connection.value || null,
      instructions: instructions.value.trim(),
      targetTokens: target.valueAsNumber,
      contextEnabled: enable.checked
    };
    if (!isSummarySettings(settings)) {
      state.textContent = "Enter summarization instructions and a valid target length.";
      return;
    }
    setBusy(true);
    state.textContent = "Saving summarization settings\u2026";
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

// src/context-preview-ui.ts
var reasons = {
  focused: "Selected speaker",
  ignored: "Ignored in this chat",
  "missing-summary": "No saved summary",
  "invalid-summary": "Unreadable summary",
  "incompatible-mode": "Requires Swap mode",
  disabled: "Group context macro is disabled",
  "focus-unavailable": "Speaker unavailable in this group"
};
var modes = {
  swap: "Swap",
  merge: "Merge",
  merge_ignore_muted: "Merge Ignore Muted",
  solo: "Solo"
};
function createContextPreview(request, getChatId) {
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
    element("p", "This preview uses the speaker you choose. Generation uses Lumiverse\u2019s actual focused character."),
    label,
    state,
    result
  );
  let group = null;
  let revision = 0;
  let chatId = null;
  function show(view, currentGroup) {
    const names = new Map(currentGroup.members.map((member) => [member.id, member.name]));
    const included = element("ul");
    const excluded = element("ul");
    for (const entry of view.members) {
      if (entry.reason === null) included.append(element("li", entry.name));
      else excluded.append(element("li", `${names.get(entry.id) ?? "Group member"} \xB7 ${reasons[entry.reason]}`));
    }
    if (!included.children.length) included.append(element("li", "None"));
    if (!excluded.children.length) excluded.append(element("li", "None"));
    result.append(
      element("p", `${modes[view.mode] ?? view.mode} mode \xB7 about ${view.estimatedTokens} tokens`),
      element("h3", "Included"),
      included,
      element("h3", "Excluded"),
      excluded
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
    state.textContent = "Loading context preview\u2026";
    try {
      const view = await request({ chatId: currentGroup.chatId, characterId });
      if (call !== revision || !root.open || getChatId() !== currentGroup.chatId) return;
      state.textContent = "";
      show(view, currentGroup);
    } catch (error) {
      if (call === revision && getChatId() === currentGroup.chatId) state.textContent = message(error);
    }
  }
  function setGroup(currentChat, value) {
    const previousSpeaker = chatId === currentChat ? select.value : "";
    chatId = currentChat;
    group = value;
    root.hidden = !value || !value.members.length;
    const empty = element("option", "Choose a group member");
    empty.value = "";
    select.replaceChildren(empty);
    const nameCounts = /* @__PURE__ */ new Map();
    for (const member of value?.members ?? []) {
      nameCounts.set(member.name, (nameCounts.get(member.name) ?? 0) + 1);
    }
    for (const member of value?.members ?? []) {
      const suffix = (nameCounts.get(member.name) ?? 0) > 1 ? ` \xB7 ${member.id}` : "";
      const option = element("option", member.name + suffix);
      option.value = member.id;
      select.append(option);
    }
    if (value?.members.some((member) => member.id === previousSpeaker)) select.value = previousSpeaker;
    void refresh();
  }
  root.addEventListener("toggle", () => void refresh());
  select.addEventListener("change", () => void refresh());
  return { root, setGroup, refresh };
}

// src/frontend.ts
var fieldLabels = {
  description: "Description",
  personality: "Personality",
  scenario: "Scenario"
};
var styles = `
  .gcm-foundation { padding: 12px; color: var(--lumiverse-text); min-width: 0; }
  .gcm-foundation header, .gcm-actions, .gcm-row {
    display: flex; align-items: center; justify-content: space-between;
    flex-wrap: wrap; gap: 6px 10px;
  }
  .gcm-foundation section { margin: 0 0 16px; }
  .gcm-foundation h3 { margin: 0; font-size: 1em; }
  .gcm-foundation p { margin: 6px 0; }
  .gcm-foundation button, .gcm-foundation input, .gcm-foundation textarea, .gcm-foundation select {
    border: 1px solid var(--lumiverse-border, #777);
    background: var(--lumiverse-fill-subtle, transparent);
    color: inherit; border-radius: var(--lumiverse-radius, 6px);
    font: inherit; padding: 5px 8px;
  }
  .gcm-foundation button { cursor: pointer; }
  .gcm-foundation button:disabled { cursor: default; opacity: .55; }
  .gcm-foundation input, .gcm-foundation textarea, .gcm-foundation select { box-sizing: border-box; width: 100%; }
  .gcm-settings label, .gcm-settings select, .gcm-settings input { display: block; margin: 4px 0; }
  .gcm-settings summary, .gcm-preview summary { cursor: pointer; }
  .gcm-settings .gcm-checkbox input { display: inline; width: auto; }
  .gcm-preview select { display: block; margin-top: 4px; }
  .gcm-preview pre {
    white-space: pre-wrap; overflow-wrap: anywhere; overflow-y: auto; max-height: 360px;
    padding: 8px; background: var(--lumiverse-fill-subtle, transparent);
  }
  .gcm-foundation textarea { display: block; min-height: 66px; resize: vertical; margin: 4px 0 8px; }
  .gcm-foundation ul { padding: 0; margin: 6px 0; list-style: none; }
  .gcm-row { border-top: 1px solid var(--lumiverse-border, #777); padding: 8px 0; }
  .gcm-row > div:first-child { flex: 1 1 105px; min-width: 0; overflow-wrap: anywhere; }
  .gcm-foundation small { display: block; color: var(--lumiverse-text-muted); }
  .gcm-foundation details { margin: 8px 0; overflow-wrap: anywhere; }
  .gcm-foundation details p { white-space: pre-wrap; }
  .gcm-foundation [role="status"]:empty { display: none; }
`;
function connect(ctx) {
  const pending = /* @__PURE__ */ new Map();
  const unsubscribe = ctx.onBackendMessage((payload) => {
    if (!isRecord(payload) || payload.type !== "gcm-response" || typeof payload.requestId !== "string") return;
    const request = pending.get(payload.requestId);
    if (!request) return;
    if (typeof payload.error === "string") request.reject(new Error(payload.error));
    else request.resolve(payload.result);
  });
  return {
    request(action, input) {
      return new Promise((resolve, reject) => {
        const random = crypto.getRandomValues(new Uint32Array(4));
        const requestId = Array.from(random, (word) => word.toString(16).padStart(8, "0")).join("");
        const timer = setTimeout(() => {
          pending.get(requestId)?.reject(new Error("Lumiverse did not respond. Refresh and check whether the change was saved."));
        }, action === "generate-summary" ? generationTimeoutMs + 3e4 : 15e3);
        const finish = () => {
          clearTimeout(timer);
          pending.delete(requestId);
        };
        pending.set(requestId, {
          resolve: (value) => {
            finish();
            resolve(value);
          },
          reject: (error) => {
            finish();
            reject(error);
          }
        });
        try {
          ctx.sendToBackend({ type: "gcm-request", action, requestId, ...input });
        } catch (error) {
          pending.get(requestId)?.reject(new Error(message(error)));
        }
      });
    },
    close() {
      unsubscribe();
      for (const request of pending.values()) request.reject(new Error("Group Context Manager closed."));
    }
  };
}
function setup(ctx) {
  const tab = ctx.ui.registerDrawerTab({
    id: "group_context",
    title: "Group Context Manager",
    shortName: "Group",
    description: "Manage character summaries and Ignore preferences",
    keywords: ["group", "context", "summary", "ignore"]
  });
  const removeStyle = ctx.dom.addStyle(styles);
  const backend = connect(ctx);
  const preview = createContextPreview(
    (input) => backend.request("context-preview", input),
    () => ctx.getActiveChat().chatId
  );
  const settings = createSummarySettings(backend.request, () => void preview.refresh());
  const root = element("div");
  root.className = "gcm-foundation";
  tab.root.append(root);
  const groupSection = element("section");
  const groupHeader = element("header");
  const groupTitle = element("h3", "Current group");
  const groupStatus = statusNode();
  const groupList = element("ul");
  groupHeader.append(groupTitle, button("Refresh", () => {
    void loadGroup();
    void loadCatalog();
  }));
  groupSection.append(groupHeader, groupStatus, groupList);
  const editor = element("section");
  editor.hidden = true;
  const library = element("section");
  const search = element("input");
  search.type = "search";
  search.placeholder = "Find a character";
  search.setAttribute("aria-label", "Find a character");
  const libraryStatus = statusNode();
  const libraryList = element("ul");
  library.append(element("h3", "Character library"), search, libraryStatus, libraryList);
  root.append(settings, groupSection, preview.root, editor, library);
  let cards = [];
  let activeGroupChat = null;
  let groupRequest = 0;
  let catalogRequest = 0;
  let selection = 0;
  let editing = false;
  let started = false;
  let disposed = false;
  const pendingPreferences = /* @__PURE__ */ new Set();
  function rowsFor(rows, chatId) {
    const nameCounts = /* @__PURE__ */ new Map();
    for (const row of rows) nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1);
    return rows.map((row) => {
      const li = element("li");
      li.className = "gcm-row";
      const identity = element("div");
      identity.append(element("strong", row.name));
      if ((nameCounts.get(row.name) ?? 0) > 1 || !row.cardAvailable) {
        identity.append(element("small", row.id));
      }
      const summaryStatus = { missing: "No summary", saved: "Summary saved", invalid: "Summary unreadable" };
      const labels = [summaryStatus[row.summaryStatus]];
      if (row.estimatedTokens !== null) labels.push(`~${row.estimatedTokens} tokens`);
      if (row.sourceStatus === "stale") labels.push("Potentially outdated");
      const controls = element("div");
      controls.className = "gcm-actions";
      if (row.cardAvailable || row.summaryStatus !== "missing") {
        const label = row.summaryStatus === "missing" ? "Add summary" : "Open summary";
        const open = button(label, () => void openEditor(row.id));
        open.setAttribute("aria-label", `${label} for ${row.name}`);
        controls.append(open);
      }
      if (chatId && "ignored" in row) {
        const member = row;
        if (member.muted) labels.push("Muted in Lumiverse");
        if (member.ignored) labels.push("Ignored here");
        const label = member.ignored ? "Restore" : "Ignore";
        const toggle = button(label, () => void changePreference(chatId, member, toggle));
        toggle.setAttribute("aria-label", `${label} ${member.name} in this chat`);
        toggle.disabled = pendingPreferences.has(`${chatId}/${member.id}`);
        controls.append(toggle);
      }
      identity.append(element("small", labels.join(" \xB7 ")));
      li.append(identity, controls);
      return li;
    });
  }
  async function loadGroup() {
    const request = ++groupRequest;
    const chatId = ctx.getActiveChat().chatId;
    if (chatId !== activeGroupChat) preview.setGroup(chatId, null);
    activeGroupChat = chatId;
    groupTitle.textContent = "Current group";
    groupList.replaceChildren();
    groupStatus.textContent = chatId ? "Loading group\u2026" : "Open a group chat to manage its members.";
    if (!chatId) return;
    try {
      const group = await backend.request("group", { chatId });
      if (request !== groupRequest || ctx.getActiveChat().chatId !== chatId) return;
      preview.setGroup(chatId, group);
      if (!group) {
        groupStatus.textContent = "Open a group chat to manage its members.";
        return;
      }
      groupTitle.textContent = group.name || "Current group";
      groupList.replaceChildren(...rowsFor(group.members, group.chatId));
      groupStatus.textContent = group.members.length ? "" : "This group has no members.";
    } catch (error) {
      if (request === groupRequest && ctx.getActiveChat().chatId === chatId) {
        preview.setGroup(chatId, null);
        groupStatus.textContent = message(error);
      }
    }
  }
  async function changePreference(chatId, member, toggle) {
    if (ctx.getActiveChat().chatId !== chatId) {
      void loadGroup();
      return;
    }
    const key = `${chatId}/${member.id}`;
    if (pendingPreferences.has(key)) return;
    pendingPreferences.add(key);
    toggle.disabled = true;
    groupStatus.textContent = "Saving preference\u2026";
    let saved = false;
    try {
      await backend.request("set-ignored", {
        chatId,
        characterId: member.id,
        ignored: !member.ignored
      });
      saved = true;
    } catch (error) {
      if (ctx.getActiveChat().chatId === chatId) groupStatus.textContent = message(error);
    } finally {
      pendingPreferences.delete(key);
      if (ctx.getActiveChat().chatId === chatId) {
        if (saved || !groupList.contains(toggle)) void loadGroup();
        else toggle.disabled = false;
      }
    }
  }
  function renderCatalog() {
    const query = search.value.trim().toLowerCase();
    const matches = cards.filter((card) => card.name.toLowerCase().includes(query));
    libraryList.replaceChildren(...rowsFor(matches));
    libraryStatus.textContent = matches.length ? "" : query ? "No characters match." : "No character cards or saved summaries.";
  }
  async function loadCatalog() {
    const request = ++catalogRequest;
    if (!cards.length) libraryStatus.textContent = "Loading characters\u2026";
    try {
      const result = await backend.request("catalog", {});
      if (request !== catalogRequest) return;
      cards = result;
      renderCatalog();
    } catch (error) {
      if (request === catalogRequest) libraryStatus.textContent = message(error);
    }
  }
  async function openEditor(characterId) {
    if (editing) return;
    const request = ++selection;
    editor.hidden = false;
    const state = statusNode();
    state.textContent = "Loading summary\u2026";
    const cancel = button("Close", closeEditor);
    editor.replaceChildren(cancel, state);
    try {
      const detail = await backend.request("character", { characterId });
      if (request === selection) renderEditor(detail);
    } catch (error) {
      if (request === selection) state.textContent = message(error);
    }
  }
  function closeEditor() {
    ++selection;
    editor.hidden = true;
    editor.replaceChildren();
  }
  function renderEditor(detail, notice = "") {
    const header = element("header");
    const close = button("Close", closeEditor);
    header.append(element("h3", `Summary \xB7 ${detail.name}`), close);
    const state = statusNode();
    state.textContent = notice;
    editor.replaceChildren(header, state);
    if (detail.summaryStatus === "invalid") {
      state.textContent = "The saved summary could not be read. Its file was preserved.";
      return;
    }
    if (!detail.cardAvailable && !detail.summary) return;
    const summaryInfo = [];
    if (detail.estimatedTokens !== null) summaryInfo.push(`Saved summary \xB7 about ${detail.estimatedTokens} tokens`);
    if (detail.sourceStatus === "stale") summaryInfo.push("Potentially outdated. The card\u2019s source fields changed.");
    if (detail.sourceStatus === "untracked") summaryInfo.push("Source version untracked. Review the card and save to track it.");
    if (detail.sourceStatus === "unavailable") summaryInfo.push("The original character card is unavailable.");
    if (summaryInfo.length) editor.append(element("p", summaryInfo.join(" ")));
    if (detail.source) {
      const source = element("details");
      source.append(element("summary", "Card source fields"));
      for (const field of summaryFields) {
        source.append(element("strong", fieldLabels[field]), element("p", detail.source[field] || "Empty"));
      }
      editor.append(source);
    }
    const form = element("form");
    const inputs = summaryFields.map((field) => {
      const label = element("label", fieldLabels[field]);
      const input = element("textarea");
      input.value = detail.summary?.summary[field] ?? "";
      label.append(input);
      form.append(label);
      return input;
    });
    const actions = element("div");
    actions.className = "gcm-actions";
    const save = element("button", "Save summary");
    save.type = "submit";
    actions.append(save);
    form.append(actions);
    editor.append(form);
    const expectedUpdatedAt = detail.summary?.metadata.updatedAt ?? null;
    function draft() {
      return { description: inputs[0].value, personality: inputs[1].value, scenario: inputs[2].value };
    }
    if (detail.source && hasSummaryText(detail.source)) {
      const generate = button(expectedUpdatedAt ? "Regenerate summary" : "Generate summary", () => {
        const fields = draft();
        const changed = summaryFields.some((field) => fields[field] !== (detail.summary?.summary[field] ?? ""));
        if (changed && !window.confirm("Replace your unsaved edits if generation succeeds?")) return;
        void submit("generate-summary", { characterId: detail.id, expectedUpdatedAt });
      });
      actions.append(generate);
    }
    if (expectedUpdatedAt) {
      const confirm = button("Confirm delete", () => void submit("delete-summary", {
        characterId: detail.id,
        expectedUpdatedAt
      }));
      const remove = button("Delete summary", () => {
        remove.hidden = true;
        confirm.hidden = false;
        confirm.focus();
      });
      confirm.hidden = true;
      actions.append(remove, confirm);
    }
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const summary = draft();
      if (!hasSummaryText(summary)) {
        state.textContent = "Enter text in at least one summary field.";
        return;
      }
      void submit("save-summary", {
        characterId: detail.id,
        expectedUpdatedAt,
        expectedSourceHash: detail.sourceHash,
        summary
      });
    });
    async function submit(action, input) {
      if (editing) return;
      editing = true;
      const controls = [close, ...form.querySelectorAll("textarea, button")];
      for (const control of controls) control.disabled = true;
      const messages = {
        "save-summary": ["Saving summary\u2026", "Summary saved."],
        "delete-summary": ["Deleting summary\u2026", "Summary deleted."],
        "generate-summary": ["Generating summary\u2026", "Generated summary saved."]
      };
      const [progress, finished] = messages[action];
      state.textContent = progress;
      form.setAttribute("aria-busy", "true");
      try {
        const result = await backend.request(action, input);
        if (disposed) return;
        renderEditor(result, finished);
        void loadCatalog();
        void loadGroup();
      } catch (error) {
        state.textContent = message(error);
      } finally {
        editing = false;
        form.removeAttribute("aria-busy");
        for (const control of controls) control.disabled = false;
      }
    }
  }
  search.addEventListener("input", renderCatalog);
  const listeners = [
    tab.onActivate(() => {
      started = true;
      void loadGroup();
      void loadCatalog();
    }),
    ctx.events.on("CHAT_SWITCHED", () => {
      if (started && ctx.getActiveChat().chatId !== activeGroupChat) void loadGroup();
    }),
    ctx.events.on("CHAT_CHANGED", (event) => {
      if (!started || !activeGroupChat || !isRecord(event) || !isRecord(event.chat) || event.chat.id !== activeGroupChat) return;
      const fields = event.changedFields;
      if (!Array.isArray(fields) || fields.some(
        (field) => field === "name" || field === "metadata" || field === "metadata.group" || field === "metadata.character_ids" || field === "metadata.muted_character_ids" || field === "metadata.group_card_mode"
      )) void loadGroup();
    }),
    ...["CHARACTER_CREATED", "CHARACTER_EDITED", "CHARACTER_DELETED"].map((event) => ctx.events.on(event, () => {
      if (!started) return;
      void loadGroup();
      void loadCatalog();
    }))
  ];
  return () => {
    disposed = true;
    ++groupRequest;
    ++catalogRequest;
    ++selection;
    for (const unsubscribe of listeners) unsubscribe();
    preview.setGroup(null, null);
    backend.close();
    removeStyle();
    tab.destroy();
  };
}
export {
  setup
};
