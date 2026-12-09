# Lumiverse Group Context Manager

A Spindle extension in development for [Lumiverse](https://github.com/prolix-oc/Lumiverse) that provides concise supporting-character context in group roleplay without merging every character's full card.

**Author:** Thanatos  
**Status:** Stage 2 manual summarization complete. The maintainer reported that all Stage 1 and Stage 2 live acceptance checks passed in their Lumiverse installation.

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
- Insert context using a custom preset macro, tentatively named `{{groupContext}}`, allowing users to choose its exact placement.
- Skip unsupported composition modes, solo chats, and characters without summaries; provide a preview and fail safely if data is unavailable.

Summaries are generated only on explicit user request. Ordinary roleplay generation will not invoke an additional LLM for this extension.

## Intended workflow

1. Set the group card composition mode to **Swap**.
2. Generate or manually edit summaries for the characters you want available as supporting cast.
3. In each group chat, ignore any members whose summaries should not be included (such as narrator or utility cards).
4. Place `{{groupContext}}` in an appropriate system prompt block in your preset.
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
- **Sidebar:** current group and character library, with manual summary editing and per-chat Ignore controls. Prompt preview is planned for Stage 3.

The extension is intended to be globally installed while keeping each user's data isolated.

## API feasibility

The following capabilities were checked with the standalone diagnostic and Stage 1 foundation builds.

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
| Manual LLM summarization and regeneration | Passed automated tests and live Lumiverse connection checks. |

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
- [ ] Implement supporting context assembly and macro injection.
- [ ] Verify persistence, isolation, regeneration, continuation, and utility-generation behavior.
- [ ] Package and test the first installable release.

## Stage 2 test installation

1. If Stage 1 is already installed, switch the extension’s branch to `stage-2-manual-summarization` in **Spindle Extensions**. For a fresh installation, choose **Install from Source**, enter `https://github.com/smeikle82/lumiverse-group-contextManager`, and select that branch.
2. Grant **Generation** alongside **Characters** and **Chats**.
3. Open **Group Context Manager**, expand **Summarization settings**, select a saved Lumiverse connection profile, and save. You can edit the instructions and target length. The default target is approximately 400 tokens across the three fields.
4. Open a character from the group or library and click **Generate summary** or **Regenerate summary**. The saved summary remains editable in the same form.

### Live acceptance checks

The maintainer confirmed that these checks passed on the Stage 2 build.

1. Upgrade from Stage 1 and confirm that an existing manual summary and per-chat Ignore settings are still available.
2. Save a connection profile and custom target in **Summarization settings**. Open the extension again and verify the settings persist.
3. Generate a summary for a card and check that Description, Personality, and Scenario are editable and that the result shows an estimated token count. Check that the chat has no appended messages and Council has no new deliberation.
4. Edit one of the card’s three source fields. Reopen or refresh the drawer and verify the summary is marked **Potentially outdated**. The saved text should stay the same until you edit or regenerate it. Click **Regenerate summary** and check the updated text and cleared status.
5. Check that a normal roleplay turn makes no summarization request. If you use Lumiverse’s Request History, the extension request is a separate quiet generation.

Token estimates count the saved summary text using Lumiverse’s main connection tokenizer when available. Earlier summaries have no recorded source version until reviewed and saved or regenerated. Their text is available immediately after the upgrade.

### Local development

Run `npm ci`, `npm run typecheck`, and `npm test`. The tests load the built backend against a filesystem-backed stand-in for Spindle. They cover persistence, chat and account isolation, valid and invalid model responses, source changes, and concurrent edits. `npm run build` regenerates the installable bundles in `dist/`.

## Privacy

Group Context Manager stores settings, summaries, and Ignore preferences in Lumiverse’s user-scoped extension storage. A manual summarization request sends the card’s saved Description, Personality, and Scenario and the summarization instructions to the selected connection. Diagnostic logs, exported chats, character data, credentials, and user identifiers should not be committed to this repository.

## Disclaimer

This is an independent community project for Lumiverse. It is not affiliated with or endorsed by the Lumiverse developers.
