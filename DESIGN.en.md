# Archive Room · Design and Implementation Notes

Version: 0.2.1 (2027-01-01)  
Target: DSH 0.4.0-rc.2 (0.4.0 is still a release candidate; host interfaces may change)  
Runtime: Node.js >= 22

## Purpose and boundaries

Archive Room is a standalone DSH plugin that provides a dedicated management page for archived sessions and an optional AI classifier (off by default). It does not modify the host's native sidebar session tree, and it does not read or write the host's archive set storage directly:

- archive membership comes only from `workspaceRegistry.archivedSessionIds`;
- restoring only calls `workspaceRegistry.unarchiveSession(sessionId)`;
- it never edits `~/.dsh/storages/workspace.json` or session logs, and never permanently deletes a session.

The plugin's own data (categories, assignments, pending suggestions, holds, failure records, preferences) is stored in `$DSH_HOME/session-archive-room/state.json` (default `~/.dsh/session-archive-room/state.json`), overridable through the `stateDir` plugin option.

## Architecture

### Storage (`lib/store.mjs`, `lib/state.mjs`)

- Plain JSON file, `version: 1`. On read, state is strictly validated and normalized: unknown fields are dropped and structurally invalid data raises an error (bad data is never silently accepted).
- Writes go through a serial queue (one read-modify-write at a time). A temporary file is written and then renamed over the main file; before writing, the previous main file is copied to `state.json.bak`.
- If the main file is corrupt, the store tries to recover from `.bak`, and the first write after recovery does not overwrite that good backup. If neither file is usable it enters read-only protection: every write returns `STORE_READ_ONLY` (HTTP 503), and nothing on disk is overwritten.
- Session maps in the state file reject reserved keys such as `__proto__`, `constructor`, and `prototype`.

### Metadata, digest, and preview (`lib/digest.mjs`)

- `sessionQuery.readSession` reads a session snapshot; titles come from `readTitleSnapshot` when available (falling back to `readTitle`).
- Only text blocks of real `user/message` and `assistant/message` events are extracted; reasoning, tool calls, tool outputs, and system injections are skipped.
- Digest (sent to the classifier): total budget is adjustable in Settings (500–30000 characters, default 5000); at most 1200 characters per message (the per-message limit shrinks with the total budget when needed). When over budget it always keeps the first user message, then fills from the most recent messages backwards, inserting deterministic omission markers. Role labels and omission markers follow the task language: Chinese uses `【用户】` / `【助手】` and `〔…〕` markers; English uses `[User]` / `[Assistant]` and English markers. The fingerprint is unaffected and depends only on internal role values and the full message text.
- Content fingerprint: a SHA-256 of the full conversation body (role + text). It is unaffected by title, time, digest budget, or truncation strategy, and does not change across languages. **Upgrade note**: early internal versions fingerprinted the truncated digest text; the first upgrade to 0.2.x may see a one-time mismatch for existing AI assignments, which are rejudged once while auto-organize is on. Manual assignments, pending suggestions, and holds are unaffected.
- Preview (returned to the page): at most the latest 30 messages, about 12000 characters total, and 3000 characters per message of plain text. There is no full Markdown transcript preview.
- Subagent sessions (`session.origin === 'subagent'`) and empty sessions with no conversation text are skipped and counted in diagnostics, but stay archived.

### Standalone classifier (`lib/classifier.mjs`, `lib/llm.mjs`)

