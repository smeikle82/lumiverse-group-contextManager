# Lumiverse Group Context Manager

A Spindle extension in development for [Lumiverse](https://github.com/prolix-oc/Lumiverse) that provides concise supporting-character context in group roleplay without merging every character's full card.

**Author:** Thanatos  
**Status:** Stage 1 foundation complete. The maintainer reported that all live acceptance checks passed in their Lumiverse installation.

## Why?

Native Swap mode provides the full card of the character responding, but other group members may lack sufficient characterization in the prompt. Merge mode supplies all cards, increasing token usage and potentially mixing character definitions and instructions.

Group Context Manager aims to combine the benefits of both: the focused character's full native card and individually labeled, compact summaries of other group members.

## Planned features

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
| Manual LLM summary generation | Pending |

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
- [ ] Implement manual LLM summarization and validation.
- [ ] Implement supporting context assembly and macro injection.
- [ ] Verify persistence, isolation, regeneration, continuation, and utility-generation behavior.
- [ ] Package and test the first installable release.

## Stage 1 test installation

1. In Lumiverse, open **Spindle Extensions** as the operator and choose **Install from Source**.
2. Enter `https://github.com/smeikle82/lumiverse-group-contextManager` and select the `stage-1-foundation` branch.
3. Enable the extension and grant **Characters** and **Chats**. Open **Group Context Manager** from the sidebar or command palette.

The **Character library** works from the home screen and from any chat. Choose **Add summary** and enter text in one or more fields. **Card source fields** shows the saved Description, Personality, and Scenario for reference. The three summary fields can be edited independently. In a group chat, **Ignore** and **Restore** apply to that chat.

### Live acceptance checks

1. From the library, create a summary, reopen it, and edit one field. Verify that the native character card still has its original content.
2. Open a group with at least one muted member. Check that all members appear. Ignore one member and verify that their native mute status stays the same.
3. Open a second group chat containing the same card. Verify that the same summary is available and that the two chats have independent Ignore settings.
4. Restart the Lumiverse server and open both chats again. Verify that the summary and each chat’s Ignore settings survive the restart. Restore the ignored member, then delete the summary and verify both changes after another reload.
5. If a second Lumiverse account is available, verify that its character library and group preferences are independent.

The maintainer confirmed that the Stage 1 live checks passed. Manual LLM summarization is the next development stage.

### Local development

Run `npm ci`, `npm run typecheck`, and `npm test`. The tests load the built backend against a filesystem-backed stand-in for Spindle and cover read/write persistence, a simulated restart, chat and account isolation, and failed writes. `npm run build` regenerates the installable bundles in `dist/`.

## Privacy

The Stage 1 preview stores summaries and preferences in Lumiverse’s user-scoped extension storage. Later stages will send selected character fields to the configured provider during manual summarization and attach eligible summaries to roleplay prompts. Diagnostic logs, exported chats, character data, credentials, and user identifiers should not be committed to this repository.

## Disclaimer

This is an independent community project for Lumiverse. It is not affiliated with or endorsed by the Lumiverse developers.
