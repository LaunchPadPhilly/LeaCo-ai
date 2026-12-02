<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { appConfig } from '$lib/appConfig';
	import { fmt } from '$lib/leaco/ops/format';
	import { shortDay } from '$lib/leaco/ops/period';
	import type { ReportDay, ReportDayState } from '$lib/leaco/reportsCalendar';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const STATE: Record<ReportDayState, { word: string; mark: string; tone: string }> = {
		ok: { word: 'OK', mark: '●', tone: 'good' },
		rounding: { word: 'Rounding', mark: '◐', tone: 'warn' },
		mismatch: { word: 'Doesn’t add up', mark: '✕', tone: 'danger' },
		'no-total': { word: 'No total', mark: '○', tone: 'none' },
		missing: { word: 'Missing', mark: '—', tone: 'missing' },
		due: { word: 'Not arrived yet', mark: 'due', tone: 'due' }
	};

	const latest = $derived(data.days.find((d) => d.state !== 'missing' && d.state !== 'due') ?? null);
	const due = $derived(data.days.find((d) => d.state === 'due') ?? null);
	const last30 = $derived(data.days.slice(0, 30));
	const missing = $derived(last30.filter((d) => d.state === 'missing'));
	const toCheck = $derived(last30.filter((d) => d.state === 'mismatch'));

	/** Month grids (Monday first) for the months the days cover, newest first. */
	const months = $derived.by(() => {
		const byDate = new Map(data.days.map((d) => [d.date, d]));
		const keys = [...new Set(data.days.map((d) => d.date.slice(0, 7)))].sort().reverse().slice(0, 2);
		return keys.map((ym) => {
			const [y, m] = ym.split('-').map(Number);
			const first = new Date(Date.UTC(y, m - 1, 1));
			const lead = (first.getUTCDay() + 6) % 7;
			const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
			const cells: ({ day: number; d: ReportDay | null } | null)[] = Array.from({ length: lead }, () => null);
			for (let i = 1; i <= n; i++) cells.push({ day: i, d: byDate.get(`${ym}-${String(i).padStart(2, '0')}`) ?? null });
			return { label: first.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }), cells };
		});
	});

	const checkText = (d: ReportDay) => {
		if (d.state === 'missing') return 'No report for this day';
		if (d.state === 'due') return 'Usually arrives in the morning';
		const parts: string[] = [];
		if (d.worstCheck && d.worstCheck.gap !== 0) parts.push(`${d.worstCheck.label} total ${fmt(d.worstCheck.sum, 1)} vs ${fmt(d.worstCheck.total, 1)} (off by ${fmt(Math.abs(d.worstCheck.gap), 1)} bbl)`);
		if (d.headerRowGap) parts.push(`header says ${d.injectorsTaking?.[0]} injectors taking water, rows show ${(d.injectorsTaking?.[0] ?? 0) - d.headerRowGap}`);
		return parts.join(' · ');
	};
</script>

<svelte:head>
	<title>Daily reports · {appConfig.displayName}</title>
</svelte:head>

