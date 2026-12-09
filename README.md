# Lumiverse Group Context Manager

A planned Spindle extension for [Lumiverse](https://github.com/prolix-oc/Lumiverse) that provides concise supporting-character context in group roleplay without merging every character's full card.

**Author:** Thanatos  
**Status:** Pre-release — API feasibility testing completed for the core read/injection path; implementation pending.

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
- **Sidebar:** planned controls for summary management, chat preferences, and prompt preview.

The extension is intended to be globally installed while keeping each user's data isolated.

## API feasibility

A standalone diagnostic extension verified the following on a running Lumiverse installation:

| Capability | Status |
| --- | --- |
| Custom asynchronous macro resolution | Verified in Dry Run and normal generation |
| Focused character UUID and speaker switching | Verified |
| Swap mode detection | Verified |
| User and chat ID retrieval | Verified |
| Group member UUID retrieval | Verified |
| User-scoped storage listing and read access | Verified |
| Persistent storage write/read round trip | Pending |
| Regeneration, continuation, and utility generation handling | Pending |
| Summary generation, sidebar integration, and multi-chat isolation | Pending implementation/testing |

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
- [ ] Implement persistent summary storage and per-chat preferences.
- [ ] Build sidebar and manual summary management.
- [ ] Implement manual LLM summarization and validation.
- [ ] Implement supporting context assembly and macro injection.
- [ ] Verify persistence, isolation, regeneration, continuation, and utility-generation behavior.
- [ ] Package and test the first installable release.

## Installation

Not yet available. This repository is being initialized for development; no production extension has been released.

## Privacy

The planned extension stores summaries and preferences within Lumiverse's user-scoped extension storage. Manual LLM summarization sends selected character fields to the configured provider; injected summaries become part of normal roleplay requests. Diagnostic logs, exported chats, character data, credentials, and user identifiers should not be committed to this repository.

## Disclaimer

This is an independent community project for Lumiverse. It is not affiliated with or endorsed by the Lumiverse developers.
