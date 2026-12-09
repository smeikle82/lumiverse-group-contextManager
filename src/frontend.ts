import type { SpindleFrontendContext } from "lumiverse-spindle-types";
import {
  hasSummaryText,
  isRecord,
  summaryFields,
  type CharacterDetail,
  type CharacterRow,
  type GroupMember,
  type Requests,
  type SummaryFields,
} from "./model";

const fieldLabels = {
  description: "Description",
  personality: "Personality",
  scenario: "Scenario",
};

const styles = `
  .gcm-foundation { padding: 12px; color: var(--lumiverse-text); min-width: 0; }
  .gcm-foundation header, .gcm-actions, .gcm-row {
    display: flex; align-items: center; justify-content: space-between;
    flex-wrap: wrap; gap: 6px 10px;
  }
  .gcm-foundation section { margin: 0 0 16px; }
  .gcm-foundation h3 { margin: 0; font-size: 1em; }
  .gcm-foundation p { margin: 6px 0; }
  .gcm-foundation button, .gcm-foundation input, .gcm-foundation textarea {
    border: 1px solid var(--lumiverse-border, #777);
    background: var(--lumiverse-fill-subtle, transparent);
    color: inherit; border-radius: var(--lumiverse-radius, 6px);
    font: inherit; padding: 5px 8px;
  }
  .gcm-foundation button { cursor: pointer; }
  .gcm-foundation button:disabled { cursor: default; opacity: .55; }
  .gcm-foundation input, .gcm-foundation textarea { box-sizing: border-box; width: 100%; }
  .gcm-foundation textarea { display: block; min-height: 66px; resize: vertical; margin: 4px 0 8px; }
  .gcm-foundation ul { padding: 0; margin: 6px 0; list-style: none; }
  .gcm-row { border-top: 1px solid var(--lumiverse-border, #777); padding: 8px 0; }
  .gcm-row > div:first-child { flex: 1 1 105px; min-width: 0; overflow-wrap: anywhere; }
  .gcm-foundation small { display: block; color: var(--lumiverse-text-muted); }
  .gcm-foundation details { margin: 8px 0; overflow-wrap: anywhere; }
  .gcm-foundation details p { white-space: pre-wrap; }
  .gcm-foundation [role="status"]:empty { display: none; }
`;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, content = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = content;
  return node;
}

