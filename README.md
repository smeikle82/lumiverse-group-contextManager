# Lumiverse Group Context Manager

A Spindle extension in development for [Lumiverse](https://github.com/prolix-oc/Lumiverse) that provides concise supporting-character context in group roleplay without merging every character's full card.

**Author:** Thanatos  
**Status:** Stage 3 group context complete. The maintainer confirmed that Stages 1–3 passed their live acceptance checks in Lumiverse.

## Why?

Native Swap mode provides the full card of the character responding, but other group members may lack sufficient characterization in the prompt. Merge mode supplies all cards, increasing token usage and potentially mixing character definitions and instructions.

Group Context Manager aims to combine the benefits of both: the focused character's full native card and individually labeled, compact summaries of other group members.

## Features and roadmap

- Manually generate or regenerate summaries of a character's Description, Personality, and Scenario using a selected LLM connection.
- View and edit saved summaries without modifying character cards.
- Reuse character summaries across chats, scoped to each user.
- Display all group members in a dedicated sidebar, with per-chat Ignore/Restore controls independent of native muting.
- Automatically exclude the focused character from supporting context.
- Assemble supporting context dynamically from current group membership and saved summaries; never persist the assembled group object.
- Insert context with `{{groupContext}}` in a user-selected prompt block.
- Skip unsupported composition modes, solo chats, and characters without summaries; provide a preview and fail safely if data is unavailable.

Summaries are generated only on explicit user request. Ordinary roleplay generation will not invoke an additional LLM for this extension.

## Intended workflow

1. Set the group card composition mode to **Swap**.
2. Generate or manually edit summaries for the characters you want available as supporting cast.
3. In each group chat, ignore any members whose summaries should not be included (such as narrator or utility cards).
4. Add a **System** block to your preset after the native character definitions and before chat history. Turn on macro resolution and put `{{groupContext}}` in the block.
5. During prompt assembly, the macro returns only eligible supporting-character summaries.

For example, with characters Alice, Bob, and an ignored Narrator:

| Focused character | Native full card | Supporting context |
| --- | --- | --- |
| Alice | Alice | Bob |
| Bob | Bob | Alice |
| Narrator | Narrator | Alice and Bob |

Ignoring a member does not mute them, change turn selection, or delete their summary.

## Architecture

- **Character summary manager:** persistent user-scoped summaries keyed by character UUID.
- **Chat preferences:** persistent user-scoped Ignore settings keyed by chat UUID.
- **Group context builder:** transient filtering and assembly for the current generation.
- **Custom macro:** returns formatted supporting-character context at the chosen preset position.
- **Sidebar:** current group and character library, with per-chat Ignore controls and a supporting context preview for a selected speaker.

The extension is intended to be globally installed while keeping each user's data isolated.

## API feasibility

These results come from the standalone diagnostic, live acceptance checks, and local extension tests.

| Capability | Status |
| --- | --- |
| Custom asynchronous macro resolution | Verified in Dry Run and normal generation |
| Focused character UUID and speaker switching | Verified |
| Swap mode detection | Verified |
| User and chat ID retrieval | Verified |
| Group member UUID retrieval | Verified |
| User-scoped storage listing and read access | Verified |
| Persistent storage write/read round trip | Passed in automated testing and the Stage 1 live restart check |
| Regeneration, continuation, and utility generation handling | Pending |
| Sidebar integration and independent Ignore settings across chats | Passed Stage 1 live checks |
| Manual LLM summarization and regeneration | Passed automated tests and live Lumiverse connection checks |
| Stage 3 macro output and sidebar preview | Passed local tests and live Lumiverse checks |

Runtime context paths verified by the diagnostic include:

- `ctx.env.extra.userId`
- `ctx.env.chat.id`
- `ctx.env.extra.groupFocusedCharacter.id`
- `ctx.env.names.groupCardMode`
- `ctx.env.names.isGroupChat`
- `chat.metadata.character_ids` (via chat retrieval)

The resolved macro environment is preferred over raw chat metadata for determining the effective composition mode.

## Development roadmap

- [x] Define product requirements and architecture.
- [x] Verify core macro, focused-character, group lookup, and storage-read APIs.
- [x] Implement persistent summary storage and per-chat preferences.
- [x] Build sidebar and manual summary management.
- [x] Verify Stage 1 in a running Lumiverse installation.
- [x] Implement manual LLM summarization and validation.
- [x] Verify Stage 2 with a live Lumiverse connection profile.
- [x] Implement supporting context assembly and macro injection.
- [x] Verify the Stage 3 macro and preview in a running Lumiverse installation.
- [ ] Verify persistence, isolation, regeneration, continuation, and utility-generation behavior.
- [ ] Package and test the first installable release.

## Stage 3 test installation

1. In **Spindle Extensions**, switch the installed extension to the `stage-3-group-context` branch. For a fresh install, choose **Install from Source**, enter `https://github.com/smeikle82/lumiverse-group-contextManager`, and select that branch.
2. In a **Swap** group with saved summaries, open **Group Context Manager → Supporting context preview**. Choose a speaker to see the included and excluded members, the formatted macro output, and its estimated token count.
3. Add a **System** block after the native character definitions and before chat history in the preset you use for the group. Enable macro resolution and enter this as the block’s content:

   ```text
   {{groupContext}}
   ```

The macro uses the actual focused character during prompt assembly. The sidebar preview uses the speaker you choose. The **Enable group context macro** setting controls injection for your account and defaults to enabled.

### Live acceptance checks

The maintainer confirmed that these checks passed on the Stage 3 build.

1. Pick a speaker in the sidebar preview. Check that it excludes that speaker and members ignored in this chat. A muted member with a saved summary should still appear if eligible.
2. Open Lumiverse **Dry Run** and inspect the new System block. Verify that the output follows Dry Run’s focused character. Generate two turns with different group speakers and verify that each focused character’s summary is excluded from that turn’s supporting context.
3. Ignore a supporting member and repeat Dry Run. Restore them and check that the next eligible prompt includes their summary again. Verify that another chat’s Ignore settings are independent.
4. Repeat Dry Run in **Merge**, **Merge Ignore Muted**, and a solo chat. The macro should resolve to an empty string in each case. In a Swap group, turn off **Enable group context macro**, save, and confirm the macro is empty. Turn it back on for normal use.
5. Check that a normal turn with the macro makes no extra LLM request and that the formatted supporting context appears in the prompt without being appended to a chat message.

Preview estimates count the formatted macro output using Lumiverse’s main connection tokenizer when available.

### Local development

Run `npm ci`, `npm run typecheck`, and `npm test`. The tests load the built backend against a filesystem-backed stand-in for Spindle. They cover persistence, chat and account isolation, model response validation, concurrent edits, and macro and preview filtering. `npm run build` regenerates the installable bundles in `dist/`.

## Privacy

Group Context Manager stores settings, summaries, and Ignore preferences in Lumiverse’s user-scoped extension storage. A manual summarization request sends the card’s saved Description, Personality, and Scenario and the summarization instructions to the selected connection. Eligible summaries returned by the macro are sent as part of the regular roleplay request. Diagnostic logs, exported chats, character data, credentials, and user identifiers should not be committed to this repository.

## Disclaimer

This is an independent community project for Lumiverse. It is not affiliated with or endorsed by the Lumiverse developers.
