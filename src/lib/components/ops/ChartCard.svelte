<script lang="ts">
	import { fmt } from '$lib/leaco/ops/format';
	import { longDay, shortDay, type Period } from '$lib/leaco/ops/period';

	/**
	 * One period card on the Overview (direction A): the period's value, the change against the
	 * same number of days just before, and a bar per day. Days in the period are solid, the days
	 * before them faded, and a day with no value is a hatched bar, never a zero.
	 *
	 * `mode` "average" shows the per-day average over the reported days; "last" shows the
	 * period's last day (counts such as wells running, where an average reads oddly).
	 */
	let {
		title,
		unit,
		values,
		dates,
		period,
		color,
		note,
		decimals = 0,
		mode = 'average',
		total = null,
		onpick,
		today = null
	}: {
		title: string;
		unit: string;
		values: (number | null)[];
		dates: string[];
		period: Period;
		/** A CSS color (a var(--ops-…) token); faded bars mix it toward transparent. */
		color: string;
		note: string;
		decimals?: number;
		mode?: 'average' | 'last';
		/** For "last" mode: shown as "of N". */
		total?: number | null;
		/** Click a day's bar: show that day everywhere on the page. */
		onpick?: (i: number) => void;
		/** A line about today's partial UTC day, kept apart from the complete days above. */
		today?: string | null;
	} = $props();

	const len = $derived(period.e - period.s + 1);

	function average(s: number, e: number): number | null {
		let sum = 0;
		let n = 0;
		for (let i = Math.max(0, s); i <= e; i++) {
			const v = values[i];
			if (v === null || v === undefined) continue;
			sum += v;
			n++;
		}
		return n ? sum / n : null;
	}

	const value = $derived(mode === 'last' ? (values[period.e] ?? null) : average(period.s, period.e));
	const prior = $derived.by(() => {
		if (period.s === 0) return null;
		if (mode === 'last') return values[period.s - 1] ?? null;
		return average(period.s - len, period.s - 1);
	});
	const compareText = $derived(len === 1 ? `vs ${shortDay(dates[period.s - 1] ?? dates[0])}` : `vs the ${len} days before`);

	const delta = $derived.by((): { text: string; dir: -1 | 0 | 1 } | null => {
		if (value === null || prior === null) return null;
		if (mode === 'last') {
			const d = value - prior;
			if (d === 0) return { text: `No change ${compareText}`, dir: 0 };
			return { text: `${d > 0 ? '▲' : '▼'} ${Math.abs(d)} ${compareText}`, dir: d > 0 ? 1 : -1 };
		}
		if (prior === 0) return null;
		const p = ((value - prior) / prior) * 100;
		if (Math.abs(p) < 0.5) return { text: `No change ${compareText}`, dir: 0 };
		return { text: `${p > 0 ? '▲' : '▼'} ${Math.round(Math.abs(p))}% ${compareText}`, dir: p > 0 ? 1 : -1 };
	});

	/**
	 * The period plus the same span before it, at least 14 days when there are that many, always
	 * running to the latest day so a later day can still be picked after choosing an earlier one.
	 */
	const last = $derived(Math.max(period.e, dates.length - 1));
	const start = $derived(Math.max(0, Math.min(period.s - len, last - 13)));
	const bars = $derived(values.slice(start, last + 1).map((v, j) => ({ v, i: start + j })));
	const inPeriod = (i: number) => i >= period.s && i <= period.e;
	const barLabel = (b: { v: number | null; i: number }) =>
		`${longDay(dates[b.i])}: ${b.v === null ? 'no data' : `${fmt(b.v, decimals)} ${unit}`}. Show this day.`;
	const max = $derived(Math.max(1, ...bars.map((b) => b.v ?? 0)));
</script>

