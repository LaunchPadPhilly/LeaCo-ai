<script lang="ts">
	import { agoText, isOffline, type LiveSnapshot, type LiveState, type LiveWell } from '$lib/leaco/ops/live';
	import { INJECTOR_STATUS, WELL_STATUS } from '$lib/leaco/ops/status';

	/**
	 * "Right now" beside "Recent issues" (direction A): producing wells live from Amplified,
	 * injectors taking water on the latest day, and open Amplified tickets. Each card says where
	 * its number comes from; a missing number shows as missing.
	 */
	type InjectorCounts = { take: number; stuck: number; idle: number; nodata: number; total: number };
	let {
		live,
		now,
		nameOf,
		injectors,
		injectorSource
	}: {
		live: LiveState;
		now: number;
		nameOf: (key: string) => string;
		injectors: InjectorCounts | null;
		/** e.g. "from Amplified, Nov 29" or "from the Nov 24 report". */
		injectorSource: string;
	} = $props();

	const snap = $derived<LiveSnapshot | null>(live.status === 'ok' ? live.snapshot : live.status === 'error' ? live.snapshot : null);

	const wells = $derived(snap ? Object.values(snap.wells) : []);
	const count = (s: LiveWell['status']) => wells.filter((w) => w.status === s).length;
	const offline = $derived(wells.filter((w) => w.status !== null && isOffline(w, now)));
	const ticketRows = $derived(wells.flatMap((w) => w.tickets.map((t) => ({ w, t }))));
	const pct = (n: number, total: number) => `${(n / Math.max(total, 1)) * 100}%`;
</script>

<section class="now" aria-labelledby="now-title">
	<h2 id="now-title" class="ops-eyebrow">Right now · live from Amplified</h2>

	{#if live.status === 'error'}
		<p class="msg bad" role="alert">Couldn’t refresh from Amplified: {live.reason}{snap ? ` Showing data from ${agoText(snap.syncedAt, now)}.` : ''}</p>
	{:else if live.status === 'none'}
		<p class="msg">{live.reason}</p>
	{/if}

	{#if snap}
		<div class="card">
			<div class="row">
				<span class="label">Producing wells</span>
				<span class="value ops-num">{count('Running')}<small>{' / '}{wells.length} running</small></span>
			</div>
			<div class="bar" role="img" aria-label="{count('Running')} running, {count('Idle')} idle, {count('Shutdown')} shut down, {count(null)} no reading, of {wells.length}">
				{#if count('Running')}<i style:width={pct(count('Running'), wells.length)} style:background={WELL_STATUS.run.color}></i>{/if}
				{#if count('Idle')}<i style:width={pct(count('Idle'), wells.length)} style:background="var(--ops-warn-fill)"></i>{/if}
				{#if count('Shutdown')}<i style:width={pct(count('Shutdown'), wells.length)} style:background={WELL_STATUS.down.color}></i>{/if}
				{#if count(null)}<i class="hatch" style:width={pct(count(null), wells.length)}></i>{/if}
			</div>
			<p class="legend">
				● {count('Running')} running · ◐ {count('Idle')} idle · <b class:bad={count('Shutdown') > 0}>✕ {count('Shutdown')} shut down</b> · ○ {count(null)} no reading
			</p>
			{#if offline.length}<p class="note bad">? {offline.length} haven’t checked in for over a day, so their status may be out of date.</p>{/if}
		</div>
	{/if}

	<div class="card">
		<div class="row">
			<span class="label">Injectors taking water</span>
			<span class="value ops-num">{#if injectors}{injectors.take}<small>{' / '}{injectors.total}</small>{:else}<span class="none">No data</span>{/if}</span>
		</div>
		{#if injectors && injectors.total}
			<div class="bar" role="img" aria-label="{injectors.take} taking water, {injectors.stuck} stuck, {injectors.idle} idle, {injectors.nodata} no reading, of {injectors.total}">
				{#if injectors.take}<i style:width={pct(injectors.take, injectors.total)} style:background={INJECTOR_STATUS.take.color}></i>{/if}
				{#if injectors.stuck}<i style:width={pct(injectors.stuck, injectors.total)} style:background={INJECTOR_STATUS.stuck.color}></i>{/if}
				{#if injectors.idle}<i style:width={pct(injectors.idle, injectors.total)} style:background="color-mix(in srgb, var(--ops-water) 40%, var(--ops-panel))"></i>{/if}
				{#if injectors.nodata}<i class="hatch" style:width={pct(injectors.nodata, injectors.total)}></i>{/if}
			</div>
			<p class="legend">
				▲ {injectors.take} taking · <b class:bad={injectors.stuck > 0}>✕ {injectors.stuck} stuck</b> · △ {injectors.idle} idle{#if injectors.nodata} · {injectors.nodata} no reading{/if} · {injectorSource}
			</p>
		{:else}
			<p class="legend">{injectorSource}</p>
		{/if}
	</div>

	{#if snap}
		<div class="card">
			<div class="row">
				<span class="label">Open Amplified tickets</span>
				<span class="value ops-num">{ticketRows.length}</span>
			</div>
			{#if ticketRows.length}
				<ul class="tickets">
					{#each ticketRows.slice(0, 3) as { w, t }, i (i)}
						<li><a href="/wells/{encodeURIComponent(w.key)}"><b>{t.title}</b></a> · {nameOf(w.key)}{t.priority ? ` · ${t.priority}` : ''}</li>
					{/each}
				</ul>
				{#if ticketRows.length > 3}<a class="more" href="/issues">All {ticketRows.length} on Issues</a>{/if}
			{/if}
		</div>
		{#if snap.warnings.length}
			<p class="msg">Some Amplified data came back with errors ({snap.warnings.length}); those values show as “No data”.</p>
		{/if}
	{/if}
</section>

<style>
	.now {
		display: flex;
		flex-direction: column;
		gap: 16px;
		min-width: 0;
	}

	.now h2 {
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.06em;
	}

	.card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 18px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.row {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
	}

	.label {
		font-size: 15px;
		font-weight: 600;
	}

	.value {
		font-size: 26px;
		font-weight: 600;
		line-height: 1.1;
		white-space: nowrap;
	}

	.value small {
		font-size: 15px;
		font-weight: 500;
		color: var(--ops-muted);
	}

	.none {
		font-size: 15px;
		color: var(--ops-muted);
	}

	.bar {
		display: flex;
		height: 12px;
		gap: 2px;
		border-radius: 3px;
		overflow: hidden;
	}

	.bar i {
		display: block;
		height: 100%;
	}

	.bar i.hatch {
		background: var(--ops-hatch-strong);
	}

	.legend {
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	.legend b {
		font-weight: 600;
	}

	.bad {
		color: var(--ops-danger);
	}

	.note {
		font-size: 13px;
	}

	.msg {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.tickets {
		display: grid;
		gap: 4px;
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	.tickets a,
	.more {
		color: var(--ops-accent);
	}

	.tickets a:hover,
	.more:hover {
		color: var(--ops-accent-hover);
	}

	.more {
		font-size: 14px;
		font-weight: 600;
	}
</style>
