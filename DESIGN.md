# Design

<!-- impeccable:design-schema 1 -->

The visual system for LeaCo AI: **direction A, "Overview"**, chosen on 2026-11-25 from the
three directions on the design canvas (claude.ai artifact "LeaCo Dashboard Directions").
Product truth lives in [PRODUCT.md](PRODUCT.md); this file says how it looks.

## Mode and posture

Every LeaCo screen is an **Operate** surface: people come to get a job done (see what's
broken, send a contractor, check a well). Ambition shows as precision and restraint, not
decoration. The look is calm, light and high-contrast, so it reads on a desk monitor and on a
phone in sunlight.

- **What needs action comes first.** The top of the Overview is "Recent issues": the wells and
  injectors that stopped after working in the last day or week.
- **Honest data is part of the look.** Missing values read "No data", gaps in charts are
  hatched, estimates carry an "Estimate" tag, and every map layer names its source.
- **Status is never color alone.** It is always a shape and a word as well (see Status).

## Color

Tokens live in `src/app.css` (app shell, admin, settings) and `src/lib/components/ops/ops.css`
(dashboard screens). Both use the same values.

| Role | Token (app / ops) | Light value | Use |
|---|---|---|---|
| Page | `--warm-50` / `--ops-bg` | `#F4F3EF` | Page background (warm paper) |
| Panel | `--surface` / `--ops-panel` | `#FFFFFF` | Cards, header, sheets |
| Sunken | `--ops-sunken` | `#FAF9F6` | Filter boxes, quiet wells |
| Line | `--border` / `--ops-line` | `#DDD9CF` | Card borders |
| Divider | — | `#ECE9E1` | Rows inside a card |
| Ink | `--ink-900` / `--ops-ink` | `#1B2127` | Text |
| Ink, secondary | `--ink-700` | `#3D454D` | Body text in dense areas |
| Muted | `--ink-500` / `--ops-muted` | `#59626B` | Labels, captions (passes AA on white and page) |
| Accent | `--warm-500` / `--ops-accent` | `#0B6A87` | Links, selected state, primary buttons, focus. Deep water blue: water is the business. |
| Accent, hover | `--warm-600` | `#084D63` | Hover and pressed |
| Accent, soft | `--warm-100` / `--ops-accent-soft` | `#E6F0F3` | Active nav item, selected rows |
| Danger | `--danger-fg` / `--ops-danger` | `#B42318` | Shut down, stuck, failed |
| Danger, soft | `--danger-bg` / `--ops-danger-soft` | `#FBE9E7` | Issue banners |
| Good | `--success-fg` / `--ops-good` | `#23733A` | Running, OK |
| Warning | `--ops-warn` | `#8A5A00` text, `#D99A1E` fill | Idle, tickets, late report |
| Water | `--ops-water` | `#1F5FBF` | Injectors taking water, water charts |
| Oil | `--ops-oil` | `#7A5A1E` | Oil charts |

Dark and Slate themes (Settings → Appearance) keep the same roles with darker neutrals and a
lighter teal accent (`#5FB3CC`). They apply to every page, the `.ops` screens included: the
dark/slate values of each `--ops-*` token are in `src/lib/components/ops/ops.css`, and
component styles use those tokens (text on a solid status fill is `--ops-on-fill`) rather
than literal colors, so a new color goes in as a token with all three values. The map's
base tiles stay as published.

## Map

Map line and area styles are one table, `src/lib/leaco/ops/mapStyle.ts`. The map, the
Layers panel swatches and the legends all read from it, so a style changes in one place. Map
colors are fixed: they do not follow the theme, because they sit on the published base tiles.

- **Hue says what a line is.** Roads are cream with a brown casing. Water lines are blue
  (`#1C7ED6`). Power lines are amber (`#B7791F`) and carry ticks; the Oncor corridor is
  amber hatching. The ONEOK line is purple (`#AE3EC9`). Supply routes are violet
  (`#5B3CC4`). The XRI supply area is teal (`#0C8599`). Public pipelines are colored by
  product: gas `#E8590C`, crude `#6B4226`, NGL `#C2255C`, other `#6C757D`.
- **Pattern says status.** Solid means it exists. Dashed means planned or proposed. Dotted
  means abandoned. A long thin dash means the line is approximate.
- **Width says importance.** Transmission pipelines are drawn wider than gathering lines.
- **Halos keep lines readable** over the base tiles and over each other.
- **Red is kept for alerts.** The only red line is a road gap (`#C53030`).

Land is grouped by property in the Layers panel, and each group holds its own layers. How
the land is held is shown on its outline, and the panel's **Show land** filter
(All, Owned, Surface use, Leases, Planned) uses the same kinds:

| Holding | Outline | Fill | Today |
|---|---|---|---|
| Owned | Solid dark | Accent tint | Winkler Ranch; East Eumont and Freshwater fee surface |
| Surface use (others own the surface) | Dashed olive `#5F7D16` | Olive tint | Crawford Ranch; Chevron sections |
| Planned | Dashed dark | Hatched | Planned land projects |
| Operated lease | Dashed accent | Light accent tint | MLMU, East Eumont, Rhodes & Wills |

