<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { appConfig } from '$lib/appConfig';
	import WellGlyph from '$lib/components/ops/WellGlyph.svelte';
	import WellSymbol from '$lib/components/ops/WellSymbol.svelte';
	import { dayText, KIND_GLYPH, KIND_LABEL, REASON_LABEL, STATUS_LABEL } from '$lib/leaco/issues/labels';
	import { appleDirectionsUrl, coordinates, googleDirectionsUrl, LOCATION_CAVEAT } from '$lib/leaco/ops/directions';
	import { fmt } from '$lib/leaco/ops/format';
	import { casingSensorText } from '$lib/leaco/ops/injectorPressure';
	import { agoText, isOffline, parseAmplifiedTime } from '$lib/leaco/ops/live';
	import { shortDay } from '$lib/leaco/ops/period';
	import { durationText, lastVsBefore, runtimeBand } from '$lib/leaco/wells/detail';
	import { checkInText, openFor, STATE } from '$lib/leaco/wells/list';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const row = $derived(data.row);
	const name = $derived(row.name);
	const isInjector = $derived(row.kind === 'injector');
	const st = $derived(STATE[row.state]);
	const located = $derived(data.asset && data.asset.lat !== null && data.asset.lon !== null ? { lat: data.asset.lat, lon: data.asset.lon, name } : null);
	const openIssues = $derived(data.issues.filter((i) => i.status === 'OPEN'));
	const offline = $derived(data.live ? data.live.status !== null && isOffline(data.live, data.now) : false);
	const day = $derived(data.latestDay ? shortDay(data.latestDay) : 'Latest day');
	/** " (casing sensor)" when the check-in isn't the device's own (injectors only; see checkInOf). */
	const fromText = $derived(row.checkInSource && row.checkInSource !== 'device' ? ` (${row.checkInSource})` : '');
	const when = (iso: string) =>
		new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).replace(',', '');
	/** When a reading was taken: "16:29 UTC · 3 h ago" (or a date for an older one). */
	const readingText = (at: string | null | undefined) => {
		const t = parseAmplifiedTime(at ?? null);
		return t === null ? 'Reading time not sent' : `${checkInText(at!, data.now)} UTC · ${agoText(new Date(t).toISOString(), data.now)}`;
	};
	const num = (v: number | null | undefined, unit: string, digits?: number) => (v === null || v === undefined ? 'No data' : `${fmt(v, digits)}${unit}`);

	// ---------- daily chart: runtime % (producer) or water injected (injector)
	const RANGES = [7, 14, 30] as const;
	let range = $state<number>(30);
	const values = $derived(data.series.map((d) => d.value));
	const shownSeries = $derived(data.series.slice(-Math.min(range, data.series.length)));
	const maxVal = $derived(isInjector ? Math.max(1, ...shownSeries.map((d) => d.value ?? 0)) : 100);
	const shownAvg = $derived(lastVsBefore(shownSeries.map((d) => d.value), shownSeries.length).last);
	const week = $derived(lastVsBefore(values));
	const latestValue = $derived(values.at(-1) ?? null);

	// ---------- run and stop history
	const WORD: Record<string, { word: string; tone: string }> = {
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
	const strip = $derived(
		(data.reportDays
			? data.reportDays.map((d) => ({ label: shortDay(d.date), s: WORD[d.status] }))
			: data.days.map((d, i) => ({ label: shortDay(d), s: data.recorded[i] ? WORD[data.recorded[i]!] : null }))
		).slice(-14)
	);
	let allEvents = $state(false);
	const events = $derived(allEvents ? data.runEvents : data.runEvents.slice(0, 5));

	const jump = $derived(
		[
			['runtime', isInjector ? 'Water' : 'Runtime'],
			['runstop', 'Run and stop history'],
			...(isInjector && data.reportDays ? [['daybyday', 'Day by day']] : []),
			...(data.asset?.controlMode ? [['timer', 'Timer']] : []),
			...(data.production ? [['production', 'Lease production']] : []),
			['issues', 'Issues and tickets'],
			...(data.notes.length || data.asset?.pumperNote ? [['notes', 'Notes']] : []),
			['readings', 'Readings'],
			['location', 'Location'],
			['records', 'State records'],
			['ids', 'Identifiers']
		] as [string, string][]
	);

	const maxOf = (vals: (number | null)[]) => Math.max(1, ...vals.filter((v): v is number => v !== null));
	const oil = $derived(data.production?.days.slice(-14).map((d) => d.oil) ?? []);
	const water = $derived(data.production?.days.slice(-14).map((d) => d.water) ?? []);
	const avgOf = (vals: (number | null)[]) => lastVsBefore(vals, vals.length).last;
	const tickets = $derived(data.live?.tickets ?? []);
	const d14 = $derived(data.production?.days.slice(-14) ?? []);
</script>

<svelte:head>
	<title>{name} · {appConfig.displayName}</title>
</svelte:head>

<div class="ops well">
	<main class="body">
		<div class="bar">
			<nav class="crumb" aria-label="Breadcrumb">
				<a href="/wells">Wells</a>
				<span aria-hidden="true">/</span>
				<a href="/wells?q={encodeURIComponent(row.property)}">{row.property}</a>
				{#if row.lease}<span aria-hidden="true">/</span> <a href="/wells?q={encodeURIComponent(row.lease)}">{row.lease}</a>{/if}
				<span aria-hidden="true">/</span>
				<span aria-current="page">{name}</span>
			</nav>
			{#if data.prev || data.next}
				<nav class="pn" aria-label="Other wells on this lease">
					{#if data.prev}<a class="btn sm" href="/wells/{encodeURIComponent(data.prev.key)}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>{data.prev.name}</a>{/if}
					{#if data.next}<a class="btn sm" href="/wells/{encodeURIComponent(data.next.key)}">{data.next.name}<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></a>{/if}
				</nav>
			{/if}
		</div>

		<header class="head">
			<div class="id">
				<WellSymbol kind={row.kind} state={row.state} size={56} />
				<div>
					<p class="ops-eyebrow">{isInjector ? 'Injector' : 'Producing well'} · {row.property}{row.lease ? ` · ${row.lease}` : ''}</p>
					<h1>{name}</h1>
					<p class="now">
						<b class="tone-{st.tone}">{st.word}</b>{#if data.since}&nbsp;since {when(data.since)} UTC{/if}
						{#if latestValue !== null}· {isInjector ? `took ${fmt(latestValue)} bbl` : `ran ${fmt(latestValue, 0)}%`} on {day}{/if}
						{#if row.checkIn}· checked in {checkInText(row.checkIn, data.now)}{fromText}{/if}
						{#if data.syncedAt}<span class="dim"> · Amplified synced {agoText(data.syncedAt, data.now)}</span>{/if}
					</p>
				</div>
			</div>
			<div class="go">
				{#if located}
					<a class="btn primary" href={googleDirectionsUrl(located)} target="_blank" rel="noopener noreferrer">Directions</a>
					<a class="btn" href={appleDirectionsUrl(located)} target="_blank" rel="noopener noreferrer">Apple Maps</a>
					<a class="btn" href="/map?asset={encodeURIComponent(data.key)}">Show on map</a>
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
					<h2><span class="glyph sm {g.tone} {g.shape}" aria-hidden="true">{g.mark}</span>Open issue · {KIND_LABEL[issue.kind]} · open for {openFor(issue.firstSeenAt, data.now)}</h2>
					<p>{issue.detail} <span class="dim">· {issue.source} · first seen {when(issue.firstSeenAt)} UTC. It closes by itself when the condition clears.</span></p>
				</div>
				{#if data.canChange}
					<div class="acts">
						<form method="POST" action="/issues?/contractor">
							<input type="hidden" name="id" value={issue.id} />
							<button type="submit" class="btn">Mark contractor sent</button>
						</form>
						<a class="btn" href="/issues">Archive…</a>
					</div>
				{/if}
			</section>
		{/each}

		<nav class="jump" aria-label="On this page">
			{#each jump as [id, label] (id)}<a href="#{id}">{label}</a>{/each}
		</nav>

		<div class="tiles">
			<div class="tile">
				<span class="lbl">Status now</span><b class="val word tone-{st.tone}">{st.word}</b>
				<span class="lbl">{data.since ? `for ${durationText(data.now - Date.parse(data.since))} · Amplified` : isInjector ? `from ${day}’s injected volume` : 'Amplified'}</span>
			</div>
			{#if isInjector}
				<div class="tile"><span class="lbl">Water {day}</span><b class="val ops-num">{num(latestValue, ' bbl')}</b><span class="lbl">Amplified daily injected volume</span></div>
				<div class="tile">
					<span class="lbl">Average, last 7 days</span><b class="val ops-num">{num(week.last, ' bbl')}</b>
					{#if week.last !== null && week.before !== null && week.before > 0}
						{@const pct = ((week.last - week.before) / week.before) * 100}
						<span class="lbl" class:tone-danger={pct < -5}>{Math.round(pct) === 0 ? 'Same as' : `${pct < 0 ? '▼' : '▲'} ${fmt(Math.abs(pct), 0)}% vs`} the 7 days before</span>
					{:else}<span class="lbl">per day</span>{/if}
				</div>
				<div class="tile"><span class="lbl">Injection pressure</span><b class="val ops-num">{num(data.live?.injectionPressure, ' psi')}</b><span class="lbl">{readingText(data.live?.injectionPressureAt)}</span></div>
				<div class="tile">
					<span class="lbl">Casing pressure</span><b class="val ops-num">{casingSensorText(data.live) ?? num(data.live?.casingPressure, ' psi')}</b>
					<span class="lbl">{data.live?.casingSensor && data.live.casingSensor !== 'none' && data.live.casingSensor !== 'unconfirmed' ? `${data.live.casingSensor} · ${readingText(data.live.casingPressureAt)}` : 'Amplified'}</span>
				</div>
			{:else}
				<div class="tile">
					<span class="lbl">Runtime {day}</span><b class="val ops-num">{num(latestValue, '%', 0)}</b>
					<span class="lbl">{latestValue !== null ? `about ${fmt((latestValue / 100) * 24, 0)} h of 24` : 'Amplified measured runtime'}</span>
				</div>
				<div class="tile">
					<span class="lbl">Average, last 7 days</span><b class="val ops-num">{num(week.last, '%', 0)}</b>
					{#if week.last !== null && week.before !== null}
						{@const pts = week.last - week.before}
						<span class="lbl" class:tone-danger={pts < -5}>{Math.round(pts) === 0 ? 'Same as' : `${pts < 0 ? '▼' : '▲'} ${fmt(Math.abs(pts), 0)} pts vs`} the 7 days before</span>
					{:else}<span class="lbl">Amplified measured runtime</span>{/if}
				</div>
			{/if}
			<div class="tile"><span class="lbl">Last check-in</span><b class="val ops-num" class:tone-danger={offline}>{checkInText(row.checkIn, data.now)}</b><span class="lbl">{row.checkIn && row.checkInSource && row.checkInSource !== 'device' ? `UTC · from its ${row.checkInSource}; the injector sends none` : 'UTC · Amplified syncs every 15 min'}</span></div>
			<div class="tile"><span class="lbl">Open tickets</span><b class="val ops-num">{data.live ? tickets.length : 'No data'}</b><span class="lbl">{tickets[0]?.title ?? 'Amplified'}</span></div>
			{#if !isInjector}
				<div class="tile">
					<span class="lbl">Shutdowns, 30 days</span><b class="val ops-num">{data.shutdowns30.length}</b>
					<span class="lbl">{data.shutdowns30.length ? data.shutdowns30.slice(0, 2).map((t) => shortDay(t.slice(0, 10))).join(' and ') : data.recordingFrom && data.now - Date.parse(data.recordingFrom) < 30 * 86_400_000 ? `recorded since ${shortDay(data.recordingFrom.slice(0, 10))}` : 'none recorded'}</span>
				</div>
			{/if}
		</div>

		<div class="cols">
			<div class="main">
				<section id="runtime" class="card" aria-labelledby="runtime-h">
					<div class="chead">
						<div>
							<h2 id="runtime-h">{isInjector ? 'Water injected, bbl/day' : 'Daily runtime'}</h2>
							<span class="lbl">{isInjector ? 'Amplified daily injected volume' : 'Amplified measured daily runtime'} · complete UTC days</span>
						</div>
						<div class="seg" role="group" aria-label="Period">
							{#each RANGES.filter((n) => n <= Math.max(7, data.series.length)) as n (n)}
								<button type="button" aria-pressed={range === n} onclick={() => (range = n)}>{n} days</button>
							{/each}
						</div>
					</div>
					{#if shownSeries.some((d) => d.value !== null)}
						<div class="bars tall" role="img" aria-label="{isInjector ? 'Water injected' : 'Runtime'} by day, {shownSeries.length} days">
							{#each shownSeries as d (d.date)}
								<span
									title="{shortDay(d.date)}: {d.value === null ? 'no reading' : isInjector ? `${fmt(d.value)} bbl` : `${fmt(d.value, 0)}%`}"
									class="{d.value === null ? 'gap' : isInjector ? 'water' : runtimeBand(d.value)}"
									style:height={d.value === null ? '100%' : `${Math.max(3, (d.value / maxVal) * 100)}%`}
								></span>
							{/each}
						</div>
						<div class="ends"><span>{shortDay(shownSeries[0].date)}</span><span>{shortDay(shownSeries.at(-1)!.date)}</span></div>
						<p class="lbl">
							{#if isInjector}<span class="sw water">■</span> water injected{:else}<span class="sw good">■</span> 80% or more · <span class="sw warn">■</span> 30–80% · <span class="sw danger">■</span> under 30%{/if}
							· hatched = no reading. Average {isInjector ? num(shownAvg, ' bbl/day') : num(shownAvg, '%', 0)} over the period shown.
						</p>
					{:else}
						<p class="lbl">Amplified hasn’t sent {isInjector ? 'injected volumes' : 'measured runtime'} for this {isInjector ? 'injector' : 'well'}.</p>
					{/if}
				</section>

				<section id="runstop" class="card" aria-labelledby="runstop-h">
					<div class="chead">
						<h2 id="runstop-h">Run and stop history</h2>
						<span class="lbl">{data.reportDays ? (data.mode === 'amplified' ? 'Days from Amplified daily volumes' : 'Days from the daily reports') : 'Recorded from Amplified’s status at each 15-minute sync'} · newest first</span>
					</div>
					<ol class="strip" aria-label="Status by day">
						{#each strip as d, i (i)}
							<li title="{d.label}: {d.s ? d.s.word : 'not recorded'}">
								<span class="cell {d.s ? d.s.tone : 'hatch'}"></span>
								<span class="dl">{i === 0 || i === strip.length - 1 || i % 4 === 0 ? d.label : ''}</span>
								<span class="ops-sr">{d.label}: {d.s ? d.s.word : 'not recorded'}</span>
							</li>
						{/each}
					</ol>
					{#if data.runEvents.length}
						<div class="evt head" aria-hidden="true"><span>When (UTC)</span><span>Change</span><span>Source</span><span class="r">Lasted</span></div>
						{#each events as e (e.at)}
							<div class="evt">
								<span class="ops-num dim">{when(e.at)}</span>
								<b class="tone-{WORD[e.status].tone}">{WORD[e.status].word}</b>
								<span>Amplified status</span>
								<span class="ops-num r">{e.lastedMs === null ? 'ongoing' : durationText(e.lastedMs)}</span>
							</div>
						{/each}
						{#if data.runEvents.length > 5}
							<button type="button" class="link" onclick={() => (allEvents = !allEvents)}>{allEvents ? 'Show fewer' : `Show all ${data.runEvents.length} changes`}</button>
						{/if}
					{:else}
						<p class="lbl">No status changes recorded in the last 30 days.</p>
					{/if}
					<p class="lbl">Amplified keeps only the current status, so this history starts when recording began{data.recordingFrom ? ` (${shortDay(data.recordingFrom.slice(0, 10))} for this ${isInjector ? 'injector' : 'well'})` : ''}. Green running · amber idle · red shut down{isInjector ? ' or not taking water · blue taking water' : ''} · hatched not recorded.</p>
				</section>

				{#if isInjector && data.reportDays}
					<section id="daybyday" class="card" aria-labelledby="dbd">
						<div class="chead"><h2 id="dbd">Day by day</h2><span class="lbl">{data.mode === 'amplified' ? 'Amplified · pressure is the day’s average injection pressure (UTC day)' : 'Daily reports'}</span></div>
						<table class="daytable">
							<thead><tr><th scope="col">Day</th><th scope="col" class="r">Water</th><th scope="col" class="r">Pressure</th></tr></thead>
							<tbody>
								{#each [...data.reportDays].reverse() as d (d.date)}
									<tr>
										<td>{shortDay(d.date)}</td>
										<td class="r ops-num">{num(d.volume, ' bbl')}</td>
										<td class="r ops-num">{num(d.pressure, ' psi')}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</section>
				{/if}

				{#if data.asset?.controlMode}
					<section id="timer" class="card" aria-labelledby="timer-h">
						<div class="chead"><h2 id="timer-h">Timer settings</h2><span class="lbl">As set in Amplified · read only here</span></div>
						<p><span class="lbl">Mode</span><b>{data.asset.controlMode}</b></p>
						<p class="lbl">A well on a timer looks idle part of the day.</p>
					</section>
				{/if}

				{#if data.production}
					<section id="production" class="card" aria-labelledby="production-h">
						<div class="chead">
							<h2 id="production-h">{data.production.scope === 'lease' ? 'Lease' : 'Property'} production · {data.production.name}</h2>
							<span class="lbl">Amplified reports oil and water by lease, not by well</span>
						</div>
						<div class="two">
							<div>
								<div class="pl"><span class="lbl">Oil, bbl/day</span><span class="ops-num">{num(avgOf(oil), ' avg', 1)}</span></div>
								<div class="bars" aria-hidden="true">{#each oil as v, i (i)}<span class:gap={v === null} style:height={v === null ? '100%' : `${Math.max(3, (v / maxOf(oil)) * 100)}%`} style:background={v === null ? undefined : 'var(--ops-oil)'}></span>{/each}</div>
							</div>
							<div>
								<div class="pl"><span class="lbl">{data.mode === 'reports' && data.production.scope === 'property' ? 'Water injected' : 'Produced water'}, bbl/day</span><span class="ops-num">{num(avgOf(water), ' avg', 0)}</span></div>
								<div class="bars" aria-hidden="true">{#each water as v, i (i)}<span class:gap={v === null} style:height={v === null ? '100%' : `${Math.max(3, (v / maxOf(water)) * 100)}%`} style:background={v === null ? undefined : 'var(--ops-produced)'}></span>{/each}</div>
							</div>
						</div>
						<p class="lbl">
							{data.production.producers === 1 ? '1 producing well is' : `${data.production.producers} producing wells share`} {data.production.producers === 1 ? 'on' : ''} this {data.production.scope}{data.production.producers === 1 ? '' : ', so a single well’s share isn’t known'}.
							{#if d14.length}Last {d14.length} days, {shortDay(d14[0].date)} to {shortDay(d14.at(-1)!.date)}.{/if}
						</p>
					</section>
				{/if}

				<section id="issues" class="card" aria-labelledby="issues-h">
					<div class="chead"><h2 id="issues-h">Issues and tickets</h2><a href="/issues">All issues</a></div>
					<div>
						<span class="lbl strong">LeaCo issues</span>
						{#if data.issues.length === 0}
							<p class="lbl">No issues recorded for this {isInjector ? 'injector' : 'well'}.</p>
						{:else}
							{#each data.issues as i (i.id)}
								<div class="irow">
									<span class="ops-num dim">{when(i.firstSeenAt)}</span>
									<span class="pill {i.status.toLowerCase()}">{STATUS_LABEL[i.status]}</span>
									<span>
										<b>{KIND_LABEL[i.kind]}</b> · {i.detail}{#if i.status === 'ARCHIVED' && i.archiveReason} ({REASON_LABEL[i.archiveReason]}{i.returnOn ? `, back ${dayText(i.returnOn)}` : ''}){/if}{#if i.resolvedAt} · resolved {shortDay(i.resolvedAt.slice(0, 10))}{/if}
										{#if i.note}<span class="lbl">“{i.note}”</span>{/if}
									</span>
								</div>
							{/each}
						{/if}
					</div>
					<div>
						<span class="lbl strong">Amplified tickets</span>
						{#if !data.live}
							<p class="lbl">Not in Amplified, so no tickets.</p>
						{:else if tickets.length === 0}
							<p class="lbl">No open tickets.</p>
						{:else}
							{#each tickets as t, j (t.id ?? j)}
								<div class="irow t">
									<span class="ops-num dim">{t.created ? shortDay(t.created.slice(0, 10)) : '—'}</span>
									<span class="pill closed">{t.status ?? 'Open'}</span>
									<span>{t.title}{t.type ? ` · ${t.type}` : ''}</span>
									<span class="ops-num r dim">{t.priority ?? ''}</span>
								</div>
							{/each}
						{/if}
					</div>
				</section>

				{#if data.notes.length || data.asset?.pumperNote}
					<section id="notes" class="card" aria-labelledby="notes-h">
						<div class="chead"><h2 id="notes-h">Notes</h2><span class="lbl">Pumper notes from Amplified and daily report mentions</span></div>
						{#if data.asset?.pumperNote}<blockquote>{data.asset.pumperNote}<span class="lbl">Latest pumper note · Amplified</span></blockquote>{/if}
						{#each data.notes as n (n.date)}
							{#each n.notes as t, j (j)}<blockquote>{t}<span class="lbl">Daily report · {shortDay(n.date)}</span></blockquote>{/each}
						{/each}
					</section>
				{/if}

				<section id="readings" class="card" aria-labelledby="readings-h">
					<div class="chead"><h2 id="readings-h">Readings</h2><span class="lbl">Latest value Amplified has for each</span></div>
					<div class="mrow head" aria-hidden="true"><span>Reading</span><span class="r">Value</span><span class="r">As of</span></div>
					{#if isInjector}
						<div class="mrow"><span>Injection pressure</span><span class="ops-num r">{num(data.live?.injectionPressure, ' psi')}</span><span class="ops-num r dim">{checkInText(data.live?.injectionPressureAt ?? null, data.now)}</span></div>
						<div class="mrow"><span>Casing pressure{data.live?.casingSensor && data.live.casingSensor !== 'none' && data.live.casingSensor !== 'unconfirmed' ? ` (${data.live.casingSensor})` : ''}</span><span class="ops-num r">{casingSensorText(data.live) ?? num(data.live?.casingPressure, ' psi')}</span><span class="ops-num r dim">{checkInText(data.live?.casingPressureAt ?? null, data.now)}</span></div>
						<div class="mrow"><span>Average injection pressure, {day}</span><span class="ops-num r">{num(data.reportDays?.at(-1)?.pressure, ' psi')}</span><span class="ops-num r dim">daily average</span></div>
					{:else}
						<div class="mrow"><span>Casing pressure</span><span class="ops-num r" class:dim={data.live?.casingPressure == null}>{num(data.live?.casingPressure, ' psi')}</span><span class="ops-num r dim">{checkInText(row.checkIn, data.now)}</span></div>
						<div class="mrow"><span>Tubing pressure</span><span class="ops-num r" class:dim={data.live?.tubingPressure == null}>{num(data.live?.tubingPressure, ' psi')}</span><span class="ops-num r dim">{checkInText(row.checkIn, data.now)}</span></div>
						<div class="mrow"><span>Runtime yesterday (Central time)</span><span class="ops-num r" class:dim={data.live?.runtimeYesterday == null}>{num(data.live?.runtimeYesterday, '%', 0)}</span><span class="ops-num r dim">Amplified daily</span></div>
					{/if}
				</section>
			</div>

			<aside class="side">
				<section id="location" class="card flush" aria-labelledby="location-h">
					{#if data.map.points.length > 1 && located}
						<svg class="mini" viewBox="0 0 {data.map.width} {data.map.height}" role="img" aria-label="{name} among the other wells and injectors at {row.property}">
							{#each data.map.points.filter((p) => p.key !== data.key) as p (p.key)}
								<a href="/wells/{encodeURIComponent(p.key)}" aria-label={p.name}>
									<g transform="translate({p.x} {p.y}) scale(0.45)"><WellGlyph kind={p.kind} state={p.state} /></g>
								</a>
							{/each}
							{#each data.map.points.filter((p) => p.key === data.key) as p (p.key)}
								<g transform="translate({p.x} {p.y})"><circle r="13" fill="var(--ops-panel)" /><g transform="scale(0.85)"><WellGlyph kind={p.kind} state={p.state} /></g></g>
							{/each}
						</svg>
					{/if}
					<div class="pad">
						<h2 id="location-h">Location</h2>
						{#if located}
							<dl>
								<div><dt>Coordinates</dt><dd class="ops-num">{coordinates(located)}</dd></div>
								<div><dt>Source</dt><dd>NM OCD state well record</dd></div>
								<div><dt>Property</dt><dd>{row.property}</dd></div>
							</dl>
							<p class="lbl">{LOCATION_CAVEAT}</p>
							<a href="/map?asset={encodeURIComponent(data.key)}">Show on the map</a>
						{:else}
							<p class="lbl">No location: no public state record is linked to this {isInjector ? 'injector' : 'well'} yet.</p>
						{/if}
					</div>
				</section>

				<section id="records" class="card" aria-labelledby="records-h">
					<h2 id="records-h">State records · NM OCD</h2>
					<dl>
						<div><dt>API number</dt><dd class="ops-num">{data.asset?.api ?? 'No data'}</dd></div>
						<div><dt>Record name</dt><dd>{data.asset?.stateName ?? 'No data'}</dd></div>
						<div><dt>Operator</dt><dd>{data.asset?.operator ?? 'No data'}</dd></div>
						<div><dt>Land type</dt><dd>{data.asset?.landType ?? 'No data'}</dd></div>
					</dl>
					<span class="lbl">Public state record. Shown as filed, not corrected.</span>
				</section>

				<section id="ids" class="card" aria-labelledby="ids-h">
					<h2 id="ids-h">Identifiers</h2>
					<dl>
						<div><dt>LeaCo ID</dt><dd class="ops-num">{data.live?.customerAssetId ?? data.asset?.customerId ?? 'No data'}</dd></div>
						<div><dt>Amplified asset</dt><dd class="ops-num">{data.live?.amplifiedId ?? data.asset?.amplifiedId ?? 'No data'}</dd></div>
						<div><dt>API number</dt><dd class="ops-num">{data.asset?.api ?? 'No data'}</dd></div>
						<div><dt>Lease</dt><dd>{row.lease ?? 'Not in Amplified'}</dd></div>
						<div><dt>Property</dt><dd>{row.property}</dd></div>
						<div><dt>Dashboard key</dt><dd class="ops-num">{data.key}</dd></div>
					</dl>
					{#if data.asset?.idNote || data.notLinked || data.live?.linkNote}
						<div class="idwarn">
							{#if data.asset?.idNote}<p>{data.asset.idNote}</p>{/if}
							{#if data.notLinked}<p>Not matched in Amplified: {data.notLinked}</p>{/if}
							{#if data.live?.linkNote}<p>Matched as probable: {data.live.linkNote}</p>{/if}
							<p class="lbl">Shown as reported, not corrected (open question Q7).</p>
						</div>
					{:else}
						<p class="idok">No ID warnings for this {isInjector ? 'injector' : 'well'}.</p>
					{/if}
				</section>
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
		padding: 20px clamp(16px, 2.5vw, 24px) 40px;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	a {
		color: var(--ops-accent);
		font-weight: 600;
	}

	.bar {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		flex-wrap: wrap;
		font-size: 14px;
	}

	.crumb {
		color: var(--ops-muted);
	}

	.crumb a {
		font-weight: 400;
	}

	.crumb [aria-current] {
		color: var(--ops-ink);
		font-weight: 600;
	}

	.pn {
		display: flex;
		gap: 8px;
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
		font-size: 34px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.now {
		margin-top: 2px;
		font-size: 15px;
	}

	.dim {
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

	.glyph.danger {
		background: var(--ops-danger);
	}

	.glyph.warn {
		background: var(--ops-warn-fill);
	}

	.tone-good {
		color: var(--ops-good);
	}

	.tone-danger {
		color: var(--ops-danger) !important;
	}

	.tone-warn {
		color: var(--ops-warn);
	}

	.tone-water,
	.tone-iwarn {
		color: var(--ops-water);
	}

	.tone-none,
	.tone-offline {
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
		gap: 6px;
		min-height: 42px;
		padding: 0 14px !important;
		border: 1px solid var(--ops-line) !important;
		border-radius: 8px;
		background: var(--ops-panel) !important;
		color: var(--ops-ink);
		font-size: 14px;
		font-weight: 600;
		text-decoration: none;
		cursor: pointer;
	}

	.btn.sm {
		min-height: 36px;
		font-weight: 500;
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
		margin-top: 2px;
		font-size: 14px;
		color: var(--ops-danger-body);
	}

	.jump {
		display: flex;
		gap: 4px;
		flex-wrap: wrap;
		padding: 4px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 999px;
	}

	.jump a {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 12px;
		border-radius: 999px;
		font-size: 14px;
		font-weight: 400;
		color: var(--ops-ink-2);
		text-decoration: none;
		white-space: nowrap;
	}

	.jump a:hover {
		background: var(--ops-chip);
		color: var(--ops-ink);
	}

	.tiles {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
		gap: 12px;
	}

	.tile,
	.card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
	}

	.tile {
		padding: 14px 16px;
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	/* `.card` is also a global class (app.css): its margin and shadow are reset here. */
	.card {
		margin: 0;
		box-shadow: none;
		padding: 18px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		scroll-margin-top: 16px;
	}

	.card.flush {
		padding: 0;
		overflow: hidden;
		gap: 0;
	}

	.pad {
		padding: 14px 18px;
		display: flex;
		flex-direction: column;
		gap: 6px;
	}

	.val {
		font-family: var(--ops-mono);
		font-size: 24px;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.val.word {
		font-family: inherit;
		font-size: 22px;
		font-weight: 700;
	}

	.lbl {
		display: block;
		font-size: 13px;
		color: var(--ops-muted);
		font-weight: 400;
	}

	.lbl.strong {
		font-weight: 600;
	}

	.cols {
		display: flex;
		flex-wrap: wrap;
		gap: 18px;
		align-items: flex-start;
	}

	.main {
		flex: 999 1 640px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.side {
		flex: 1 1 340px;
		min-width: 0;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.card h2 {
		font-size: 17px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}

	.chead {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 8px 12px;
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
		border: 0;
		border-radius: 6px;
		background: transparent;
		font: inherit;
		font-size: 14px;
		color: var(--ops-ink);
		cursor: pointer;
	}

	.seg button[aria-pressed='true'] {
		background: var(--ops-panel);
		font-weight: 600;
		box-shadow: var(--ops-shadow);
	}

	.bars {
		display: flex;
		align-items: flex-end;
		gap: 3px;
		height: 70px;
		border-bottom: 1px solid var(--ops-line);
		margin-top: 6px;
	}

	.bars.tall {
		height: 140px;
		margin-top: 0;
		background: linear-gradient(var(--ops-divider) 1px, transparent 1px) 0 0 / 100% 25%;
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

	.bars .good,
	.sw.good {
		background: var(--ops-good);
		color: var(--ops-good);
	}

	.bars .warn,
	.sw.warn {
		background: var(--ops-warn-fill);
		color: var(--ops-warn-fill);
	}

	.bars .danger,
	.sw.danger {
		background: var(--ops-danger);
		color: var(--ops-danger);
	}

	.bars .water,
	.sw.water {
		background: var(--ops-water);
		color: var(--ops-water);
	}

	.sw {
		background: none !important;
	}

	.ends {
		display: flex;
		justify-content: space-between;
		font-size: 12px;
		color: var(--ops-muted);
		margin-top: -6px;
	}

	.pl {
		display: flex;
		justify-content: space-between;
		font-size: 14px;
	}

	.two {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
		gap: 16px;
	}

	.strip {
		display: grid;
		grid-template-columns: repeat(14, minmax(0, 1fr));
		gap: 4px;
	}

	.strip li {
		display: flex;
		flex-direction: column;
		gap: 4px;
		align-items: center;
	}

	.cell {
		width: 100%;
		height: 28px;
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

	.evt,
	.irow,
	.mrow {
		display: grid;
		gap: 12px;
		padding: 10px 0;
		border-top: 1px solid var(--ops-divider);
		font-size: 14px;
		align-items: start;
	}

	.evt {
		grid-template-columns: 130px 120px minmax(0, 1fr) 90px;
	}

	.irow {
		grid-template-columns: 120px 120px minmax(0, 1fr);
	}

	.irow.t {
		grid-template-columns: 120px 120px minmax(0, 1fr) 60px;
	}

	.mrow {
		grid-template-columns: minmax(0, 1fr) 140px 130px;
	}

	.evt.head,
	.mrow.head {
		border-top: 0;
		padding-bottom: 4px;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.05em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.r {
		text-align: right;
	}

	.pill {
		justify-self: start;
		display: inline-block;
		padding: 2px 8px;
		border-radius: 999px;
		font-size: 12px;
		font-weight: 600;
		background: var(--ops-chip);
		color: var(--ops-ink-2);
	}

	.pill.open {
		background: var(--ops-danger-soft);
		color: var(--ops-danger-ink);
	}

	.pill.resolved {
		background: var(--ops-good-soft);
		color: var(--ops-good);
	}

	.pill.contractor_sent {
		background: var(--ops-warn-soft);
		color: var(--ops-warn-ink);
	}

	.link {
		align-self: flex-start;
		border: 0;
		padding: 0;
		min-height: 32px;
		background: transparent;
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-accent);
		text-decoration: underline;
		cursor: pointer;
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

	blockquote {
		margin: 0;
		padding: 10px 14px;
		border-radius: 8px;
		background: var(--ops-bg);
		font-size: 14px;
	}

	blockquote .lbl {
		margin-top: 4px;
	}

	.mini {
		display: block;
		width: 100%;
		height: auto;
		background: var(--ops-sunken);
		border-bottom: 1px solid var(--ops-line);
	}

	dl div {
		display: grid;
		grid-template-columns: 130px minmax(0, 1fr);
		gap: 8px;
		padding: 8px 0;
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

	.idwarn,
	.idok {
		padding: 10px 12px;
		border-radius: 8px;
		background: var(--ops-warn-soft);
		border: 1px solid var(--ops-warn-line);
		font-size: 13px;
		color: var(--ops-warn-ink);
	}

	.idwarn {
		display: grid;
		gap: 4px;
	}

	.idok {
		background: var(--ops-sunken);
		border-color: var(--ops-line);
		color: var(--ops-muted);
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

		.jump {
			flex-wrap: nowrap;
			overflow-x: auto;
			border-radius: 12px;
		}

		.tiles {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.val {
			font-size: 20px;
		}

		.evt {
			grid-template-columns: 1fr auto;
		}

		.evt.head {
			display: none;
		}

		.evt > :nth-child(3) {
			display: none;
		}

		.irow,
		.irow.t {
			grid-template-columns: auto minmax(0, 1fr);
		}

		.irow > :first-child {
			grid-column: 1 / -1;
		}

		.mrow {
			grid-template-columns: minmax(0, 1fr) auto;
		}

		.mrow > :nth-child(3) {
			display: none;
		}

		.dl {
			font-size: 10px;
		}
	}
</style>