<div class="ops reports">
	<main class="body">
		<div class="title">
			<h1>Daily reports</h1>
			<p>The LeaCo daily reports{data.source === 'dropbox' ? ', synced from Dropbox' : ' (local files)'}. The Overview takes its numbers from Amplified; these are the reports as LeaCo sent them, shown exactly as reported.</p>
		</div>

		{#if data.problem}<p class="banner bad" role="alert">{data.problem}</p>{/if}

		{#if data.days.length === 0}
			<section class="card empty">
				<b>No daily reports yet</b>
				<p>{data.source === 'dropbox' ? 'No reports have been synced from the Dropbox “Daily Reports” folder. Once the document sync runs, they show up here.' : 'The local report file has no reports.'}</p>
			</section>
		{:else}
			<div class="tiles">
				<div class="tile"><span class="lbl">Latest report</span><span class="ops-num val">{latest ? shortDay(latest.date) : 'None'}</span><span class="lbl">{data.reportCount} on hand</span></div>
				<div class="tile">
					<span class="lbl">{due ? `Report for ${shortDay(due.date)}` : 'Expected report'}</span>
					<span class="val small {due ? 'tone-warn' : 'tone-good'}">{due ? 'Not arrived yet' : 'In'}</span>
					<span class="lbl">usually in by morning</span>
				</div>
				<div class="tile"><span class="lbl">Missing, last 30 days</span><span class="ops-num val">{missing.length}</span><span class="lbl">{missing.slice(0, 3).map((d) => shortDay(d.date)).join(', ') || 'none'}</span></div>
				<div class="tile"><span class="lbl">Need checking with LeaCo</span><span class="ops-num val" class:tone-danger={toCheck.length > 0}>{toCheck.length}</span><span class="lbl">rows don’t match the total</span></div>
			</div>

			<div class="months">
				{#each months as m (m.label)}
					<section class="card" aria-label={m.label}>
						<div class="chead"><h2>{m.label}</h2></div>
						<div class="dow" aria-hidden="true"><span>Mon</span><span>Tue</span><span>Wed</span><span>Thu</span><span>Fri</span><span>Sat</span><span>Sun</span></div>
						<ol class="grid">
							{#each m.cells as c, i (i)}
								{#if c === null}
									<li class="blank" aria-hidden="true"></li>
								{:else}
									<li class="day {c.d ? STATE[c.d.state].tone : 'none-yet'}" title={c.d ? `${shortDay(c.d.date)}: ${STATE[c.d.state].word}` : undefined}>
										<span class="n ops-num">{c.day}</span>
										{#if c.d}<span class="m">{STATE[c.d.state].mark}</span><span class="ops-sr">{STATE[c.d.state].word}</span>{/if}
									</li>
								{/if}
							{/each}
						</ol>
						<p class="lbl">● OK · ◐ rounding (within 3 bbl) · ✕ doesn’t add up · — missing · dashed = due</p>
					</section>
				{/each}
			</div>

			<section class="card list" aria-labelledby="recent">
				<h2 id="recent">Recent reports</h2>
				<div class="scroll">
					<table>
						<thead>
							<tr><th scope="col">Report day</th><th scope="col" class="r">Water injected</th><th scope="col">Wells running</th><th scope="col">Injectors taking water</th><th scope="col">Check</th></tr>
						</thead>
						<tbody>
							{#each data.days.slice(0, 31) as d (d.date)}
								<tr class={STATE[d.state].tone}>
									<th scope="row">{shortDay(d.date)}</th>
									<td class="r ops-num">{d.water !== null ? `${fmt(d.water)} bbl` : 'No data'}</td>
									<td class="ops-num">{d.wellsRunning ? `${d.wellsRunning[0]} / ${d.wellsRunning[1]}` : 'No data'}</td>
									<td class="ops-num">{d.injectorsTaking ? `${d.injectorsTaking[0]} / ${d.injectorsTaking[1]}` : 'No data'}</td>
									<td><b class="tone-{STATE[d.state].tone}">{STATE[d.state].word}</b><span class="lbl">{checkText(d)}</span></td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				<p class="lbl">The header’s injector count can differ from the per-injector rows; the header count is used for the headline number.</p>
			</section>
		{/if}

		{#if data.skipped.length}
			<section class="card" aria-labelledby="skipped">
				<h2 id="skipped">Files that couldn’t be used ({data.skipped.length})</h2>
				<ul class="skipped">
					{#each data.skipped as s, i (i)}<li><b>{s.name}</b><span class="lbl">{s.reason}</span></li>{/each}
				</ul>
			</section>
		{/if}
	</main>
</div>

<style>
	.reports {
		min-height: auto;
	}

	.body {
		max-width: 1360px;
		margin: 0 auto;
		padding: 24px clamp(16px, 2.5vw, 28px) 40px;
		display: grid;
		gap: 18px;
	}

	.title h1 {
		font-size: 28px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.title p {
		margin-top: 4px;
		color: var(--ops-muted);
		max-width: 820px;
	}

	.banner.bad {
		padding: 10px 14px;
		border-radius: 10px;
		background: var(--ops-danger-soft);
		color: var(--ops-danger-ink);
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: 14px;
	}

	.tile,
	.card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 16px 18px;
		display: grid;
		gap: 4px;
		align-content: start;
		min-width: 0;
	}

	.card {
		gap: 10px;
	}

	.card h2 {
		font-size: 16px;
		font-weight: 650;
	}

	.empty p {
		color: var(--ops-ink-2);
	}

	.val {
		font-size: 26px;
		font-weight: 600;
	}

	.val.small {
		font-size: 19px;
		line-height: 1.6;
	}

	.lbl {
		display: block;
		font-size: 13px;
		color: var(--ops-muted);
		font-weight: 400;
	}

	.tone-good {
		color: var(--ops-good);
	}

	.tone-warn {
		color: var(--ops-warn);
	}

	.tone-danger {
		color: var(--ops-danger);
	}

	.tone-none,
	.tone-missing,
	.tone-due {
		color: var(--ops-ink-2);
	}

	.months {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr));
		gap: 16px;
	}

	.dow,
	.grid {
		display: grid;
		grid-template-columns: repeat(7, minmax(0, 1fr));
		gap: 6px;
	}

	.dow {
		font-size: 12px;
		color: var(--ops-muted);
		text-align: center;
	}

	.day {
		min-height: 50px;
		border-radius: 8px;
		padding: 5px 7px;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		border: 1px solid var(--ops-divider);
		background: var(--ops-panel);
	}

	.day .n {
		font-size: 12px;
		color: var(--ops-ink-2);
	}

	.day .m {
		align-self: flex-end;
		font-size: 13px;
		font-weight: 700;
	}

	.day.good {
		background: var(--ops-good-tint);
		border-color: var(--ops-good-line);
		color: var(--ops-good);
	}

	.day.warn {
		background: var(--ops-warn-tint);
		border-color: var(--ops-warn-line);
		color: var(--ops-warn);
	}

	.day.danger {
		background: var(--ops-danger-soft);
		border-color: var(--ops-danger-line);
		color: var(--ops-danger);
	}

	.day.missing {
		background: var(--ops-hatch);
		border: 1px dashed var(--ops-offline);
		color: var(--ops-muted);
	}

	.day.due {
		border: 2px dashed var(--ops-accent);
		color: var(--ops-accent);
	}

	.day.due .m {
		font-size: 11px;
	}

	.day.none-yet .n {
		color: var(--ops-faint);
	}

	.scroll {
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		min-width: 720px;
		font-size: 14px;
	}

	th,
	td {
		text-align: left;
		padding: 10px 12px;
		border-top: 1px solid var(--ops-divider);
		vertical-align: top;
	}

	thead th {
		border-top: 0;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.r {
		text-align: right;
	}

	tr.danger {
		background: var(--ops-row-danger);
	}

	tr.missing,
	tr.due {
		background: var(--ops-row-quiet);
	}

	.skipped {
		display: grid;
		gap: 6px;
	}

	@media (max-width: 640px) {
		.tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.dow span {
			font-size: 0;
		}

		.dow span::first-letter {
			font-size: 12px;
		}

		.day {
			min-height: 40px;
			padding: 3px 5px;
		}
	}
</style>
