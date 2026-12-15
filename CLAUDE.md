# CLAUDE.md

Guidance for Claude Code and other coding agents working in this repository. Prefer
executable sources over prose: `package.json` for commands, `.github/workflows/deploy.yml`
for release order, `infra/` for AWS resources, the environment root's `web_secret_keys` /
`mcp_secret_keys` for ECS secret keys, `.env.example` for value semantics.

## Project State

Re-derive from disk before assuming otherwise; check the actual files before assuming a
command works.

<!-- Generated from the platform template. Record here: what is built and verified
end-to-end, what is a shell, what is deliberately out of scope and why. Also record the
decisions Play 13 asks for: the MCP_SERVER_TOKEN choice, which scopes replace
DATA_READ / REPORTS_READ and the default grant, and who owns deployment, data and UI. -->

## Human Activation Gate Policy

Specialized agents under `.claude/agents/` are **locked by default**. Before invoking,
delegating to, or performing work assigned to one, Claude must require the user to run that
agent's activation command manually and paste the complete output here. The mechanics are
the `activation-gate` skill; the evidence each agent needs is in its own definition.

Claude must not run an activation or exit command on the user's behalf, simulate or infer
its output, accept "it passed" without the output, substitute another command, reuse a
PASS across tasks, or treat tool access as authorization. Human evidence is authoritative;
the gate exists so a human interacts with the development environment. The sequence is:
name the agent → state LOCKED → show the command → stop → validate the paste → reply
`GATE PASSED — <AGENT> ACTIVATED` or `GATE FAILED — <AGENT> REMAINS LOCKED` → work → exit
gate → `<AGENT> COMPLETE`. The same protocol governs the plays under `playbook/`.

## Agents and skills

Six agents (`architect`, `developer`, `reviewer`, `test-engineer`, `security-reviewer`,
`devops-engineer`) and eleven skills (`activation-gate`, `implement-feature`,
`create-api-endpoint`, `database-change`, `debug-issue`, `write-tests`, `review-pr`,
`security-review`, `deploy-check`, plus the third-party `impeccable` (UI design, pinned in
`skills-lock.json`) and `playwright-cli` (browser automation)). Agents are *who*; skills are *how*. There is no
orchestrator agent by design. Use a subagent when work can run independently, isolated
context is valuable, specialist expertise is needed, or workstreams run in parallel. Do not
use one for trivial edits, single-file changes, simple searches, or tightly sequential work
that needs shared context. Claude instructions guide behavior; CI, branch protection and
required PR review enforce policy.

## Where to start

- `playbook/README.md` — the run books. Play 04 is local development; Plays 05–12 stand up
  AWS, UAT and production; Play 14 is day-two operations. Follow them rather than
  improvising, and paste the evidence each play asks for.
- `infra/README.md` — Terraform runbook. **Read before touching any AWS resource.**
- `SECURITY.md` — non-negotiables.
- `PRODUCT.md` (who LeaCo AI is for and what it must do) and `DESIGN.md` (the visual system,
  direction A "Overview") — read both before any UI change.

## Environments

Both are AWS ECS Fargate, both defined in Terraform, both running the same image SHA
promoted from one to the other.

| | Production | UAT |
|---|---|---|
| URL | `https://leaco.launchpadinc.org` | `https://leaco-uat.launchpadinc.org` |
| Cluster | `leaco-cluster` | `leaco-uat-cluster` |
| Services | `leaco-web`, `leaco-mcp` | `leaco-uat-web`, `leaco-uat-mcp` |
| Secret | `prod/leaco/app` | `uat/leaco/app` |
| Terraform root | `infra/environments/production` | `infra/environments/uat` |

## Commands

