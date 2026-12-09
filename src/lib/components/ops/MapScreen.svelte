<script lang="ts">
	import './ops.css';
	import { onMount, untrack } from 'svelte';
	import type { FeatureInfo } from '$lib/leaco/ops/feature';
	import type { DashboardLoad, LiveSnapshot, LiveState } from '$lib/leaco/ops/live';
	import { opsFromAmplified } from '$lib/leaco/ops/fromAmplified';
	import { withLand, type LandLayers } from '$lib/leaco/ops/landPlaces';
	import { fetchLand } from './landRefresh';
	import { agoText } from '$lib/leaco/ops/live';
	import { needsContractor, needsSummary, withoutSetAside, type SetAside } from '$lib/leaco/ops/needs';
	import { periodLabel, presetPeriod, shortDay, type Period } from '$lib/leaco/ops/period';
	import { PROPERTIES, PROPERTY_KEYS } from '$lib/leaco/ops/properties';
	import type { OpsData, PropertyKey } from '$lib/leaco/ops/types';
	import PeriodPicker from './PeriodPicker.svelte';
	import StatusKey from './StatusKey.svelte';
	import AssetDetail from './map/AssetDetail.svelte';
	import FeatureDetail from './map/FeatureDetail.svelte';
	import OpsMap from './map/OpsMap.svelte';

	/**
	 * The full Map page (direction A phase 4): the map with the reference LeaCo Map's filter
	 * panel (Layers), and a sidebar with the time period, properties and what needs a
	 * contractor. On phones the sidebar is a bottom sheet.
	 */
	let {
		ops: serverOps,
		live: initialLive,
		landVersion: initialLandVersion,
		setAside
	}: { ops: OpsData; live: DashboardLoad['live']; landVersion?: string; setAside?: SetAside } = $props();

	// The server pulls Amplified every 15 min and re-reads the Dropbox map files every 5; an open
	// page checks both each minute, so wells and land update without a reload. Land is downloaded
	// only when it changed; the map keeps its view.
	let live = $state<LiveState>(untrack(() => initialLive));
	let land = $state.raw<LandLayers | null>(null);
	let landVersion: string | null = untrack(() => initialLandVersion ?? null);
	onMount(() => {
		const tick = setInterval(async () => {
			const got = await fetchLand(landVersion);
			if (got) {
				landVersion = got.version;
				if (got.land) land = got.land;
			}
			if (serverOps.mode !== 'amplified') return;
			try {
				const res = await fetch('/dashboard/amplified');
				if (res.ok) live = (await res.json()) as LiveState;
			} catch {
				/* keep the copy we have; try again next minute */
			}
		}, 60_000);
		return () => clearInterval(tick);
	});

	const snap = $derived<LiveSnapshot | null>(live.status === 'ok' ? live.snapshot : live.status === 'error' ? live.snapshot : null);
	const ops = $derived<OpsData>(withLand(serverOps.mode === 'amplified' && snap ? opsFromAmplified(snap, serverOps) : serverOps, land));
	const dates = $derived(ops.dates);
	let period = $state<Period>(presetPeriod('day', untrack(() => serverOps.dates.length)));
	const pText = $derived(periodLabel(dates, period));
	const now = Date.now();
	const needs = $derived(withoutSetAside(needsContractor(ops, period, snap, now, (i) => shortDay(dates[i])), setAside));

	let selectedProperty = $state<PropertyKey | null>(null);
	let selectedAsset = $state<string | null>(null);
	let feature = $state<FeatureInfo | null>(null);
	let map: OpsMap | undefined = $state();
	let sheetOpen = $state(false);
	const asset = $derived(selectedAsset ? (ops.assets.find((a) => a.key === selectedAsset) ?? null) : null);

	function pickProperty(key: PropertyKey | null) {
		selectedProperty = key;
		if (key) map?.focusProperty(key);
		sheetOpen = false;
	}
	function pickAsset(key: string | null, zoom = false) {
		selectedAsset = key;
		feature = null;
		if (key && zoom) map?.focusAsset(key);
		if (key) sheetOpen = false;
	}

	$effect(() => {
		// /map?asset=<key> (from a well page) opens that asset.
		const focus = new URL(window.location.href).searchParams.get('asset');
		if (focus && untrack(() => ops.assets.some((a) => a.key === focus))) setTimeout(() => pickAsset(focus, true), 300);
	});
</script>

