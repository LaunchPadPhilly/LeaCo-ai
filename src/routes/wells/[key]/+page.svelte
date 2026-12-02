<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { appConfig } from '$lib/appConfig';
	import { dayText, KIND_GLYPH, KIND_LABEL, REASON_LABEL, sinceText, STATUS_LABEL } from '$lib/leaco/issues/labels';
	import { appleDirectionsUrl, coordinates, googleDirectionsUrl, LOCATION_CAVEAT } from '$lib/leaco/ops/directions';
	import { fmt } from '$lib/leaco/ops/format';
	import { casingSensorText } from '$lib/leaco/ops/injectorPressure';
	import { agoText, isOffline } from '$lib/leaco/ops/live';
	import { shortDay } from '$lib/leaco/ops/period';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const name = $derived(data.asset?.name ?? data.live?.name ?? data.key);
	const isInjector = $derived(data.asset?.kind === 'injector');
	const located = $derived(data.asset && data.asset.lat !== null && data.asset.lon !== null ? { lat: data.asset.lat, lon: data.asset.lon, name } : null);
	const openIssues = $derived(data.issues.filter((i) => i.status === 'OPEN'));
	const offline = $derived(data.live ? data.live.status !== null && isOffline(data.live) : false);

	const STATUS_WORD: Record<string, { word: string; tone: string }> = {
		Running: { word: 'Running', tone: 'good' },
		Shutdown: { word: 'Shut down', tone: 'danger' },
		Idle: { word: 'Idle', tone: 'warn' },
		None: { word: 'No reading', tone: 'none' },
		run: { word: 'Running', tone: 'good' },
		down: { word: 'Shut down', tone: 'danger' },
		idle: { word: 'Idle', tone: 'warn' },
		nodata: { word: 'No data', tone: 'none' },
		unk: { word: 'Not reported', tone: 'none' },
		take: { word: 'Taking water', tone: 'water' },
		stuck: { word: 'Not taking water', tone: 'danger' }
	};
	const current = $derived.by(() => {
		if (data.live) return STATUS_WORD[data.live.status ?? 'None'];
		const last = data.reportDays?.at(-1);
		return last ? STATUS_WORD[last.status] : { word: 'No data', tone: 'none' };
	});

	const strip = $derived(
		data.reportDays
			? data.reportDays.map((d) => ({ label: shortDay(d.date), s: STATUS_WORD[d.status] }))
			: data.days.map((d, i) => ({ label: shortDay(d), s: data.recorded[i] ? STATUS_WORD[data.recorded[i]!] : null }))
	);

	/** Label every nth day so a 30-day strip stays readable. */
	const labelEvery = $derived(Math.max(1, Math.ceil(strip.length / 10)));
	const source = $derived(data.mode === 'amplified' ? 'Amplified' : 'Daily reports');

	const maxOf = (vals: (number | null)[]) => Math.max(1, ...vals.filter((v): v is number => v !== null));
	const volumes = $derived(data.reportDays?.map((d) => d.volume) ?? []);
	const oil = $derived(data.production?.map((d) => d.oil) ?? []);
	const water = $derived(data.production?.map((d) => (data.mode === 'reports' ? d.water : d.producedWater)) ?? []);
</script>

<svelte:head>
	<title>{name} · {appConfig.displayName}</title>
</svelte:head>

