<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { appConfig } from '$lib/appConfig';
	import WellSymbol from '$lib/components/ops/WellSymbol.svelte';
	import { fmt } from '$lib/leaco/ops/format';
	import { agoText } from '$lib/leaco/ops/live';
	import { shortDay } from '$lib/leaco/ops/period';
	import { byAttention, byName, checkInText, inSet, STATE, type StateSet, type WellRow, type WellState } from '$lib/leaco/wells/list';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Kind = 'all' | 'well' | 'injector';
	type Sort = 'attention' | 'name';
	const param = <T extends string>(name: string, allowed: readonly T[], fallback: T): T => {
		const v = page.url.searchParams.get(name) as T | null;
		return v && allowed.includes(v) ? v : fallback;
	};

	// Filters start from the URL (so a filtered list can be shared) and write back to it.
	let kind = $state<Kind>(param('kind', ['all', 'well', 'injector'], 'all'));
	let show = $state<StateSet>(param('show', ['all', 'attention', 'stopped', 'offline', 'none', 'idle', 'running'], 'all'));
	let sort = $state<Sort>(param('sort', ['attention', 'name'], 'attention'));
	let q = $state(page.url.searchParams.get('q') ?? '');

	$effect(() => {
		const p = new URLSearchParams();
		if (kind !== 'all') p.set('kind', kind);
		if (show !== 'all') p.set('show', show);
		if (sort !== 'attention') p.set('sort', sort);
		if (q.trim()) p.set('q', q.trim());
		const next = p.size ? `?${p}` : page.url.pathname;
		if (next !== `${page.url.search || page.url.pathname}`) replaceState(next, {});
	});

	const day = $derived(data.latestDay ? shortDay(data.latestDay) : 'Latest day');
	const needle = $derived(q.trim().toLowerCase());
	const pool = $derived(
		data.rows.filter((r) => (kind === 'all' || r.kind === kind) && (!needle || `${r.name} ${r.lease ?? ''} ${r.key}`.toLowerCase().includes(needle)))
	);

	const KINDS: { key: Kind; label: string }[] = [
		{ key: 'all', label: 'All' },
		{ key: 'well', label: 'Producing wells' },
		{ key: 'injector', label: 'Injectors' }
	];

	const chips = $derived.by(() => {
		const stopped = kind === 'well' ? 'Shut down' : kind === 'injector' ? 'Not taking water' : 'Shut down or not taking water';
		const running = kind === 'well' ? 'Running' : kind === 'injector' ? 'Taking water' : 'Running or taking water';
		const sym = (w: WellState, i: WellState) => (kind === 'injector' ? { kind: 'injector' as const, state: i } : { kind: 'well' as const, state: w });
		const defs: { key: StateSet; label: string; sym: { kind: 'well' | 'injector'; state: WellState } | null }[] = [
			{ key: 'all', label: 'All', sym: null },
			{ key: 'attention', label: 'Needs a look', sym: null },
			{ key: 'stopped', label: stopped, sym: sym('shut', 'stuck') },
			{ key: 'offline', label: 'Offline', sym: { kind: 'well', state: 'off' } },
			{ key: 'none', label: 'No reading', sym: sym('none', 'none') },
			{ key: 'idle', label: 'Idle', sym: sym('idle', 'iidle') },
			{ key: 'running', label: running, sym: sym('run', 'take') }
		];
		return defs.map((d) => {
			const n = pool.filter((r) => inSet(r.state, d.key)).length;
			return { ...d, n, alert: (d.key === 'attention' || d.key === 'stopped') && n > 0 };
		});
	});

	const shown = $derived(pool.filter((r) => inSet(r.state, show)));
	const groups = $derived(
		data.properties.map((p) => {
			const all = data.rows.filter((r) => r.area === p.key);
			const prod = all.filter((r) => r.kind === 'well');
			const inj = all.filter((r) => r.kind === 'injector');
			const rows = shown.filter((r) => r.area === p.key).sort(sort === 'name' ? byName : byAttention);
			const bad = all.filter((r) => inSet(r.state, 'attention')).length;
			return {
				...p,
				rows,
				total: all.length,
				bad,
				summary: `${prod.filter((r) => r.state === 'run').length} / ${prod.length} wells running · ${inj.filter((r) => r.state === 'take').length} / ${inj.length} injectors taking water`
			};
		})
	);

	function valueText(r: Pick<WellRow, 'value' | 'kind'>): string {
		if (r.value === null) return 'No data';
		return r.kind === 'injector' ? `${fmt(r.value)} bbl` : `${fmt(r.value, 0)}%`;
	}
	const bad = (s: WellState) => STATE[s].rank <= 2;
	const hot = (s: WellState) => s === 'shut' || s === 'stuck';

	function reset() {
		kind = 'all';
		show = 'all';
		q = '';
	}