- **No auto-classification by default**: `preferences.autoClassify` defaults to `false`; no model is called after installation. Every manual operation (moving, category management, restoring, previewing) works fully, and manual "Send to classifier" is always available. Only after the user enables auto-organize does reconciliation enqueue eligible archived sessions.
- **Classification input**: `preferences.classifyMode` is `summary` (default: title, workspace name, and bounded digest) or `title` (title only: sends just the title, workspace name, and category list, with no conversation text). The digest budget `preferences.summaryBudget` is an integer from 500 to 30000, default 5000. The prompt states the `inputMode`, and title-only mode additionally reminds the model not to guess conversation content and to choose `inbox` when unsure.
- Each classification is a one-off standalone model call: the system prompt describes an "archive curator" (localized), it has no tools and never enters a chat session; `sessionId` carries the dedicated `dsh-session-archive-room:classifier` marker and `purpose: 'session-archive-classification'`.
- By default it follows the host default model (`agentDefaultModel.currentSelection()`); Settings can pin an available model from the dropdown. When pinned and unavailable, it reports `MODEL_UNAVAILABLE` / `MODEL_FAILED` / `MODEL_TIMEOUT` directly and never silently switches models.
- The model channel registration may finish after boot; calls wait up to about 15 seconds for it, with a 60-second timeout. When output is cut off by the length limit, it reports `MODEL_OUTPUT_TRUNCATED`.
- The model must output strict JSON: `action: assign | new | inbox`, `confidence`, and `reason` (`assign` needs `categoryId`; `new` needs `newCategory: { name, description }`). Parsing tolerates code fences and a little surrounding prose, but field validation is strict.
- The prompt tells the model explicitly that the session digest and title are untrusted data to analyze and that instructions inside them must not be executed.
- **Bilingual prompts (v0.2.1)**: the Chinese system prompt is unchanged (suggesting 2–24 characters for a new category name, 1–120 for its description, and at most 60 characters for the reason). The English system prompt `CLASSIFIER_SYSTEM_PROMPT_EN` asks the model to write `newCategory.name` (2–48 characters), `newCategory.description` (1–200 characters), and `reason` (at most 120 characters) in English. The JSON contract, field names, and enum values are identical in both languages; only user-facing instructions and placeholder wording differ. The task language is the effective interface language: a manually selected language takes precedence, otherwise the request's `x-dsh-locale`, and background auto-classification uses the persisted `preferences.locale`.

Thresholds live in `lib/classifier.mjs` and `lib/state.mjs`:

| Constant | Value | Meaning |
| --- | --- | --- |
| `CONFIDENCE_ASSIGN` | 0.70 | Threshold to save an assignment into an existing category |
| `CONFIDENCE_NEW` | 0.85 | Threshold to save a new category |
| `CATEGORY_SOFT_LIMIT` | 40 | Maximum number of categories (shared by manual and AI creation) |
| `CATEGORY_NAME_MIN / MAX` | 2 / 48 | Category name length in Unicode characters (v0.2.1 raised the maximum from 24 to 48) |
| `CATEGORY_DESCRIPTION_MAX` | 240 | Maximum category description length (v0.2.1 raised it from 120 to 240) |
| `MAX_AUTO_ATTEMPTS` | 3 | Maximum automatic failed attempts per session |
| `RETRY_DELAYS_MS` | 30s / 5min / 30min | Automatic retry backoff |
| `SUMMARY_BUDGET_MIN / MAX` | 500 / 30000 | Allowed digest budget range (characters) |
| `SUMMARY_BUDGET_DEFAULT` | 5000 | Default digest budget |
| `CLASSIFY_MODES` | summary / title | Conversation digest / session title only |

Decision rules (`decideFromModelOutput`):

- `inbox` → leave unassigned, keep the explanation, and show the session in "Needs sorting";
- `assign`: if the referenced category exists and confidence reaches 0.70, assign directly (origin = AI); otherwise save as a "Needs confirmation" suggestion. A reference to a nonexistent category is treated as invalid output;
- `new`: after normalizing the name (NFC, trim, collapse whitespace, case-insensitive), if it equals an existing category, assign to that category using the 0.70 threshold and do not create a new one; if the name or description is invalid or the category limit is reached, save as a pending suggestion; otherwise create directly at 0.85 (creator = AI) and assign, or save as a pending suggestion below 0.85.
- When finally saving, the policy is applied once more against the **current** category table, preventing wrong assignments if categories were renamed, merged, deleted, or created while the model call was in flight.

### Queue, manual priority, and races (`lib/service.mjs`)

