# Product Requirements Document
# Lumiverse Group Context Manager

| Property | Value |
|---|---|
| Product name | Lumiverse Group Context Manager |
| Author | Thanatos |
| Platform | Lumiverse / Spindle |
| PRD revision | 0.2 |
| Date | December 8, 2026 |
| Status | Pre-development / Core API feasibility verified |
| Initial target release | 0.1.0 |
| Repository | https://github.com/smeikle82/lumiverse-group-contextManager |

---

## 1. Product Overview

Group Context Manager (GCM) is a global Lumiverse extension designed to improve supporting-character awareness in group roleplay while maintaining efficient prompt context.

Native Swap mode provides the focused character's complete character card but excludes the full cards of other group members. Native Merge mode provides broader character information at the expense of increased token consumption and potentially ambiguous character definitions.

GCM combines the advantages of both approaches by maintaining manually generated, reusable character summaries and dynamically assembling relevant supporting-character context during prompt construction.

The focused character remains governed by their complete native character card.

## 2. Product Objectives

- Improve characterization and consistency across group chats.
- Reduce token consumption compared to native Merge mode.
- Maintain clear separation between individual character definitions.
- Eliminate the need for manually maintained supporting-character lorebooks.
- Provide reusable character summaries across multiple chats.
- Allow per-chat control over character inclusion.
- Give users control over prompt placement.
- Remain independent of specific roleplay presets.
- Introduce no additional LLM requests during ordinary roleplay generation.

## 3. Core Design Principles

### 3.1 Manual Summarization

All LLM-powered character summarization shall be explicitly initiated by the user.

The extension shall never automatically generate or regenerate summaries in response to:

- Character creation or modification.
- Chat creation or loading.
- Group membership changes.
- Message submission.
- Narrative generation.
- Regeneration or continuation.
- Extension startup.

Character summaries may also be manually created or edited without using an LLM.

### 3.2 Global Summary Availability

The extension shall operate globally within Lumiverse.

Each authenticated user shall maintain their own collection of character summaries. A summary shall be associated with a stable character UUID and remain reusable across all applicable chats.

Multiple chats shall not require independent copies of the same character summary.

### 3.3 Per-Chat Inclusion Preferences

Each group chat shall maintain its own character inclusion preferences.

Ignoring a character in one chat shall not affect that character's inclusion in another chat.

### 3.4 Transient Context Assembly

The assembled group context object shall exist only during prompt construction.

The extension shall not save assembled group context objects to persistent storage, chat messages, or chat metadata.

Individual character summaries and per-chat inclusion preferences are the persistent sources of truth.

### 3.5 Native Character Authority

The focused character's complete native character card remains authoritative.

Supporting-character summaries supplement the available context without replacing native character selection, viewpoint instructions, or roleplay behavior.

### 3.6 Narrative Quality

Character fidelity, clarity, and token efficiency take precedence over prompt-cache optimization.

Cache invalidation resulting from native group speaker switching is an accepted characteristic of group roleplay.

## 4. System Architecture

The extension shall consist of five primary components.

| Component | Responsibility |
|---|---|
| Character Summary Manager | Create, retrieve, edit, regenerate, and delete summaries. |
| Chat Preference Manager | Maintain per-chat character inclusion preferences. |
| Group Context Builder | Assemble eligible supporting-character summaries dynamically. |
| Custom Macro | Return formatted supporting context during prompt assembly. |
| Frontend Interface | Provide character management, configuration, and context previews. |

### 4.1 Data Lifecycle

**Persistent data:**

- Character summaries.
- Per-chat Ignore preferences.
- User-specific extension configuration.

**Transient data:**

- Current generation context.
- Current group membership lookup.
- Focused character identification.
- Assembled supporting-character object.
- Formatted macro output.

All persistent extension data shall be scoped to the authenticated user.

## 5. Character Summary Manager

### 5.1 Source Information

Character summaries shall be derived exclusively from the following character card fields:

| Field | Purpose |
|---|---|
| Description | Physical identity, background, relationships, capabilities, and limitations. |
| Personality | Behavioral tendencies, motivations, emotional patterns, flaws, and speech characteristics. |
| Scenario | Relevant established circumstances and relationship context. |

The summarization process shall not automatically include:

- First messages or alternate greetings.
- Example dialogue.
- System prompts.
- Post-history instructions.
- Depth prompts.
- Creator notes.
- Lorebooks.
- Chat history.
- Tracker data.
- Council deliberations.

### 5.2 Summary Requirements

Summaries shall:

