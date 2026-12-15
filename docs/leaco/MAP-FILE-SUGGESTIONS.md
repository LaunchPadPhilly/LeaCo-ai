# Map land files: Claude suggests, an admin confirms, with a preview

Status: **phases 1 and 2 built** (phase 1 merged, #94; phase 2 on `feat/map-suggestions`); phase 3 next · Written 2026-12-10, updated 2026-12-10

## 1. Problem

The map's land areas (owned land, surface use, leases, rights, access, planned and possible
land) come only from the KMZ files and folders an admin lists in **Admin → Map**
(`AppSetting` `map.sources`, read by `landAreasFromPlaces` in `src/lib/leaco/ops/landAreas.ts`).
The Dropbox sync already brings every KMZ in, but a new one only reaches the map once someone
finds it among ~200 files in "All map files in Dropbox" and adds it. Nothing tells them a new
file arrived, and nothing shows what adding it would do.

Adding a file can also **change land already on the map**, not only add to it: when two files
draw the same area, the newest file wins (`landAreasFromPlaces`, "then the newest file"). Today
that change is invisible until after it is saved.

## 2. Goal

Adding a new parcel becomes: a "Suggested" card appears in Admin → Map, the admin opens a
preview of exactly what it changes on the map, and clicks **Add** or **Ignore**.

Non-goals: Claude never changes the map on its own; no change to how the map draws land, to the
Winkler Ranch layers (they read every KMZ already) or to the document sync.

## 3. Decisions (confirm before building)

| # | Decision | Proposed |
|---|---|---|
| D1 | Does Claude ever add a file without an admin? | **No.** Suggest only. Revisit after a few months of suggestions being right. |
| D2 | May KMZ contents go to Anthropic? Placemark names, descriptions, KML folder names and rough coordinates of LeaCo's land are the client's documents. The contractor-text feature sends well facts, not documents. | **Decided 2026-12-10: yes.** LeaCo agrees to its map files' names and descriptions going to Claude. Coordinates are still never sent. |
| D3 | Which files get a suggestion? | KMZ files with at least one polygon or line that aren't already covered by `map.sources`. Pin-only files are shown as "not land" without calling Claude. |
| D4 | A suggested file changes later in Dropbox (new content hash). | Re-check it. A file already added stays added; the admin sees "changed since you added it" with a fresh preview. |
| D5 | Removing a file from the list | Same preview, showing what disappears. |
| D6 | Who approves map changes? The group-based `SitePermission` model in ADR 0002 (and described in `CLAUDE.md`) was never built: on disk every Admin screen checks only the ADMIN role. | **Decided 2026-12-10: admins.** Admins edit the map and confirm suggestions, through `requireMapManagerApi`. A separate map permission can come later by changing that one helper. **Since Dec 2026** that helper checks the `MAP_MANAGE` site permission (ADR 0002, built), which the Admin group holds. |

## 4. Phases

Each phase is its own PR into `dev`, usable on its own.

### Phase 1 — Preview (no Claude)

Compare the land with and without one file, and show it.

- **Pure diff**, `src/lib/leaco/ops/landDiff.ts`: `landDiff(rows, sourcesBefore, sourcesAfter)`
  runs `landAreasFromPlaces` twice and returns `added`, `removed` and `replaced` areas (same
  layer and name, different file or outline), new layers (folders that become their own
  off-by-default `other` layer), and pins with no shape that won't draw. Each entry names the
  property and kind. Area in acres where there's a polygon.
- **Server**: a read-only `+server.ts` GET under `/admin` with the same admin check as the
  existing `setMapSources` action (`requireAdminApi`), reading `DocumentPlace` rows once and
  returning the diff plus the shapes needed to draw it.