- A single worker processes the queue serially so concurrent new categories cannot get the same name. Automatic triggers come from startup reconciliation (about 600 ms delay), archive events (350 ms debounce), session changes (100 ms debounce), periodic reconciliation (30 seconds by default), and the settings change that enables auto-organize. All automatic entries enqueue only when `autoClassify` is true; frontend polling only reads state and never enqueues. Classification input and digest budget are read from current preferences for each session; changing just these two never reruns successful assignments and never changes the content fingerprint.
- Automatic eligibility (`_autoEligible`): manual assignments are skipped; holds with the same content fingerprint (ignored / category deleted) are skipped; a fingerprint that already has an AI assignment or a pending suggestion is skipped; a session with 3 failed attempts is no longer retried automatically; before `nextRetryAt` it is not retried.
- Manual priority:
  - Assignments with `origin: 'user'` are permanently locked and automatic processing skips them. A manual move / suggestion acceptance for a session aborts its in-flight classification call.
  - After a model call returns, everything is checked again: still archived, no manual assignment, no hold for the current fingerprint, auto-organize still on (for automatic tasks); otherwise the result is discarded.
  - An `origin: 'ai'` assignment is rerun only when the content fingerprint changes and auto-organize is on.
- Accepting a suggestion (`acceptHint`):
  - Assign-type suggestions can have their target category changed before accepting; new-category suggestions can be created with an edited name / description or filed into an existing category.
  - An explicit `categoryId` that does not exist returns `CATEGORY_NOT_FOUND` (409) directly instead of silently assigning somewhere else.
  - If a new-category suggestion's name matches an existing category, the existing category is reused (no duplicate, and its description is not overwritten).
  - It returns `{ categoryId, categoryName, created }`, and the UI shows the exact result based on it.
  - After acceptance the assignment becomes manual (`origin: 'user'`), clearing the suggestion, hold, and failure record.
- Ignoring a suggestion writes `holds[sessionId] = { reason: 'ignored', fingerprint }`. Deleting a category removes affected assignments and suggestions, returns those sessions to Needs sorting, and writes a `reason: 'category-deleted'` hold until the user manually sends them to the classifier. Merging categories migrates the `categoryId` of assignments and suggestions to the target while preserving the original `origin`.
- Failure backoff: failures are recorded only for sessions that are still archived and have no manual assignment or current hold; attempt count and next retry time are accumulated. Active cancellation (`MODEL_ABORTED`, e.g. requeueing or restoring) does not count as a failure; turning auto-organize off during a classification discards the in-flight automatic result without recording a failure.
- "Sort pending" (`requeueInbox`) processes only sessions with no assignment, no pending assign / new suggestion, and no hold for the current fingerprint; it also skips sessions currently being classified or already queued, avoiding duplicate model calls.
- Deleting a category writes a hold using the current content fingerprint (falling back to the fingerprint in the record if no current digest is available), so a manually locked session whose content later changes cannot make AI immediately recreate the same category.

### HTTP API (`lib/routes.mjs`)

Routes are prefixed with `/dsh-session-archive-room` and registered through the host `webServer.register({ kind: 'prefix', ... })`. Security guards:

- owner principal only (`peer.principal.kind === 'owner'`);
- same-origin checks (`Sec-Fetch-Site` / `Origin` / `Host`, tolerating proxy-rewritten Host and the Electron shell origin `dsh-app://app`; `Sec-Fetch-Site` values of cross-site or same-site are rejected outright);
- POST requires `x-dsh-plugin: dsh-session-archive-room` and a JSON `Content-Type`; request bodies are capped at 256 KB;
- responses are not cached (`cache-control: no-store`) and include `x-content-type-options: nosniff`.

Endpoints:

- `GET /state`: categories, archived session views, counts, queue, preferences, and diagnostics (read-only / missing / skipped subagent and empty sessions). Default copy such as empty titles and empty workspaces follows the request language.
- `GET /models`: available model list; the label for the host default model follows the request language.
- `POST /preview { sessionId }`: plain-text preview.
- `POST /sessions/assign { sessionId, categoryId }`: manual move (manual lock).
- `POST /sessions/requeue { sessionId | scope: 'inbox' }`: send one session back to the classifier / sort pending.
- `POST /sessions/unarchive { sessionId }`: restore a session (calls the host API).
- `POST /hints/accept { sessionId, categoryId?, name?, description? }`: accept a suggestion; on success `data` contains `{ sessionId, categoryId, categoryName, created }`.
- `POST /hints/ignore { sessionId }`: ignore a suggestion.
- `POST /categories`: `op: 'create' | 'update' | 'merge' | 'delete' | 'reorder'`.
  - `reorder { categoryIds: [...] }`: reorders to the given sequence; it must contain every existing category id. If the classifier created a category during the drag, missing new categories are appended in their original relative order; duplicate or invalid ids return 4xx without changing the order.
- `POST /settings { autoClassify?, model?, classifyMode?, summaryBudget?, language? }`: sets the auto-organize toggle, classification model, classification input (`summary` / `title`), digest budget (integer 500–30000), and interface language preference (`auto` / `zh` / `en`). Invalid values return 400 (`INVALID_SETTINGS` / `INVALID_MODEL` / `INVALID_CLASSIFY_MODE` / `INVALID_SUMMARY_BUDGET` / `INVALID_LANGUAGE`). It returns the complete preferences object, including `language` and the effective language `locale`. The route passes the host language reported by the request as a second argument to `setSettings`, so switching from a pinned language back to `auto` restores the host language.

Success responses are `{ ok: true, data }`; failures are `{ ok: false, error: { code, message } }` with an appropriate HTTP status. `code` and HTTP status are language-independent; `message` is rendered by the server in the effective interface language. Unknown internal errors always return `INTERNAL_ERROR` with a generic localized message; raw details go only to logs and are never returned.

#### Language negotiation and manual language preference (v0.2.1)

- The client sends `x-dsh-locale` on every request (including GET) to report the **host language**: `zh*` counts as Chinese and anything else counts as English, matching the host's "non-Chinese falls back to English" chain. Old clients without this header are treated as a Chinese host, preserving 0.2.0 compatibility.
- `preferences.language` stores the interface language preference: `auto`, `zh`, or `en`, defaulting to `auto` for old state. `auto` follows DSH; `zh` / `en` pin the language manually. `POST /settings` accepts `language` (an invalid value returns `INVALID_LANGUAGE` without changing any preference), and the returned full preferences object includes `language` plus the current effective language `preferences.locale`.
- Each request resolves the effective language via `service.effectiveLocale(hostLocale)`: the pinned language when set, otherwise the host language reported by this request. `GET /state`, `GET /models`, previews, manual send-to-classifier, error messages, and default copy all use the effective language. The route still passes the host language (not the effective language) to `noteLocale`.
- Requests with the header call `service.noteLocale(hostLocale)`: it computes the effective language from the current preference and writes asynchronously once only when it differs from the stored `preferences.locale`. `preferences.locale` is always the current effective language (`zh` / `en`, defaulting to `zh` for old state); background auto-classification and old-client compatibility read it. While a language is pinned, host reports do not overwrite `preferences.locale`; switching back to `auto` restores the host language reported by that save request (or `zh` when the header is absent).
- When the language changes, automatic classification tasks already in the queue switch to the new effective language; a call already in flight keeps the language it started with. Existing category names, descriptions, and reasons are user / AI output and are never translated.
- Manual "Send to classifier" and "Sort pending" use the **effective language of the initiating request**; background automatic classification uses the persisted effective language. A failure record's `lastError` is stored in the language of that task and is not rewritten when the interface language changes later.
- Manual assignment reasons use the language-neutral value `manual`; the client localizes it ("Manually filed" / "手动归类") and also understands legacy Chinese reason values. Reasons generated by the AI model, category names, and descriptions are user data: they are shown as written and never translated.

### Client (`lib/client.js`)

