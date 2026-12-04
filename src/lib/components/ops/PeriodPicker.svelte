<script lang="ts">
	import { clampPeriod, presetPeriod, shortDay, type Period } from '$lib/leaco/ops/period';

	/**
	 * Direction A's period control: one segmented group (Latest day · Last 7 days · 30 days ·
	 * Dates…). "Dates…" opens a from/to pair; it also shows whenever the period isn't a preset.
	 */
	let { dates, period = $bindable(), compact = false }: { dates: string[]; period: Period; compact?: boolean } = $props();

	const presets = [
		{ id: 'day', label: 'Latest day' },
		{ id: '7', label: 'Last 7 days' },
		{ id: '30', label: '30 days' }
	] as const;

	const matches = (id: (typeof presets)[number]['id']) => {
		const q = presetPeriod(id, dates.length);
		return q.s === period.s && q.e === period.e;
	};
	// With fewer than 8 days, "Last 7 days" and "30 days" are the same span: light the shorter one.
	const active = $derived(presets.find((p) => matches(p.id))?.id ?? null);
	let custom = $state(false);
	const showRange = $derived(custom || active === null);

	function pick(id: (typeof presets)[number]['id']) {
		custom = false;
		period = presetPeriod(id, dates.length);
	}
	function setFrom(i: number) {
		period = clampPeriod({ s: i, e: Math.max(i, period.e) }, dates.length);
	}
	function setTo(i: number) {
		period = clampPeriod({ s: Math.min(i, period.s), e: i }, dates.length);
	}
</script>

<div class="period" class:compact>
	<div class="seg" role="group" aria-label="Period">
		{#each presets as p (p.id)}
			<button type="button" aria-pressed={!showRange && active === p.id} onclick={() => pick(p.id)}>{p.label}</button>
		{/each}
		<button type="button" aria-pressed={showRange} aria-expanded={showRange} onclick={() => (custom = !showRange)}>Dates…</button>
	</div>
	{#if showRange}
		<div class="range">
			<label>
				<span>From</span>
				<select aria-label="From" value={period.s} onchange={(e) => setFrom(+e.currentTarget.value)}>
					{#each dates as d, i (d)}<option value={i}>{shortDay(d)}</option>{/each}
				</select>
			</label>
			<label>
				<span>to</span>
				<select aria-label="To" value={period.e} onchange={(e) => setTo(+e.currentTarget.value)}>
					{#each dates as d, i (d)}<option value={i}>{shortDay(d)}</option>{/each}
				</select>
			</label>
		</div>
	{/if}
</div>

<style>
	.period {
		display: grid;
		gap: 8px;
		justify-items: end;
	}

	/* Narrow homes (the Map page's sidebar): two by two, never a lone button on a second row. */
	.compact {
		justify-items: stretch;
	}

	.compact .seg {
		display: grid;
		grid-template-columns: 1fr 1fr;
	}

	.compact .range {
		justify-content: flex-start;
	}

	.seg {
		display: flex;
		flex-wrap: wrap;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		padding: 3px;
	}

	.seg button {
		min-height: 40px;
		padding: 0 14px;
		border-radius: 6px;
		color: var(--ops-ink-2);
		white-space: nowrap;
	}

	.seg button:hover {
		background: var(--ops-sunken);
	}

	.seg button[aria-pressed='true'] {
		background: var(--ops-accent);
		color: var(--ops-on-fill);
		font-weight: 600;
	}

	.range {
		display: flex;
		gap: 10px;
		font-size: 14px;
		color: var(--ops-muted);
	}

	.range label {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.range select {
		min-height: 40px;
		border: 1px solid var(--ops-line);
		border-radius: 6px;
		background-color: var(--ops-panel);
		padding: 0 30px 0 8px;
		color: var(--ops-ink);
		font-weight: 600;
	}

	@media (max-width: 640px) {
		.period {
			justify-items: stretch;
		}

		.seg button {
			flex: 1 1 auto;
			min-height: 44px;
			padding: 0 10px;
		}
	}
</style>
