<script lang="ts">
	import { untrack } from 'svelte';
	import {
		LAYER_IDS,
		VIEWS,
		allLayers,
		groupShown,
		effectiveFilter,
		layerOn,
		viewsOf,
		viewState,
		type AnyLayerId,
		type HoldingFilter,
		type LayerGroup,
		type LayerState,
		type LayerView
	} from '$lib/leaco/ops/layers';
	import type { LandLayerKey } from '$lib/leaco/ops/landAreas';
	import type { LonLat } from '$lib/leaco/ops/types';
	import { HOLDING, LINE, areaSwatch, lineSwatch, type Holding } from '$lib/leaco/ops/mapStyle';
	import { PROPERTIES } from '$lib/leaco/ops/properties';
	import { INJECTOR_STATUS, WELL_STATUS } from '$lib/leaco/ops/status';
	import { NM_WELL_COLORS, PIPE_LEGEND } from '$lib/leaco/ops/mapFeatures';
	import type { PropertyKey } from '$lib/leaco/ops/types';
	import AssetGlyph from './AssetGlyph.svelte';

	/**
	 * Turn map layers on and off (brief §3 "Layers panel"), grouped by property: one card per
	 * piece of land with its own roads, wells, injectors and the rest, then what connects them,
	 * then reference and public records. Quick sets, all on/off, and a "Show" filter for owned,
	 * surface-use, planned or operated land. Land from LeaCo's map files (Admin → Map) arrives in
	 * `groups`: on its property's card, or a card of its own. The background map is chosen in
	 * Settings → Map, not here.
	 */
	let {
		layers = $bindable(),
		holding = $bindable('all'),
		groups,
		landIds = [],
		counts,
		unavailable = {},
		startOpen = false,
		selectedProperty = null,
		ongoto,
		ongotobounds,
		prospects = false
	}: {
		layers: LayerState;
		/** The Show filter: every property, or only owned, surface-use, planned or operated land. */
		holding?: HoldingFilter;
		/** The cards, in order (layerGroupsWith in layers.ts). */
		groups: LayerGroup[];
		/** Every land layer from LeaCo's map files. */
		landIds?: LandLayerKey[];
		counts: Partial<Record<AnyLayerId, number>>;
		/** Layers with no data to draw right now, and why (LeaCo map files when deployed; public records loading or failed). */
		unavailable?: Partial<Record<AnyLayerId, string>>;
		/** Open on load (the Map page on desktop, like the reference map). */
		startOpen?: boolean;
		/** The property selected on the map: its card opens. */
		selectedProperty?: PropertyKey | null;
		/** "Go to" on a property's card. */
		ongoto?: (key: PropertyKey) => void;
		/** "Go to" on a card for land on no known property. */
		ongotobounds?: (bounds: [LonLat, LonLat]) => void;
		/** The map draws prospects (admins only): the Show filter offers them and the key explains them. */
		prospects?: boolean;
	} = $props();

	let open = $state(untrack(() => startOpen));
	const activeViews = $derived(viewsOf(layers, landIds));
	const onCount = $derived([...LAYER_IDS, ...landIds].filter((id) => layerOn(layers, id)).length);

	/** Which cards are expanded. Starts with connections open; a property opens when it's selected on the map. */
	let expanded = $state<Record<string, boolean>>({ connections: true });
	$effect(() => {
		const k = selectedProperty;
		if (k) untrack(() => (expanded = { ...expanded, [k]: true }));
	});

	const holdingOf = (g: LayerGroup): Holding | null => (g.property ? PROPERTIES[g.property].holding : null);
	const propHolding = (k: PropertyKey) => PROPERTIES[k].holding;
	const shown = $derived(effectiveFilter(holding, prospects));
	const shownGroups = $derived(groups.filter((g) => groupShown(g, shown, propHolding)));
	const hiddenCount = $derived(groups.length - shownGroups.length);

	const FILTERS: { v: HoldingFilter; label: string }[] = [
		{ v: 'all', label: 'All' },
		{ v: 'owned', label: 'Owned' },
		{ v: 'sua', label: 'Surface use' },
		{ v: 'operated', label: 'Leases' },
		{ v: 'planned', label: 'Planned' },
		{ v: 'prospect', label: 'Prospects' }
	];
	const filters = $derived(FILTERS.filter((f) => prospects || f.v !== 'prospect'));
	const keyHoldings = $derived(Object.entries(HOLDING).filter(([k]) => prospects || k !== 'prospect'));
	const BADGE: Record<Holding, string> = { owned: 'Owned', sua: 'Surface use', planned: 'Planned', operated: 'Operated', prospect: 'Prospect' };

	function toggle(id: AnyLayerId, on: boolean) {
		layers = { ...layers, [id]: on };
	}
	function setGroup(g: LayerGroup, on: boolean) {
		const next: LayerState = { ...layers };
		for (const l of g.layers) next[l.id] = on;
		layers = next;
	}
	function setView(v: LayerView) {
		layers = viewState(v, landIds);
	}
	const onIn = (g: LayerGroup) => g.layers.filter((l) => layerOn(layers, l.id)).length;

	export function close() {
		open = false;
	}

	const AREA_SWATCH = areaSwatch(HOLDING.operated, 4);
	const ROUTE_SWATCH = lineSwatch(LINE.route);
	const GAP_SWATCH = lineSwatch(LINE.gap, 18);