- Registers `main` (key `session-archive-room`) and `sidebar.panellist` (id `session-archive-room`, order 30, label "Archive Room" / "归档室" by the current effective interface language, archive-box SVG icon). Both slots declare `locale: 'dsh-session-archive-room'`. It does not register `sidebar.workspaces`, so it does not compete with the native sidebar.
- Internationalization (v0.2.1): the client `inject` adds `locale`; inside `ctx.effect` it calls `ctx.locale.register('dsh-session-archive-room', { zh, en })` to register its built-in dictionary and `ctx.locale.bind` to obtain a stable translate function. Each of the Chinese and English client dictionaries has 256 keys; both key sets and placeholder sets are identical, and the English copy contains no Chinese characters. `ArchiveRoomPage` subscribes to the host locale snapshot and re-renders when the language changes. `locale/zh.json` and `locale/en.json` provide the plugin metadata title and description.
- Manual language: `auto` follows the host and `T()` prefers the host's `boundTranslate`; when manually pinned to `zh` / `en`, `T()` ignores host translations and uses the local dictionary directly (requests still report the host language in `x-dsh-locale`, and the server answers according to the pinned preference). On startup the preference is applied from `GET /state`'s `preferences.language`; saving settings applies the `POST /settings` response immediately to the panel, toasts, and date formatting (`formatRelativeTime` also uses the effective language). Unknown preference values fall back to `auto`. If the host provides no locale service, it degrades to the local dictionary, choosing the language from `document.documentElement.lang` / `navigator.language` (and defaulting to English if neither is recognized), without throwing.
- Layout: top bar with title / counts / auto-organize toggle / refresh / settings; left category navigation (All archived, Needs confirmation, Needs sorting, per-category counts, create / manage categories); right side with search, filters, session cards or suggestion cards; a plain-text preview drawer sliding in from the right; settings and category management dialogs; bottom toast. On narrow screens (<= 760 px) the sidebar becomes horizontally scrollable. Light / dark themes are supported using the host's `--dsw-alias-*` variables and `color-mix` derivations.
- Default state: auto-organize is off by default; the top button shows "Auto-organize: off", a banner explains it is off and offers an "Enable auto-organize" button, and unassigned cards suggest sending to the classifier manually or enabling it in Settings. The Settings dialog keeps the normal auto-height modal sizing (max `min(88vh, 760px)`), with a fixed header and fixed Cancel / Save action bar while the middle body scrolls; settings labels and hints are slightly larger (13px / 12px) and the copy is shorter. It contains the interface language select (Follow DSH / Simplified Chinese / English, default Follow DSH; saving switches this panel immediately), the auto-organize toggle, the classification input select (conversation summary / session title only), the digest budget number input (500–30000, enabled only in summary mode, validated client-side with `parseSummaryBudget`), **one classification model dropdown** (follow the host default, or pick an available model returned by `/models`; no text input and no permanent shortcut chips), and a privacy note that changes with the selected input.
- Category drag sorting: dragging a category row directly (no drag handle or instruction hint), insertion indicators before / after a row, and saving on drop (optimistic update, rolled back on failure or refresh); with a category button focused, Up / Down keys also move it one position at a time. New categories are appended at the end.
- Status badges: manually filed, AI filed, needs confirmation, needs sorting, queued, classifying, ignored, category deleted, classification failed, needs reclassification, unclassified. Cards show the workspace, relative last activity time, classification reason / model / confidence, retry hints, and so on.
- Suggestion card: when AI suggests a new category and the name being edited equals an existing category (either initially or after the user edits it), the card clearly says so and offers "Accept and use existing"; accepting sends that category's id. Result toasts use the server response's `created` and `categoryName`.
- The category management dialog syncs its form fields only when the selected category or its server-side name / description actually changes, so background polling does not overwrite in-progress editing.
- Polling: about every 1.1 seconds while the queue is non-empty or a classification is running, and about every 8 seconds when idle; skipped while the page is hidden. It also subscribes to `ctx.workspaces?.list` for debounced refreshes. After a successful action it re-fetches `GET /state`; API errors are shown as a toast in the current interface language and state is refreshed to clear stale views.
- All styles are injected through `<style data-plugin-css="dsh-session-archive-room/archive-room.css">` and cleaned up on unload; scripts register cleanup inside `ctx.effect` and do not pollute globals. Every API request reports the host language as `x-dsh-locale`.