- Preserve important character-defining information.
- Maintain psychological and behavioral distinctions.
- Preserve meaningful relationships, motivations, flaws, and limitations.
- Retain relevant speech and interaction characteristics.
- Avoid unnecessary repetition.
- Avoid introducing unsupported information.
- Remain concise and suitable for use as supporting reference material.
- Distinguish character information from instructions governing the narrative LLM.

The summary should represent the character rather than attempt to reproduce the complete character card.

### 5.3 Management Operations

The user shall be able to:

- Generate a summary.
- Regenerate an existing summary.
- View a summary.
- Edit individual summary fields.
- Create a summary manually.
- Delete a summary.
- Review the estimated token count.

A failed regeneration shall not overwrite an existing valid summary.

### 5.4 Source Change Detection

The extension may maintain a fingerprint of the original Description, Personality, and Scenario fields.

When these fields change, the extension may indicate that a saved summary is potentially outdated.

This indication shall never trigger automatic regeneration.

### 5.5 Proposed Summary Schema

```json
{
  "schemaVersion": 1,
  "characterId": "character-uuid",
  "characterName": "Character Name",
  "summary": {
    "description": "",
    "personality": "",
    "scenario": ""
  },
  "metadata": {
    "generatedAt": null,
    "updatedAt": null,
    "sourceHash": null,
    "estimatedTokens": 0
  }
}
```

The character UUID shall be the authoritative identifier. Character names are display information and shall not be used as unique storage keys.

The precise metadata schema remains subject to implementation review.

## 6. LLM Configuration

### 6.1 Connection Profiles

The extension shall utilize existing Lumiverse LLM connection profiles for manual summarization.

The extension shall not require independently managed API credentials.

### 6.2 Summarization Settings

The configuration interface should support:

- LLM connection profile selection.
- Editable summarization instructions.
- Configurable target summary length.
- Estimated summary token counts.

An initial suggested target is approximately 400 tokens per character. The final default remains subject to summarization quality testing.

The target is a summarization guideline, not permission to truncate important information arbitrarily.

### 6.3 Generation Isolation

Summarization requests shall occur independently of normal narrative generation.

They shall not modify the current chat, append messages, or initiate Council deliberations.

Structured responses shall be validated before being persisted.

## 7. Group Membership and Inclusion

### 7.1 Membership Retrieval

The extension shall retrieve the current group's actual character UUIDs from Lumiverse.

All members shall be displayed in the group management interface, including:

- The focused character.
- Muted characters.
- Ignored characters.
- Characters without summaries.
- Narrator and utility cards.

Group membership shall not be interpreted as proof that a character is physically present in the current scene.

### 7.2 Ignore Controls

Each displayed character shall have an Ignore or Restore control.

Ignoring a character shall:

- Exclude their summary from assembled supporting context for that chat.
- Persist across chat switching and application restarts.
- Leave their global character summary unchanged.
- Leave their native group membership unchanged.
- Leave their native mute status unchanged.
- Leave their ability to receive generation turns unchanged.

The extension shall not automatically identify or classify narrator or utility characters.

The user determines which cards should be ignored.

### 7.3 Default Inclusion

Newly encountered group members shall be eligible for inclusion by default, provided they possess a valid summary.

Native muting shall not determine supporting-context eligibility.

### 7.4 Inclusion Rules

A character shall be included only when:

1. The character belongs to the current group.
2. The character has a valid saved summary.
3. The character is not ignored in the current chat.
4. The character is not the focused character for the current generation.
5. The current generation satisfies the extension's compatibility requirements.

### 7.5 Example

A group contains Akina, Misha, and Narrator. Narrator has been ignored by the user.

| Focused character | Supporting context |
|---|---|
| Akina | Misha |
| Misha | Akina |
| Narrator | Akina and Misha |

Ignoring Narrator does not prevent Narrator from generating a response.

## 8. Group Context Builder

### 8.1 Execution Flow

During macro resolution, the extension shall:

1. Retrieve the authenticated user ID.
2. Retrieve the current chat ID.
3. Determine whether the current chat is a group chat.
4. Determine the effective group composition mode.
5. Identify the focused character UUID.
6. Retrieve the current group membership.
7. Retrieve the current chat's inclusion preferences.
8. Retrieve eligible saved character summaries.
9. Assemble a transient group context object.
10. Format and return the supporting-character context.

No LLM requests or persistent storage writes shall be required during this process.

### 8.2 Proposed Transient Object

```json
{
  "chatId": "chat-uuid",
  "activeCharacterId": "focused-character-uuid",
  "characters": [
    {
      "characterId": "supporting-character-uuid",
      "name": "Character Name",
      "description": "",
      "personality": "",
      "scenario": ""
    }
  ]
}
```