A property's holding is `holding` in `src/lib/leaco/ops/properties.ts`. The selected
property gets a heavier accent outline.

**Land from LeaCo's map files.** The KMZ files an admin names in Admin → Map add LeaCo's
own land, sorted by the KML folder each shape sits in (`src/lib/leaco/ops/landAreas.ts`):
owned fee surface, surface use agreements, oil & gas leases, rights granted to others (teal
dashed), access roads and rights-of-way (brown dashed), planned projects (hatched) and possible
acquisitions (grey dotted, not owned). Their styles are `LAND_KIND` in `mapStyle.ts`. A shape
on a known property joins that property's card; land on no known property gets a card named
from its folder (for example "Chevron"). A folder whose name says nothing known still shows,
under its own name in a last card, plain grey and off until switched on. Where a lease's real
outline exists, it replaces the approximate area drawn around the wells.

## Type

- **Inter** for everything (400, 500, 600, 700).
- **IBM Plex Mono** (500, 600) for figures that line up: headline numbers, table numbers,
  times, API numbers and tokens. Every number also uses `font-variant-numeric: tabular-nums`.
- Scale: page title 28px/700 (24px on phones); section title 18–20px/600; card label 13px
  muted; small caps eyebrow 12–13px/600, uppercase, 0.06em tracking; body 15px; table 14px.

## Space, shape, elevation

- 4px base; cards pad 16–22px; sections 20–24px apart; page gutter 24px (16px on phones).
- Radius: cards 12px, buttons and inputs 6–8px, pills 999px, sheets 16px top corners.
- Elevation: flat cards with a 1px border; only floating things (map popups, the archive
  panel, bottom sheets) get a soft shadow `0 8px 24px rgb(27 33 39 / 16%)`.
- Touch targets at least 44px on phones, 40px on desktop.

## Status (shared with the status key)

Circles are producing wells, triangles are injectors. The status key (`StatusKey.svelte`, the
"?" button) explains every symbol in place.

| Thing | Symbol | Color | Word |
|---|---|---|---|
| Well running | filled circle | Good | Running |
| Well idle | half-filled circle | Warning | Idle (often a timer) |
| Well shut down | circle with ✕ | Danger | Shut down |
| Well, no reading | dashed hollow circle | grey `#6B7280` | No reading |
| Device offline | circle with ? | grey | Offline, may be out of date |
| Injector taking water | filled triangle | Water | Taking water |
| Injector stuck | triangle with ✕ | Danger | Not taking water |
| Injector idle | outlined triangle | `#5B8FD6` | Idle |
| Not reported that day | same shape, hollow | — | Not reported |
| Open ticket | rounded square with ! | Warning | Open ticket |
| Missing day in a chart | hatched bar, dashed outline | — | No data |

## Layout

- **App header:** white bar, 56px. Brand left; menu Overview · Wells · Issues · Map · Documents · Admin ·
  Settings (each shown only when the page exists and the person may open it); active item on
  the soft-accent pill. Phones collapse the menu behind a button.
- **Overview:** date and data freshness with the period picker; "Recent issues" (the five newest
  stops, Working yesterday · Working last 7 days, and "See all … issues by location" to Issues)
  beside "Right now · live from Amplified"; headline numbers with 14-day bars, each card with a
  three-line note area so the bars line up along the bottom of a row; clicking a day's bar
  shows that day across the page (the period picker switches to that date, and "Recent issues"
  shows what had stopped by then, from Amplified's daily values); property cards; map.
- **Issues:** a kind filter (wells · injectors · production and tanks · tickets), then a grid
  of property boxes (land included), one per property, so every property is in view without a
  long scroll: boxes with issues first, holding compact rows under lease headings (symbol ·
  name · what's wrong, two lines · how long · a chevron that opens the full detail, actions
  and texts); a box with many issues scrolls inside itself on wide screens. Quiet properties
  follow as small "All clear" boxes on the Open tab. "Show only" (`?loc=`) shows one property
  full width. Single column on phones.
- **Lists of problems** are rows: symbol · name and property · what's wrong and its source ·
  how long · actions (Directions, Details).
- **Phones:** single column; wide tables become cards; filters and detail views open as
  bottom sheets; primary actions are full-width 48–54px buttons.

## Components

Cards (`.card`), segmented controls for periods and options, switches for on/off access,
pills for screen tabs on phones, banners for state messages (warning amber, danger red, info
accent-soft), and the status key popover. Charts are bars with hatched gaps; the selected
period is solid, the rest is the same color at about one-third strength.

## States

Every screen has: loading (grey blocks in the page's shape, never zeros), stale data (amber
banner with the data's age), a missing source (that number reads "No data" with the reason),
all clear (green check, calm copy), a report that doesn't add up (red banner, numbers shown as
reported), and not connected (plain explanation, nothing shown rather than something wrong).
