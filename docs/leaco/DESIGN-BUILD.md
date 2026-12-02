# Building direction A

Direction A ("Overview", [DESIGN.md](../../DESIGN.md)) was chosen on 2026-11-25 from the design
canvas (claude.ai artifact "LeaCo Dashboard Directions"). It is built in phases, one PR each
into `dev` (A7); each phase passes `db:validate`, `check`, `test:unit`, both builds and the
local e2e screenshots before its PR opens.

## Owner decisions (2026-11-25)

| # | Decision |
|---|---|
| A1 | Build everything in direction A **except the Revenue page**. |
| A2 | Deliver in phases, one PR per phase. |
| A3 | Issues: everyone can see them; **only admins** can mark "contractor sent", archive or bring back. |
| A4 | Map page: ship the full filter panel from the reference map now. Layers whose data isn't loaded say so; loading that data is a separate task. |
| A5 | Background map: **Topo by default**, changed in **Settings → Map**, not on the map. |
| A6 | Census "Public roads" stays removed (owner request, 2026-11-20). |
| A7 | Every phase's PR targets **`dev`**. When all phases are reviewed and merged in `dev`, **one** PR takes the whole redesign from `dev` to `uat` (which deploys UAT). |

## Phases

| Phase | Scope | Status |
|---|---|---|
| 1 | Design tokens; header renamed to Overview with a phone menu; Overview with "Needs a contractor" beside live Amplified; in-place status key; sign-in; Settings → Map background; states restyled | Built 2026-11-25 |
| 2 | Issues page: open / contractor sent / archived / resolved, archive with reason and return date, issue rules; database tables and audit events | Built 2026-11-25 |
| 3 | Well page (`/wells/[key]`) with saved status history; Daily reports page (`/reports`) | Built 2026-11-30 |
| 4 | Full map page (`/map`) with the reference map's filter panel; layers without data shown as not loaded | Built 2026-11-30 |
| 4b | The reference map's remaining layers loaded (A4's separate task): public records (NM OCD wells; RRC wells, pipelines and survey sections; EIA NM pipelines) from committed `reference/public-records.json`, fetched when one is turned on, in every environment; LeaCo map-file layers (Winkler planned features, XRI supply area, Oncor, ONEOK) locally | Built 2026-11-30 |
| 5 | Admin screens: users with switches (cards on phones), agents, connected apps, activity log | Built 2026-11-30 |
| Rework | Overview: "Recent issues" replaces "Needs a contractor" (five newest stops of wells and injectors that were working yesterday or in the last 7 days, from Amplified's daily runtime and barrels; tickets stay on Issues) with a link to Issues; chart cards keep their bars along the bottom; clicking a day's bar shows that day everywhere, Recent issues included (an earlier day reads Amplified's daily values up to it). Issues: grouped by property then Amplified lease, with a Locations filter and a kind filter | Built 2026-11-30 |
| Wells | Wells list (`/wells`): kind toggle, status chips, search and sort, one card per property with status, latest day's runtime or water, last check-in and open issue or ticket; phones fold each property. Well page reworked to the "Well detail" artboard: breadcrumb with lease and prev/next well, status since its recorded change, jump bar, KPI tiles, daily runtime or water with 7/14/30 days, run and stop history, lease production from Amplified's ledger, issues and tickets, readings, mini map, state record, identifiers. Daily reports page (`/reports`) removed; Wells takes its place in the menu | Built 2026-12-02 |
| Wells match | Visual pass of Wells and the well page against their desktop and phone artboards. Phones: short subtitle, one-line property headers; on the well page a back link instead of the breadcrumb and jump bar, stacked actions, compact tiles, and every section folds to its heading with a one-line summary (charts and an injector's day-by-day table start open). Desktop: open-issue banner without the leading icon | Built 2026-12-02 |
| Match | Visual pass against the canvas: header (brand then nav from the left, open-issue badge on Issues, no name in the bar); Overview in the artboard's order (date heading, Latest day · 7 days · 30 days · Dates…, "Needs a contractor" beside "Right now", period cards, property cards, map card; data notes and smaller flags folded away); Settings with the section menu and profile card | Built 2026-11-30 |

## Not built

- Revenue page (A1). The Overview has no revenue tile.
- Parts of the "Well detail" artboard with no data source in the app yet: Amplified's own run/stop events with reasons, timer settings (shown only when a control mode is known), the pumper-note history, the full meter list, Dropbox documents that mention the well (needs a decision on `documents:read` for web users), the "Open in Amplified" link, and county / section-township-range / pool / spud date from the state record (not in `wells.json`). The page shows what it has and says where history starts.
- LeaCo map-file layers in UAT and production. The Winkler planned features, XRI supply area, Oncor and ONEOK come from LeaCo's own map files in gitignored `data/private/`, so they draw locally only; deployed, the layers panel marks them "LeaCo map data, not loaded here", like the Winkler Ranch boundary. Serving them deployed needs a server-side source (for example the KMZ placemarks the Dropbox ingest already stores) and a decision on who may see them.