The object shall be discarded after macro execution.

The assembled object is not a stored copy of the group's character information.

### 8.3 Missing Information

When a group member lacks a valid summary, the extension shall skip that member.

Missing summaries shall not trigger automatic generation.

If no eligible summaries exist, the macro shall return an empty string.

## 9. Prompt Injection

### 9.1 Injection Mechanism

The primary injection mechanism shall be a registered Spindle custom macro.

Proposed macro identifier:

```text
{{groupContext}}
```

Runtime diagnostic testing has verified that asynchronous custom macros can retrieve user-scoped data and group membership during both Dry Run and committed narrative generation.

A prompt interceptor is not required for the initial implementation.

### 9.2 Prompt Placement

The user shall control injection placement by inserting the macro into a prompt block within their existing preset.

Recommended initial placement:

- Role: System.
- Position: After native character definition blocks and before chat history.
- Macro resolution: Enabled.

The extension shall not automatically modify saved presets.

### 9.3 Proposed Injection Format

```xml
<supporting_characters>
The following profiles provide reference information
about supporting characters in the roleplay.
Use them to maintain consistent characterization
while respecting the active viewpoint and character
control rules.

<character name="Character Name">
<description>
Character description summary.
</description>
<personality>
Character personality summary.
</personality>
<scenario>
Character scenario summary.
</scenario>
</character>

</supporting_characters>
```

The exact rendering format remains subject to prompt quality and token-efficiency testing.

### 9.4 Output Requirements

Injected content shall:

- Clearly distinguish each supporting character.
- Preserve separation between summary fields.
- Avoid duplicating the focused character's native definition.
- Avoid presenting supporting characters as the required viewpoint.
- Avoid unnecessary internal identifiers and diagnostic metadata.
- Avoid introducing independent narrative instructions.

The extension shall not append the injected content to chat messages.

### 9.5 Composition Compatibility

The initial release shall target native Swap mode.

When Merge or Merge Ignore Muted is active, the macro shall return no supporting context to avoid duplicating character cards.

Single-character chats shall receive no supporting context.

## 10. Frontend Interface

### 10.1 Sidebar Integration

The initial frontend shall utilize a dedicated Lumiverse extension sidebar or drawer tab.

A character editor integration is not required for the initial release.

### 10.2 Current Group View

The current group view shall display every member of the selected group chat.

Each character entry should display:

- Character name.
- Summary availability.
- Estimated summary token count.
- Potentially outdated summary status.
- Ignore or Restore control.
- Relevant summary management controls.

The current focused character may be indicated where reliable focus information is available. The frontend's displayed focus shall not override the backend's actual generation context.

### 10.3 Global Summary Management

The extension shall provide access to saved character summaries independently of the current group.

This allows summaries to be prepared before creating a group chat and reused across different chats.

### 10.4 Context Preview

The extension shall provide a preview of the expected supporting-character context.

The preview should display:

- Included characters.
- Excluded characters.
- Reasons for exclusion.
- Estimated total token count.
- Formatted supporting context.

A preview based on the current chat state shall not be represented as the guaranteed next generation's context when Lumiverse has not yet selected its next speaker.

The actual macro execution environment remains authoritative.

### 10.5 Configuration

The interface should expose:

- Global extension enablement.
- LLM connection selection.
- Summarization instructions.
- Target summary length.

Per-chat Ignore preferences shall remain separate from global settings.

## 11. Persistent Storage

### 11.1 Storage Scope

All persistent data shall utilize user-scoped Spindle storage.

The extension shall never use a shared global data store for private character summaries or chat preferences.

### 11.2 Proposed Storage Layout

```text
config.json
characters/
  <character-uuid>.json
chats/
  <chat-uuid>.json
```

This layout is a proposed implementation structure.

### 11.3 Chat Preference Schema

```json
{
  "schemaVersion": 1,
  "chatId": "chat-uuid",
  "ignoredCharacterIds": [
    "character-uuid"
  ]
}
```

The stored chat object contains preferences only.

It shall not contain copied summaries, assembled prompt context, or character card content.

### 11.4 Storage Integrity

The extension shall:

- Validate stored data before use.
- Preserve valid summaries when operations fail.
- Prevent cross-user data access.
- Prevent settings from being applied to an unintended chat.
- Avoid unnecessary writes.
- Support schema versioning for future migrations.

## 12. Verified Runtime APIs

Standalone GCM Diagnostic versions 0.1.0 and 0.2.0 were used to verify runtime behavior on an active Lumiverse installation.