function button(label: string, action: () => void): HTMLButtonElement {
  const node = element("button", label);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

function statusNode(): HTMLParagraphElement {
  const node = element("p");
  node.setAttribute("role", "status");
  return node;
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : "The request failed. Try again.";
}

function connect(ctx: SpindleFrontendContext) {
  const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  const unsubscribe = ctx.onBackendMessage(payload => {
    if (!isRecord(payload) || payload.type !== "gcm-response" || typeof payload.requestId !== "string") return;
    const request = pending.get(payload.requestId);
    if (!request) return;
    if (typeof payload.error === "string") request.reject(new Error(payload.error));
    else request.resolve(payload.result);
  });

  return {
    request<K extends keyof Requests>(action: K, input: Requests[K]["input"]): Promise<Requests[K]["result"]> {
      return new Promise((resolve, reject) => {
        const random = crypto.getRandomValues(new Uint32Array(4));
        const requestId = Array.from(random, word => word.toString(16).padStart(8, "0")).join("");
        const timer = setTimeout(() => {
          pending.get(requestId)?.reject(new Error("Lumiverse did not respond. Refresh and check whether the change was saved."));
        }, 15_000);
        const finish = () => {
          clearTimeout(timer);
          pending.delete(requestId);
        };
        pending.set(requestId, {
          resolve: value => {
            finish();
            resolve(value as Requests[K]["result"]);
          },
          reject: error => {
            finish();
            reject(error);
          },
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
    },
  };
}

export function setup(ctx: SpindleFrontendContext) {
  const tab = ctx.ui.registerDrawerTab({
    id: "group_context",
    title: "Group Context Manager",
    shortName: "Group",
    description: "Manage character summaries and Ignore preferences",
    keywords: ["group", "context", "summary", "ignore"],
  });
  const removeStyle = ctx.dom.addStyle(styles);
  const backend = connect(ctx);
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
  root.append(groupSection, editor, library);

  let cards: CharacterRow[] = [];
  let activeGroupChat: string | null = null;
  let groupRequest = 0;
  let catalogRequest = 0;
  let selection = 0;
  let editing = false;
  let started = false;
  let disposed = false;
  const pendingPreferences = new Set<string>();

  function rowsFor(rows: CharacterRow[], chatId?: string): HTMLLIElement[] {
    const nameCounts = new Map<string, number>();
    for (const row of rows) nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1);
    return rows.map(row => {
      const li = element("li");
      li.className = "gcm-row";
      const identity = element("div");
      identity.append(element("strong", row.name));
      if ((nameCounts.get(row.name) ?? 0) > 1 || !row.cardAvailable) {
        identity.append(element("small", row.id));
      }
      const summaryStatus = { missing: "No summary", saved: "Summary saved", invalid: "Summary unreadable" };
      const labels = [summaryStatus[row.summaryStatus]];
      const controls = element("div");
      controls.className = "gcm-actions";
      if (row.cardAvailable || row.summaryStatus !== "missing") {
        const label = row.summaryStatus === "missing" ? "Add summary" : "Open summary";
        const open = button(label, () => void openEditor(row.id));
        open.setAttribute("aria-label", `${label} for ${row.name}`);
        controls.append(open);
      }
      if (chatId && "ignored" in row) {
        const member = row as GroupMember;
        if (member.muted) labels.push("Muted in Lumiverse");
        if (member.ignored) labels.push("Ignored here");
        const label = member.ignored ? "Restore" : "Ignore";
        const toggle = button(label, () => void changePreference(chatId, member, toggle));
        toggle.setAttribute("aria-label", `${label} ${member.name} in this chat`);
        toggle.disabled = pendingPreferences.has(`${chatId}/${member.id}`);
        controls.append(toggle);
      }
      identity.append(element("small", labels.join(" · ")));
      li.append(identity, controls);
      return li;
    });
  }

  async function loadGroup() {
    const request = ++groupRequest;
    const chatId = ctx.getActiveChat().chatId;
    activeGroupChat = chatId;
    groupTitle.textContent = "Current group";
    groupList.replaceChildren();
    groupStatus.textContent = chatId ? "Loading group…" : "Open a group chat to manage its members.";
    if (!chatId) return;

    try {
      const group = await backend.request("group", { chatId });
      if (request !== groupRequest || ctx.getActiveChat().chatId !== chatId) return;
      if (!group) {
        groupStatus.textContent = "Open a group chat to manage its members.";
        return;
      }
      groupTitle.textContent = group.name || "Current group";
      groupList.replaceChildren(...rowsFor(group.members, group.chatId));
      groupStatus.textContent = group.members.length ? "" : "This group has no members.";
    } catch (error) {
      if (request === groupRequest && ctx.getActiveChat().chatId === chatId) {
        groupStatus.textContent = message(error);
      }
    }
  }

  async function changePreference(chatId: string, member: GroupMember, toggle: HTMLButtonElement) {
    if (ctx.getActiveChat().chatId !== chatId) {
      void loadGroup();
      return;
    }
    const key = `${chatId}/${member.id}`;
    if (pendingPreferences.has(key)) return;
    pendingPreferences.add(key);
    toggle.disabled = true;
    groupStatus.textContent = "Saving preference…";
    let saved = false;
    try {
      await backend.request("set-ignored", {
        chatId,
        characterId: member.id,
        ignored: !member.ignored,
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
    const matches = cards.filter(card => card.name.toLowerCase().includes(query));
    libraryList.replaceChildren(...rowsFor(matches));
    libraryStatus.textContent = matches.length ? "" : (query ? "No characters match." : "No character cards or saved summaries.");
  }

  async function loadCatalog() {
    const request = ++catalogRequest;
    if (!cards.length) libraryStatus.textContent = "Loading characters…";
    try {
      const result = await backend.request("catalog", {});
      if (request !== catalogRequest) return;
      cards = result;
      renderCatalog();
    } catch (error) {
      if (request === catalogRequest) libraryStatus.textContent = message(error);
    }
  }

  async function openEditor(characterId: string) {
    if (editing) return;
    const request = ++selection;
    editor.hidden = false;
    const state = statusNode();
    state.textContent = "Loading summary…";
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

  function renderEditor(detail: CharacterDetail, notice = "") {
    const header = element("header");
    const close = button("Close", closeEditor);
    header.append(element("h3", `Summary · ${detail.name}`), close);
    const state = statusNode();
    state.textContent = notice;
    editor.replaceChildren(header, state);

    if (detail.summaryStatus === "invalid") {
      state.textContent = "The saved summary could not be read. Its file was preserved.";
      return;
    }
    if (!detail.cardAvailable && !detail.summary) return;

    if (detail.source) {
      const source = element("details");
      source.append(element("summary", "Card source fields"));
      for (const field of summaryFields) {
        source.append(element("strong", fieldLabels[field]), element("p", detail.source[field] || "Empty"));
      }
      editor.append(source);
    }

    const form = element("form");
    const inputs = summaryFields.map(field => {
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
    if (expectedUpdatedAt) {
      const confirm = button("Confirm delete", () => void submit("delete-summary", {
        characterId: detail.id,
        expectedUpdatedAt,
      }));
      const remove = button("Delete summary", () => {
        remove.hidden = true;
        confirm.hidden = false;
        confirm.focus();
      });
      confirm.hidden = true;
      actions.append(remove, confirm);
    }

    form.addEventListener("submit", event => {
      event.preventDefault();
      const summary: SummaryFields = {
        description: inputs[0].value,
        personality: inputs[1].value,
        scenario: inputs[2].value,
      };
      if (!hasSummaryText(summary)) {
        state.textContent = "Enter text in at least one summary field.";
        return;
      }
      void submit("save-summary", { characterId: detail.id, expectedUpdatedAt, summary });
    });

    async function submit<K extends "save-summary" | "delete-summary">(action: K, input: Requests[K]["input"]) {
      if (editing) return;
      editing = true;
      const controls = [close, ...form.querySelectorAll<HTMLButtonElement | HTMLTextAreaElement>("textarea, button")];
      for (const control of controls) control.disabled = true;
      state.textContent = action === "save-summary" ? "Saving summary…" : "Deleting summary…";
      try {
        const result = await backend.request(action, input);
        if (disposed) return;
        renderEditor(result, action === "save-summary" ? "Summary saved." : "Summary deleted.");
        void loadCatalog();
        void loadGroup();
      } catch (error) {
        state.textContent = message(error);
      } finally {
        editing = false;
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
    ctx.events.on("CHAT_CHANGED", event => {
      if (!started || !activeGroupChat || !isRecord(event) || !isRecord(event.chat) || event.chat.id !== activeGroupChat) return;
      const fields = event.changedFields;
      if (!Array.isArray(fields) || fields.some(field =>
        field === "name" || field === "metadata" || field === "metadata.group" ||
        field === "metadata.character_ids" || field === "metadata.muted_character_ids",
      )) void loadGroup();
    }),
    ...["CHARACTER_CREATED", "CHARACTER_EDITED", "CHARACTER_DELETED"].map(event => ctx.events.on(event, () => {
      if (!started) return;
      void loadGroup();
      void loadCatalog();
    })),
  ];

  return () => {
    disposed = true;
    ++groupRequest;
    ++catalogRequest;
    ++selection;
    for (const unsubscribe of listeners) unsubscribe();
    backend.close();
    removeStyle();
    tab.destroy();
  };
}