- `pnpm install --frozen-lockfile` — `postinstall` runs SvelteKit sync and `prisma generate`; needs `DATABASE_URL` present (placeholder ok).
- `pnpm dev` / `pnpm run build` / `pnpm run preview` / `pnpm run start`.
- `pnpm run check` — svelte-check. **The primary correctness gate.** There is no linter.
- `pnpm run test:unit` — vitest, `tests/unit/`. Covers the LeaCo data rules (`src/lib/leaco/`) only; there are no route, auth or UI tests yet. The known-good-figures suite needs gitignored `data/private/daily_parsed.json` and skips without it (including in CI). Use `pnpm run test:unit`, not `pnpm exec vitest`, which fails to load in this repo.
- The LeaCo dashboard is the **signed-in home page** (`/`, under the normal app header; `/dashboard` redirects there). Its map is a fixed overview (`OpsMap` with `overview`): property outlines and names, each lease's wells and injectors and LeaCo's map-file land, with no zoom, pan, search or Layers panel and nothing to click but a property outline; picking a property (card or outline) flies to it, picking it again or clicking empty map goes back to all (while a fly animates, the background tiles stay fixed to those in view plus the destination's, so the USGS server isn't asked for every zoom level passed through; the overview also prefetches each property's tiles a couple of seconds after it settles, and a card's on hover or focus: `fitBounds`/`prefetchProperty` in `OpsMap.svelte`), and single wells (smaller flags, old `/?asset=` links) open on `/map`. It has two modes. **Report mode** (local, when gitignored `data/private/` exists): the daily reports plus a live Amplified panel. **Amplified mode** (UAT/production, or locally with `LEACO_KIT=off`): built entirely from the Amplified API (oil, produced water and water injected from the lease ledger; wells running from each producer's `measured_daily_runtime`; injectors taking water from each injector's `daily_injected_volume`), with public NM OCD fields from `src/lib/leaco/reference/` filling locations; anything neither provides is shown as missing, never estimated (`src/lib/leaco/ops/fromAmplified.ts`). No page reads the Dropbox daily reports any more (the `/reports` page was removed); the loader `src/lib/server/leaco/dropboxReports.ts` and parser `src/lib/leaco/reportText.ts` remain, unused, for a later notes/documents feature. The connector (`src/lib/server/leaco/amplifiedSync.ts`) pulls all Amplified wells and leases plus the injectors' casing sensors (~21 GET requests), keeps them in server memory and refreshes them on a 15-min server timer started from the `init` hook in `src/hooks.server.ts`; it needs `AMPLIFIED_API_KEY` in **`web_secret_keys`**.
- `pnpm run amplified:sync` pulls the same data locally (cached in `data/private/amplified/live.json`). `pnpm run reference:build` regenerates the committed public reference (`wells.json`, `layers.json`, `public-records.json`) from `data/private/`; it copies only public state-record fields and public map layers. `public-records.json` (the map's "Public records" layers, ~0.7 MB) is imported as a `?url` asset and fetched only when one of those layers is on; LeaCo's own map-file layers (Winkler Ranch boundary and planned features, Oncor, ONEOK) are never committed: in report mode they come from `data/private/`, and in Amplified mode from the KMZ placemarks the Dropbox document sync stores (`DocumentPlace`), read by `src/lib/server/leaco/landLayers.ts` (re-read every 5 min) and sorted into layers by `landFromPlaces` (`src/lib/leaco/ops/landPlaces.ts`, same name rules as the local files; newest KMZ wins a duplicate). A new or edited KMZ in Dropbox reaches the deployed map within one sync plus 5 min. The XRI supply area comes from a contract, not a KMZ: the contract names township T26S R37E, and Amplified mode draws that township's public BLM survey outline from the committed `src/lib/leaco/reference/xri-supply.json` (`XRI_SUPPLY` in `fromAmplified.ts`, kept by `withLand` when the land refreshes). The map's Layers panel groups layers by property (`LAYER_GROUPS` in `src/lib/leaco/ops/layers.ts`; each operated lease has its own `<lease>_area`/`_wells`/`_inj` layers, and an old saved choice using `areas`/`wells`/`injectors` is migrated by `parseLayerState`), with a "Show land" filter by holding (owned, surface use, planned, operated: `holding` in `properties.ts`, saved under the `ops-land-filter` storage key); every line and area style comes from `src/lib/leaco/ops/mapStyle.ts` (rules in `DESIGN.md` → Map). LeaCo's land from its own map files (owned fee surface, surface use agreements, leases, rights granted, access/ROW, planned, possible acquisitions) comes from the KMZ files or folders an admin lists in Admin → Map (`AppSetting` `map.sources`, audited as `map_sources_set`; the paths name client folders, so they are never committed). Admin → Map is one screen with no long scroll: a summary line (on the map, suggested, not on the map, how many Claude has checked), one file list switched by tabs (Suggested · On the map · Not on the map · Set aside · Ignored) with shared filters (name or folder, property, kind of land, when it changed) and grouping (by kind of land, property, or none), and a side column holding the preview (docked beside the list on desktop, a bottom sheet on phones). "Not on the map" lists map files newest first (files of only pins behind a switch, "New" since this browser last looked); each file is tagged with the kinds of land and properties it holds, by the map's own sorting rules (`fileLand`, `src/lib/leaco/ops/mapFileLand.ts`, from placemark names and KML folders, no coordinates); files can be ticked, several at once, to preview and add or take them off in one save, or to ignore or undo them together (the actions take `documentId` repeated; one audit event per file); the screen previews any change before it is saved: `/admin/map/preview` (one `path` or several, up to 100) runs `landDiff` (`src/lib/leaco/ops/landDiff.ts`, the same `landAreasFromPlaces` on the saved list and the changed one) and `LandPreviewMap` draws what is added, replaced (the same area from a newer or better-placed file) or removed. Who may change the list is `requireMapManagerApi` in `src/lib/server/auth/guards.ts` (`MAP_MANAGE`). The **Suggested** tab (Claude's suggestions): every 15 min (timer started from `init`, `startMapSuggestSchedule`; "Check now" runs it at once) up to 10 map files with outlines that aren't on the map and have no `MapFileSuggestion` for their current content hash are judged, newest first, by Claude (`claude-sonnet-5-5`, low effort, key `ANTHROPIC_API_KEY`, web only; `src/lib/server/leaco/mapSuggest.ts`, pure facts and reply checks in `src/lib/leaco/ops/mapSuggest.ts`) as LeaCo land, not sure, not land or an older copy of a file on the map, with a one- or two-sentence reason. Claude gets file, folder and placemark names, descriptions, shape counts, how the map would file the shapes and which ones the map already draws from another file; never coordinates (LeaCo agreed to this, Dec 2026). An admin previews and adds (the same `setMapSources`, which marks it ADDED) or ignores it (not suggested again unless the file changes; Undo); taking a file off the map marks it ignored. Audit actions `map_source_suggested` (count), `map_source_added`, `map_source_ignored`, `map_source_unignored` (file id only, never the path). **Prospects**: on the "On the map" tab an admin marks a file as a prospect (a place LeaCo may buy; `AppSetting` `map.prospects`, exact file paths, audited as `map_prospect_marked`/`_cleared` with the document id). Every shape in it becomes a possible acquisition on one layer named for the file in the map's Prospects group (`land:x-prospects:possible-<file>`), with its own "Prospects" option in Show land (holding `prospect`; no longer counted as planned). Possible acquisitions, marked or found by folder name, are sent only to people with `PROSPECTS_READ` (`canSeeProspects` in `guards.ts`): `loadLand` keeps two copies with separate versions, and `withoutProspects` (`landPlaces.ts`) is what everyone else gets, on the home page, `/map` and `/dashboard/land`. `landAreasFromPlaces` (`src/lib/leaco/ops/landAreas.ts`) sorts each placemark by its KML folder, deepest first (or a single-kind file's name, then the Dropbox folder the file sits in, e.g. `LeaCo SUAs`; a `LeaCo <name> Surface` folder is owned surface), files it under a property by name, merges a placemark's parts and duplicate copies across files, and skips what the fixed Winkler layers draw; an unrecognised folder becomes its own `land:<group>:other-…` layer, off by default. These layers are dynamic (`land:<group>:<kind>` keys in the layer state, `layerGroupsWith` builds the panel). `loadLand` (`src/lib/server/leaco/landLayers.ts`) re-reads every 5 min and fingerprints the result; the home page and `/map` ask `/dashboard/land?v=` every minute and download the land only when it changed, and `/map` also re-reads the Amplified copy each minute, so neither page needs a reload. `pnpm run amplified:probe` saves raw sample responses. Since Nov 2026 the Amplified API also returns injected water (per injector and per lease), run/stop history, timer settings, pumper notes, the problem-well list, meters and coordinates, and uses LeaCo's ID scheme (`MLM-204-INJ`): the dashboard links wells to `wells.json` by the permanent numeric `amplifiedId`, and the MCP tools take names, leases and fields from response metadata (`src/lib/server/amplified/catalog.ts`), never from the ID text. Since #35 the dashboard (Amplified mode) takes all its numbers from the API; the daily reports no longer feed it. Its day-by-day figures are complete UTC days only. Today's partial day (water injected so far, a running total until midnight UTC; oil, produced water and runtime exist only once the day closes) is kept apart in `LiveSnapshot.today` and shown only as a "Today so far" note while it is still the current UTC day and the selection ends on the latest day (`todayToShow` in `src/lib/leaco/ops/live.ts`). Injectors have no `tubing_pressure`/`casing_pressure` (Amplified returns them Bad): their pressure is `injection_pressure`, and their casing pressure is the `static_pressure` of the stand-alone sensor *meter* `MLM-<n>-CHP` matched by well number (`src/lib/leaco/ops/injectorPressure.ts`; `MLM-294-CHP` is held as unconfirmed for 204 until Amplified confirms). Daily average injection pressure comes from raw minute points (Amplified has no server-side averaging), read in small capped requests newest-first and carried over between syncs, so after a restart the 30 days fill in over a few syncs.
- `pnpm run dev:session` then `pnpm run test:e2e` — Playwright screenshots of the dashboard (home page) at 1440 px and 380 px, failing on console errors (`tests/e2e/`, output in gitignored `.playwright/`). `dev:session` signs in a role-less test user by writing a session row to the **local** database; it refuses any non-localhost `DATABASE_URL`. Local only; not in CI.
- `BUILD_TARGET=docker pnpm run build` — the `adapter-node` output ECS runs. A plain build only exercises `adapter-auto`. Keep both paths.
- `pnpm run test` — **not a test suite**: environment/DB diagnostic. Validates `DATABASE_URL`'s structure (shared rules with `scripts/fix-secret-database-url.sh`) before connecting.
- `AppSetting.value` is `text` (migration `widen_app_setting_value`) so a setting can hold a list.
- `pnpm run db:deploy` — apply committed migrations. `db:migrate` is `prisma migrate dev`, only for authoring against a database you own. After schema edits: `db:format`, `db:validate`, `db:generate`. **Read every generated migration:** `prisma migrate dev` misreads the generated `DocumentPage.searchVector` column and adds `DROP INDEX "DocumentPage_searchVector_idx"` plus an `ALTER COLUMN ... DROP DEFAULT` that fails. Delete both statements before applying (see `20261125215236_add_leaco_issues`).
- `pnpm run mcp:dev` — standalone MCP server on port 3001, matching the deployed two-service shape.
- `pnpm run documents:ingest [-- --dry-run | --force] [--verbose]` — incremental sync of the Dropbox folder (Play 03b, ADR 0003) into the `Document*` tables: new and changed files by content hash, renames/moves update the path only, vanished files marked `REMOVED`. Reads PDF, Word (`.docx`, and old `.doc` via `word-extractor`, both kind `DOCX`), email (`.msg`, and `.eml` via `postal-mime`, both kind `MSG`; readable attachments become their own documents), KMZ, spreadsheets (`.xlsx`/`.xlsm`/`.csv`, and old `.xls`/`.xlsb` via SheetJS from its CDN tarball (the npm `xlsx` is outdated), kind `SPREADSHEET`: one page per sheet, or per run of a long sheet's rows, each headed `[Sheet: <name>]`; date-formatted cells become ISO dates; a sheet over 32 MB of XML is skipped) and PowerPoint (`.pptx`, kind `PRESENTATION`: one page per slide headed `[Slide N]`, speaker notes after `Notes:`; old `.ppt` is not read); scanned PDFs are `NO_TEXT`, and are read by OCR (AWS Textract, `src/lib/server/documents/ocr.ts`) when `OCR_BUCKET` is set: the scheduled sync gets it from Terraform (`ocr_enabled`, module `ocr.tf`: a private bucket expiring objects after a day, Textract and that bucket on the task role; UAT on, production off), each scanned PDF goes through OCR once (`Document.ocrAt`; a file over `OCR_MAX_PAGES`, default 200, is left `NO_TEXT`), OCR text carries an `extractionNote`, and an OCR error leaves the file to retry on the next run. A stored file whose kind changes (a type the sync now reads) is read again on the next run even if its content is unchanged. Scope comes from the secret: `DOCUMENTS_INCLUDE_FOLDERS` (JSON array of folders under the root; unset = all; an entry starting with `!` excludes that folder instead, map files included, and the next run **deletes** whatever was stored from it, text and attachments too (`purgeExcluded`), so sensitive folders (personal, payroll, tax, banking, receipts) leave nothing behind; excluded folders are also left out of `document_source_browse`) and `DOCUMENTS_MAX_FILE_MB` (default 50; larger files are recorded, never downloaded). KMZ/KML files are always in scope wherever they are; a stored file that leaves scope is marked `REMOVED`. The folder list names the client's folders, so it is never committed (`src/lib/server/documents/plan.ts`). Deployed, it runs from EventBridge Scheduler (UAT: hourly, pinned in `infra/environments/uat/main.tf`; module default every 15 min; Play 14 section L), or by hand as a one-off ECS task on the MCP image (`scripts/ingest-documents.ts`). A KMZ placemark with several shapes (`MultiGeometry`, e.g. a pad's point and outline) is stored as one `DocumentPlace` per part; files stored before that change need one `--force` run to pick up the missing parts. Runs never overlap (`ALREADY_RUNNING`, exit 3). Each run applies renames/moves/removals first, then reads new and changed files for at most 45 minutes (map files first, then smallest first) and leaves the rest to the next run (`remaining=` in the log), so a big backlog is worked through over several runs. Each file is read in its own worker thread (`extractIsolated`, `src/lib/server/documents/isolated.ts`; 1 GB heap, terminated after the file or on the 5-minute timeout), so a file too large to read fails alone and its memory is released; reading in the main thread was killed by the container (exit 137) after a few hundred PDFs. A file is also marked FAILED before it is read, so if the process still dies on it the next run moves past it (retried when it changes, or with `--force`). A map holding more than 32 MB of KML (`KML_MAX_BYTES`) is recorded as not read, checked before it is inflated. A run left RUNNING is closed as stale after 90 minutes. The scheduled task runs at 1 vCPU / 2 GB (`ingest_task_cpu`/`ingest_task_memory`, RunTask overrides), larger than the mcp service. The `document_source_changes` MCP tool does the same diff read-only; `document_find` lists stored files by words in their path and by readability (every scanned, unsupported or failed file by name), and `document_source_browse` lists every Dropbox file and folder by name, including folders outside the sync scope (names only, cached 5 min). Search, get and find results carry `versions` (`src/lib/server/documents/versions.ts`): other versions in the same folder (same name apart from dates and words like draft, redline, clean, executed), identical copies anywhere (same content hash), the version word in the name, and Dropbox conflicted copies; matched by name, computed per request, nothing stored. In Git Bash, run `scripts/dropbox-auth.sh` as-is (it sets `MSYS_NO_PATHCONV=1`).
- `pnpm run template:check` — zero-hit gate for placeholders, stray identifiers and email addresses.
- `./scripts/smoke-test.sh <base-url> [--skip-redirect] [--db-check <path>]` — the pipeline's promotion gate.

CI gates, in order: `db:validate`, `check`, `test:unit`, `build`. Before pushing also run
`BUILD_TARGET=docker pnpm run build`; CI does not exercise the adapter the containers run.

## Architecture

Four boundaries: **SvelteKit** (UI, server routes, auth boundary), **Prisma + PostgreSQL**
(typed schema, canonical storage), the **MCP server** (read-only tool access), and
**connectors** (source-specific clients following one source → storage → MCP → interface
contract).

- `src/lib/server/mcp/handler.ts` is the shared MCP protocol/auth implementation; it
  imports no domain code and reads env through `process.env` (never `$env`, which the
  standalone process cannot resolve). Tools are the list in `src/lib/server/mcp/tools.ts`.
  A tool returns JSON (one text block). Both entry points pass `mcpInstructions` (from
  `tools.ts`) to `createMcpHandler`, which sends them to clients at connect time; today they
  are the document citation rules (cite file, folder and page with a verbatim quote under
  each claim). Document tools (`src/lib/server/documents/tools.ts`) require the
  `documents:read` scope, which is never the default and must be granted per user.
  `src/routes/api/mcp/+server.ts` is a same-origin fallback; production-equivalent MCP runs
  from `src/mcp-server/index.ts` on port 3001 and serves only `/health` and `/api/mcp`.
  `Dockerfile.mcp` runs through `tsx` and must `COPY` every directory the tools import.
- The ALB routes exact path `/api/mcp` to `mcp` and everything else to `web`. OAuth
  discovery, authorization, consent and token routes stay in SvelteKit.
- **MCP authorization** accepts three principals: a scoped `AgentToken`, a user
  `McpAccessToken` from the OAuth flow, or the legacy `MCP_SERVER_TOKEN` (unrestricted;
  see Play 02 step 4 for the required decision). For OAuth tokens the *effective* scope is
  computed live in `getActiveScopes` (`src/lib/server/mcp/scopes.ts`) as the intersection
  of the token's scopes and the **union** of the user's active `McpUserScopeGrant`s and any
  `McpScope` granted through an active `GroupMembership`, so revocation (direct or via a
  group) applies on the next request. Tools register unconditionally; `guardedToolResult`
  is the gate. This union must never be cached.
- Scopes are the `McpScope` enum plus one map in `src/lib/server/mcp/scopes.ts`. Adding a
  scope is those two edits (plus a migration); the admin UI and discovery follow.
- What a person may *do* on the site is a deliberately separate `SitePermission` enum
  (`USERS_MANAGE`, `GROUPS_MANAGE`, `AGENTS_MANAGE`, `CLIENTS_MANAGE`, `ACTIVITY_READ`,
  `CONTRACTORS_READ`, `CONTRACTORS_MANAGE`, `CONTRACTORS_TEXT`, `ISSUES_MANAGE`, `MAP_MANAGE`,
  `PROSPECTS_READ`; labels and Admin's screen map in `src/lib/server/auth/permissions.ts`),
  never wire-mapped and never added to `allScopes` — it must not reach OAuth discovery or
  `/mcp/consent`. Its only source is an active `GroupMembership` on a `Group` holding a
  `GroupPermissionGrant`; there is no per-user permission grant. Groups hold site permissions
  **only**: data access (`McpScope`) stays a per-person grant on the Users screen, so there is
  no `GroupScopeGrant` and `getActiveScopes` is unchanged (a deliberate departure from ADR
  0002). Checks are `hasPermission`/`requirePermissionPage`/`requirePermissionApi` in
  `src/lib/server/auth/guards.ts` (there is no `isAdmin`); the session loads memberships on
  every request, so a change applies on the next page load. `Group.isSystem` marks the
  protected Admin group (`grp_admin`, every permission; undeletable, its
  `GROUPS_MANAGE`/`USERS_MANAGE` grants irrevocable, never left with zero active members, you
  can't remove yourself — guarded in `src/lib/server/auth/groups.ts`, audited as
  `protected_group_guard_blocked`, and by two Postgres triggers created in the
  `add_group_permissions` migration). `INITIAL_ADMIN_EMAIL` is a standing break-glass: on any
  sign-in it rejoins an empty Admin group (`ensureBootstrapAdmin`, `bootstrap_admin_self_heal`).
  `Role`/`UserRole` remain in the schema, unread, until the separate `drop_legacy_roles`
  migration. See `docs/decisions/0002-group-based-access-control.md`.
- **Issues** (`/issues`, `/issues/rules`; direction A phase 2): `LeacoIssue` rows are opened, refreshed and resolved from the data by `refreshIssues` (`src/lib/server/leaco/issues.ts`), on the 15-min schedule from `init` and started in the background (never waited for) when the Overview, Map, Wells or Issues page loads (throttled to once a minute). Pure logic is in `src/lib/leaco/issues/`; an issue is only resolved when its source was read in that run. Everyone signed in can see issues; only people with `ISSUES_MANAGE` change status or rules, and every change is an `AuditEvent` (resource `LeacoIssue` / `LeacoIssueRule`). The Overview hides archived and contractor-sent issues. Besides well and injector rules there are lease and tank rules from Amplified: **oil spike** (a lease's day more than N× the median of the 14 days before, at least 20 bbl above, in the last 3 complete days; key `LEASE:<id>`) and **overfull tank** (a tank above N% of capacity, read by the sync into `LiveSnapshot.tanks`; above 100% means a bad gauge or tank setup; key `TANK:<id>`). Only well keys link to a well page (`isWellKey`). The **dormant** rule (`well_dormant`, default 30 days, max 30 because the per-well daily series holds 32) treats a well with no runtime, or an injector with no water taken, on any day of the window as off on purpose (a window with no readings counts as not running only when the device has not checked in since before the window, since a long-shut-in well's device often goes silent too, while a well whose reply simply failed is left out: the sync leaves its `daily` undefined; except an injector with no volume reading that still shows at least 100 psi, which may be taking unmetered water): it raises no issue of any kind, offline, ticket and note included, so it leaves the Issues page (state notices excepted: the state still expects an answer), while the Wells list notes it "Off N+ days" (with any open ticket) and its well page says it is treated as off on purpose (`dormantNow` in `src/lib/server/leaco/issues.ts`, `wellRows`'s `dormant`), and its open ones close with the audit reason "not run for N days; treated as off on purpose" (`retire` in `planReconcile`). The Issues page shows one box per property (`groupByLocation`), with `?loc=` for one property alone. A link to one issue is `/issues?issue=<id>` (`issueHref`, `src/lib/leaco/issues/link.ts`): it opens the issue's tab, expands, marks and scrolls to its row, and `&assign=1` or `&archive=1` opens that panel too (if the viewer may), then is dropped from the URL so a reload doesn't reopen it; a gone or filtered-out issue gets a banner. The well page's open-issue box links there: **Assign contractor** (`CONTRACTORS_TEXT`) and **Archive…** (`ISSUES_MANAGE`). An issue becomes Contractor sent only by assigning a contractor (there is no "Mark contractor sent"). **State notices** (`VIOLATION`, rule `violation_notice`) come from the stored documents, not the dashboard: `loadNotices` (`src/lib/server/leaco/violationNotices.ts`, read at server start and re-read every 5 min in the background, serving the previous copy meanwhile; the issue check waits for a fresh one; it also keeps every file's letters for the descriptions under file names, so the Documents tabs run no text search) reads every page holding "Corrective Action Due", `parseNotices` (`src/lib/leaco/issues/notices.ts`) takes each letter addressed to LeaCo (the state's well files also carry letters to earlier operators) and its `[API] WELL #NNN` blocks, inspection number, violations and due dates; one issue per well (key `NOTICE:<api>` for a well not in `wells.json`), listing each violation, overdue ones marked. It closes by itself once a response names the inspection number: a file with "response" in its name or a reply email not from the state (`isResponse`); every notice on file in Dec 2026 is already answered. Issue text is visible to everyone signed in; the "see the notices" link shows only with `documents:read`.
- **Text contractor** (Issues page; sending, drafting and picking the report need `CONTRACTORS_TEXT`, reading threads and photos `CONTRACTORS_READ` or `CONTRACTORS_TEXT`): someone texts an issue to a contractor through Twilio (`src/lib/server/sms/twilio.ts`, plain fetch; keys `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_MESSAGING_SERVICE_SID` or, for testing, `TWILIO_FROM_NUMBER`; the service wins when both are set; "Twilio trial mode", a switch on Admin → Texting (`CONTRACTORS_MANAGE`) stored as the `AppSetting` row `texting.trial` (`src/lib/server/settings.ts`, audited as `texting_trial_on`/`_off`), is for a Twilio trial account, which accepts only a template name such as `sms_appointment_reminders` as the body: it adds a "Use trial template" button and sends that body bare, `trialTemplate` in `twilio.ts`). The description is drafted by Claude (`claude-sonnet-5-5`, `src/lib/server/dispatch/draft.ts`, key `ANTHROPIC_API_KEY`) from `buildFacts` (`src/lib/leaco/dispatch/facts.ts`: the issue, the rule that flagged it, the last 3 complete days), falls back to a fixed template on any failure, and is always editable; the location, Google Maps link, "reply here" and STOP lines are added by code (`message.ts`), never by Claude. The Issues page's **Assign** panel (an issue's "Assign contractor", or "Assign together…" on up to 5 picked issues; `assignJob` in `src/lib/server/dispatch/jobs.ts`, pure parts `src/lib/leaco/dispatch/assign.ts`) shows each contractor's open jobs, usual reply time and past jobs at the property, when it's needed (`WorkOrder.neededOn`, a calendar day: Today and Tomorrow buttons or a date picker, today or later and within a year, "today" being the day in New Mexico, `leaseToday` in `src/lib/leaco/dispatch/message.ts`; code adds a "Needed: …" line to the text, e.g. "Needed: tomorrow (Wed, Dec 16)"), and Claude's draft for the whole trip; it assigns and texts, or assigns without texting (`texted = false`, audited `issue_contractor_assigned`). Issues assigned together are one trip: one text, `tripId` = the first job's id, which holds the text and the replies, so a trip is one choice in "Which well?". A contractor-sent issue's row shows "Assigned to …" (`assignedTo`). Each assignment is a `WorkOrder` with `JobEvent`s (the thread); the contractor's replies come to `/api/sms/inbound` (public, `X-Twilio-Signature` checked against `MCP_OAUTH_ISSUER_URL`), are filed to their one open job or after a "Which well?" text, and the first reply becomes the repair report (admins can pick another). Unread replies show as "New reply" on the issue and a count on the header's Issues link. Contractors have their own page, `/contractors` (a header link, after Issues; `src/routes/contractors/`; the old `/issues/contractors` redirects there): `CONTRACTORS_READ` or `CONTRACTORS_MANAGE` opens it, and people with `CONTRACTORS_MANAGE` add, edit and remove contractors there (actions `addContractor`/`editContractor`/`removeContractor`; a changed number needs a new consent record; only never-texted contractors can be removed); the Assign panel's "+ New contractor…" adds one too. Each contractor shows a **status** there and on their Assign panel card: Available, On a job, Hasn't replied (a texted job with no reply yet; a reply waiting on "Which well?" counts as one) or Replied STOP, with which job and since when (`availabilities`, `src/lib/leaco/dispatch/availability.ts`; read by `contractorAvailability` in `jobs.ts`; chip `ContractorStatus.svelte`). A job counts while its issue is Contractor sent and it is the issue's latest assignment, since work orders are never closed: resolving, archiving or bringing back the issue frees the contractor, and "Assign again" moves the job; a trip counts once, and a job assigned without a text counts as on a job. The Assign panel picks an available contractor first and says so when the one picked is busy or hasn't replied; if the status can't be read, none is shown rather than "Available". Each contractor has a page, `/contractors/[id]` (`CONTRACTORS_READ` or `CONTRACTORS_MANAGE`; linked from the list's name, the Assign panel's "View" and a thread's "To …"): their status and current jobs, every job they've had with how each issue ended (in progress, resolved, assigned again, archived, back on the open list; `jobsFromOrders`/`outcomeOf` in `src/lib/leaco/dispatch/history.ts`) and, for those who may read threads (`canSeeContractorThreads`), each job's own text thread (a trip is one thread, `jobKeys`; the current job's open, earlier ones folded; from the 500 newest texts, so the oldest jobs may show part of theirs; replies still waiting on "Which well?" listed apart) and a separate Repair reports column with every report they sent, linking to its job's thread (read by `contractorDetail` in `jobs.ts`, which leaves message and report text out of the page data for anyone else). The page only reads: it doesn't mark replies seen. Phone numbers and message text never go to logs or audit metadata. All these keys are optional in code. UAT lists `ANTHROPIC_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` and `TWILIO_FROM_NUMBER` (sending straight from the number until a Messaging Service is set up) in `web_secret_keys`, so they must be in `uat/leaco/app` before that Terraform is applied; the `example` root (and so production) does not list them yet.
- **Green Button** (Xcel Energy Connect My Data, NAESB ESPI): two public URLs registered with Xcel for **production only** (UAT serves them too but is never registered). `/greenbutton/callback` is the OAuth redirect URI: it confirms the approval or error and never logs or stores the code. `/greenbutton/notify` is the Notify URI: it accepts an ESPI `BatchList` (max 256 KB), logs only how many links came, and returns 200. Token exchange and data fetching wait for the client credentials Xcel issues after registration. Pure parsing is `src/lib/greenbutton/notify.ts`.
- **Wells** (`/wells`) and the **well page** (`/wells/[key]`), from the canvas's "Wells" and "Well detail" artboards. The list is `wellRows` (`src/lib/leaco/wells/list.ts`): every producer and injector from either source, grouped by property, with a status (`WellState`; offline wins, then Amplified's run status for producers or the latest day's injected volume for injectors), the latest complete day's runtime or barrels, last check-in and open issue or ticket; filters (kind, status, search, sort, and `loc` for one property on its own) live in the URL. The page uses the Issues board layout: one box per property, side by side, wells under lease headings, each box scrolling inside itself on desktop; on phones the boxes start folded. The well page's pure helpers are `src/lib/leaco/wells/detail.ts`. Run/stop history is `LeacoStatusEvent`: one row per *change* in a well's Amplified status, written by `recordStatuses` (`src/lib/server/leaco/statusHistory.ts`) from `refreshIssues` with fresh snapshots only; history starts when recording began, and injectors (no run status) take their day strip from daily volumes. The well page's Notes card lists every pumper note Amplified holds for the well, newest first (5 shown, "Show all" for the rest), each with date, author and a "Says shut in" tag from the note-conflict rule's wording (`saysShutIn`): `notesForWell` (`src/lib/server/leaco/wellNotes.ts`, one 3-year GET per well, kept 5 min; nothing stored) and `pumperNotes` (`src/lib/leaco/wells/notes.ts`); if the history can't be read the sync's latest note stands in. The well page opens with **Tests and state notices**: the last bradenhead test and MIT (date, passed/failed and what shows it, e.g. the inspector's "MIT failed" remark or a folder named "Unsuccessful"), earlier tests, and every state notice of violation for the well with its violations, due dates and whether it was answered (`complianceForWell`, `src/lib/server/leaco/wellTests.ts`; pure parts `src/lib/leaco/wells/tests.ts`). Tests come from the Documents tab's "Pressure tests" files linked to the well (by name and number in the path, or the API number in the text): Claude (`claude-opus-5-5`, key `ANTHROPIC_API_KEY`, web only) reads each file once per version in the background (`readWellTests`, started from `init`, every 15 min, at most 40 reads a run; identical copies read once) and the tests it records are kept in `DocumentTest` (an empty list = no test in the file); the page only reads what is stored. An MIT letter's pass/fail is a ticked box OCR doesn't keep, so for those the folder name is often the only sign, and the card says so. What the tests and notices say is shown to everyone signed in, like issue text; the files they came from are named and linked only with `documents:read`. Status symbols in lists are `WellSymbol`/`WellGlyph` (the map's shapes). `.card`, `.muted` and `.alert` are global classes in `app.css`; ops pages reset or avoid them.
- **Documents** (`/documents`, `/documents/[id]`; needs the `documents:read` grant, like the MCP document tools, and the header link shows only with it): the synced Dropbox files sorted into groups an owner looks for (violations and notices, pressure tests, workovers and repairs, permits and injection limits, production reports, run tickets and gauge sheets, signed contracts, daily reports, well files, handbooks). Groups are recognised by ordinary oilfield words in a file's path (`groupOf`, `src/lib/leaco/documents/library.ts`; first rule wins), never by LeaCo's folder names, which stay out of this public repo; files that fit no group appear only in a search. A file is linked to a well by the well's name and number as LeaCo writes it ("MLMU #244", "Myers Langlie Mattix Unit 244", "W.H. Rhodes B Fed NCT-1 #20") or its API number, and violation notices also by the API number in the letter (`wellsInPath`/`wellsInText`). `loadLibrary` (`src/lib/server/leaco/documentLibrary.ts`) reads the list from the database at server start and re-reads it every 5 min in the background (a stale list is served while it is re-read, so no click waits on it). Choosing a group shows it like the Issues and Wells pages: one box per property (`documentBoard`, `src/lib/leaco/documents/board.ts`), inside it each well with its newest files and then the files about the property as a whole, plus a box for files tied to no property; "See all" lists a well's or a property's files (`?well=`, or `?loc=&list=1`). A file belongs to the properties of the wells it names and to any property its path names (`propertiesInPath`: the property name or the short name files use, MLMU, EEU, RYU, Rhodes, Wills, Winkler, Crawford). The well page shows that well's files by group in a "Documents" card. For an injector, the well page's tests card also gives the **next MIT due** (`mitDue`, `src/lib/leaco/wells/tests.ts`: five years after the newest MIT read from the test files, per 19.15.26.11 A(2) NMAC; a failed latest MIT says "retest needed" instead; bradenhead tests have no interval in the rule, so none is computed) and its **permitted injection pressure**: Claude (`claude-opus-5-5`, web only) reads each "Permits and injection limits" file once per version in the background (`src/lib/server/leaco/wellPermits.ts`, stored in `DocumentPermit`; only approved orders, never an application's request) and lists each well's maximum surface injection pressure; a limit is matched to a well by its name and number or API number, and the newest dated order wins (`currentLimit`, `src/lib/leaco/wells/permits.ts`). Two issue rules use them: **MIT due** (`mit_due`, kind `MIT_DUE`, default 30 days before; also a failed latest MIT; like a state notice it stays open when the injector is dormant) and **near permitted pressure** (`injector_over_permit`, kind `OVER_PERMIT`, default 95% of the limit, compared with the latest complete day's average injection pressure). Under every file name on the Documents board, its lists and that card is a one- or two-sentence description of what the file says, so nobody has to open it: a state notice of violation is described from the letter itself (inspection date, what was wrong, due date, Answered or not; `noticeBrief`, `src/lib/leaco/documents/brief.ts`), an older copy of a letter already shown says so, and every other readable file in a group gets a description Claude (`claude-opus-5-5`, key `ANTHROPIC_API_KEY`, web only) writes in the background from `init` every 15 min, at most 60 a run, violations first and newest first, kept in `DocumentBrief` until the file changes (`src/lib/server/leaco/documentBriefs.ts`); until then the line says it is being described. The file page leads with "What's in this file": a plain summary and up to 8 key facts that Claude (`claude-opus-5-5`, key `ANTHROPIC_API_KEY`, web only) writes from the stored text the first time anyone opens the file, kept in `DocumentSummary` and written again only when the file's content hash changes (`src/lib/server/documents/summarize.ts`, pure parts in `src/lib/leaco/documents/summary.ts`; about 120k characters read from the start of a long file, and the page says when only part was read); it streams in, so the page never waits on it. The stored text is not shown when there is a summary (and is not read for the page); only where summaries are not set up (no key) does the page show the text the sync stored instead, not the original: the web service has no Dropbox key.
- Admin is one `/admin` route with `?screen=users|groups|map|texting|agents|clients|activity`
  (each screen needs its permission, or any one of a list: `SCREEN_PERMISSION` in `permissions.ts`,
  read through `screenPermissions`; tabs the viewer
  lacks are hidden and the load sends nothing for them; data access is shown as switches;
  Groups lists groups, their permission switches and members, `&group=<id>`); only
  `/admin/users/[id]` (needs `USERS_MANAGE`) is a separate route. `/admin` itself admits anyone
  holding the permission for at least one screen (`canOpenAdmin`); each action checks its own.
- Svelte 5 runes mode is forced in `vite.config.ts` (there is no `svelte.config.js`):
  `$props`, `$state`, `$derived`, `$effect`, event properties. No legacy syntax.
- `vite.config.ts` disables SvelteKit's origin check because standards-compliant OAuth
  token requests carry no `Origin`. Cookie routes rely on `SameSite=Lax`; token exchange
  relies on PKCE, single-use codes and client/redirect validation. Do not toggle either in
  isolation.
- Identity strings (display name, slug, cookie name, token prefix, storage-key prefix)
  come from `src/lib/appConfig.ts`. `src/app.html` repeats the storage-key prefix because
  it cannot import; keep them equal.

## Environment loading (four mechanisms)

SvelteKit/Vite loads `.env.local` itself; `src/hooks.server.ts` also loads it into
`process.env` for shared server code. The Prisma CLI does not, so `prisma.config.ts` loads
it explicitly. The MCP process (`src/mcp-server/load-env.ts`) and `scripts/test.ts` load it
independently. Every loader uses a path relative to the repository root. A new database
script must load `.env.local` explicitly before importing anything that instantiates Prisma.

Real local values live only in ignored `.env.local`; never print or commit populated env
files. Check presence with `grep -c '^NAME=' .env.local`, never `NAME=.*`.

## Infrastructure (Terraform, `infra/`)

Roots: `bootstrap` (state bucket, local state), `global` (ECR + GitHub OIDC deploy role),
and one per environment copied from `environments/example`.

- **CI owns task-definition revisions.** Services set `ignore_changes = [task_definition]`; `terraform apply` is never a deploy. After changing `image_uris`, an explicit `aws ecs update-service` is still required.
- **Terraform manages secret containers, never values.** No `aws_secretsmanager_secret_version` resource may be added.
- Backends take no variables: `terraform init -backend-config=../my.backend.hcl` (see `infra/example.backend.hcl`).
- Never apply a plan containing a replacement or a destroy without an explicit, recorded decision.
- The activation gate in `infra/modules/environment/ecs.tf` is a `check` block: it warns, it does not refuse. Play 10's evidence rule is the real gate.

## CI/CD Pipeline

`deploy.yml` on push to `uat`: `build → deploy-uat → smoke-test-uat`, then **stops**.
`main` is not a deploy trigger; it is the reviewed, protected branch. Feature work merges
to `uat` to reach the UAT pipeline; `deploy-production.yml` is `workflow_dispatch` only and
promotes an already-built SHA, refusing any SHA not in ECR. Both images are built once and
promoted unchanged. Do not chain production onto the push pipeline.

In each environment: render both task definitions, run `prisma migrate deploy` as a
**blocking one-off `run-task`** (nonzero exit fails the workflow), then roll out both
services. The GitHub environment names `UAT` and `Production` are **not cosmetic**: the
OIDC trust policy checks them in the token subject.

## Database and secrets

One flat JSON secret per environment; ECS injects individual keys via `valueFrom`. The
authoritative key lists are `web_secret_keys` and `mcp_secret_keys` in the environment
root's `variables.tf`. A key listed there but absent from the JSON fails task start; a key
in the JSON but not listed never reaches the container. Nothing enforces the match.

**Both containers read the same `DATABASE_URL`.** ECS resolves secrets at task start, so
a value change reaches a service only on redeploy — always redeploy both. **Except the
password:** with `db_credentials_from_rds_secret` (UAT), the containers take the database
credential from the RDS-managed master secret (`DB_HOST`/`DB_PORT`/`DB_NAME` environment,
`DB_USERNAME`/`DB_PASSWORD` injected, and `DB_SECRET_ARN` for running servers to re-read the
password after AWS's 7-day rotation), and those win over `DATABASE_URL`
(`src/lib/server/databaseUrl.ts`, `rdsPassword.ts`; Play 14 section D). `prisma.config.ts`
imports `databaseUrl.ts`, so both Dockerfiles copy it.

## Verification limits

State what was verified and how. `svelte-check` proves types, not behavior; a green smoke
test proves liveness, not that a secret value is valid (a broken secret fails the *next*
deploy). RDS is private, so schema and data work runs as one-off ECS tasks. Two
connection-string faults recur: `terraform output db_endpoint` already ends in `:5432`,
and RDS-managed passwords contain `#`/`?`/`|` that must be percent-encoded. When live
state contradicts a document, report both readings rather than "fixing" either.

After any deploy that changes MCP tool definitions, connected MCP clients keep a stale
tool list until they reconnect; the server is stateless per request and cannot push it.

## Security constraints (non-negotiable)

- Connector credentials load server-side only — never in browser-reachable code paths or `PUBLIC_*` variables.
- All database queries are parameterized; validate tool inputs with Zod.
- MCP tools are read-only: no DELETE/UPDATE/INSERT/DROP.
- Logs never contain tokens, connection strings, raw upstream payloads, or sensitive data.
- Environment variables are validated at startup/first use without printing values.

## Git and definition of done

Feature branches only; no direct commits to `main`; a PR with one approving review and
green CI is required. A change is complete when acceptance criteria are satisfied,
`db:validate`, `check`, both builds and any existing tests pass, the relevant
documentation (README, this file, the affected play, `.env.example`, key lists) is
updated, and the agent's exit gate has passed on pasted evidence.

## Working notes

<!-- Team ownership, pinned versions and why, dataset caveats, open decisions. -->

- Versions pinned to current stable: Node 24, pnpm 11, Prisma 7 (driver-adapter via `@prisma/adapter-pg`), Svelte 5 runes, TypeScript 6. Check `pnpm peers check` before bumping.
