<script lang="ts">
	import { fmt } from '$lib/leaco/ops/format';
	import { casingSensorText } from '$lib/leaco/ops/injectorPressure';
	import { agoText, checkInOf, isOffline, type LiveWell } from '$lib/leaco/ops/live';
	import { readingTimeText } from '$lib/leaco/wells/list';

	/** A well's live Amplified readings inside its detail drawer. */
	let {
		well,
		notLinked,
		syncedAt,
		now
	}: { well: LiveWell | null; notLinked: string | null; syncedAt: string | null; now: number } = $props();

	const statusColor = (s: LiveWell['status']) =>
		s === 'Running' ? 'var(--ops-good)' : s === 'Shutdown' ? 'var(--ops-danger)' : s === 'Idle' ? 'var(--ops-warn)' : 'var(--ops-muted)';
	const psi = (v: number | null) => (v === null ? 'No data' : `${fmt(v, 1)} psi`);
	// An injector without its own check-in shows its casing sensor's or pressure reading's (see checkInOf).
	const checkIn = $derived(checkInOf(well));
</script>

{#snippet readAt(value: number | null | undefined, at: string | null | undefined)}
	{#if value !== null && value !== undefined}<span class="at">{readingTimeText(at, now)}</span>{/if}
{/snippet}

<section class="livebox" aria-labelledby="livebox-title">
	<h3 id="livebox-title">Live from Amplified{syncedAt ? ` · ${agoText(syncedAt, now)}` : ''}</h3>
	{#if well}
		{#if well.link === 'probable'}
			<p class="offline">Linked as probable, not confirmed: {well.linkNote ?? 'same lease and well number'}.</p>
		{/if}
		<p class="status">
			Right now: <b style:color={statusColor(well.status)}>{well.status ?? 'No reading'}</b>
		</p>
		{#if isOffline(well, now)}
			<p class="offline">The device hasn’t checked in for over a day{well.lastConnection ? ` (last ${well.lastConnection} UTC)` : ''}, so this status may be out of date.</p>
		{/if}
		<table>
			<tbody>
				<tr><th scope="row">Runtime yesterday (Central time)</th><td>{well.runtimeYesterday === null ? 'No data' : `${fmt(well.runtimeYesterday, 1)}%`}</td></tr>
				{#if well.casingSensor !== undefined}
					<tr><th scope="row">Injection pressure</th><td>{psi(well.injectionPressure ?? null)}{@render readAt(well.injectionPressure, well.injectionPressureAt)}</td></tr>
				{:else}
					<tr><th scope="row">Tubing pressure</th><td>{psi(well.tubingPressure)}{@render readAt(well.tubingPressure, well.tubingPressureAt)}</td></tr>
				{/if}
				<tr><th scope="row">Casing pressure</th><td>{casingSensorText(well) ?? psi(well.casingPressure)}{#if !casingSensorText(well)}{@render readAt(well.casingPressure, well.casingPressureAt)}{/if}</td></tr>
				<tr>
					<th scope="row">Last check-in</th>
					<td>{checkIn.at ? `${checkIn.at} UTC` : 'No data'}{#if checkIn.at && checkIn.source !== 'device'}<span class="at">from its {checkIn.source}; the injector sends none</span>{/if}</td>
				</tr>
			</tbody>
		</table>
		{#if well.tickets.length}
			<ul class="tickets">
				{#each well.tickets as t, i (t.id ?? i)}
					<li><b>{t.title}</b>{t.priority ? ` · ${t.priority}` : ''}{t.created ? ` · opened ${t.created.slice(0, 10)}` : ''}</li>
				{/each}
			</ul>
		{:else}
			<p class="fine">No open tickets.</p>
		{/if}
		<p class="fine">Amplified asset {well.customerAssetId}{well.amplifiedId !== null ? ` (#${well.amplifiedId})` : ''}.</p>
	{:else if notLinked}
		<p class="fine"><b>Not linked to Amplified yet.</b> {notLinked} See docs/leaco/amplified-findings.md.</p>
	{:else}
		<p class="fine">No live data synced yet.</p>
	{/if}
</section>

<style>
	.livebox {
		display: grid;
		gap: 6px;
		border: 1px solid var(--ops-line);
		border-left: 4px solid var(--ops-accent);
		border-radius: 10px;
		padding: 10px 12px;
	}

	h3 {
		font-size: 12.5px;
		font-weight: 700;
	}

	.status {
		font-size: 14px;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 12.5px;
	}

	th {
		text-align: left;
		font-weight: 400;
		color: var(--ops-muted);
		padding: 3px 8px 3px 0;
		width: 55%;
	}

	td {
		padding: 3px 0;
		font-weight: 600;
	}

	/* When the value was read, under it. */
	.at {
		display: block;
		font-size: 12px;
		font-weight: 400;
		color: var(--ops-muted);
	}

	.tickets {
		display: grid;
		gap: 4px;
		font-size: 12.5px;
		background: var(--ops-danger-soft);
		border-radius: 6px;
		padding: 6px 8px;
	}

	.offline {
		font-size: 12px;
		color: var(--ops-danger);
	}

	.fine {
		font-size: 11.5px;
		color: var(--ops-muted);
	}
</style>