</script>

<div class="layers">
	<button type="button" class="toggle" aria-expanded={open} aria-controls="ops-layers-panel" onclick={() => (open = !open)}>
		<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
			<path d="M8 1 L15 4.5 L8 8 L1 4.5 Z" fill="none" stroke="currentColor" stroke-width="1.4" />
			<path d="M1 8 L8 11.5 L15 8" fill="none" stroke="currentColor" stroke-width="1.4" />
			<path d="M1 11.5 L8 15 L15 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
		</svg>
		Layers <span class="count">{onCount}</span>
	</button>

	{#if open}
		<div class="panel" id="ops-layers-panel" role="region" aria-label="Map layers">
			<p class="hint">Quick sets</p>
			<div class="seg" role="group" aria-label="Quick sets">
				{#each Object.entries(VIEWS) as [id, v] (id)}
					<button type="button" aria-pressed={activeViews.includes(id as LayerView)} onclick={() => setView(id as LayerView)}>{v.label}</button>
				{/each}
			</div>
			<div class="acts">
				<button type="button" onclick={() => (layers = allLayers(true, landIds))}>All on</button>
				<button type="button" onclick={() => (layers = allLayers(false, landIds))}>All off</button>
			</div>

			<p class="hint">Show land</p>
			<div class="seg five" class:six={prospects} role="group" aria-label="Which land to show">
				{#each filters as f (f.v)}
					<button type="button" aria-pressed={shown === f.v} onclick={() => (holding = f.v)}>{f.label}</button>
				{/each}
			</div>
			<ul class="key" aria-label="How land is drawn">
				{#each keyHoldings as [k, s] (k)}
					<li>
						<!-- Static SVG built from mapStyle.ts, never data. -->
						<!-- eslint-disable-next-line svelte/no-at-html-tags -->
						<span aria-hidden="true">{@html areaSwatch(s, k === 'operated' ? 4 : 0)}</span>
						<span><b>{s.label}</b> · {s.describe}</span>
					</li>
				{/each}
			</ul>

			{#each shownGroups as g (g.key)}
				{@const n = onIn(g)}
				{@const isOpen = !!expanded[g.key]}
				{@const h = holdingOf(g)}
				<section class="grp" class:sel={g.property && g.property === selectedProperty} aria-labelledby="ops-lg-{g.key}">
					<div class="head">
						<input
							type="checkbox"
							checked={n === g.layers.length}
							{@attach (el) => {
								el.indeterminate = n > 0 && n < g.layers.length;
							}}
							onchange={(e) => setGroup(g, e.currentTarget.checked)}
							aria-label="Show all of {g.title}"
						/>
						<button type="button" class="title" aria-expanded={isOpen} aria-controls="ops-lg-body-{g.key}" onclick={() => (expanded = { ...expanded, [g.key]: !isOpen })}>
							<b id="ops-lg-{g.key}">{g.title}</b>
							{#if g.sub}<small>{g.sub}</small>{/if}
						</button>
						{#if h}<span class="badge {h}">{BADGE[h]}</span>{/if}
						<span class="chev" aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
					</div>
					{#if isOpen}
						<div class="body" id="ops-lg-body-{g.key}">
							{#if g.property && ongoto}
								{@const key = g.property}
								<button type="button" class="goto" onclick={() => ongoto(key)}>Go to {g.title}</button>
							{:else if g.bounds && ongotobounds}
								{@const b = g.bounds}
								<button type="button" class="goto" onclick={() => ongotobounds(b)}>Go to {g.title}</button>
							{/if}
							{#each g.layers as l (l.id)}
								<label class="layer" class:pending={unavailable[l.id]}>
									<input type="checkbox" checked={layerOn(layers, l.id)} onchange={(e) => toggle(l.id, e.currentTarget.checked)} />
									<span class="sw" aria-hidden="true">
										{#if l.id.endsWith('_inj')}
											<svg width="16" height="16" viewBox="-8 -8 16 16"><AssetGlyph kind="injector" style={INJECTOR_STATUS.take} /></svg>
										{:else if l.id.endsWith('_wells')}
											<svg width="16" height="16" viewBox="-8 -8 16 16"><AssetGlyph kind="well" style={WELL_STATUS.run} /></svg>
										{:else if l.id.endsWith('_area')}
											<!-- eslint-disable-next-line svelte/no-at-html-tags -->
											{@html AREA_SWATCH}
										{:else if l.id === 'dp'}
											<svg width="16" height="16"><circle cx="8" cy="8" r="5.5" fill="var(--ops-panel)" stroke="#dd6b20" stroke-width="2.4" /></svg>
										{:else if l.id === 'routes'}
											<!-- eslint-disable-next-line svelte/no-at-html-tags -->
											{@html ROUTE_SWATCH}
										{:else if l.swatch}
											<!-- Static SVG from layers.ts, never data. -->
											<!-- eslint-disable-next-line svelte/no-at-html-tags -->
											{@html l.swatch}
										{/if}
									</span>
									<span class="nm">
										{l.name}
										<small>{#if unavailable[l.id]}<em class="na">{unavailable[l.id]}</em>{:else}{l.source}{#if l.confidence}<em> · {l.confidence}</em>{/if}{/if}</small>
									</span>
									<span class="ct">{counts[l.id] ?? ''}</span>
								</label>
								{#if l.id.endsWith('_inj') && layers[l.id]}
									<ul class="lg">
										{#each Object.entries(INJECTOR_STATUS) as [k, s] (k)}
											<li><svg width="14" height="14" viewBox="-8 -8 16 16" aria-hidden="true"><AssetGlyph kind="injector" style={s} /></svg>{s.short}</li>
										{/each}
									</ul>
								{:else if l.id.endsWith('_wells') && layers[l.id]}
									<ul class="lg">
										{#each Object.entries(WELL_STATUS) as [k, s] (k)}
											<li><svg width="14" height="14" viewBox="-8 -8 16 16" aria-hidden="true"><AssetGlyph kind="well" style={s} /></svg>{s.short}</li>
										{/each}
									</ul>
								{:else if l.id === 'routes' && layers.routes}
									<ul class="lg">
										<!-- eslint-disable-next-line svelte/no-at-html-tags -->
										<li><span aria-hidden="true">{@html GAP_SWATCH}</span>no mapped road (last stretch)</li>
									</ul>
								{:else if l.id === 'nmw' && layers.nmw && !unavailable.nmw}
									<ul class="lg">
										{#each Object.entries(NM_WELL_COLORS).slice(0, 4) as [name, color] (name)}
											<li><svg width="10" height="10" aria-hidden="true"><circle cx="5" cy="5" r="3" fill={color} /></svg>{name}</li>
										{/each}
									</ul>
								{:else if l.id === 'pipes' && layers.pipes && !unavailable.pipes}
									<ul class="lg">
										{#each PIPE_LEGEND as [name, color] (name)}
											<li><svg width="18" height="8" aria-hidden="true"><line x1="1" y1="4" x2="17" y2="4" stroke={color} stroke-width="2.5" /></svg>{name}</li>
										{/each}
									</ul>
								{/if}
							{/each}
							{#each g.missing ?? [] as m (m)}
								<p class="missing">{m}</p>
							{/each}
						</div>
					{/if}
				</section>
			{/each}
			{#if hiddenCount}
				<p class="note">{hiddenCount} {hiddenCount === 1 ? 'property is' : 'properties are'} hidden by “Show land”. <button type="button" class="link" onclick={() => (holding = 'all')}>Show all</button></p>
			{/if}
			{#if Object.values(unavailable).some((v) => v?.includes('not loaded here'))}
				<p class="note">Layers marked “not loaded here” come from LeaCo’s own map files and contracts. They appear once that data is in LeaCo’s Dropbox folder and has synced.</p>
			{/if}
		</div>
	{/if}
</div>

<style>
	/* Pinned to the map's top and bottom so the panel can never be taller than the map;
	   the panel scrolls inside that space. The empty part lets clicks through to the map. */
	.layers {
		position: absolute;
		top: 12px;
		right: 12px;
		bottom: 12px;
		z-index: 5;
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		gap: 6px;
		pointer-events: none;
	}

	.layers > * {
		pointer-events: auto;
	}

	.toggle {
		display: flex;
		align-items: center;
		gap: 7px;
		min-height: 40px;
		padding: 0 12px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 10px;
		box-shadow: var(--ops-shadow);
		font-weight: 600;
		font-size: 13px;
	}

	.toggle[aria-expanded='true'] {
		color: var(--ops-accent);
		border-color: var(--ops-accent);
	}

	.count {
		font-size: 11px;
		background: var(--ops-sunken);
		border-radius: 999px;
		padding: 1px 7px;
		color: var(--ops-muted);
	}

	.panel {
		width: 330px;
		max-width: calc(100vw - 24px);
		min-height: 0;
		flex: 0 1 auto;
		overflow-y: auto;
		/* Scrolling to the end of the list doesn't carry on into the page. */
		overscroll-behavior: contain;
		touch-action: pan-y;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 12px;
		box-shadow: var(--ops-shadow);
		padding: 10px 12px 12px;
		display: grid;
		align-content: start;
		gap: 8px;
	}

	.hint {
		font-size: 11px;
		font-weight: 700;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.seg {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		background: var(--ops-sunken);
		border: 1px solid var(--ops-line);
		border-radius: 9px;
		padding: 3px;
	}

	.seg.five {
		grid-template-columns: 0.8fr 1fr 1.3fr 1fr 1.1fr;
	}

	/* With Prospects (admins): two rows of three. */
	.seg.five.six {
		grid-template-columns: repeat(3, 1fr);
	}

	.seg.five button {
		padding: 0 2px;
		line-height: 1.1;
	}

	.seg button {
		min-height: 32px;
		border-radius: 6px;
		font-size: 12px;
		font-weight: 600;
		color: var(--ops-muted);
	}

	.seg button[aria-pressed='true'] {
		background: var(--ops-panel);
		color: var(--ops-accent);
		box-shadow: 0 1px 3px rgb(0 0 0 / 12%);
	}

	.acts {
		display: flex;
		gap: 6px;
	}

	.acts button {
		font-size: 12px;
		font-weight: 600;
		color: var(--ops-muted);
		border: 1px solid var(--ops-line);
		border-radius: 7px;
		padding: 4px 10px;
		min-height: 30px;
	}

	.acts button:hover {
		color: var(--ops-accent);
	}

	.key {
		display: grid;
		gap: 3px;
		padding: 8px 10px;
		background: var(--ops-sunken);
		border-radius: 9px;
		font-size: 12px;
		color: var(--ops-ink-2);
	}

	.key li {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.grp {
		border: 1px solid var(--ops-line);
		border-radius: 10px;
		background: var(--ops-panel);
	}

	.grp.sel {
		border-color: var(--ops-accent);
		box-shadow: 0 0 0 1px var(--ops-accent);
	}

	.head {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 8px 4px 10px;
	}

	.head input,
	.layer input {
		--control-on: var(--ops-ink);
		width: 18px;
		height: 18px;
		flex: none;
	}

	.title {
		flex: 1;
		min-width: 0;
		display: grid;
		text-align: left;
		padding: 6px 0;
		min-height: 40px;
		line-height: 1.25;
	}

	.title b {
		font-size: 13.5px;
	}

	.title small {
		font-size: 11.5px;
		color: var(--ops-muted);
	}

	.title:hover b {
		color: var(--ops-accent);
	}

	.badge {
		font-size: 10.5px;
		font-weight: 700;
		padding: 2px 8px;
		border-radius: 999px;
		white-space: nowrap;
		background: var(--ops-sunken);
		color: var(--ops-ink);
	}

	.badge.owned {
		background: var(--ops-accent-soft);
		color: var(--ops-accent);
	}

	.badge.sua {
		background: var(--ops-good-soft);
		color: var(--ops-good);
	}

	.badge.planned {
		background: var(--ops-warn-soft);
		color: var(--ops-warn);
	}

	.chev {
		width: 14px;
		text-align: center;
		color: var(--ops-muted);
	}

	.body {
		display: grid;
		gap: 1px;
		padding: 0 8px 8px;
		border-top: 1px solid var(--ops-sunken);
	}

	.goto {
		justify-self: start;
		margin: 6px 0 2px 4px;
		font-size: 12px;
		font-weight: 600;
		color: var(--ops-accent);
		min-height: 30px;
	}

	.goto:hover {
		text-decoration: underline;
	}

	.layer {
		display: grid;
		grid-template-columns: 18px 24px 1fr auto;
		align-items: center;
		gap: 6px;
		min-height: 36px;
		padding: 2px 4px;
		border-radius: 7px;
		cursor: pointer;
		font-size: 13px;
	}

	.layer:hover {
		background: var(--ops-sunken);
	}

	.sw {
		display: grid;
		place-items: center;
	}

	.nm {
		display: grid;
		min-width: 0;
		line-height: 1.25;
	}

	.nm small {
		overflow-wrap: anywhere;
		font-size: 10.5px;
		color: var(--ops-muted);
	}

	.nm em {
		font-style: normal;
		color: var(--ops-note-label);
	}

	.ct {
		font-size: 11px;
		color: var(--ops-muted);
	}

	/* No data to draw here (yet): still switchable, so a saved choice survives, but muted. */
	.layer.pending {
		color: var(--ops-muted);
	}

	.layer.pending .sw {
		opacity: 0.55;
	}

	.na {
		font-style: normal;
		font-weight: 600;
		color: var(--ops-warn);
	}

	/* Something this property has that no map file covers yet. */
	.missing {
		padding: 6px 4px 2px 52px;
		font-size: 12px;
		color: var(--ops-muted);
	}

	.note {
		margin-top: 4px;
		font-size: 11.5px;
		color: var(--ops-muted);
	}

	.link {
		font-size: inherit;
		font-weight: 600;
		color: var(--ops-accent);
		text-decoration: underline;
		min-height: 0;
		padding: 0;
	}

	.lg {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 10px;
		padding: 0 4px 6px 52px;
		font-size: 11.5px;
		color: var(--ops-muted);
	}

	.lg li {
		display: flex;
		align-items: center;
		gap: 4px;
	}
</style>