- **UI** in Admin → Map: every file in the list and in "All map files" gets **Preview**. The
  preview opens as a side panel (the Issues page's panel pattern) with:
  - a map zoomed to the change: current land faint, added shapes solid, replaced shapes as
    old and new outlines together, removed shapes dashed. Reuses the existing land drawing from
    `src/lib/components/ops/map/OpsMap.svelte` with the before/after layers rather than a
    second map implementation;
  - a plain summary, for example "Adds 3 surface use areas on Rhodes & Wills (412 acres) ·
    Replaces 1 outline from *older-file.kmz* · Adds a new layer, *Pipeline easements*, off";
  - the file's name, folder and Dropbox modified date;
  - **Add to map** / **Remove from map** (posts the existing `setMapSources` action with the
    list changed by one path) and **Cancel**.
- "All map files" sorts **newest first**, tags files that arrived since the admin last opened
  the screen, and hides pin-only files behind a "Show files with only pins" toggle.

Acceptance:
- Previewing any file draws on the map exactly what saving it would draw (checked by
  comparing the preview's "after" with `landFromPlaces` after saving).
- A file that would replace an existing area says so, naming the file it replaces.
- Nothing is saved until **Add**; Cancel leaves `map.sources` unchanged.
- Works at 1440 px and 380 px (e2e screenshots, no console errors).

### Phase 1 as built

- `src/lib/leaco/ops/landDiff.ts` (`landDiff`, `diffAreas`, `summarize`, `acresOf`, `changedSources`), tested in `tests/unit/leaco-land-diff.test.ts`, including that the preview's "after" is exactly what `landAreasFromPlaces` draws once saved.
- `GET /admin/map/preview?path=&op=add|remove` (`src/routes/admin/map/preview/+server.ts`), read-only, `requireMapManagerApi`.
- `LandPreviewMap.svelte` (`src/lib/components/ops/map/`): a small static map with the main map's projection helpers and USGS topo background, rather than a preview mode inside `OpsMap` (1,400 lines built around the whole dashboard's data).
- `MapPreviewPanel.svelte` in `src/routes/admin/`: the side panel (a bottom sheet under 1000 px). Its Add / Take off posts the existing `setMapSources` action, so the audit event is unchanged.
- Admin → Map: newest first, a "New" tag (per browser, since its last visit to the screen), pin-only files behind a switch, **Preview** on every file not on the map and **Preview removal** on every file listed by its own path. A file that is on the map only through a listed folder says so; take the folder off in the list.
- Not done in phase 1: previewing a folder's removal from the list view (the text box still handles folders).

### Phase 2 — Claude's suggestions

- **Table** `MapFileSuggestion`: `documentId`, `contentHash` (the version judged),
  `verdict` (`LAND` | `NOT_LAND` | `OLDER_COPY` | `UNSURE`), `property` (nullable),
  `reason` (one or two sentences), `olderCopyOfId` (nullable), `decision`
  (`PENDING` | `ADDED` | `IGNORED`), `decidedById`, `decidedAt`, `createdAt`. One migration;
  follow the `database-change` skill and remove the known `searchVector` lines from the
  generated SQL.
- **Classifier**, `src/lib/server/leaco/mapSuggest.ts`, same shape as
  `src/lib/server/dispatch/draft.ts`: `claude-sonnet-5-5`, Zod-validated JSON reply, short
  timeout, any failure leaves the file unjudged (retried next run), never guessed.
  Claude gets, per file: file name, folder, modified date, KML folder names, placemark names
  and descriptions (trimmed), shape counts by type, which LeaCo property each shape falls in
  (computed by code from `landAreas`'s property matching), and the names of files already on
  the map that draw the same areas. It does **not** get raw coordinates.
- **When it runs**: on the web server's existing 15-minute `init` timer (where
  `refreshIssues` runs), for KMZs with no suggestion at their current `contentHash`, at most
  10 per run so the first ~200 spread over a few hours. The web task already has
  `ANTHROPIC_API_KEY`; the ingest task (MCP image) does not need it.
- **UI**: a "Suggested" section at the top of Admin → Map: one card per `LAND` or `UNSURE`
  suggestion with Claude's reason and **Preview** (phase 1's panel), whose Add and Ignore
  also set `decision`. `NOT_LAND` and `OLDER_COPY` sit in a folded "Claude set these aside"
  list, each still previewable and addable. Ignored files are never suggested again unless
  their content changes; **Undo** on any decision.
- **Audit**: `map_source_suggested` (count only), `map_source_added`, `map_source_ignored`
  `AuditEvent`s. File paths stay out of logs and audit metadata (they can name client
  folders), consistent with `map_sources_set` today.

