# Archive Room · dsh-session-archive-room

[中文](./README.md) · **English**

A standalone management panel for archived sessions in DSH (DeepSeek Harness), with an optional, independently running AI classifier (off by default). You decide whether automatic organizing is enabled and whether the classifier sees a conversation summary or only the session title. With AI off, every manual management feature remains fully available.

> **Version note**: this is plugin **v0.2.1**, adapted to **DSH 0.4.0-rc.2**. DSH 0.4.0 is still a release candidate and host interfaces may keep changing; if loading fails or behavior looks wrong after a DSH upgrade, please open an issue first. Requires **Node.js >= 22**.

## What it provides

- **Standalone Archive Room page**: an "Archive Room" panel in the main area plus an "Archive Room" entry in the sidebar. Browse All archived / Needs confirmation / Needs sorting / a specific category, search, open a plain-text preview, restore, or restore and open.
- **Interface language can follow DSH or be chosen manually**: by default it follows DSH (Chinese when the host is in Chinese; English for any other host language, as the fallback). You can also pin it to "Simplified Chinese" or "English" under **Settings → Interface language** in Archive Room. Switching changes this panel, server-side errors and diagnostics, the AI classification prompt, and the language the model is asked to write in all together; existing category names, descriptions, and reasons stay as written. The choice is stored in the local state file, and older state files default to "Follow DSH".
- **Optional AI classifier (off by default)**: no model is called until you turn on "Auto-organize" in Settings. Once enabled, it processes archived sessions in the background, deciding to file a session into an existing category, suggest a new category, or move it to "Needs sorting". It uses a dedicated system prompt and a one-off model call; it never enters a chat conversation and has no tools.
- **Two classification inputs**:
  - **Conversation summary** (default): sends the title, workspace name, and a bounded conversation digest. The digest character budget is configurable (500–30000, default 5000).
  - **Session title only** (cheapest in tokens): sends only the title, workspace name, and the category list, with no conversation content. Useful when titles are self-explanatory.
- **Correctable and lockable**: uncertain AI results go to "Needs confirmation" first. Once you move a session manually or accept a suggestion, it is locked to manual ownership and auto-classification never overrides it.
- **Category management**: create, rename, edit descriptions, merge, delete, and reorder categories by dragging the `⋮⋮` handle or using the Up / Down keys.
- **Safe restore**: restoring only calls the host's `workspaceRegistry.unarchiveSession`. Session content, logs, and the host's native archive set are never modified directly by this plugin.
- **Recoverable data**: categories, assignments, suggestions, holds, and failures live in `$DSH_HOME/session-archive-room/state.json` on this machine (default `~/.dsh/session-archive-room/state.json`), written atomically with a `.bak` backup. If the main file is corrupt it recovers from the backup; if neither is usable it enters read-only protection instead of overwriting evidence on disk.

Whether archived rows in the sidebar are hidden, and whether the "More actions → Archive Room" shortcut exists, depends on an optional companion fork of the session manager plugin (**not included in this repository**). With only this plugin installed, the sidebar "Archive Room" entry still gives access to every feature. See "Relationship with the host sidebar" below.

## Using the page

1. Open **Archive Room** in the sidebar.
2. Left navigation: **All archived / Needs confirmation / Needs sorting** and each category; at the bottom you can create or manage categories. Each category has a `⋮⋮` drag handle on the left. Drag it (or drag the whole row) to change category order; the order saves when you let go. With the handle focused, **Up / Down** keys move the category one position at a time.
3. An archived session card shows its title, workspace, last activity time, status badge, classification reason, and model. Actions:
   - **Restore / Restore and open**: restore it to its original location, or restore and open it directly.
   - **Reclassify / Send to classifier**: clear the current assignment or hold and let the classifier decide again.
   - **Move to category…**: file it manually (locks it as manual).
   - **View preview**: open a plain-text conversation preview drawer (user / assistant message text only; no tool calls, tool outputs, or reasoning).
4. Suggestions in **Needs confirmation**:
   - Suggestion to use an existing category: accept it, or pick another category before accepting.
   - Suggestion to create a category: edit the name and description before "Accept and create", or file into an existing category instead. If a category with that name already exists (or you rename it to an existing name), the card says so and changes the action to "Accept and use existing"; accepting reuses that category without creating a duplicate or overwriting its description.
   - You can also ignore a suggestion (recorded as a hold, so it is not auto-classified again) or view its preview.
5. **Needs sorting** holds unassigned sessions, ignored ones, sessions whose category was deleted, failed classifications, and sessions whose content changed and needs reclassification. The "Sort pending" button at the top hands these (excluding sessions with pending suggestions, held or deleted-category sessions, and sessions currently queued / being classified) to the classifier manually.
6. **Settings**: interface language (Follow DSH / Simplified Chinese / English, default Follow DSH; saving switches this panel immediately and decides the language used by future AI classifications), auto-organize toggle (**off by default**; auto-classification only runs after you turn it on), classification input (conversation summary / session title only), digest character budget (500–30000, default 5000, used only in summary mode), and classification model (leave empty to follow the host default, or pin `provider/model`). If the model is unavailable it reports an error instead of silently switching models. Manual moves and manual "Send to classifier" always work, regardless of the auto-organize toggle.