<div class="ops well">
	<main class="body">
		<nav class="crumb" aria-label="Breadcrumb">
			<a href="/">Overview</a>
			<span aria-hidden="true">/</span>
			{#if data.asset}<span>{data.asset.property}</span> <span aria-hidden="true">/</span>{/if}
			<span aria-current="page">{name}</span>
		</nav>

		<header class="head">
			<div class="id">
				<span class="big glyph {current.tone}" class:inj={isInjector} aria-hidden="true">{current.tone === 'danger' ? '✕' : current.tone === 'warn' ? '◐' : ''}</span>
				<div>
					<p class="ops-eyebrow">{isInjector ? 'Injector' : 'Producing well'}{data.asset ? ` · ${data.asset.property}` : data.live?.leaseName ? ` · ${data.live.leaseName}` : ''}</p>
					<h1>{name}</h1>
					<p class="now">
						<b class="tone-{current.tone}">{current.word}</b>
						{#if data.live?.runtimeYesterday !== null && data.live?.runtimeYesterday !== undefined} · ran {fmt(data.live.runtimeYesterday, 0)}% yesterday{/if}
						{#if data.live?.lastConnection} · checked in {data.live.lastConnection.slice(5, 16)} UTC{/if}
						{#if data.syncedAt}<span class="muted"> · Amplified synced {agoText(data.syncedAt)}</span>{/if}
					</p>
				</div>
			</div>
			<div class="go">
				{#if located}
					<a class="btn primary" href={googleDirectionsUrl(located)} target="_blank" rel="noopener noreferrer">Directions</a>
					<a class="btn" href={appleDirectionsUrl(located)} target="_blank" rel="noopener noreferrer">Apple Maps</a>
				{/if}
			</div>
		</header>

		{#if offline}
			<p class="banner warn" role="status"><b>The device hasn’t checked in for over a day.</b> The status above may be out of date.</p>
		{/if}

		{#each openIssues as issue (issue.id)}
			{@const g = KIND_GLYPH[issue.kind]}
			<section class="issue" aria-label="Open issue">
				<div>
					<h2><span class="glyph sm {g.tone} {g.shape}" aria-hidden="true">{g.mark}</span>Open issue · {KIND_LABEL[issue.kind]}</h2>
					<p>{issue.detail} <span class="muted">· {issue.source} · first seen {sinceText(issue.firstSeenAt) === 'just now' ? 'just now' : `${sinceText(issue.firstSeenAt)} ago`}</span></p>
				</div>
				{#if data.canChange}
					<div class="acts">
						<form method="POST" action="/issues?/contractor">
							<input type="hidden" name="id" value={issue.id} />
							<button type="submit" class="btn">Contractor sent</button>
						</form>
						<a class="btn" href="/issues">Archive…</a>
					</div>
				{/if}
			</section>
		{/each}

		<div class="tiles">
			{#if isInjector}
				{@const last = data.reportDays?.at(-1)}
				<div class="tile"><span class="lbl">Water, latest report</span><span class="ops-num val">{last?.volume !== null && last?.volume !== undefined ? `${fmt(last.volume)} bbl` : 'No data'}</span><span class="lbl">{last ? shortDay(last.date) : 'no report on hand'}</span></div>
				<div class="tile"><span class="lbl">Pressure, latest report</span><span class="ops-num val">{last?.pressure !== null && last?.pressure !== undefined ? `${fmt(last.pressure)} psi` : 'No data'}</span><span class="lbl">{data.mode === 'amplified' ? 'daily average, Amplified' : 'daily report'}</span></div>
				<div class="tile"><span class="lbl">Injection pressure</span><span class="ops-num val">{data.live?.injectionPressure !== null && data.live?.injectionPressure !== undefined ? `${fmt(data.live.injectionPressure)} psi` : 'No data'}</span><span class="lbl">Amplified, now</span></div>
				<div class="tile"><span class="lbl">Casing pressure</span><span class="ops-num val">{casingSensorText(data.live) ?? (data.live?.casingPressure !== null && data.live?.casingPressure !== undefined ? `${fmt(data.live.casingPressure)} psi` : 'No data')}</span><span class="lbl">Amplified{data.live?.casingSensor && data.live.casingSensor !== 'none' && data.live.casingSensor !== 'unconfirmed' ? ` · ${data.live.casingSensor}` : ''}</span></div>
			{:else}
				<div class="tile"><span class="lbl">Runtime yesterday</span><span class="ops-num val">{data.live?.runtimeYesterday !== null && data.live?.runtimeYesterday !== undefined ? `${fmt(data.live.runtimeYesterday, 0)}%` : 'No data'}</span><span class="lbl">Amplified</span></div>
				<div class="tile"><span class="lbl">Casing pressure</span><span class="ops-num val">{data.live?.casingPressure !== null && data.live?.casingPressure !== undefined ? `${fmt(data.live.casingPressure)} psi` : 'No data'}</span><span class="lbl">Amplified</span></div>
				<div class="tile"><span class="lbl">Tubing pressure</span><span class="ops-num val">{data.live?.tubingPressure !== null && data.live?.tubingPressure !== undefined ? `${fmt(data.live.tubingPressure)} psi` : 'No data'}</span><span class="lbl">Amplified</span></div>
			{/if}
			<div class="tile"><span class="lbl">Open tickets</span><span class="ops-num val">{data.live ? data.live.tickets.length : 'No data'}</span><span class="lbl">{data.live?.tickets[0]?.title ?? 'Amplified'}</span></div>
		</div>

		<div class="cols">
			<div class="main">
				<section class="card" aria-labelledby="hist">
					<div class="chead">
						<h2 id="hist">Status, last {strip.length} days</h2>
						<span class="lbl">{data.reportDays ? (data.mode === 'amplified' ? 'From Amplified daily volumes' : 'From the daily reports') : 'Recorded from Amplified at each 15-minute check'}</span>
					</div>
					<ol class="strip" aria-label="Status by day" style:grid-template-columns="repeat({strip.length}, minmax(0, 1fr))">
						{#each strip as d, i (i)}
							<li title="{d.label}: {d.s ? d.s.word : 'not recorded'}">
								<span class="cell {d.s ? d.s.tone : 'hatch'}"></span>
								<span class="dl">{i === 0 || i === strip.length - 1 || (i % labelEvery === 0 && strip.length - 1 - i >= labelEvery) ? d.label : ''}</span>
								<span class="ops-sr">{d.label}: {d.s ? d.s.word : 'not recorded'}</span>
							</li>
						{/each}
					</ol>
					<p class="lbl">Green running · amber idle · red shut down{isInjector ? ' or not taking water · blue taking water' : ''} · hatched not recorded.{data.reportDays ? '' : ' Amplified keeps only the current status, so this history starts when recording began.'}</p>
				</section>

				{#if isInjector && data.reportDays}
					<section class="card" aria-labelledby="vol">
						<div class="chead"><h2 id="vol">Water taken, bbl/day</h2><span class="lbl">{source}</span></div>
						<div class="bars" aria-hidden="true">
							{#each volumes as v, i (i)}<span class:gap={v === null} style:height={v === null ? '100%' : `${Math.max(3, (v / maxOf(volumes)) * 100)}%`} style:background={v === null ? undefined : 'var(--ops-water)'}></span>{/each}
						</div>
						<p class="lbl">{data.reportDays.length ? `${shortDay(data.reportDays[0].date)} – ${shortDay(data.reportDays.at(-1)!.date)}` : ''} · hatched = no reading</p>
					</section>

					<section class="card" aria-labelledby="dbd">
						<div class="chead"><h2 id="dbd">Day by day</h2><span class="lbl">{source}{data.mode === 'amplified' ? ' · pressure is the day’s average injection pressure (UTC day)' : ''}</span></div>
						<table class="daytable">
							<thead><tr><th scope="col">Day</th><th scope="col" class="r">Water</th><th scope="col" class="r">Pressure</th></tr></thead>
							<tbody>
								{#each [...data.reportDays].reverse() as d (d.date)}
									<tr>
										<td>{shortDay(d.date)}</td>
										<td class="r ops-num">{d.volume !== null ? `${fmt(d.volume)} bbl` : 'No data'}</td>
										<td class="r ops-num">{d.pressure !== null ? `${fmt(d.pressure)} psi` : 'No data'}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</section>
				{:else if data.production}
					<section class="card" aria-labelledby="prod">
						<div class="chead"><h2 id="prod">{data.asset?.property} · lease production</h2><span class="lbl">By property: Amplified and the reports don’t give per-well volumes</span></div>
						<div class="two">
							<div>
								<span class="lbl">Oil, bbl/day</span>
								<div class="bars" aria-hidden="true">{#each oil as v, i (i)}<span class:gap={v === null} style:height={v === null ? '100%' : `${Math.max(3, (v / maxOf(oil)) * 100)}%`} style:background={v === null ? undefined : 'var(--ops-oil)'}></span>{/each}</div>
							</div>
							<div>
								<span class="lbl">{data.mode === 'reports' ? 'Water injected' : 'Produced water'}, bbl/day</span>
								<div class="bars" aria-hidden="true">{#each water as v, i (i)}<span class:gap={v === null} style:height={v === null ? '100%' : `${Math.max(3, (v / maxOf(water)) * 100)}%`} style:background={v === null ? undefined : data.mode === 'reports' ? 'var(--ops-water)' : 'var(--ops-produced)'}></span>{/each}</div>
							</div>
						</div>
					</section>
				{/if}

				<section class="card" aria-labelledby="ih">
					<div class="chead"><h2 id="ih">Issue history</h2><a href="/issues">All issues</a></div>
					{#if data.issues.length === 0}
						<p class="lbl">No issues recorded for this {isInjector ? 'injector' : 'well'}.</p>
					{:else}
						<ol class="events">
							{#each data.issues as i (i.id)}
								<li>
									<span class="ops-num when">{new Date(i.firstSeenAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span>
									<span>
										<b>{KIND_LABEL[i.kind]}</b> · {STATUS_LABEL[i.status]}{#if i.status === 'ARCHIVED' && i.archiveReason} ({REASON_LABEL[i.archiveReason]}{i.returnOn ? `, back ${dayText(i.returnOn)}` : ''}){/if}{#if i.resolvedAt} · resolved {new Date(i.resolvedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}{/if}
										{#if i.note}<span class="lbl">“{i.note}”</span>{/if}
									</span>
								</li>
							{/each}
						</ol>
					{/if}
				</section>

				{#if data.notes.length || data.asset?.pumperNote}
					<section class="card" aria-labelledby="notes">
						<h2 id="notes">Notes</h2>
						{#if data.asset?.pumperNote}<blockquote>{data.asset.pumperNote}<span class="lbl">Latest Amplified pumper note</span></blockquote>{/if}
						{#each data.notes as n (n.date)}
							{#each n.notes as t, j (j)}<blockquote>{t}<span class="lbl">Daily report {shortDay(n.date)}</span></blockquote>{/each}
						{/each}
					</section>
				{/if}
			</div>

			<aside class="side">
				<section class="card" aria-labelledby="loc">
					<h2 id="loc">Location</h2>
					{#if located}
						<p class="ops-num">{coordinates(located)}</p>
						<p class="lbl">{LOCATION_CAVEAT}</p>
						<a href="/map?asset={encodeURIComponent(data.key)}">Show on the map</a>
					{:else}
						<p class="lbl">No location: no public state record is linked to this asset yet.</p>
					{/if}
				</section>

				<section class="card" aria-labelledby="ids">
					<h2 id="ids">Identifiers</h2>
					<dl>
						<div><dt>API number</dt><dd class="ops-num">{data.asset?.api ?? 'No data'}</dd></div>
						<div><dt>State record name</dt><dd>{data.asset?.stateName ?? 'No data'}</dd></div>
						<div><dt>Operator</dt><dd>{data.asset?.operator ?? 'No data'}</dd></div>
						<div><dt>Land type</dt><dd>{data.asset?.landType ?? 'No data'}</dd></div>
						<div><dt>Amplified asset</dt><dd class="ops-num">{data.live?.amplifiedId ?? data.asset?.amplifiedId ?? 'No data'}</dd></div>
						<div><dt>Amplified ID</dt><dd class="ops-num">{data.live?.customerAssetId ?? data.asset?.customerId ?? 'No data'}</dd></div>
						<div><dt>Dashboard key</dt><dd class="ops-num">{data.key}</dd></div>
					</dl>
				</section>

				{#if data.asset?.idNote || data.notLinked || data.live?.linkNote}
					<section class="card warncard" aria-labelledby="warn">
						<h2 id="warn">ID questions</h2>
						{#if data.asset?.idNote}<p>{data.asset.idNote}</p>{/if}
						{#if data.notLinked}<p>Not matched in Amplified: {data.notLinked}</p>{/if}
						{#if data.live?.linkNote}<p>Matched as probable: {data.live.linkNote}</p>{/if}
						<p class="lbl">Shown as reported, not corrected (open question Q7).</p>
					</section>
				{/if}
			</aside>
		</div>
	</main>
</div>

<style>
	.well {
		min-height: auto;
	}

	.body {
		max-width: 1360px;
		margin: 0 auto;
		padding: 20px clamp(16px, 2.5vw, 28px) 40px;
		display: grid;
		gap: 16px;
	}

	a {
		color: var(--ops-accent);
		font-weight: 600;
	}

	.crumb {
		font-size: 14px;
		color: var(--ops-muted);
	}

	.head {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 16px;
		flex-wrap: wrap;
	}

	.id {
		display: flex;
		gap: 16px;
		align-items: center;
	}

	h1 {
		font-size: 32px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.now {
		margin-top: 2px;
		font-size: 15px;
	}

	.muted {
		color: var(--ops-muted);
	}

	.glyph {
		display: grid;
		place-items: center;
		color: var(--ops-on-fill);
		font-weight: 700;
		border-radius: 50%;
		background: var(--ops-offline);
		flex-shrink: 0;
	}

	.glyph.big {
		width: 52px;
		height: 52px;
		font-size: 22px;
	}

	.glyph.big.inj {
		border-radius: 10px;
	}

	.glyph.sm {
		display: inline-grid;
		width: 22px;
		height: 22px;
		font-size: 12px;
		margin-right: 8px;
		vertical-align: -4px;
	}

	.glyph.square {
		border-radius: 5px;
	}

	.glyph.good {
		background: var(--ops-good);
	}

	.glyph.danger {
		background: var(--ops-danger);
	}

	.glyph.warn {
		background: var(--ops-warn-fill);
	}

	.glyph.water {
		background: var(--ops-water);
	}

	.tone-good {
		color: var(--ops-good);
	}

	.tone-danger {
		color: var(--ops-danger);
	}

	.tone-warn {
		color: var(--ops-warn);
	}

	.tone-water {
		color: var(--ops-water);
	}

	.tone-none {
		color: var(--ops-ink-2);
	}

	.go,
	.acts {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0 16px !important;
		border: 1px solid var(--ops-line) !important;
		border-radius: 8px;
		background: var(--ops-panel) !important;
		color: var(--ops-ink);
		font-size: 14.5px;
		font-weight: 600;
		text-decoration: none;
	}

	.btn.primary {
		background: var(--ops-accent) !important;
		border-color: var(--ops-accent) !important;
		color: var(--ops-on-fill);
	}

	.banner {
		padding: 12px 16px;
		border-radius: 10px;
		font-size: 14px;
	}

	.banner.warn {
		background: var(--ops-warn-soft);
		color: var(--ops-warn-ink);
	}

	.issue {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		background: var(--ops-danger-soft);
		border: 1px solid var(--ops-danger-line);
		border-radius: var(--ops-radius);
		padding: 14px 18px;
	}

	.issue h2 {
		font-size: 16px;
		font-weight: 650;
		color: var(--ops-danger-ink);
	}

	.issue p {
		margin-top: 4px;
		font-size: 14px;
		color: var(--ops-danger-body);
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
		gap: 14px;
	}

	.tile,
	.card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 16px 18px;
		display: grid;
		gap: 6px;
		align-content: start;
	}

	.tile {
		gap: 2px;
	}

	.val {
		font-size: 26px;
		font-weight: 600;
	}

	.lbl {
		display: block;
		font-size: 13px;
		color: var(--ops-muted);
		font-weight: 400;
	}

	.cols {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 340px;
		gap: 16px;
		align-items: start;
	}

	.main,
	.side {
		display: grid;
		gap: 16px;
		min-width: 0;
	}

	.card h2 {
		font-size: 16px;
		font-weight: 650;
	}

	.chead {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
		flex-wrap: wrap;
	}

	.strip {
		display: grid;
		grid-template-columns: repeat(14, minmax(0, 1fr));
		gap: 3px;
		margin: 4px 0;
	}

	.strip li {
		display: grid;
		gap: 4px;
		justify-items: center;
	}

	.cell {
		width: 100%;
		height: 34px;
		border-radius: 4px;
	}

	.cell.good {
		background: var(--ops-good);
	}

	.cell.danger {
		background: var(--ops-danger);
	}

	.cell.warn {
		background: var(--ops-warn-fill);
	}

	.cell.water {
		background: var(--ops-water);
	}

	.cell.none {
		background: var(--ops-empty);
	}

	.cell.hatch {
		background: var(--ops-hatch);
		border: 1px dashed var(--ops-offline);
	}

	.dl {
		font-size: 11px;
		color: var(--ops-muted);
		min-height: 14px;
		white-space: nowrap;
	}

	.daytable {
		width: 100%;
		border-collapse: collapse;
		font-size: 13px;
	}

	.daytable th,
	.daytable td {
		padding: 5px 8px;
		border-bottom: 1px solid var(--ops-line);
		text-align: left;
	}

	.daytable th {
		font-weight: 600;
		color: var(--ops-muted);
	}

	.daytable .r {
		text-align: right;
	}

	.bars {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 80px;
		border-bottom: 1px solid var(--ops-line);
		margin-top: 6px;
	}

	.bars span {
		flex: 1;
		border-radius: 2px 2px 0 0;
	}

	.bars span.gap {
		background: var(--ops-hatch);
		border: 1px dashed var(--ops-offline);
		border-radius: 2px;
	}

	.two {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
	}

	.events {
		display: grid;
	}

	.events li {
		display: grid;
		grid-template-columns: 70px 1fr;
		gap: 12px;
		padding: 9px 0;
		border-top: 1px solid var(--ops-divider);
		font-size: 14px;
	}

	.when {
		color: var(--ops-muted);
	}

	blockquote {
		margin: 0;
		padding: 10px 14px;
		border-radius: 8px;
		background: var(--ops-bg);
		font-size: 14px;
	}

	dl div {
		display: grid;
		grid-template-columns: 130px minmax(0, 1fr);
		gap: 8px;
		padding: 7px 0;
		border-top: 1px solid var(--ops-divider);
		font-size: 14px;
	}

	dt {
		color: var(--ops-muted);
	}

	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.warncard {
		background: var(--ops-warn-soft);
		border-color: var(--ops-warn-line);
	}

	.warncard h2,
	.warncard p {
		color: var(--ops-warn-ink);
	}

	.warncard p {
		font-size: 14px;
	}

	@media (max-width: 1000px) {
		.cols {
			grid-template-columns: minmax(0, 1fr);
		}
	}

	@media (max-width: 640px) {
		h1 {
			font-size: 26px;
		}

		.go {
			width: 100%;
		}

		.go .btn {
			flex: 1;
			min-height: 52px;
		}

		.tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.two {
			grid-template-columns: minmax(0, 1fr);
		}

		.dl {
			font-size: 10px;
		}
	}
</style>
