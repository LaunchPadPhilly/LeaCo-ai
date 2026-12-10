<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { onMount } from 'svelte';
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
	/** One property on its own ("Show only"), or null for the board of all three. */
	let loc = $state<string | null>(param<string>('loc', ['mlmu', 'eeu', 'rw'], '') || null);

	$effect(() => {
		const p = new URLSearchParams();
		if (loc) p.set('loc', loc);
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
		data.rows.filter(
			(r) => (!loc || r.area === loc) && (kind === 'all' || r.kind === kind) && (!needle || `${r.name} ${r.lease ?? ''} ${r.key}`.toLowerCase().includes(needle))
		)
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
	const NO_LEASE = 'Not in Amplified';
	/*
	 * One box per property, its wells under lease headings (as on Issues), so all three properties
	 * sit side by side and each scrolls inside itself. Sorting by attention also brings the lease
	 * with the worst well to the top of its box.
	 */
	const groups = $derived(
		data.properties
			.filter((p) => !loc || p.key === loc)
			.map((p) => {
				const all = data.rows.filter((r) => r.area === p.key);
				const prod = all.filter((r) => r.kind === 'well');
				const inj = all.filter((r) => r.kind === 'injector');
				const rows = shown.filter((r) => r.area === p.key).sort(sort === 'name' ? byName : byAttention);
				type Row = (typeof data.rows)[number];
				const byLease = new Map<string, Row[]>();
				for (const r of rows) byLease.set(r.lease ?? NO_LEASE, [...(byLease.get(r.lease ?? NO_LEASE) ?? []), r]);
				const worst = (l: Row[]) => Math.min(...l.map((r) => STATE[r.state].rank));
				const leases = [...byLease.entries()]
					.map(([lease, rows]) => ({ lease, rows }))
					.sort((a, b) =>
						a.lease === NO_LEASE ? 1 : b.lease === NO_LEASE ? -1 : (sort === 'attention' ? worst(a.rows) - worst(b.rows) : 0) || byName({ name: a.lease }, { name: b.lease })
					);
				return {
					...p,
					rows,
					leases,
					total: all.length,
					bad: all.filter((r) => inSet(r.state, 'attention')).length,
					running: `${prod.filter((r) => r.state === 'run').length} / ${prod.length} wells running`,
					taking: `${inj.filter((r) => r.state === 'take').length} / ${inj.length} injectors taking water`
				};
			})
	);

	/*
	 * Which property boxes are open. Desktop shows all three side by side (each scrolls inside
	 * itself); a phone starts them folded so the page is three headers, not ~100 rows, unless
	 * one property is shown on its own.
	 */
	let unfolded = $state<Record<string, boolean>>({ mlmu: true, eeu: true, rw: true });
	onMount(() => {
		if (!loc && matchMedia('(max-width: 720px)').matches) unfolded = { mlmu: false, eeu: false, rw: false };
	});
	$effect(() => {
		if (loc) unfolded[loc] = true;
	});

	/* Rows are compact; one with an issue or ticket opens to show it in full. */
	let expanded = $state<string[]>([]);
	const toggleRow = (key: string) => (expanded = expanded.includes(key) ? expanded.filter((e) => e !== key) : [...expanded, key]);

	function valueText(r: Pick<WellRow, 'value' | 'kind'>): string {
		if (r.value === null) return 'No data';
		return r.kind === 'injector' ? `${fmt(r.value)} bbl` : `${fmt(r.value, 0)}%`;
	}
	const bad = (s: WellState) => STATE[s].rank <= 2;
	const hot = (s: WellState) => s === 'shut' || s === 'stuck';

	function reset() {
		loc = null;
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

		{#if loc}
			<p class="only">Showing <b>{groups[0]?.name}</b> only · <button type="button" class="link" onclick={() => (loc = null)}>All properties</button></p>
		{/if}

		{#if shown.length}
			<div class="board" class:single={!!loc}>
				{#each groups as g (g.key)}
					{#if g.rows.length}
						<details class="group" bind:open={unfolded[g.key]} aria-labelledby="g-{g.key}">
							<summary class="ghead">
								<span class="gname">
									<h2 id="g-{g.key}">{g.name}</h2>
									<span class="small">{g.running} · {g.taking}</span>
								</span>
								{#if g.bad}<span class="badn" title="Shut down, not taking water, offline or no reading">{g.bad} need a look</span>{/if}
								<svg class="chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
							</summary>
							<div class="gtools">
								<span class="small">{g.rows.length === g.total ? `${g.total} wells and injectors` : `Showing ${g.rows.length} of ${g.total}`}</span>
								<span class="glinks">
									{#if !loc}<button type="button" class="link" onclick={() => (loc = g.key)}>Show only</button> ·{/if}
									<a href="/map">Map</a>
								</span>
							</div>
							<div class="gbody">
								<div class="colhead" aria-hidden="true"><span>Well</span><span class="r">{day} · check-in</span></div>
								{#each g.leases as l (l.lease)}
									<h3 class="lhead">{l.lease} <span class="ops-num">{l.rows.length}</span></h3>
									<ul>
										{#each l.rows as r (r.key)}
											{@const st = STATE[r.state]}
											{@const isOpen = expanded.includes(r.key)}
											<li class:bad={bad(r.state)}>
												<WellSymbol kind={r.kind} state={r.state} />
												<span class="main">
													<a class="name" href="/wells/{encodeURIComponent(r.key)}">{r.name}</a>
													<span class="what">
														<b class="tone-{st.tone}">{st.word}</b>{#if r.note}<span class="note" class:issue={r.note.kind === 'issue'} class:dormant={r.note.kind === 'dormant'} class:clamp={!isOpen}>{' · '}{r.note.text}</span>{/if}
													</span>
												</span>
												<span class="val">
													<span class="ops-num" class:hot={hot(r.state) && r.value !== null} class:dim={r.value === null}>{valueText(r)}</span>
													<span class="ops-num seen" class:hot={r.state === 'off'} class:dim={!r.checkIn}>
														{r.checkIn ? checkInText(r.checkIn, data.now) : 'No check-in'}{#if r.checkIn && r.checkInSource && r.checkInSource !== 'device'}<span class="src">{' · '}{r.checkInSource}</span>{/if}
													</span>
												</span>
												{#if r.note}
													<button type="button" class="more" aria-expanded={isOpen} aria-label="{isOpen ? 'Shorten' : 'Show all of'} the note for {r.name}" onclick={() => toggleRow(r.key)}>
														<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d={isOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></svg>
													</button>
												{:else}
													<span aria-hidden="true"></span>
												{/if}
											</li>
										{/each}
									</ul>
								{/each}
							</div>
						</details>
					{:else}
						<section class="group quiet" aria-label="{g.name}: no wells match">
							{#if show === 'attention' || show === 'stopped'}
								<span class="tick" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5 9-10" /></svg></span>
							{/if}
							<b>{g.name}</b>
							<span class="small">{show === 'attention' ? 'Nothing needs a look' : show === 'stopped' ? 'Nothing stopped' : 'No wells match'}</span>
						</section>
					{/if}
				{/each}
			</div>
		{/if}

		<footer class="foot">
			<p>
				Circles are producing wells, triangles are injectors. Runtime is Amplified’s measured daily runtime; water is each injector’s daily injected volume. Both are complete UTC days, and check-in times are UTC. A value
				Amplified didn’t send shows as “No data”, never estimated.
			</p>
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

	.only {
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	/* One box per property, side by side (the Issues board), so every property is in view at once. */
	.board {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 380px), 1fr));
		gap: 16px;
		align-items: start;
	}

	.board.single {
		grid-template-columns: minmax(0, 1fr);
	}

	.group {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		overflow: hidden;
		min-width: 0;
	}

	.ghead {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 14px 16px 4px;
		list-style: none;
	}

	.ghead::-webkit-details-marker {
		display: none;
	}

	.gname {
		flex: 1;
		min-width: 0;
	}

	.ghead h2 {
		font-size: 18px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}

	.badn {
		flex: none;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--ops-danger-soft);
		font-size: 13px;
		font-weight: 700;
		color: var(--ops-danger-ink);
		white-space: nowrap;
	}

	.chev {
		display: none;
		flex: none;
		color: var(--ops-muted);
		transition: transform 0.15s;
	}

	details[open] .chev {
		transform: rotate(180deg);
	}

	.gtools {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		padding: 0 16px 10px;
	}

	.glinks {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		color: var(--ops-muted);
		white-space: nowrap;
	}

	.glinks a,
	.glinks .link {
		display: inline-flex;
		align-items: center;
		min-height: 32px;
		font-size: 13px;
		font-weight: 600;
		color: var(--ops-accent);
		text-decoration: none;
	}

	.glinks a:hover,
	.glinks .link:hover {
		text-decoration: underline;
	}

	.small {
		display: block;
		font-size: 13px;
		color: var(--ops-muted);
	}

	.colhead {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		padding: 6px 16px;
		border-top: 1px solid var(--ops-divider);
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	/* A box with many wells scrolls inside itself rather than pushing the others down. */
	@media (min-width: 721px) {
		.board:not(.single) .gbody {
			max-height: min(560px, calc(100vh - 300px));
			min-height: 240px;
			overflow-y: auto;
			overscroll-behavior: contain;
			scrollbar-width: thin;
			scrollbar-color: var(--ops-line) transparent;
		}

		/* On desktop the property header is a plain heading; only phones fold. */
		summary {
			pointer-events: none;
		}
	}

	.lhead {
		display: flex;
		justify-content: space-between;
		padding: 6px 16px;
		background: var(--ops-bg);
		border-top: 1px solid var(--ops-divider);
		font-size: 13px;
		font-weight: 600;
		color: var(--ops-ink-2);
		position: sticky;
		top: 0;
		z-index: 1;
	}

	.lhead .ops-num {
		color: var(--ops-muted);
		font-weight: 500;
	}

	ul {
		display: grid;
	}

	li {
		display: grid;
		grid-template-columns: 22px minmax(0, 1fr) auto 36px;
		gap: 10px;
		align-items: center;
		padding: 8px 6px 8px 16px;
		border-top: 1px solid var(--ops-divider);
	}

	li.bad {
		background: var(--ops-row-danger);
	}

	.main {
		display: grid;
		gap: 1px;
		min-width: 0;
	}

	.name {
		justify-self: start;
		font-size: 15px;
		font-weight: 600;
		color: var(--ops-ink);
		text-decoration: none;
	}

	.name:hover {
		color: var(--ops-accent);
		text-decoration: underline;
	}

	.what {
		min-width: 0;
		font-size: 13.5px;
		color: var(--ops-ink-2);
	}

	.what b {
		font-weight: 600;
	}

	.note.issue {
		color: var(--ops-danger-ink);
	}

	.note.dormant {
		color: var(--ops-muted);
		font-style: italic;
	}

	.what:has(.clamp) {
		display: -webkit-box;
		-webkit-line-clamp: 1;
		line-clamp: 1;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.val {
		display: grid;
		justify-items: end;
		gap: 1px;
		font-size: 14px;
		white-space: nowrap;
	}

	.seen {
		font-size: 12.5px;
		color: var(--ops-muted);
	}

	/* Where an injector's check-in came from when its own device sends none. */
	.seen .src {
		font-family: var(--ops-font);
	}

	.more {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border: 0;
		border-radius: 8px;
		background: transparent;
		color: var(--ops-muted);
		cursor: pointer;
	}

	.more:hover,
	.more[aria-expanded='true'] {
		background: var(--ops-bg);
		color: var(--ops-ink);
	}

	.group.quiet {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
		padding: 12px 16px;
		font-size: 15px;
	}

	.group.quiet .small {
		display: inline;
		margin-left: auto;
	}

	.tick {
		display: grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--ops-good-soft);
		color: var(--ops-good);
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

	/* Phones: one column, each property folds from its header. */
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

		.wide {
			display: none !important;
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

		.seg .ops-num {
			display: none;
		}

		.chips {
			flex-wrap: nowrap;
			overflow-x: auto;
			gap: 6px;
			margin: 0 -16px;
			padding: 0 16px 2px;
		}

		.chip {
			flex-shrink: 0;
			gap: 6px;
		}

		.chip :global(svg.sym) {
			width: 12px;
			height: 12px;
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

		.ghead {
			min-height: 56px;
			padding: 10px 14px;
			cursor: pointer;
		}

		.ghead h2 {
			font-size: 16px;
		}

		.chev {
			display: block;
		}

		.gtools {
			padding: 0 14px 8px;
		}

		.glinks a,
		.glinks .link {
			min-height: 44px;
		}

		.seen .src {
			display: none;
		}

		li {
			grid-template-columns: 22px minmax(0, 1fr) auto 44px;
			padding: 8px 4px 8px 14px;
		}

		.more {
			width: 44px;
			height: 44px;
		}
	}
</style>