## Installation

The plugin is a pure ESM package with no build step and no runtime npm dependencies, installed as a local DSH bundle:

1. Put this repository in any directory on your machine (referred to below as `<plugin dir>`).
2. Edit your DSH profile's `package.json` (for example `~/.dsh/profiles/desktop/package.json`):
   - add `"dsh-session-archive-room": "link:<plugin dir>"` to `dependencies` (a `file:` path also works; the exact form depends on your DSH version and package manager);
   - append `"dsh-session-archive-room"` to `dsh.profile.bundles`.
3. Reinstall / relink dependencies in the profile directory so `node_modules/dsh-session-archive-room` points at the plugin directory.
4. Restart DSH. DSH inserts the plugin automatically through the package's `cordis.patch.yml`.

On first start, AI auto-organizing is off: open Archive Room to manage sessions manually, or use Settings to choose the classification input and enable auto-organizing when you want AI.

Optional configuration: pass `{ "stateDir": "..." }` to the plugin to override the default state directory (`$DSH_HOME/session-archive-room`, or `~/.dsh/session-archive-room` when `DSH_HOME` is unset).

## Classification rules

There are two inputs, switchable in Settings:

| Mode | What the classifier receives | When it fits |
| --- | --- | --- |
| Conversation summary (default) | Title, workspace name, first user message, and a plain-text excerpt of the recent conversation (total budget default 5000 characters, adjustable 500–30000; at most 1200 per message; excludes tool calls, tool outputs, reasoning, and system content) + category names and descriptions | Titles alone are not enough; the conversation content is needed |
| Session title only | Title, workspace name + category names and descriptions, with no conversation content at all | Titles are clear and you want to save tokens |

The content fingerprint is computed from the full conversation body and is not affected by the title, classification input, or digest budget. Switching input or changing the budget affects only future classifications; it does not invalidate existing AI assignments or automatically rerun successful ones (use "Reclassify" to rejudge).

| Case | Result |
| --- | --- |
| Assign to an existing category with confidence >= 0.70 | Assigned directly (origin = AI) |
| Suggest a new category with confidence >= 0.85, name 2–48 characters, description 1–240 characters, fewer than 40 categories | Category created directly (creator = AI) and assigned |
| Normalized name equals an existing category | No new category; assigned to that existing category (by the assign threshold) |
| Below threshold, invalid new-category name / description, or 40 categories already exist | Saved as a "Needs confirmation" suggestion for you to accept or ignore |
| Classifier chooses "Needs sorting" | Explanation saved; session appears in Needs sorting |

- Validation accepts category names of 2–48 characters and descriptions of 1–240 characters. The Chinese prompt still suggests 2–24 characters for a new name and 1–120 for its description; the English prompt suggests 2–48 and 1–200 characters. Both ask for a short reason.
- Manual assignments (moving a session, accepting a suggestion) are locked permanently and never overwritten by auto-classification; only your explicit "Reclassify / Send to classifier" releases the lock.
- AI assignments are rejudged only when the session's content fingerprint (SHA-256 of the conversation text) changes and auto-organize is on; unchanged content reuses the existing assignment. This also applies after restoring and archiving again when content is unchanged.
- Ignoring a suggestion or deleting a category writes a hold (keyed by content fingerprint); deleting a category also returns its sessions to Needs sorting and pauses automatic processing until you manually send them to the classifier. This prevents AI from immediately recreating a category you just deleted.
- Failed classifications retry automatically up to 3 attempts with roughly 30 seconds, 5 minutes, and 30 minutes of backoff; one failure does not block other sessions. Manual reclassification resets the retry count.
- Turning auto-organize off pauses automatic triggers and retries only; manual "Send to classifier" and "Sort pending" always work. If auto-organize is turned off while a classification is in flight, that automatic result is discarded without saving or recording a failure. Switching models or re-enabling auto-organize does not rerun already successful assignments.

## Privacy and boundaries