<div class="ops mapscreen">
	<aside class="side" class:open={sheetOpen} aria-label="Map filters and list">
		<span class="grab" aria-hidden="true"></span>
		<div class="top">
			<div>
				<h1>Map</h1>
				<p class="sub">{snap ? `Amplified synced ${agoText(snap.syncedAt, now)}` : 'Amplified not connected'} · {pText}</p>
			</div>
			<button type="button" class="close" aria-label="Close" onclick={() => (sheetOpen = false)}>
				<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
			</button>
		</div>

		<section class="block" aria-label="Time period">
			<PeriodPicker {dates} bind:period compact />
		</section>

		<StatusKey />

		<section class="block" aria-labelledby="props">
			<h2 id="props" class="cap">Properties</h2>
			<ul class="props">
				{#each PROPERTY_KEYS as key (key)}
					<li>
						<button type="button" class:on={selectedProperty === key} aria-pressed={selectedProperty === key} onclick={() => pickProperty(selectedProperty === key ? null : key)}>
							<b>{PROPERTIES[key].name}</b>
							<span>{PROPERTIES[key].kind === 'operating' ? `${ops.assets.filter((a) => a.area === key).length} wells and injectors` : PROPERTIES[key].holding === 'owned' ? 'Owned land' : PROPERTIES[key].holding === 'sua' ? 'Surface use agreement' : 'Planned land'}</span>
						</button>
					</li>
				{/each}
			</ul>
		</section>

		<section class="block" aria-labelledby="needs-map">
			<div class="row">
				<h2 id="needs-map" class="cap">Needs a contractor · {needs.length}</h2>
				<a href="/issues">Issues</a>
			</div>
			{#if needs.length === 0}
				<p class="clear">All clear right now.</p>
			{:else}
				<p class="sum">{needsSummary(needs)}</p>
				<ul class="needs">
					{#each needs.slice(0, 40) as n (n.key)}
						<li>
							<button type="button" onclick={() => pickAsset(n.key, true)}>
								<span class="g {n.kind}" class:inj={n.assetKind === 'injector'} aria-hidden="true">{n.kind === 'offline' ? '?' : n.kind === 'ticket' ? '!' : '✕'}</span>
								<span><b>{n.name}</b><span class="d">{n.state}{n.property ? ` · ${n.property}` : ''}{n.location ? '' : ' · not on the map'}</span></span>
							</button>
						</li>
					{/each}
				</ul>
			{/if}
		</section>
	</aside>

	<section class="mapwrap" aria-label="Map">
		<OpsMap
			bind:this={map}
			data={ops}
			layersOpen={typeof window !== 'undefined' && window.innerWidth > 860}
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
				live={snap?.wells[asset.key] ?? null}
				notLinked={snap?.notLinked[asset.key] ?? null}
				syncedAt={snap?.syncedAt ?? null}
				{now}
				onclose={() => pickAsset(null)}
			/>
		{:else if feature}
			<FeatureDetail info={feature} onclose={() => (feature = null)} />
		{/if}
		<button type="button" class="sheetbtn" aria-expanded={sheetOpen} onclick={() => (sheetOpen = true)}>
			<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
			Filters &amp; list{needs.length ? ` · ${needs.length}` : ''}
		</button>
	</section>
</div>

<style>
	.mapscreen {
		min-height: 0;
		height: calc(100dvh - 72px);
		display: grid;
		grid-template-columns: 340px minmax(0, 1fr);
	}

	.side {
		background: var(--ops-panel);
		box-shadow: 1px 0 0 var(--ops-line);
		position: relative;
		z-index: 1;
		overflow-y: auto;
		padding: 16px;
		display: grid;
		align-content: start;
		gap: 16px;
	}

	.grab,
	.close,
	.sheetbtn {
		display: none;
	}

	.top {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 8px;
	}

	h1 {
		font-size: 24px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.sub {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.block {
		display: grid;
		gap: 8px;
	}

	.cap {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.row {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
	}

	.row a {
		font-size: 13px;
		font-weight: 600;
		color: var(--ops-accent);
	}

	.props,
	.needs {
		display: grid;
		gap: 4px;
	}

	.props button {
		width: 100%;
		text-align: left;
		display: grid;
		gap: 1px;
		padding: 9px 12px !important;
		border: 1px solid var(--ops-line) !important;
		border-radius: 10px;
		font-size: 14px;
	}

	.props button span {
		font-size: 12.5px;
		color: var(--ops-muted);
	}

	.props button.on {
		border-color: var(--ops-ink) !important;
		box-shadow: 0 0 0 1px var(--ops-ink);
	}

	.sum,
	.clear {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.needs button {
		width: 100%;
		display: flex;
		gap: 10px;
		align-items: flex-start;
		text-align: left;
		padding: 7px 6px !important;
		border-radius: 8px;
		font-size: 13.5px;
		min-height: 44px;
	}

	.needs button:hover {
		background: var(--ops-sunken) !important;
	}

	.d {
		display: block;
		font-size: 12.5px;
		color: var(--ops-muted);
	}

	.g {
		flex-shrink: 0;
		display: grid;
		place-items: center;
		width: 20px;
		height: 20px;
		margin-top: 1px;
		border-radius: 50%;
		background: var(--ops-danger);
		color: var(--ops-on-fill);
		font-size: 11px;
		font-weight: 700;
	}

	.g.inj {
		border-radius: 4px;
	}

	.g.offline {
		background: var(--ops-offline);
	}

	.g.ticket {
		background: var(--ops-warn-fill);
		border-radius: 4px;
	}

	.mapwrap {
		position: relative;
		min-width: 0;
		overflow: hidden;
	}

	@media (max-width: 860px) {
		.mapscreen {
			grid-template-columns: minmax(0, 1fr);
			height: calc(100dvh - 72px);
		}

		.side {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			z-index: 60;
			max-height: 82dvh;
			border-right: 0;
			border-radius: 16px 16px 0 0;
			box-shadow: var(--ops-shadow-float);
			transform: translateY(105%);
			transition: transform 0.2s ease;
		}

		.side.open {
			transform: none;
		}

		.grab {
			display: block;
			justify-self: center;
			width: 40px;
			height: 4px;
			border-radius: 2px;
			background: var(--ops-line);
		}

		.close {
			display: grid;
			place-items: center;
			width: 44px;
			height: 44px;
		}

		.sheetbtn {
			display: inline-flex;
			align-items: center;
			gap: 8px;
			position: absolute;
			left: 50%;
			bottom: 18px;
			transform: translateX(-50%);
			z-index: 5;
			min-height: 48px;
			padding: 0 18px !important;
			border-radius: 999px;
			background: var(--ops-ink) !important;
			color: var(--ops-panel);
			font-weight: 600;
			box-shadow: var(--ops-shadow-float);
			white-space: nowrap;
		}
	}
</style>
