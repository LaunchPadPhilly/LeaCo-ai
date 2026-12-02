<script lang="ts">
	import { googleDirectionsUrl } from '$lib/leaco/ops/directions';
	import type { LiveSnapshot } from '$lib/leaco/ops/live';
	import { latestDailyDay, recentIssues, type NeedItem, type RecentWindow } from '$lib/leaco/ops/needs';
	import type { OpsData } from '$lib/leaco/ops/types';
	import { shortDay } from '$lib/leaco/ops/period';

	/**
	 * "Recent issues": the first thing on the Overview. The five wells or injectors that most
	 * recently stopped after working in the last day or week (`recentIssues`), and a link to
	 * the Issues page for everything else. Shapes follow the status key, so color is never the
	 * only signal.
	 */
	let {
		items,
		live,
		asOf = null,
		ops = null
	}: {
		items: NeedItem[];
		live: LiveSnapshot | null;
		/** The Overview's picked day (YYYY-MM-DD) when it isn't its latest; an earlier day shows what had stopped by then. */
		asOf?: string | null;
		ops?: OpsData | null;
	} = $props();

	const LIMIT = 5;
	let window = $state<RecentWindow>(7);
	const latest = $derived(latestDailyDay(live));
	const past = $derived(asOf !== null && latest !== null && asOf < latest);
	const rows = $derived(recentIssues(items, live, window, asOf, ops, shortDay));
	const shown = $derived(rows.slice(0, LIMIT));
	const WINDOWS = $derived<{ value: RecentWindow; label: string }[]>([
		{ value: 1, label: past ? 'Working the day before' : 'Working yesterday' },
		{ value: 7, label: past ? 'Working the 7 days before' : 'Working last 7 days' }
	]);

	const worked = (r: (typeof rows)[number]) =>
		r.assetKind === 'injector' ? `Took ${Math.round(r.lastValue).toLocaleString('en-US')} bbl on ${shortDay(r.lastWorking)}` : `Ran ${Math.round(r.lastValue)}% on ${shortDay(r.lastWorking)}`;
</script>