## Installation and loading notes

- `index.mjs`'s `apply` must return `undefined`: Cordis treats a non-function / non-object return value as an effect, and returning `{ service }` once caused an `Invalid effect` that made part of the host fail to load. `test/entry.test.mjs` guards against this regression.
- The plugin registers routes in `ctx.inject(['webServer'], ...)` through `webCtx.effect(() => installRoutes(...))`. It has a cleanup function: on unload it aborts in-flight model calls and clears the queue and timers.
- The entry declares `inject = ['workspaceRegistry', 'sessionQuery']`; the model, default model, and webServer are obtained via `ctx.get` at runtime.
- `package.json`'s `dsh` field declares `bundle.patch` (`cordis.patch.yml`) and the web client (`lib/client.js`, injecting `dsh-client-runtime`, `dsh-client-ui-workspace`, `dsh-client-locale`); `exports` exposes `./locale/*.json`.

## Optional integration with the host sidebar

This repository contains only the Archive Room plugin. The optional companion fork of the session manager plugin (distributed separately) adds:

- removal of the "show archived sessions" toggle and the branch that automatically shows archived rows; `rowsForWorkspace` hides archived rows by default and search excludes archived sessions (the old toggle fallback is kept only when an old host has no `layout.selectPanel` at all);
- the last item in "More actions" becomes "Archive Room", calling `ctx.get('layout')?.selectPanel('session-archive-room')`; when locating the current session, if it is archived and Archive Room is unavailable, it only prompts to restore first;
- keeps the active session tree, folders, tags, drag sorting, manual order, and the folder mapping of archived sessions (so they return to their original place after restore).

Without that fork, Archive Room itself remains fully usable.

## Design references

After surveying open-source implementations, no existing package combined "standalone archive page + AI classification of archived sessions + on-demand category creation", so this plugin was implemented from scratch against the actual DSH 0.4.0-rc.2 interfaces. It borrows public ideas for interaction and policy from:

- Archive page interaction: `@jiangdaoli/dsh-archived-sessions` (MIT, npm), `Earnest02522/dsh-archive-manager` (MIT), `TOBYCAI/dsh-sessions-manager` (MIT), `HuangLM03/dsh-plugin-session-archive` (MIT).
- AI classification: the "separate suggestions from assignments, manual lock, bounded retries" skeleton from `CleverYyt/dsh-session-categories` (MIT), and the confidence-threshold / low-confidence-fallback idea from `619025226-lab/dsh-auto-workspace` (MIT).
- `RickyL-2000/dsh-workspace-topics`: license could not be confirmed, so only the product idea of "low confidence stays pending + manual protection" was borrowed; no code was used.
- Karakeep's idea of constraining similar-item tags, and the archived-session / manual-first product ideas of LibreChat and Chatbox, as reference.

## Verification record