<article class="chart">
	<h3>{title}</h3>
	<div class="value ops-num">
		{#if value === null}<span class="none">No data</span>{:else}{fmt(value, decimals)}<small>{mode === 'last' && total !== null ? ` / ${fmt(total)}` : ''} {unit}</small>{/if}
	</div>
	<div class="delta" class:up={delta?.dir === 1} class:down={delta?.dir === -1}>{delta?.text ?? 'Nothing earlier to compare'}</div>
	<!-- Always present, so every card in a row keeps its bars on the same line. -->
	<p class="today">{today ?? ''}</p>
	<div class="bars" role="group" aria-label="{title}, one bar per day">
		{#each bars as b (b.i)}
			<button
				type="button"
				class="bar"
				class:sel={len === 1 && b.i === period.e}
				aria-label={barLabel(b)}
				aria-pressed={len === 1 && b.i === period.e}
				title="{shortDay(dates[b.i])}: {b.v === null ? 'No data' : fmt(b.v, decimals)}"
				disabled={!onpick}
				onclick={() => onpick?.(b.i)}
			>
				{#if b.v === null}
					<span class="nodata"></span>
				{:else}
					<span style:height="{Math.max(4, Math.round((b.v / max) * 100))}%" style:background={inPeriod(b.i) ? color : `color-mix(in srgb, ${color} 33%, transparent)`}></span>
				{/if}
			</button>
		{/each}
	</div>
	<div class="axis"><span>{shortDay(dates[start])}</span><span>{note}</span><span>{shortDay(dates[last])}</span></div>
</article>

<style>
	.chart {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 18px;
		display: flex;
		flex-direction: column;
		gap: 6px;
		min-width: 0;
	}

	h3 {
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-ink-2);
	}

	.value {
		font-size: 30px;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.15;
	}

	.value small {
		font-size: 14px;
		font-weight: 500;
		color: var(--ops-muted);
		letter-spacing: 0;
	}

	.none {
		font-size: 18px;
		color: var(--ops-muted);
	}

	.delta {
		font-size: 13px;
		font-weight: 500;
		color: var(--ops-muted);
	}

	/* Room for up to three lines of note; the bars and axis sit at the bottom of the card,
	   so cards in a row line up whatever their notes say. */
	.today {
		flex: 1 0 auto;
		min-height: calc(3 * 1.4em);
		font-size: 12px;
		line-height: 1.4;
		color: var(--ops-muted);
	}

	.delta.up {
		color: var(--ops-good);
	}

	.delta.down {
		color: var(--ops-danger);
	}

	.bars {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 64px;
		margin-top: 8px;
		border-bottom: 1px solid var(--ops-line);
	}

	/* Each day is a full-height button, so the whole column is the target, not just the bar. */
	.bar {
		flex: 1;
		min-width: 0;
		height: 100%;
		display: flex;
		align-items: flex-end;
		padding: 0;
		border: 0;
		background: transparent;
		border-radius: 2px 2px 0 0;
		cursor: pointer;
	}

	.bar:disabled {
		cursor: default;
	}

	.bar:not(:disabled):hover {
		background: var(--ops-bg);
	}

	.bar:focus-visible {
		outline: 2px solid var(--ops-accent);
		outline-offset: 1px;
	}

	.bar span {
		width: 100%;
		border-radius: 2px 2px 0 0;
	}

	.bar.sel span {
		box-shadow: 0 0 0 2px var(--ops-ink);
	}

	.bars .nodata {
		height: 100%;
		background: var(--ops-hatch);
		border: 1px dashed var(--ops-dash);
		border-bottom: 0;
	}

	.axis {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		font-size: 12px;
		color: var(--ops-muted);
	}

	@media (max-width: 640px) {
		.chart {
			padding: 12px;
		}

		.value {
			font-size: 24px;
		}

		.bars {
			height: 40px;
		}

		.axis span:nth-child(2) {
			display: none;
		}
	}

	/* One card per row here (the grid's 260 px minimum), so there's nothing to line up with. */
	@media (max-width: 560px) {
		.today {
			min-height: 0;
		}

		.today:empty {
			display: none;
		}
	}
</style>