- What the classifier receives depends on Settings: session title, workspace name, and existing category names and descriptions are always sent; in "conversation summary" mode it also receives the first user message and a plain-text excerpt of the recent conversation (bounded by your digest budget, default 5000 characters; excluding tool calls, tool outputs, reasoning, and system content). In "session title only" mode, no conversation content is sent.
- The classifier is a standalone model call (its `sessionId` carries an Archive Room-specific marker); it does not enter any chat history and has no tools.
- Not provided: permanent session deletion, deleting native logs, importing tags from other plugins, vector search / embeddings, or a full-transcript Markdown preview.
- Archive membership comes only from the host's `workspaceRegistry.archivedSessionIds`. Subagent sessions and empty sessions with no conversation text are skipped (and remain archived).
- HTTP routes live under `/dsh-session-archive-room/*`: owner principal only, same-origin checks, POST requires `x-dsh-plugin: dsh-session-archive-room` and a JSON `Content-Type`, and request bodies are capped at 256 KB. Clients may send `x-dsh-locale` (`zh*` for Chinese, anything else for English; absent means Chinese for compatibility) to choose the language of responses and classification prompts. The between-language contract is documented in [DESIGN.en.md](./DESIGN.en.md) (Chinese: [说明.md](./说明.md)).

## Relationship with the host sidebar

This plugin **does not modify** the host's sidebar session list; it only adds its own sidebar entry and main panel. With only this plugin installed:

- archived sessions still appear in DSH's native sidebar (whether archived rows are shown depends on DSH itself);
- the session "More actions" menu does not automatically gain an "Archive Room" item;
- every Archive Room feature works regardless.

If the companion fork of the session manager plugin is also installed (distributed separately, not part of this repository), the sidebar hides archived session rows and offers "Archive Room" as the last item in "More actions" (`workspaceRegistry`'s archive set remains the single source of truth and restore goes through the host API).

## Development

```bash
npm test          # node --test test/*.test.mjs (84 tests)
npm run check     # node --check for the entry, server modules, and client script
```

- No `npm install` and no build step are required (no third-party dependencies).
- The client is a single `lib/client.js` file registered through `window.__ModuleLoader__.load`, written with `React.createElement`, with no JSX and no bundler. It registers its Chinese/English dictionary through the host `locale` service and falls back to a local dictionary when that service is unavailable.
- Tests use Node's built-in `node:test` and cover state storage, digest fingerprints, model output parsing and thresholds, service queue / race handling, HTTP route security guards, bilingual server and client dictionaries, locale propagation, and client pure functions. GitHub Actions runs them on Node 22 and 24 (see `.github/workflows/ci.yml`).

### Layout

```
index.mjs              Host entry (Cordis plugin apply; must return undefined)
cordis.patch.yml       Patch manifest that inserts the plugin
icon.svg               Plugin icon
lib/service.mjs        Classification, assignments, categories, queue, race handling
lib/routes.mjs         HTTP routes and security guards
lib/store.mjs          Atomic JSON store + backup + read-only protection
lib/state.mjs          State validation and normalization
lib/classifier.mjs     Bilingual classification prompts, output validation, thresholds
lib/llm.mjs            Standalone model calls, stream collection, model listing
lib/digest.mjs         Conversation extraction, digest, fingerprint, preview
lib/errors.mjs         Unified error type (message key + params, rendered per locale)
lib/i18n.mjs           Server zh/en dictionaries, locale normalization, message rendering
lib/client.js          Build-free React client (panel, settings, category UI, drag sorting, dictionary)
locale/                Plugin metadata in Chinese and English (meta.title / meta.description)
test/                  node:test tests
说明.md                 Design and implementation notes (Chinese)
DESIGN.en.md           English design and implementation notes
CHANGELOG.md           Changelog
README.en.md           English README
```

## Known limitations

- Only deterministic digest truncation and rule-based decisions; no vector search or embeddings.
- Classification quality depends on the chosen model and category descriptions; low-confidence results go to you for confirmation instead of being saved automatically.
- Single-machine, local state file only; no multi-user or cloud sync.
- Written for DSH 0.4.0-rc.2; the host is still a release candidate, so interface changes may require adaptation.
- With "Follow DSH" (the default), if DSH is in a language other than Chinese or English the plugin falls back to English while the rest of DSH may show its own fallback. You can pin Chinese or English manually in Settings if you prefer.

## Acknowledgements

Design and interaction ideas were inspired by the following open-source projects and products (ideas and interaction patterns only; no code copied):

- `@jiangdaoli/dsh-archived-sessions` (MIT): standalone archive list and restore interaction
- `Earnest02522/dsh-archive-manager` (MIT): workspace-based management and batch restore
- `TOBYCAI/dsh-sessions-manager` (MIT): Archived view and tag merging
- `HuangLM03/dsh-plugin-session-archive` (MIT): conversation viewer
- `CleverYyt/dsh-session-categories` (MIT): skeleton of separating suggestions from assignments, manual locks, and bounded retries
- `619025226-lab/dsh-auto-workspace` (MIT): confidence thresholds and low-confidence fallback
- `RickyL-2000/dsh-workspace-topics`: only the product idea of "low confidence stays pending + manual protection" (license could not be confirmed; no code used)
- Karakeep's approach to constraining similar-item tags, and LibreChat / Chatbox's archived-session and manual-first product ideas.

Full project and license notes are also recorded in the "Design references" section of [说明.md](./说明.md) (Chinese).

## License

[MIT](./LICENSE)