</script>

<svelte:head>
	<title>Wells · {appConfig.displayName}</title>
</svelte:head>

<div class="ops wells">
	<main class="body">
		<div class="top">
			<div>
				<h1>Wells</h1>
				<p class="sub wide">
					Every producing well and injector, with its status from Amplified.
					{#if data.syncedAt}Amplified synced <b class="nowrap">{agoText(data.syncedAt, data.now)}</b>{/if}{#if data.latestDay}{data.syncedAt ? ' · ' : ''}figures are for <b class="nowrap">{day}</b>, the latest complete day.{/if}
				</p>
				<p class="sub phone-only">
					From Amplified{#if data.syncedAt}, synced {agoText(data.syncedAt, data.now)}{/if}{#if data.latestDay}{` · ${day}`}{/if}
				</p>
			</div>
			<div class="seg" role="group" aria-label="Kind of well">
				{#each KINDS as k (k.key)}
					<button type="button" aria-pressed={kind === k.key} onclick={() => (kind = k.key)}>
						{k.label} <span class="ops-num">{data.rows.filter((r) => k.key === 'all' || r.kind === k.key).length}</span>
					</button>
				{/each}
			</div>
		</div>

		{#if data.problem}
			<p class="banner" role="status">{data.problem}</p>
		{:else if data.liveProblem}
			<p class="banner" role="status">{data.liveProblem}</p>
		{/if}

		<div class="filters">
			<div class="chips" role="group" aria-label="Status">
				{#each chips as c (c.key)}
					<button type="button" class="chip" aria-pressed={show === c.key} onclick={() => (show = c.key)}>
						{#if c.sym}<WellSymbol kind={c.sym.kind} state={c.sym.state} size={16} />{/if}
						{c.label} <span class="ops-num n" class:cnt-alert={c.alert}>{c.n}</span>
					</button>
				{/each}
			</div>
			<div class="tools">
				<label>
					<span class="ops-sr">Search wells and leases</span>
					<input type="search" bind:value={q} placeholder="Search wells or leases" />
				</label>
				<label class="sort">
					Sort
					<select bind:value={sort}>
						<option value="attention">Needs a look first</option>
						<option value="name">Name</option>
					</select>
				</label>
			</div>
		</div>

		{#if shown.length === 0}
			<section class="card empty" aria-labelledby="none-h">
				<h2 id="none-h">No wells match</h2>
				<p>
					{data.rows.length ? 'Try another status or clear the search.' : 'No wells are loaded yet.'}
					{#if data.rows.length}<button type="button" class="link" onclick={reset}>Show every well</button>{/if}
				</p>
			</section>
		{/if}

		{#each groups as g (g.key)}
			{#if g.rows.length}
				<details class="card group" open>
					<summary>
						<span>
							<h2>{g.name}</h2>
							<span class="lbl">{g.summary}</span>
						</span>
						<span class="gright">
							<span class="lbl wide">{g.rows.length === g.total ? `${g.total} wells and injectors` : `Showing ${g.rows.length} of ${g.total}`}</span>
							{#if g.bad}<span class="ops-num badn">{g.bad} need a look</span>{/if}
							<a href="/map" class="wide">Show on map</a>
							<svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
						</span>
					</summary>
					<div class="scroll">
						<div class="table">
							<div class="row head" aria-hidden="true">
								<span>Status</span><span>Well</span><span>Lease</span><span class="r">{day}</span><span>Last check-in</span><span>Open issue or ticket</span>
							</div>
							<ul>
								{#each g.rows as r (r.key)}
									{@const st = STATE[r.state]}
									<li class="row" class:bad={bad(r.state)}>
										<span class="st">
											<WellSymbol kind={r.kind} state={r.state} />
											<b class="tone-{st.tone}">{st.word}</b>
										</span>
										<span class="nm">
											<a href="/wells/{encodeURIComponent(r.key)}">{r.name}</a>
											<span class="lbl kw">{r.kind === 'injector' ? 'Injector' : 'Producing well'}</span>
											<span class="lbl phone"><b class="tone-{st.tone}">{st.word}</b>{r.lease ? ` · ${r.lease}` : ''}</span>
										</span>
										<span class="lease">{r.lease ?? 'Not in Amplified'}</span>
										<span class="r val">
											<span class="ops-num" class:hot={hot(r.state) && r.value !== null} class:dim={r.value === null}>{valueText(r)}</span>
											<span class="lbl">{r.kind === 'injector' ? 'water injected' : 'runtime'}</span>
										</span>
										<span class="ops-num seen" class:hot={r.state === 'off'} class:dim={!r.checkIn}>{checkInText(r.checkIn, data.now)}{#if r.checkIn && r.checkInSource && r.checkInSource !== 'device'}<span class="lbl src">{r.checkInSource}</span>{/if}</span>
										<span class="note" class:issue={r.note?.kind === 'issue'} class:dormant={r.note?.kind === 'dormant'} class:dim={!r.note}>{r.note?.text ?? '—'}</span>
									</li>
								{/each}
							</ul>
						</div>
					</div>
				</details>
			{/if}
		{/each}

		<footer class="foot">
			<p>
				Circles are producing wells, triangles are injectors. Runtime is Amplified’s measured daily runtime; water is each injector’s daily injected volume. Both are complete UTC days, and check-in times are UTC. A value
				Amplified didn’t send shows as “No data”, never estimated.
			</p>
			<p class="phone-only">Right column: {day} runtime or water injected, then last check-in (UTC).</p>
			<p>Winkler Ranch and Crawford Ranch are land with no wells.</p>
		</footer>
	</main>
</div>

<style>
	.wells {
		min-height: auto;
	}

	.body {
		max-width: 1360px;
		margin: 0 auto;
		padding: 28px clamp(16px, 2.5vw, 24px) 40px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	h1 {
		font-size: 28px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.top {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 16px;
		flex-wrap: wrap;
	}

	.sub {
		margin-top: 4px;
		color: var(--ops-muted);
		max-width: 760px;
	}

	.sub b {
		color: var(--ops-ink);
	}

	.seg {
		display: flex;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		padding: 3px;
	}

	.seg button {
		min-height: 40px;
		padding: 0 14px;
		border: 0;
		border-radius: 6px;
		background: transparent;
		font: inherit;
		color: var(--ops-ink-2);
		cursor: pointer;
	}

	.seg button[aria-pressed='true'] {
		background: var(--ops-accent);
		color: var(--ops-on-fill);
		font-weight: 600;
	}

	.seg .ops-num {
		font-size: 13px;
		opacity: 0.85;
	}

	.banner {
		padding: 12px 16px;
		border-radius: 10px;
		background: var(--ops-warn-soft);
		color: var(--ops-warn-ink);
		font-size: 14px;
	}

	.filters {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
	}

	.chips {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 40px;
		padding: 0 12px;
		border: 1px solid var(--ops-line);
		border-radius: 999px;
		background: var(--ops-panel);
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-ink-2);
		cursor: pointer;
		white-space: nowrap;
	}

	.chip .n {
		color: var(--ops-muted);
	}

	.chip .n.cnt-alert {
		color: var(--ops-danger);
	}

	.chip[aria-pressed='true'] {
		background: var(--ops-accent);
		border-color: var(--ops-accent);
		color: var(--ops-on-fill);
	}

	.chip[aria-pressed='true'] .n {
		color: var(--ops-on-fill);
	}

	.tools {
		display: flex;
		gap: 10px;
		align-items: center;
		flex-wrap: wrap;
	}

	input[type='search'],
	select {
		min-height: 40px;
		box-sizing: border-box;
		padding: 0 12px;
		border: 1px solid var(--ops-control-line);
		border-radius: 8px;
		background: var(--ops-panel);
		font: inherit;
		font-size: 14px;
		color: var(--ops-ink);
	}

	input[type='search'] {
		width: 240px;
	}

	.sort {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 14px;
		color: var(--ops-muted);
	}

	/* `.card` is also a global class (app.css): reset its padding, margin and shadow here. */
	.card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 0;
		margin: 0;
		box-shadow: none;
	}

	.empty {
		padding: 20px;
		display: grid;
		gap: 6px;
	}

	.empty h2 {
		font-size: 16px;
	}

	.empty p {
		font-size: 14px;
		color: var(--ops-muted);
	}

	.link {
		border: 0;
		padding: 0;
		background: transparent;
		font: inherit;
		font-weight: 600;
		color: var(--ops-accent);
		text-decoration: underline;
		cursor: pointer;
	}

	.group {
		overflow: hidden;
	}

	summary {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
		flex-wrap: wrap;
		padding: 16px 18px 12px;
		cursor: pointer;
		list-style: none;
	}

	summary::-webkit-details-marker {
		display: none;
	}

	summary h2 {
		font-size: 20px;
		font-weight: 700;
		letter-spacing: -0.01em;
	}

	.gright {
		display: flex;
		gap: 16px;
		align-items: baseline;
		font-size: 14px;
	}

	.gright a {
		color: var(--ops-accent);
		font-weight: 600;
	}

	.badn {
		display: none;
		font-size: 13px;
		font-weight: 600;
		color: var(--ops-danger);
	}

	.chev {
		display: none;
		color: var(--ops-muted);
		transition: transform 0.15s;
	}

	details[open] .chev {
		transform: rotate(180deg);
	}

	.lbl {
		display: block;
		font-size: 13px;
		color: var(--ops-muted);
	}

	.scroll {
		overflow-x: auto;
	}

	.table {
		min-width: 980px;
	}

	.row {
		display: grid;
		grid-template-columns: 190px minmax(0, 1fr) minmax(0, 1.3fr) 120px 130px minmax(0, 1.4fr);
		gap: 14px;
		align-items: center;
		padding: 10px 18px;
		border-top: 1px solid var(--ops-divider);
	}

	.row.head {
		padding: 8px 18px;
		background: var(--ops-sunken);
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.row.bad {
		background: var(--ops-row-danger);
	}

	.r {
		text-align: right;
	}

	.st {
		display: flex;
		align-items: center;
		gap: 10px;
		min-width: 0;
	}

	.st b {
		font-weight: 600;
	}

	.nm {
		min-width: 0;
	}

	.nm a {
		font-weight: 600;
		color: var(--ops-accent);
		text-decoration: none;
	}

	.nm a:hover {
		text-decoration: underline;
	}

	.phone {
		display: none;
	}

	.lease {
		min-width: 0;
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	.val .ops-num,
	.seen {
		font-size: 14px;
	}

	.seen {
		color: var(--ops-ink-2);
	}

	/* Where an injector's check-in came from when its own device sends none. */
	.seen .src {
		font-family: var(--ops-font);
		font-size: 12px;
	}

	.note {
		min-width: 0;
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	.note.issue {
		color: var(--ops-danger-ink);
	}

	.note.dormant {
		color: var(--ops-muted);
		font-style: italic;
	}

	.hot {
		color: var(--ops-danger) !important;
	}

	.dim {
		color: var(--ops-muted) !important;
	}

	.tone-good {
		color: var(--ops-good);
	}

	.tone-water {
		color: var(--ops-water);
	}

	.tone-warn {
		color: var(--ops-warn);
	}

	.tone-iwarn {
		color: var(--ops-water);
	}

	.tone-danger {
		color: var(--ops-danger);
	}

	.tone-offline,
	.tone-none {
		color: var(--ops-ink-2);
	}

	.foot {
		display: grid;
		gap: 6px;
		font-size: 13px;
		color: var(--ops-muted);
	}

	.nowrap {
		white-space: nowrap;
	}

	.phone-only {
		display: none;
	}

	/* On desktop the property header is a plain heading (the artboard's); only phones fold. */
	@media (min-width: 721px) {
		summary {
			cursor: default;
			pointer-events: none;
		}

		summary a {
			pointer-events: auto;
		}
	}

	/* Phones (the "Wells, phone" artboard): one line per well, properties fold. */
	@media (max-width: 720px) {
		.body {
			padding-top: 16px;
			gap: 12px;
		}

		h1 {
			font-size: 24px;
		}

		.sub {
			margin-top: 2px;
			font-size: 14px;
		}

		.phone-only {
			display: block;
		}

		.top {
			gap: 12px;
		}

		.top,
		.seg {
			width: 100%;
		}

		.seg button {
			flex: 1 1 auto;
			padding: 0 6px;
			font-size: 14px;
			white-space: nowrap;
		}

		.chips {
			gap: 6px;
		}

		.chip {
			flex-shrink: 0;
			gap: 6px;
		}

		.chip :global(svg.sym) {
			width: 12px;
			height: 12px;
		}

		.seg .ops-num {
			display: none;
		}

		.chips {
			flex-wrap: nowrap;
			overflow-x: auto;
			margin: 0 -16px;
			padding: 0 16px 2px;
		}

		.tools,
		.tools label:first-child,
		input[type='search'] {
			width: 100%;
		}

		input[type='search'] {
			min-height: 44px;
		}

		.sort {
			display: none;
		}

		summary {
			align-items: center;
			flex-wrap: nowrap;
			gap: 10px;
			min-height: 56px;
			padding: 10px 14px;
		}

		.gright {
			flex: none;
			gap: 8px;
			align-items: center;
		}

		summary h2 {
			font-size: 16px;
		}

		.wide {
			display: none !important;
		}

		.badn,
		.chev {
			display: inline;
		}

		.table {
			min-width: 0;
		}

		.row.head {
			display: none;
		}

		.row {
			grid-template-columns: 22px minmax(0, 1fr) auto;
			grid-template-areas: 'st nm val' 'st nm seen';
			gap: 0 10px;
			padding: 10px 14px;
		}

		.st {
			grid-area: st;
		}

		.st b,
		.lease,
		.note,
		.val .lbl,
		.nm .kw {
			display: none;
		}

		.nm {
			grid-area: nm;
		}

		.phone {
			display: block;
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
		}

		.phone b {
			font-weight: 600;
		}

		.val {
			grid-area: val;
		}

		.seen {
			grid-area: seen;
			text-align: right;
			font-size: 12px;
		}
	}
</style>