### 12.1 Authoritative Context Sources

| Information | Verified source |
|---|---|
| User ID | `ctx.env.extra.userId` |
| Chat ID | `ctx.env.chat.id` |
| Focused character UUID | `ctx.env.extra.groupFocusedCharacter.id` |
| Character UUID | `ctx.env.extra.characterId` |
| Group composition mode | `ctx.env.names.groupCardMode` |
| Group detection | `ctx.env.names.isGroupChat` |
| Group membership | `chat.metadata.character_ids` |
| Persistent storage access | `spindle.userStorage` |

### 12.2 Focused Character Identification

The focused character UUID was successfully retrieved during:

- Dry Run in Merge Ignore Muted mode.
- Dry Run in Swap mode.
- Committed generation in Swap mode.
- Speaker changes between different group characters.

Character names shall not be used to determine identity or exclusion.

### 12.3 User Identification

Diagnostic testing established that `ctx.userId` was unavailable in the tested macro context.

However, `ctx.env.extra.userId` was available as a string and successfully supported user-scoped storage reads and chat retrieval.

The extension shall use the verified user context path.

### 12.4 Composition Mode

The stored chat metadata did not contain an explicit composition mode in the tested Swap configuration.

The resolved macro environment correctly reported `swap`.

Therefore, the effective macro environment shall be authoritative when determining composition compatibility.

### 12.5 Dry Run Behavior

Dry Run resolves the currently focused character but does not necessarily provide a way to select the next generation's character.

The extension shall distinguish preview context from actual committed generation context.

### 12.6 Verification Status

| Capability | Status |
|---|---|
| Custom macro registration | Verified |
| Asynchronous macro execution | Verified |
| Dry Run resolution | Verified |
| Committed macro execution | Verified |
| Focused UUID retrieval | Verified |
| Speaker switching | Verified |
| Swap mode detection | Verified |
| User identification | Verified |
| Chat identification | Verified |
| Group membership retrieval | Verified |
| User-scoped storage listing | Verified |
| User-scoped storage reading | Verified |
| Async API calls during committed generation | Verified |
| Persistent storage write/read round trip | Pending |
| Regeneration and continuation behavior | Pending |

The diagnostic extension is a development utility and shall not be required by the production extension.

## 13. Remaining Technical Verification

The following capabilities require implementation and live testing:

- Character card retrieval and effective field handling.
- User-scoped storage writes and persistence.
- LLM connection profile retrieval.
- Quiet secondary LLM summarization requests.
- Structured LLM response validation.
- Token counting.
- Sidebar registration and lifecycle behavior.
- Per-chat preference isolation.
- Cross-user data isolation.
- Regeneration, continuation, and swipe behavior.
- Impersonation and utility-generation compatibility.
- Narrator generation.
- Duplicate character names.
- Group membership changes.
- Macro performance with larger groups.
- Extension startup, update, and permission lifecycle.

Successful API documentation review or mocked tests shall not be represented as successful live implementation testing.

## 14. Error Handling

| Condition | Required behavior |
|---|---|
| No current chat | Return empty context. |
| Single-character chat | Return empty context. |
| Unsupported composition mode | Return empty context. |
| Missing user ID | Return empty context; log diagnostic information safely. |
| Missing focused character UUID | Return empty context rather than guess. |
| Focused character not found in group | Return empty context. |
| Missing summary | Skip character. |
| Invalid stored summary | Skip character and report the issue. |
| No eligible supporting characters | Return empty context. |
| Chat lookup failure | Return empty context. |
| Storage read failure | Fail safely without disrupting native generation. |
| LLM summarization failure | Preserve existing valid summary. |
| Invalid LLM response | Reject the generated summary. |
| Character card updated | Indicate potential staleness when supported. |
| Macro execution failure | Allow native roleplay generation to continue. |

Diagnostic logging shall avoid excessive repetition and disclosure of private character content or user identifiers.

## 15. Performance Requirements

Normal macro execution shall use lightweight programmatic operations and shall not require additional AI inference.

The implementation shall minimize:

- Redundant backend requests.
- Repeated storage reads where avoidable.
- Unnecessary object serialization.
- Prompt formatting overhead.
- Supporting-character token consumption.

The macro shall complete within Spindle's supported execution limits.

If caching is introduced for performance, it shall remain user-scoped and correctly invalidate when summaries or preferences change.

Caching shall not create a persistent assembled group context object.

## 16. Out of Scope

The initial release shall not implement:

- Automatic character summarization.
- Automatic summary regeneration.
- Dynamic scene or character-state tracking.
- Outfit, location, or relationship trackers.
- Automatic lorebook creation.
- Chat history summarization.
- Scene participation inference.
- Automatic narrator detection.
- Character card modification.
- Turn-order management.
- Native group muting changes.
- Persistent assembled group objects.
- Additional LLM calls during ordinary roleplay generation.
- Automatic preset modification.
- Prompt-cache optimization systems.
- Dependencies on SimTracker, Action Resolver, or other third-party extensions.

## 17. Development Roadmap

The initial target release is v0.1.0.

Development shall proceed through independently testable stages.

### Stage 0 — API Feasibility and Project Initialization

**Status: Complete for the core read/injection path.**

- [x] Product architecture defined.
- [x] Manual summarization requirement established.
- [x] Per-chat inclusion architecture established.
- [x] Custom macro feasibility verified.
- [x] Focused character UUID verified.
- [x] User and chat identification verified.
- [x] Group membership retrieval verified.
- [x] User-scoped storage reads verified.
- [x] Committed generation compatibility verified.
- [x] GitHub repository initialized.
- [x] README and .gitignore committed.

### Stage 1 — Foundation

Deliverables:

- Extension manifest and project structure.
- Backend and frontend initialization.
- User-scoped storage layer.
- Character retrieval.
- Persistent summary management.
- Persistent per-chat Ignore preferences.
- Sidebar registration.
- Current group member display.
- Manual summary creation and editing.
- Storage write/read and restart testing.

Stage 1 shall establish the foundation without requiring functional LLM summarization.

### Stage 2 — Manual Summarization

Deliverables:

- Lumiverse connection profile selection.
- Manual summarization requests.
- Configurable summarization instructions.
- Structured response validation.
- Summary regeneration.
- Token estimates.
- Potentially outdated summary detection.
- Error and progress states.

Stage 2 shall not automatically generate summaries.

### Stage 3 — Group Context Assembly and Injection

Deliverables:

- Custom macro registration.
- Verified runtime context retrieval.
- Group membership filtering.
- Focused character exclusion.
- Per-chat Ignore enforcement.
- Transient context assembly.
- Formatted supporting-character injection.
- Context preview.
- Swap compatibility enforcement.
- Safe failure behavior.

### Stage 4 — Integration and Release

Deliverables:

- Multi-chat persistence testing.
- User isolation testing.
- Narrator and utility card testing.
- Regeneration and continuation testing.
- Impersonation compatibility testing.
- Group membership change testing.
- Prompt token and performance evaluation.
- Compatibility testing with existing extensions.
- Installation instructions.
- Updated README.
- Initial installable v0.1.0 release.

## 18. Acceptance Criteria

The initial functional release shall be considered complete when:

- [ ] The extension installs and starts successfully.
- [ ] All persistent data is appropriately user-scoped.
- [ ] Character summaries can be created, edited, regenerated, and deleted.
- [ ] Summarization occurs only on explicit user request.
- [ ] Summarization uses existing Lumiverse connection profiles.
- [ ] Invalid LLM responses cannot corrupt existing summaries.
- [ ] Summaries persist across restarts.
- [ ] Summaries are reusable across group chats.
- [ ] All group members are displayed in the sidebar.
- [ ] Characters can be ignored and restored independently.
- [ ] Ignore preferences persist independently for each chat.
- [ ] Native mute status remains independent of Ignore preferences.
- [ ] The focused character is reliably excluded by UUID.
- [ ] Ignored characters can still receive native generation turns.
- [ ] Newly added group members are recognized.
- [ ] Missing summaries are skipped without AI requests.
- [ ] Updated summaries become available without rebuilding stored group objects.
- [ ] The custom macro resolves during Dry Run.
- [ ] The custom macro resolves during committed generation.
- [ ] Supporting context appears at the selected preset position.
- [ ] Supporting context is not duplicated in Merge modes.
- [ ] Single-character chats remain unaffected.
- [ ] Normal roleplay requires no additional LLM calls.
- [ ] The assembled group context is never persistently stored.
- [ ] Character cards, saved presets, and chat messages remain unmodified.
- [ ] Extension failures do not interrupt native narrative generation.
- [ ] Context isolation and remaining generation edge cases pass live testing.

## 19. Product Vision

Group Context Manager provides a lightweight, reusable supporting-character context system for Lumiverse.

It preserves the complete definition of the focused character while supplying concise, independently identified information about other relevant group members.

The user controls which summaries exist, which characters are included, and where supporting context appears.

The extension handles retrieval, filtering, and assembly automatically, without additional narrative-generation inference or duplicated persistent group data.

---

**End of PRD — Revision 0.2**