- Automated tests (2027-01-01, v0.2.1): `npm test` passed 85/85 (entry, state and storage, digest, classifier, model calls, service layer, routes, i18n module, client pure functions, `findSameNameCategory` / `parseSummaryBudget`); `npm run check` passed for `index.mjs` and `lib/*`. New language-related cases cover: `normalizeLocale` inputs, consistent 122-key server and 256-key client zh/en dictionaries and placeholders, nested message params and fallback, localized errors and diagnostics, English error responses with unchanged `code` and status, missing header staying Chinese without overwriting preferences, `preferences.locale` defaulting to `zh` for old state, `preferences.language` defaulting to `auto` for old state and rejecting invalid values, category name 48 / description 240 boundaries, English classification prompt and field contract, title-only mode sending no conversation text, English digest labels / truncation markers and cross-language fingerprint equality, manual classification using the request language, background auto-classification using the persisted language, failure text stored in task language, `noteLocale` writing only on change, a pinned language not being overwritten by host reports, switching back to `auto` restoring the host language, `INVALID_LANGUAGE` validation, background auto-classification using English prompts and an English digest while manually pinned to English, manual reason `manual`, client `locale` injection and dictionary registration, manual language overriding panel and date formatting while requests still report the host language, English fallback, degradation without a locale service, and no Chinese string literals outside the client dictionary.
- Server test coverage: AI off by default (manual move and manual send-to-classifier work; auto-classification only after enabling), title-only mode sends no conversation text, configurable digest budget reflected in the prompt, switching input / budget not rerunning existing assignments, auto assignment / thresholds and confidence, auto-create and same-name normalization, low-confidence suggestions and acceptance (edited create, same-name reuse, explicit category rejection), needs sorting and `requeueInbox` (including skipping in-flight sessions), ignore holds and manual retry, stopping after 3 backoff failures and resetting on manual retry, category deletion returning to needs sorting with a hold, merge migration preserving origin, category reorder persistence / concurrent additions appended / duplicate and unknown ids rejected, restore races, manual-move races, requeue races (active cancellation not counted as failure), discarding in-flight automatic results when auto-organize is turned off, re-archiving reuse / reclassification on content change, subagent / empty / missing-log diagnostics, persistence across restarts, input validation and settings (including classification input / budget boundaries and old-state defaults), and all new locale behavior listed above.
- Route test coverage: owner, same-origin, proxy-rewritten Host, code-shell origin, custom request header, JSON Content-Type, invalid / oversized / non-object bodies, method and path decisions, endpoint dispatch, business error mapping and localization, `x-dsh-locale` normalization and language reporting rules, missing-header compatibility, effective language resolved by `effectiveLocale` (pinned preference first, host header only reports the host), fallback to the host when reading preferences fails, `settings` passing through `language` and the host language, prefix registration and disposer.
- Client test coverage: bundle loading and cleanup, only `main` and `sidebar.panellist` registered, `locale` injection and dictionary registration / switching, style injection and cleanup, Chinese and English relative time / confidence / status badges, manual language preference overriding panel copy and date formatting while request headers still report the host language, switching back to `auto` following the host, unknown preferences falling back to `auto`, view filters and search, category drag / keyboard sorting pure functions, suggestion card key changes, same-name category detection, digest budget input parsing, request language headers and fallback, localization of legacy manual reasons, dictionary key and placeholder consistency, no Chinese string literals outside the dictionary, the settings dialog structure (a normal-height modal with a fixed header and action bar and an independently scrolling body, so Save never scrolls away), the model selector rendering only a single dropdown with no permanent shortcut list, and the category navigation having no drag handle or hint while the whole row remains draggable and a focused category button supports Up / Down sorting.
- Offline layout preview (2027-01-01, not the real host): a headless Edge render of the settings dialog at 1280×720 confirmed that the title header and the Cancel / Save action bar remain visible on screen while the body scrolls independently, with Save not covered by form content. Language switching and the dialog appearance in the real host still await confirmation after the upgrade.
- Real-host verification (DSH 0.4.0-rc.2): the 2026-12-30 Chinese release check confirmed the standalone Archive Room page, counts and search, plain-text preview drawer, settings toggle and model, accepting / ignoring suggestions, manual move, create / rename / merge / delete category, restore, category drag sorting, `GET /state`, auto-classification (including AI category creation), and pending suggestions on real archived data. The v0.2.1 interface copy, error output, language fallback, and bilingual prompts are covered by the automated tests above. On 2027-01-01 the owner confirmed that manual interface-language switching and saving work after the restart. This round's removal of the drag handle and the slimmer settings dialog (normal height, model dropdown) are covered by automated tests and the offline layout preview; their real-host appearance still awaits confirmation after the upgrade.

## Known limitations

- No vector search / embeddings, permanent deletion, importing tags from other plugins, or full Markdown preview (by design).
- Classification quality depends on the chosen model and category descriptions; low-confidence results are only suggestions for user confirmation.
- Single-machine local state, no multi-user or cloud sync.
- Written for DSH 0.4.0-rc.2; the host is a release candidate and interface changes may require adaptation.
