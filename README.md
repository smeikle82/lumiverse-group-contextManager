# Lumiverse Group Context Manager

A Spindle extension for [Lumiverse](https://github.com/prolix-oc/Lumiverse) that adds concise supporting-character context to Swap-mode group chats.

**Author:** Thanatos  
**Status:** v0.1.0 release candidate. Stages 1–3 passed in the maintainer’s Lumiverse installation. Stage 4 integration checks passed on a disposable Lumiverse host with a simulated model provider.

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
| Regeneration, continuation, swipe, and impersonation | Passed on the local Lumiverse host |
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
- [x] Verify persistence, isolation, regeneration, continuation, swipe, and impersonation on a local Lumiverse host.
- [x] Package the first installable release candidate.
- [ ] Confirm the release candidate on the maintainer’s installation and publish stable v0.1.0.

## Installation

1. In **Spindle Extensions**, choose **Install from Source**, enter `https://github.com/smeikle82/lumiverse-group-contextManager`, and select the `stage-4-release-candidate` branch. If Stage 3 is already installed, use its branch menu to switch to the candidate.
2. Enable the extension and confirm it has **Characters** and **Chats** permissions. Grant **Generation** to generate summaries with a saved Lumiverse connection. Manual summaries and the group context macro also work with Generation permission off.
3. Open the **Group Context Manager** drawer. To generate summaries, select and save a connection under **Group Context Manager settings**. **Enable group context macro** defaults to on. With a **Swap** group open, choose a speaker in **Supporting context preview** to see the formatted text, token estimate, and reasons for exclusion.
4. Add an enabled **System** block to the preset that group uses. Place it after the native character definitions and before chat history. Enable macro resolution and use the following block content.

   ```text
   {{groupContext}}
   ```

The macro uses the actual focused character during prompt assembly. The sidebar preview uses the speaker you choose.

### Recover a checkout missing its manifest

The default GitHub branch currently contains project documentation. If Spindle reports a missing manifest after a branch switch, restore a valid manifest in the existing Git checkout. In PowerShell, set `$repo` to the full extension `repo` path shown in the error, then run the following commands.

```powershell
if (-not (Test-Path (Join-Path $repo '.git'))) { throw 'Expected the extension Git checkout.' }
git -C $repo fetch origin refs/heads/stage-3-group-context
if ($LASTEXITCODE -ne 0) { throw 'Could not fetch Stage 3.' }
git -C $repo switch --detach FETCH_HEAD
if ($LASTEXITCODE -ne 0) { throw 'Could not restore the Stage 3 checkout.' }
```

Refresh Spindle Extensions and select `stage-4-release-candidate` in the extension’s branch menu. The per-user summaries and Ignore settings live outside the Git checkout.

### Release candidate acceptance on your installation

1. Upgrade from Stage 3 and check that your existing summaries, connection selection, and both chats’ Ignore settings survived.
2. In a Swap group, generate as a character you marked **Ignore**. Open that reply’s **Prompt Breakdown** and confirm the supporting block includes the other eligible characters. Regenerate, continue, and swipe that reply. Confirm the block stays tied to the character who spoke.
3. Try Impersonate. Check the prompt and verify that the supporting block is empty.
4. Keep your usual extensions enabled and run a normal turn and a swipe. Check the prompt breakdown and verify that the supporting block is present and your existing extension behavior still works.

### Integration results

The candidate was installed from an extracted ZIP and upgraded in place from the Stage 3 GitHub branch through Spindle on Lumiverse 1.2.5 (Linux). Both runs preserved the expected storage state. The integration check used synthetic cards, two accounts, isolated storage, and a simulated provider response. It covered the real Spindle process, restart, prompt assembly, committed generation, account and chat isolation, and group membership changes. Normal generation and swipe also passed with SimTracker, Action Resolver, Swipe Scrubber, and Lumi Send-Button running alongside it. The Send-Button backend logged Generation-permission notices during its own startup.

On one local run with 24 synthetic cards and the o200k tokenizer, the prompt measured 192 tokens in Swap, 865 tokens in Swap with Group Context Manager, and 4,102 tokens in Merge. Across 20 warmed calls, the macro took about 1 ms median. The results depend on card content, summaries, tokenizer, and host. The drawer’s estimate counts the formatted macro output.

### Local development

Run `npm ci`, `npm run typecheck`, and `npm test`. `npm run build` regenerates the installable bundles in `dist/`.

To repeat the host integration checks, use a Lumiverse source checkout with its dependencies installed. The host check was run against commit `d60addb`.

```bash
bun --no-env-file run scripts/verify-lumiverse.mjs /path/to/Lumiverse
```

Pass companion extension checkout paths after the Lumiverse path to include them in the run. Add `--git-upgrade` to test installing Stage 3 from GitHub and switching that checkout to the release candidate.

## Privacy

Group Context Manager stores settings, summaries, and Ignore preferences in Lumiverse’s user-scoped extension storage. A manual summarization request sends the card’s saved Description, Personality, and Scenario and the summarization instructions to the selected connection. Eligible summaries returned by the macro are sent as part of the regular roleplay request. Diagnostic logs, exported chats, character data, credentials, and user identifiers should not be committed to this repository.

## Disclaimer

This is an independent community project for Lumiverse. It is not affiliated with or endorsed by the Lumiverse developers.
