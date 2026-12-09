<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { agoText, LIVE_STALE_MS, todayToShow, type LiveSnapshot, type LiveState } from '$lib/leaco/ops/live';
	import { opsFromAmplified, referenceNotInAmplified } from '$lib/leaco/ops/fromAmplified';
	import { withLand, type LandLayers } from '$lib/leaco/ops/landPlaces';
	import { fetchLand } from './landRefresh';
	import LivePanel from './LivePanel.svelte';
	import ChartCard from './ChartCard.svelte';
	import type { FeatureInfo } from '$lib/leaco/ops/feature';
	import { fmt } from '$lib/leaco/ops/format';
	import { clampPeriod, presetPeriod, shortDay, type Period } from '$lib/leaco/ops/period';
	import { AREA_KEYS, PROPERTIES, PROPERTY_KEYS } from '$lib/leaco/ops/properties';
	import { areaSummary, attention } from '$lib/leaco/ops/summary';
	import type { AreaKey, OpsData, PropertyKey } from '$lib/leaco/ops/types';
	import { needsContractor, withoutSetAside, type SetAside } from '$lib/leaco/ops/needs';
	import AttentionList from './AttentionList.svelte';
	import RecentIssues from './RecentIssues.svelte';
	import StatusKey from './StatusKey.svelte';
	import PeriodPicker from './PeriodPicker.svelte';
	import AssetDetail from './map/AssetDetail.svelte';
	import FeatureDetail from './map/FeatureDetail.svelte';
	import OpsMap from './map/OpsMap.svelte';

	let {
		ops: serverOps,
		live: initialLive,
		landVersion: initialLandVersion,
		setAside
	}: { ops: OpsData; live: LiveState; landVersion?: string; setAside?: SetAside } = $props();

	// ---------- LeaCo's land from the Dropbox map files: checked each minute, downloaded only when it changed
	let land = $state.raw<LandLayers | null>(null);
	let landVersion: string | null = untrack(() => initialLandVersion ?? null);
	async function refreshLand() {
		const got = await fetchLand(landVersion);
		if (!got) return;
		landVersion = got.version;
		if (got.land) land = got.land;
	}
	const amplifiedMode = $derived(serverOps.mode === 'amplified');

	// ---------- live Amplified data: shown at once from the saved copy, refreshed in the background
	let live = $state<LiveState>(untrack(() => initialLive));
	let refreshing = $state(false);
	let now = $state(Date.now());
	const liveSnap = $derived<LiveSnapshot | null>(live.status === 'ok' ? live.snapshot : live.status === 'error' ? live.snapshot : null);

	/** POST pulls from Amplified now (refresh button, or a stale copy on load); GET only reads the server's copy. */
	async function refreshLive(pull = true) {
		if (refreshing) return;
		refreshing = true;
		try {
			const res = await fetch('/dashboard/amplified', { method: pull ? 'POST' : 'GET' });
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			live = (await res.json()) as LiveState;
		} catch {
			live = { status: 'error', reason: 'The dashboard server could not be reached.', snapshot: liveSnap };
		} finally {
			refreshing = false;
			now = Date.now();
		}
	}

	onMount(() => {
		const stale = !liveSnap || Date.now() - Date.parse(liveSnap.syncedAt) > LIVE_STALE_MS;
		const keyMissing = live.status === 'none' && /not set/.test(live.reason);
		if (stale && !keyMissing) void refreshLive();
		// "Show on the map" from a well page: /?asset=<key> opens that asset on the map.
		const focus = new URL(window.location.href).searchParams.get('asset');
		if (focus && ops.assets.some((a) => a.key === focus)) setTimeout(() => pickAsset(focus, true), 300);
		const tick = setInterval(() => (now = Date.now()), 30_000);
		// The server pulls from Amplified every 15 min on its own timer; an open tab just picks up
		// that copy each minute, so tabs add no Amplified calls.
		const resync = setInterval(() => {
			void refreshLand();
			if (!keyMissing) void refreshLive(false);
		}, 60_000);
		return () => {
			clearInterval(tick);
			clearInterval(resync);
		};
	});

	// In Amplified mode the whole view is rebuilt from each live refresh, so every number stays
	// current; in report mode it's the server's report data and the live panel sits on top.
	// A refreshed snapshot is rebuilt here; the land layers (from the synced Dropbox KMZs) carry over from the server's copy.
	const ops = $derived<OpsData>(withLand(serverOps.mode === 'amplified' && liveSnap ? opsFromAmplified(liveSnap, serverOps) : serverOps, land));
	const notOnMap = $derived(ops.assets.filter((a) => a.lat === null || a.lon === null));
	const notInAmplified = $derived(amplifiedMode && liveSnap ? referenceNotInAmplified(liveSnap) : []);

	// Starts on the latest day once per page load; the user changes it from there.
	let period = $state<Period>(presetPeriod('day', untrack(() => serverOps.dates.length)));
	// A refresh can add a new ledger day: keep the period inside the dates.
	$effect(() => {
		const n = ops.dates.length;
		untrack(() => {
			period = period.e >= n ? presetPeriod('day', n) : clampPeriod(period, n);
		});
	});
	let selectedProperty = $state<PropertyKey | null>(null);
	let selectedAsset = $state<string | null>(null);
	/** A clicked road, route or gap. Only one detail drawer is open at a time. */
	let feature = $state<FeatureInfo | null>(null);
	let map: OpsMap | undefined = $state();
	let mapSection: HTMLElement | undefined = $state();

	const dates = $derived(ops.dates);
	const endLabel = $derived(shortDay(dates[period.e]));
	const priorLabel = $derived(period.e > 0 ? shortDay(dates[period.e - 1]) : null);
	const summaries = $derived(Object.fromEntries(AREA_KEYS.map((k) => [k, areaSummary(ops, k, period)])) as Record<AreaKey, ReturnType<typeof areaSummary>>);
	const focusArea = $derived(selectedProperty && PROPERTIES[selectedProperty].kind === 'operating' ? (selectedProperty as AreaKey) : null);
	const items = $derived(selectedProperty && !focusArea ? [] : attention(ops, period, focusArea, (i) => shortDay(dates[i])));
	/** Top of the Overview: what needs a visit, from the period's reports and Amplified's live data. */
	const needs = $derived(withoutSetAside(needsContractor(ops, period, liveSnap, now, (i) => shortDay(dates[i])), setAside));
	/** Lesser flags (e.g. no volume reading) stay beside the property cards. */
	const lesser = $derived(items.filter((i) => i.severity !== 'high'));
	const asset = $derived(selectedAsset ? (ops.assets.find((a) => a.key === selectedAsset) ?? null) : null);
	const check = $derived(ops.reconciliation[dates[period.e]] ?? null);

	const wells = $derived(ops.totals.map((t) => t.wellsRunning?.[0] ?? null));
	const injectors = $derived(ops.totals.map((t) => t.injectorsTaking?.[0] ?? null));

	/** Direction A's heading is today's date in LeaCo's time zone (the same on server and browser). */
	/**
	 * Today's UTC day so far (water injected is a running total until midnight UTC), only while it
	 * is still that UTC day and the selection ends on the latest day; see todayToShow.
	 */
	const todaySoFar = $derived(amplifiedMode ? todayToShow(liveSnap?.today, now, period.e === dates.length - 1) : null);
	const todayWater = $derived(
		todaySoFar && todaySoFar.injected !== null
			? `Today so far: ${fmt(todaySoFar.injected)} bbl at ${todaySoFar.asOf.slice(11, 16)} UTC` +
					(todaySoFar.injectorsTaking ? `, ${todaySoFar.injectorsTaking[0]} of ${todaySoFar.injectorsTaking[1]} reporting injectors taking water` : '') +
					' (running total; the UTC day closes at midnight)'
			: null
	);
	const todayOil = $derived(todaySoFar ? 'Today’s oil appears once Amplified closes the UTC day.' : null);
	const today = $derived(new Date(now).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'America/Denver' }));
	const latestDay = $derived(shortDay(dates[dates.length - 1]));

	/** Injector status on the latest day, all properties together, for "Right now". */
	const injectorsNow = $derived.by(() => {
		const latest = presetPeriod('day', dates.length);
		const c = { take: 0, stuck: 0, idle: 0, nodata: 0, total: 0 };
		for (const k of AREA_KEYS) {
			const i = areaSummary(ops, k, latest).injectors;
			c.take += i.take;
			c.stuck += i.stuck;
			c.idle += i.idle;
			c.nodata += i.nodata;
			c.total += i.total;
		}
		return c.total ? c : null;
	});

	/** "Last 7 days · Nov 23 to Nov 29": the period section's heading. */
	const periodHeading = $derived.by(() => {
		const is = (id: '7' | '30') => {
			const q = presetPeriod(id, dates.length);
			return q.s === period.s && q.e === period.e;
		};
		const name = period.s === period.e && period.e === dates.length - 1 ? 'Latest day' : is('7') ? 'Last 7 days' : is('30') ? 'Last 30 days' : period.s === period.e ? 'Selected day' : 'Selected days';
		return period.s === period.e ? `${name} · ${shortDay(dates[period.e])}` : `${name} · ${shortDay(dates[period.s])} to ${shortDay(dates[period.e])}`;
	});

	const issuesOn = (name: string) => needs.filter((n) => n.property === name).length;

	/** The map is below the fold: bring it into view when something on top points at it. */
	/** Clicking a day on a chart shows that day everywhere: issues, cards, properties, map. */
	const pickDay = (i: number) => (period = { s: i, e: i });

	function showMap() {
		mapSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
	function pickProperty(key: PropertyKey | null, scroll = false) {
		selectedProperty = key;
		if (key) map?.focusProperty(key);
		if (key && scroll) showMap();
	}
	function pickAsset(key: string | null, zoom = false) {
		selectedAsset = key;
		feature = null;
		if (key && zoom) {
			map?.focusAsset(key);
			showMap();
		}
	}
</script>

<div class="ops dash">
	<main class="body">
		<header class="head">
			<div>
				<h1>{today}</h1>
				<p class="asof">
					{#if liveSnap}Amplified synced <b>{agoText(liveSnap.syncedAt, now)}</b> ·{/if}
					{amplifiedMode ? 'Latest production day' : 'Latest daily report'} <b>{latestDay}</b>
					{#if live.status !== 'none'}
						· <button type="button" class="linkish" onclick={() => refreshLive()} disabled={refreshing} aria-busy={refreshing}>{refreshing ? 'Refreshing…' : 'Refresh'}</button>
					{/if}
				</p>
			</div>
			<div class="tools">
				<StatusKey />
				<PeriodPicker {dates} bind:period />
			</div>
		</header>

		<div class="lead">
			<!-- The Overview's latest day is "now" even when Amplified has later days (report mode). -->
			<RecentIssues items={needs} live={liveSnap} asOf={period.e === dates.length - 1 ? null : (dates[period.e] ?? null)} {ops} />
			<LivePanel
				{live}
				{now}
				nameOf={(key) => ops.assets.find((a) => a.key === key)?.name ?? key}
				injectors={injectorsNow}
				injectorSource={amplifiedMode ? `from Amplified, ${latestDay}` : `from the ${latestDay} report`}
			/>
		</div>

		<section aria-labelledby="period-title" class="block">
			<h2 id="period-title" class="eyebrow">{periodHeading}</h2>
			<div class="charts">
				<ChartCard onpick={pickDay} title="Water injected" unit="bbl/day" values={ops.totals.map((t) => t.water)} {dates} {period} color="var(--ops-water)" note={amplifiedMode ? 'Amplified injectors' : 'Daily reports'} today={todayWater} />
				<ChartCard onpick={pickDay} title="Oil produced" unit="bbl/day" values={ops.totals.map((t) => t.oil)} {dates} {period} color="var(--ops-oil)" decimals={1} note={amplifiedMode ? 'Amplified lease ledger' : 'Daily reports'} today={todayOil} />
				{#if amplifiedMode}
					<ChartCard onpick={pickDay} title="Produced water" unit="bbl/day" values={ops.totals.map((t) => t.producedWater ?? null)} {dates} {period} color="var(--ops-produced)" note="Amplified lease ledger" />
				{:else}
					<ChartCard onpick={pickDay} title="Injectors taking water" unit="injectors" values={injectors} {dates} {period} color="var(--ops-water)" mode="last" total={ops.totals[period.e]?.injectorsTaking?.[1] ?? null} note="Report header" />
				{/if}
				<ChartCard onpick={pickDay} title="Wells running" unit="wells" values={wells} {dates} {period} color="var(--ops-good)" mode="last" total={ops.totals[period.e]?.wellsRunning?.[1] ?? null} note={amplifiedMode ? 'Amplified runtime' : 'Report header'} />
			</div>
			{#if check === 'mismatch'}
				<p class="check bad" role="alert">The {endLabel} report’s rows don’t add up to its total. Its numbers need checking with LeaCo.</p>
			{:else if check === 'rounding'}
				<p class="check">The {endLabel} report’s rows add up to within a few barrels of its total. That’s normal rounding.</p>
			{/if}
			<details class="more">
				<summary>Show every day as a table</summary>
				<div class="table-scroll">
					<table>
						<caption class="ops-sr">Daily totals</caption>
						<thead>
							<tr>
								<th scope="col">Day</th>
								<th scope="col">Water injected (bbl)</th>
								{#if amplifiedMode}<th scope="col">Produced water (bbl)</th>{/if}
								<th scope="col">Oil (bbl)</th>
								<th scope="col">Wells running</th>
								<th scope="col">Injectors taking water</th>
							</tr>
						</thead>
						<tbody>
							{#each ops.totals.map((t, i) => ({ t, i })).reverse() as { t, i } (i)}
								<tr class:sel={i >= period.s && i <= period.e}>
									<th scope="row">{shortDay(dates[i])}</th>
									<td>{fmt(t.water)}</td>
									{#if amplifiedMode}<td>{fmt(t.producedWater ?? null)}</td>{/if}
									<td>{fmt(t.oil, 1)}</td>
									<td>{t.wellsRunning ? `${t.wellsRunning[0]} / ${t.wellsRunning[1]}` : 'No data'}</td>
									<td>{t.injectorsTaking ? `${t.injectorsTaking[0]} / ${t.injectorsTaking[1]}` : 'No data'}</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
			</details>
		</section>

		<section aria-labelledby="props-title" class="block">
			<h2 id="props-title" class="eyebrow">Properties</h2>
			<div class="props">
				{#each PROPERTY_KEYS as key (key)}
					{@const p = PROPERTIES[key]}
					{@const sum = p.kind === 'operating' ? summaries[key as AreaKey] : null}
					{@const issues = issuesOn(p.name)}
					<button
						type="button"
						class="prop"
						class:sel={selectedProperty === key}
						aria-pressed={selectedProperty === key}
						aria-label="Show {p.name} on the map"
						onclick={() => pickProperty(selectedProperty === key ? null : key, true)}
					>
						<span class="prop-top">
							<b>{p.name}</b>
							{#if p.kind === 'land'}
								<span class="badge">{p.holding === 'owned' ? 'Owned land' : p.holding === 'sua' ? 'Surface use agreement' : 'Planned land'}</span>
							{:else if issues}
								<span class="badge bad">{issues} issue{issues > 1 ? 's' : ''}</span>
							{:else}
								<span class="badge good">No issues</span>
							{/if}
						</span>
						{#if sum}
							<span class="prop-line">{sum.wells.run} / {sum.wells.total} wells running · {sum.injectors.take} / {sum.injectors.total} injectors</span>
							<span class="prop-line ops-num">{sum.waterPerDay !== null ? `${fmt(sum.waterPerDay)} bbl/day water` : sum.water !== null ? `${fmt(sum.water)} bbl water` : 'Water: no data'}</span>
						{:else}
							<span class="prop-line">{p.near}</span>
							<span class="prop-line">{p.warn ?? p.facts[0]?.[1] ?? ''}</span>
						{/if}
					</button>
				{/each}
			</div>
			{#if lesser.length}
				<details class="more">
					<summary>{lesser.length} smaller flag{lesser.length > 1 ? 's' : ''} worth a look</summary>
					<AttentionList items={lesser} title={focusArea ? `Worth a look · ${PROPERTIES[focusArea].name}` : 'Worth a look'} onpick={(key) => pickAsset(key, true)} />
				</details>
			{/if}
		</section>

		<section class="map-card" aria-labelledby="map-title" bind:this={mapSection}>
			<div class="map-head">
				<h2 id="map-title">Map</h2>
				<span class="map-note">USGS Topo · Wells and injectors located from NM OCD records (approximate)</span>
				<a class="map-link" href="/map">Open the full map</a>
			</div>
			<div class="map-frame">
				<OpsMap
					bind:this={map}
					data={ops}
					{period}
					{selectedAsset}
					{selectedProperty}
					onasset={(key) => pickAsset(key)}
					onproperty={(key) => pickProperty(key)}
					onfeature={(info) => {
						selectedAsset = null;
						feature = info;
					}}
				/>
				{#if asset}
					<AssetDetail
						{asset}
						{dates}
						{period}
						live={liveSnap?.wells[asset.key] ?? null}
						notLinked={liveSnap?.notLinked[asset.key] ?? null}
						syncedAt={liveSnap?.syncedAt ?? null}
						{now}
						onclose={() => pickAsset(null)}
					/>
				{:else if feature}
					<FeatureDetail info={feature} onclose={() => (feature = null)} />
				{/if}
			</div>
		</section>

		<footer class="foot">
			<details class="more">
				<summary>Where this data comes from</summary>
				<div class="source">
					{#if amplifiedMode}
						<p>
							Everything on this page comes from the <b>Amplified API</b>, refreshed every 15 minutes. Well locations, API
							numbers and operators come from <b>NM OCD state records</b> where a well is linked to one.
						</p>
						<p>
							<b>Water injected</b> is the sum of each lease’s injectors. <b>Wells running</b> counts producers whose measured
							runtime that day was above zero; <b>injectors taking water</b> counts injectors that put water away that day. Both
							are out of the wells with a reading that day. Days are UTC.
						</p>
						{#if notOnMap.length}
							<p>
								{notOnMap.length} Amplified well{notOnMap.length > 1 ? 's have' : ' has'} no location and {notOnMap.length > 1 ? 'aren’t' : 'isn’t'} on the map:
								{#each notOnMap as a, i (a.key)}{i ? ', ' : ''}<a class="linkish" href="/wells/{encodeURIComponent(a.key)}">{a.name}</a>{/each}.
							</p>
						{/if}
						{#if notInAmplified.length}
							<p>{notInAmplified.length} state-record well{notInAmplified.length > 1 ? 's aren’t' : ' isn’t'} matched in Amplified: {notInAmplified.map((w) => w.name).join(', ')}.</p>
						{/if}
						<p>
							Sources: {ops.source}; BLM (Crawford Ranch); U.S. Census TIGER (routes, state line); USGS The National Map (background map). Winkler
							Ranch’s boundary is LeaCo map data and isn’t shown here.
						</p>
					{:else}
						<p>
							Sources: {ops.source}; Amplified pumper-note snapshot; NM OCD well records (approximate locations); LeaCo KMZ (Winkler Ranch); BLM
							(Crawford Ranch); U.S. Census TIGER (routes, state line); USGS The National Map (background map).
						</p>
					{/if}
					<p>Operating-area outlines are drawn around LeaCo’s wells, not legal lease lines.</p>
				</div>
			</details>
			<p>Missing values show as “No data”; a hatched bar is a day with no reading.</p>
		</footer>
	</main>
</div>

<style>
	.body {
		max-width: 1360px;
		margin: 0 auto;
		padding: 24px;
		display: flex;
		flex-direction: column;
		gap: 24px;
		font-size: 15px;
		line-height: 1.45;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
	}

	.head h1 {
		font-size: 28px;
		font-weight: 700;
		line-height: 1.15;
		letter-spacing: -0.02em;
	}

	.asof {
		margin-top: 6px;
		color: var(--ops-muted);
	}

	.asof b {
		color: var(--ops-ink);
		font-weight: 600;
	}

	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: flex-end;
		gap: 10px;
	}

	.lead {
		display: flex;
		flex-wrap: wrap;
		gap: 24px;
		align-items: flex-start;
	}

	.lead > :global(:first-child) {
		flex: 999 1 640px;
	}

	.lead > :global(:last-child) {
		flex: 1 1 360px;
	}

	.block {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-width: 0;
	}

	.eyebrow {
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.charts {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr));
		gap: 16px;
	}

	.check {
		font-size: 13px;
		color: var(--ops-muted);
		background: var(--ops-panel);
		border: 1px dashed var(--ops-line);
		border-radius: 8px;
		padding: 6px 10px;
	}

	.check.bad {
		color: var(--ops-danger);
		background: var(--ops-danger-soft);
		border-color: var(--ops-danger);
	}

	.more summary {
		cursor: pointer;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-accent);
		width: fit-content;
		min-height: 32px;
		display: flex;
		align-items: center;
	}

	.more summary:hover {
		color: var(--ops-accent-hover);
	}

	.linkish {
		color: var(--ops-accent);
		text-decoration: underline;
		font-weight: 600;
	}

	.linkish:disabled {
		color: var(--ops-muted);
		cursor: default;
	}

	.table-scroll {
		overflow-x: auto;
		margin-top: 8px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 13px;
	}

	th,
	td {
		text-align: right;
		padding: 6px 12px;
		border-bottom: 1px solid var(--ops-divider);
		white-space: nowrap;
	}

	thead th {
		font-size: 12px;
		font-weight: 600;
		color: var(--ops-muted);
	}

	th[scope='row'],
	thead th:first-child {
		text-align: left;
	}

	tr.sel {
		background: var(--ops-accent-soft);
		font-weight: 600;
	}

	.props {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
		gap: 16px;
	}

	.prop {
		text-align: left;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 16px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		min-width: 0;
	}

	.prop:hover {
		border-color: var(--ops-accent);
	}

	.prop.sel {
		border-color: var(--ops-ink);
		box-shadow: inset 0 0 0 1px var(--ops-ink);
	}

	.prop-top {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
	}

	.prop-top b {
		font-size: 16px;
		font-weight: 700;
	}

	.badge {
		flex-shrink: 0;
		font-size: 12px;
		font-weight: 600;
		padding: 3px 8px;
		border-radius: 999px;
		background: var(--ops-chip);
		color: var(--ops-ink-2);
	}

	.badge.bad {
		background: var(--ops-danger-soft);
		color: var(--ops-danger-ink);
	}

	.badge.good {
		background: var(--ops-good-soft);
		color: var(--ops-good);
	}

	.prop-line {
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	.map-card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		overflow: hidden;
		scroll-margin-top: 16px;
	}

	.map-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 16px;
		padding: 14px 18px;
	}

	.map-head h2 {
		font-size: 16px;
		font-weight: 700;
	}

	.map-note {
		flex: 1;
		font-size: 13px;
		color: var(--ops-muted);
	}

	.map-link {
		font-weight: 600;
		color: var(--ops-accent);
	}

	.map-frame {
		position: relative;
		height: clamp(360px, 55vh, 520px);
		border-top: 1px solid var(--ops-line);
		background: var(--ops-bg);
	}

	.foot {
		display: grid;
		gap: 6px;
		font-size: 12px;
		color: var(--ops-muted);
	}

	.source {
		display: grid;
		gap: 6px;
		margin-top: 6px;
		font-size: 13px;
		color: var(--ops-ink-2);
		max-width: 900px;
	}

	@media (max-width: 640px) {
		.body {
			padding: 16px;
			gap: 16px;
		}

		.head h1 {
			font-size: 22px;
		}

		.asof {
			font-size: 13px;
		}

		.tools {
			width: 100%;
			justify-content: stretch;
		}

		.tools > :global(*) {
			flex: 1 1 100%;
		}

		.charts {
			grid-template-columns: repeat(2, minmax(0, 1fr));
			gap: 10px;
		}

		.map-frame {
			height: 60vh;
		}
	}
</style>