<section class="needs" aria-labelledby="needs-title">
	<div class="head">
		<div>
			<h2 id="needs-title">Recent issues</h2>
			<p class="sub">
				{#if past && asOf}Wells and injectors that had stopped on {shortDay(asOf)} after working · newest first{:else}Wells and injectors that were working and have stopped · newest first{/if}
			</p>
		</div>
		<div class="seg" role="group" aria-label="Was working">
			{#each WINDOWS as w (w.value)}
				<button type="button" aria-pressed={window === w.value} onclick={() => (window = w.value)}>{w.label}</button>
			{/each}
		</div>
	</div>

	{#if shown.length === 0}
		<div class="clear">
			<span class="tick" aria-hidden="true">
				<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12l5 5 9-10" /></svg>
			</span>
			<p>
				<b>Nothing new.</b>
				{#if past && asOf}No well or injector that was working {window === 1 ? 'the day before' : 'in the 7 days before'} had stopped on {shortDay(asOf)}.{:else}No well or injector that was working {window === 1 ? 'yesterday' : 'in the last 7 days'} has stopped.{/if}
			</p>
		</div>
	{:else}
		<ul>
			{#each shown as item (item.key)}
				<li>
					<span class="glyph {item.kind}" class:inj={item.assetKind === 'injector'} aria-hidden="true">
						{#if item.kind === 'offline'}?{:else}✕{/if}
					</span>
					<span class="who">
						<a class="name" href="/wells/{encodeURIComponent(item.key)}">{item.name}</a>
						{#if item.property || item.lease}<span class="small">{[item.property, item.lease].filter(Boolean).join(' · ')}</span>{/if}
					</span>
					<span class="what">
						<span title={item.detail.length > 120 ? item.detail : undefined}><b class="state {item.kind}">{item.state}</b> · {item.detail.length > 120 ? `${item.detail.slice(0, 118).trimEnd()}…` : item.detail}</span>
						<span class="small">{worked(item)}</span>
					</span>
					<span class="acts">
						{#if item.location}
							<a class="btn" href={googleDirectionsUrl(item.location)} target="_blank" rel="noopener noreferrer">Directions</a>
						{:else}
							<a class="btn ghost" href="/wells/{encodeURIComponent(item.key)}" aria-label="Details for {item.name}">Details</a>
						{/if}
					</span>
				</li>
			{/each}
		</ul>
	{/if}
	<a class="all" href="/issues">{items.length ? `See all ${items.length} open issues by location` : 'See all issues by location'} <span aria-hidden="true">→</span></a>
</section>

<style>
	.needs {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		overflow: hidden;
		min-width: 0;
	}

	.head {
		padding: 20px 20px 14px;
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 12px;
		flex-wrap: wrap;
	}

	.seg {
		display: flex;
		background: var(--ops-bg);
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		padding: 3px;
	}

	.seg button {
		min-height: 36px;
		padding: 0 12px;
		border-radius: 6px;
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	.seg button[aria-pressed='true'] {
		background: var(--ops-panel);
		color: var(--ops-ink);
		font-weight: 600;
		box-shadow: 0 1px 2px rgb(27 33 39 / 12%);
	}

	.all {
		display: flex;
		justify-content: space-between;
		align-items: center;
		min-height: 48px;
		padding: 0 20px;
		border-top: 1px solid var(--ops-divider);
		background: var(--ops-bg);
		font-weight: 600;
		color: var(--ops-accent);
		text-decoration: none;
	}

	.all:hover {
		color: var(--ops-accent-hover);
		text-decoration: underline;
	}

	h2 {
		font-size: 20px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}

	.sub {
		margin-top: 4px;
		color: var(--ops-muted);
		font-size: 14px;
	}

	ul {
		display: grid;
	}

	li {
		display: grid;
		grid-template-columns: 28px minmax(0, 1.3fr) minmax(0, 1.8fr) auto;
		padding: 14px 20px;
		gap: 14px;
		align-items: center;
		border-top: 1px solid var(--ops-divider);
	}

	.glyph {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		color: var(--ops-on-fill);
		font-size: 13px;
		font-weight: 700;
		background: var(--ops-danger);
	}

	.glyph.inj {
		border-radius: 4px;
	}

	.glyph.offline {
		background: var(--ops-offline);
	}

	.glyph.ticket {
		background: var(--ops-warn-fill);
		border-radius: 5px;
	}

	.who,
	.what {
		display: grid;
		gap: 1px;
		min-width: 0;
		font-size: 14.5px;
	}

	.name {
		font-weight: 600;
		color: var(--ops-ink);
		text-decoration: none;
	}

	.name:hover {
		color: var(--ops-accent);
		text-decoration: underline;
	}

	.small {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.state {
		color: var(--ops-danger);
	}

	.state.offline {
		color: var(--ops-ink-2);
	}

	.state.ticket {
		color: var(--ops-warn);
	}

	.acts {
		display: flex;
		gap: 8px;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 12px;
		border: 1px solid var(--ops-line);
		border-radius: 6px;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-accent);
		text-decoration: none;
		background: var(--ops-panel);
	}

	.btn.ghost {
		border-color: transparent;
		background: transparent;
	}

	.btn:hover {
		color: var(--ops-accent-hover);
		border-color: var(--ops-accent);
	}


	.clear {
		display: flex;
		gap: 12px;
		align-items: center;
		padding: 18px 20px 22px;
		border-top: 1px solid var(--ops-divider);
	}

	.tick {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: var(--ops-good-soft);
		color: var(--ops-good);
		flex-shrink: 0;
	}


	@media (max-width: 760px) {
		li {
			grid-template-columns: 24px minmax(0, 1fr) auto;
			gap: 10px;
			padding: 10px 14px;
		}

		.what {
			grid-column: 2;
			grid-row: 2;
		}

		.what .small {
			display: none;
		}

		.acts {
			grid-column: 3;
			grid-row: 1 / span 2;
		}

		.btn {
			min-height: 44px;
		}

		.head {
			padding: 14px 14px 8px;
		}

		.seg {
			width: 100%;
		}

		.seg button {
			flex: 1;
			font-size: 13px;
		}

		.all {
			padding: 0 14px;
		}
	}
</style>