Acceptance:
- With no `ANTHROPIC_API_KEY`, the screen works as in phase 1 and says suggestions aren't set up.
- A new KMZ dropped in Dropbox appears as a suggestion within one sync plus one 15-minute run.
- Every Add/Ignore is an audit event with the admin's id.
- Unit tests for the prompt-facts builder and the reply parsing (valid, invalid, refusal).

### Phase 2 as built

- **Table** `MapFileSuggestion` (migration `20261211120000_add_map_file_suggestion`), keyed by `documentId` (one row per file, cascading on delete), with the judged `contentHash`, `verdict`, `property`, `reason`, `olderCopyOfId`, `decision` (`PENDING`/`ADDED`/`IGNORED`), `decidedById`, `decidedAt`, `model`.
- **Model:** `claude-sonnet-5-5` at low effort with structured output and the server-side refusal fallback. Chosen by comparison (2026-12-10): five cases built from LeaCo's master map file (the whole file, an older copy, only the heat map and roads, only the Crawford SUAs, the same shapes with meaningless names), each run twice on Opus 5.5, Sonnet 5.5 and Haiku 5.5. Opus and Sonnet were right on all ten runs; Haiku called the whole master file "not land" both times because most of it is a heat map. Sonnet costs about 0.6–3¢ a file (Opus twice that) and takes 1–3 seconds.
- **Facts sent** (`suggestFacts`, unit-tested to hold no coordinates): file name, folder and date; KML folders; up to 60 placemarks (name, folder, type, description trimmed to 200 characters); how `landAreasFromPlaces` would file the shapes (place, kind, count, acres); how many shapes are new, how many of those lie within ~5 km of land on the map, and which files on the map already draw the same shapes (with dates and whether this file is older); the places and kinds the map shows now.
- **Reply check** (`settleReply`): an `OLDER_COPY` must name a file it was shown, or it is stored as `UNSURE`.
- **Runs** every 15 minutes from `init` (`startMapSuggestSchedule`, first run 2 minutes after start), up to 10 files, one run at a time per server; **Check now** runs it at once. Without `ANTHROPIC_API_KEY` nothing runs and the screen says so.
- **Screen:** "Suggested by Claude (n)" above the list editor: land and not-sure suggestions with Claude's reason, **Preview** (phase 1's panel, now showing Claude's reason above the map) and **Ignore**; folded "Claude set these aside" (not land, older copy; still previewable) and "Ignored" (with **Undo**). The "Map files not on the map" list also shows Claude's word per file.
- **Decisions:** adding through the preview (or the list) marks a suggested file `ADDED`; taking a file off the map marks it `IGNORED`. A file that changes in Dropbox is judged again and goes back to `PENDING`.
- **Audit:** `map_source_suggested` (count), `map_source_added`, `map_source_ignored`, `map_source_unignored` (file id and verdict only).

### Phase 3 — Getting noticed

- A count of pending suggestions on the **Admin** link in the header, like the Issues count.
- "Changed since you added it" for added files whose content changed (D4), with a fresh preview.

## 5. Cost and limits

Each file sends a few KB of names and descriptions, about 2–5k input tokens. The one-time pass
over ~200 files and an ongoing few files a month are small next to the contractor-text drafts
already in use. Capped at 10 files per 15-minute run.

## 6. Risks

| Risk | Mitigation |
|---|---|
| Claude calls an old draft "land" | An admin confirms every file, with the preview showing replacements. |
| Claude sets aside a real land map | "Set aside" files stay listed and previewable; the admin can still add one. |
| Client documents sent to Anthropic | D2: LeaCo's OK first; no raw coordinates sent; nothing logged. |
| Preview and save disagree | The preview uses the same `landAreasFromPlaces` as the map, and a test checks they match. |
| Sync and suggestion race on a changing file | Suggestions are keyed by `contentHash`; a stale one is re-judged, never applied. |

## 7. Docs to update with each phase

`CLAUDE.md` (Admin → Map, the new table and timer job), `.env.example` (no new keys; note
`ANTHROPIC_API_KEY` now also powers suggestions), Play 14 section L (how new map files reach
the map).

## 8. Open questions

1. ~~D2: will LeaCo agree to their map files' names and descriptions going to Claude?~~ Yes (2026-12-10).
2. ~~Who at LeaCo confirms suggestions?~~ Admins (2026-12-10).
3. ~~Should phase 1 ship first on its own?~~ It did (#94).
