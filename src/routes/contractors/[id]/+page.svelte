<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { appConfig } from '$lib/appConfig';
	import ContractorStatus from '$lib/components/ops/ContractorStatus.svelte';
	import { jobName } from '$lib/leaco/dispatch/availability';
	import { OUTCOME_LABEL, type IssueOutcome, type JobIssue } from '$lib/leaco/dispatch/history';
	import { dayLabel } from '$lib/leaco/dispatch/message';
	import { issueHref } from '$lib/leaco/issues/link';
	import { isWellKey, KIND_LABEL, sinceText } from '$lib/leaco/issues/labels';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const c = $derived(data.contractor);

	const WEEK = 7 * 86_400_000;
	const ago = (iso: string) => {
		const t = sinceText(iso, data.now);
		return t === 'just now' ? t : `${t} ago`;
	};
	const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: new Date(iso).getFullYear() === new Date(data.now).getFullYear() ? undefined : 'numeric' });
	const time = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
	const after = (from: string, to: string) => {
		const t = sinceText(from, Date.parse(to));
		return t === 'just now' ? 'within a minute' : `after ${t}`;
	};

	/** Where an issue can be opened: on Issues while it's listed there (resolved ones for 7 days), else its well page. */
	function issueLink(i: { id: string; assetKey: string; status: string; resolvedAt: string | null }): string | null {
		if (i.status !== 'RESOLVED' || (i.resolvedAt && data.now - Date.parse(i.resolvedAt) < WEEK)) return issueHref(i.id);
		return isWellKey(i.assetKey) ? `/wells/${encodeURIComponent(i.assetKey)}` : null;
	}
	const kindLabel = (k: string) => KIND_LABEL[k as keyof typeof KIND_LABEL] ?? k;
	const TONE: Record<IssueOutcome, string> = { in_progress: 'warn', resolved: 'good', assigned_again: 'plain', archived: 'plain', reopened: 'plain' };

	type Msg = NonNullable<typeof data.messages>[number];
	type Job = (typeof data.jobs)[number];
	/** Each job's texts, oldest first like a chat; replies waiting on "Which well?" under null. */
	const threads = $derived.by(() => {
		const by = new Map<string | null, Msg[]>();
		for (const m of data.messages ?? []) by.set(m.job, [...(by.get(m.job) ?? []), m]);
		for (const list of by.values()) list.reverse();
		return by;
	});
	const reportFor = $derived(new Map((data.reports ?? []).flatMap((r) => (r.job ? [[r.job, r] as const] : []))));
	const jobOf = (key: string | null) => (key ? data.jobs.find((j) => j.key === key) : undefined);

	/** Earlier jobs' threads start folded; a report's "See the texts" opens one and scrolls to it. */
	const openThreads = new SvelteSet<string>();
	async function showThread(key: string) {
		openThreads.add(key);
		await tick();
		const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		document.getElementById(`job-${key}`)?.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
	}
	const DELIVERY: Record<string, string> = { queued: 'Sending', accepted: 'Sending', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', undelivered: 'Not delivered', failed: 'Failed' };
	const current = $derived(data.availability?.jobs ?? []);
	const currentKeys = $derived(new Set(current.map((t) => t.key)));
	const earlier = $derived(data.jobs.filter((j) => !currentKeys.has(j.key)));
</script>

{#snippet issueName(i: { id: string; assetName: string; assetKey: string; status: string; resolvedAt: string | null })}
	{@const href = issueLink(i)}
	{#if href}<a href={href}>{i.assetName}</a>{:else}<b>{i.assetName}</b>{/if}
{/snippet}

<svelte:head>
	<title>{c.name} · Contractors · {appConfig.displayName}</title>
</svelte:head>

<div class="ops contractor">
	<main class="body">
		<nav class="crumb" aria-label="Breadcrumb"><a href="/contractors">Contractors</a> / <span aria-current="page">{c.name}</span></nav>

		<header class="head">
			<div class="who">
				<h1>{c.name}</h1>
				<p class="facts">
					{c.company ?? 'No company'} · <span class="ops-num">{c.phone}</span> · agreed to texts: {c.consentMethod}, {day(c.consentAt)}{c.addedBy ? ` (added by ${c.addedBy})` : ''}
				</p>
				<p class="facts">
					{data.jobs.length ? `${data.jobs.length} ${data.jobs.length === 1 ? 'job' : 'jobs'} in all` : 'No jobs yet'}{c.replies ? ` · ${c.replies}` : ''}
				</p>
			</div>
			<div class="state">
				{#if data.availability}<ContractorStatus availability={data.availability} />{:else}<span class="small">Status not available right now</span>{/if}
			</div>
		</header>

		{#if c.optedOutAt}
			<p class="banner stop" role="status"><b>Replied STOP on {day(c.optedOutAt)}.</b> No texts go to them until they reply START. Call them, then assign without texting.</p>
		{/if}

		<section class="card" aria-labelledby="now-h">
			<h2 id="now-h">On now</h2>
			{#if !data.availability}
				<p class="small">Their current jobs couldn’t be read. Try again in a minute.</p>
			{:else if current.length === 0}
				<p class="small">Not on a job. Anyone with Text contractors can assign them from the Issues page.</p>
			{:else}
				<ul class="now">
					{#each current as t (t.key)}
						{@const job = jobOf(t.key)}
						<li id="job-{t.key}">
							<span class="what">
								{#each t.assets as a, i (a.issueId)}{#if i}, {/if}{@render issueName(job?.issues.find((x) => x.id === a.issueId) ?? { id: a.issueId, assetName: a.assetName, assetKey: a.assetKey, status: 'CONTRACTOR_SENT', resolvedAt: null })}{/each}
								{#if t.assets.length > 1}<span class="small inline"> · one trip</span>{/if}
							</span>
							<span class="small">
								{t.texted ? 'Texted' : 'Assigned without a text'} {ago(t.sentAt)}{job?.neededOn ? ` · needed ${dayLabel(job.neededOn)}` : ''} ·
								{#if !t.texted}reached another way{:else if t.replied}replied{job?.firstReplyAt ? ` ${after(t.sentAt, job.firstReplyAt)}` : ''}{:else}<b class="noreply">no reply yet</b>{/if}
							</span>
							{@render reportLink(t.key)}
							{#if data.canReadTexts}
								{@const msgs = threads.get(t.key) ?? []}
								{#if msgs.length}
									<h3 class="sub">Texts about this job</h3>
									{@render thread(msgs)}
								{:else if t.texted}
									<span class="small">No texts kept for this job{data.moreMessages ? ' among the newest 500' : ''}.</span>
								{/if}
							{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		<div class="cols">
			<section class="card jobs" aria-labelledby="jobs-h">
				<h2 id="jobs-h">{current.length ? 'Earlier jobs' : 'Jobs'}</h2>
				{#if data.canReadTexts}
					<p class="small">Each job with the texts sent and received about it.{data.moreMessages ? ' Only the newest 500 texts are read, so the oldest jobs may show part of their thread.' : ''}</p>
				{:else}
					<p class="small">Reading the texts needs See contractors or Text contractors.</p>
				{/if}
				{#if earlier.length === 0}
					<p class="small">{data.jobs.length ? 'No earlier jobs.' : 'No jobs yet.'}</p>
				{:else}
					<ul class="joblist">
						{#each earlier as j (j.key)}
							{@render jobCard(j)}
						{/each}
					</ul>
				{/if}
				{#if data.canReadTexts && threads.get(null)?.length}
					<div class="unfiled">
						<h3 class="sub">Replies waiting on “Which well?”</h3>
						<p class="small">It wasn’t clear which job these were about, so they aren’t filed to one yet.</p>
						{@render thread(threads.get(null) ?? [])}
					</div>
				{/if}
			</section>

			<section class="card reports" aria-labelledby="reports-h">
				<h2 id="reports-h">Repair reports</h2>
				{#if !data.canReadTexts}
					<p class="small">Reading reports needs See contractors or Text contractors.</p>
				{:else if !data.reports?.length}
					<p class="small">No repair reports yet. Their first reply on a job becomes its report; someone with Text contractors can pick another reply on the Issues page.</p>
				{:else}
					<p class="small">What {c.name} reported for each job, newest first.</p>
					<ul class="replist">
						{#each data.reports as r (r.id)}
							{@const job = jobOf(r.job)}
							<li id="report-{r.id}">
								<span class="what">
									{#if job}{#each job.issues as i, n (i.id)}{n ? ", " : ""}{@render issueName(i)}{/each}{:else}<b>{r.about ?? 'Not filed to a job'}</b>{/if}
								</span>
								<span class="small">{day(r.at)}, {time(r.at)}{job?.texted ? ` · came in ${after(job.sentAt, r.at)}` : ''}</span>
								<p class="text">{r.body}</p>
								{@render photos(r.id, r.photos)}
								{#if job && threads.has(job.key)}
									<button type="button" class="linkish" onclick={() => showThread(job.key)}>See the texts for this job</button>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		</div>
	</main>
</div>

{#snippet jobCard(j: Job)}
	{@const msgs = threads.get(j.key) ?? []}
	<li id="job-{j.key}">
		<span class="small">{day(j.sentAt)} · {j.texted ? 'texted' : 'assigned without a text'}{j.neededOn ? ` · needed ${dayLabel(j.neededOn)}` : ''}{j.texted ? (j.firstReplyAt ? ` · replied ${after(j.sentAt, j.firstReplyAt)}` : ' · no reply') : ''}</span>
		<ul class="issues">
			{#each j.issues as i (i.id)}
				{@render jobIssue(i)}
			{/each}
		</ul>
		{@render reportLink(j.key)}
		{#if data.canReadTexts}
			{#if msgs.length}
				<details class="thread" open={openThreads.has(j.key)} ontoggle={(e) => (e.currentTarget.open ? openThreads.add(j.key) : openThreads.delete(j.key))}>
					<summary>Texts ({msgs.length})</summary>
					{@render thread(msgs)}
				</details>
			{:else if j.texted}
				<span class="small">No texts kept for this job{data.moreMessages ? ' among the newest 500' : ''}.</span>
			{/if}
		{/if}
	</li>
{/snippet}

{#snippet reportLink(key: string)}
	{@const rep = reportFor.get(key)}
	{#if rep}<a class="replink small" href="#report-{rep.id}">Repair report, {day(rep.at)} ↓</a>{/if}
{/snippet}

{#snippet thread(msgs: Msg[])}
	<ol class="msgs">
		{#each msgs as m (m.id)}
			<li class="msg {m.direction === 'OUTBOUND' ? 'out' : 'in'}" class:report={m.isReport}>
				<span class="meta small">
					{m.direction === 'OUTBOUND' ? 'LeaCo' : c.name} · {day(m.at)}, {time(m.at)}
					{#if m.direction === 'OUTBOUND' && m.deliveryStatus} · {DELIVERY[m.deliveryStatus] ?? m.deliveryStatus}{/if}
					{#if m.isReport}<b class="tag">Repair report</b>{/if}
				</span>
				<span class="text">{m.body}</span>
				{@render photos(m.id, m.photos)}
			</li>
		{/each}
	</ol>
{/snippet}

{#snippet photos(id: string, count: number)}
	{#if count}
		<span class="photos">
			{#each Array.from({ length: count }, (_, i) => i) as i (i)}
				<a href="/issues/media/{id}/{i}" target="_blank" rel="noopener"><img src="/issues/media/{id}/{i}" alt="Photo {i + 1} from {c.name}" loading="lazy" /></a>
			{/each}
		</span>
	{/if}
{/snippet}

{#snippet jobIssue(i: JobIssue)}
	<li>
		<span>{@render issueName(i)} <span class="small inline">· {kindLabel(i.kind)}</span></span>
		<span class="pill {TONE[i.outcome]}">{OUTCOME_LABEL[i.outcome]}{i.outcome === 'resolved' && i.resolvedAt ? ` ${day(i.resolvedAt)}` : ''}</span>
	</li>
{/snippet}

<style>
	.contractor {
		min-height: auto;
	}

	.body {
		max-width: 1360px;
		margin: 0 auto;
		padding: 24px clamp(16px, 2.5vw, 28px) 40px;
		display: grid;
		gap: 18px;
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
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: flex-start;
		gap: 12px 24px;
	}

	.head h1 {
		font-size: 28px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.facts {
		margin-top: 4px;
		color: var(--ops-muted);
		font-size: 15px;
	}

	.state {
		max-width: 420px;
	}

	.banner.stop {
		padding: 10px 14px;
		border-radius: 10px;
		background: var(--ops-danger-soft);
		color: var(--ops-danger-ink);
		font-size: 14px;
	}

	/* Not the global .card (app.css): ops pages draw their own. */
	section.card {
		margin: 0;
		padding: 16px 18px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		box-shadow: none;
		display: grid;
		gap: 10px;
		align-content: start;
		min-width: 0;
	}

	h2 {
		font-size: 18px;
		font-weight: 650;
	}

	.small {
		display: block;
		font-size: 13px;
		color: var(--ops-muted);
		font-weight: 400;
	}

	.small.inline {
		display: inline;
	}

	.now {
		display: grid;
		gap: 10px;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.now li {
		display: grid;
		gap: 2px;
		padding: 10px 12px;
		border: 1px solid var(--ops-warn-line);
		border-radius: 8px;
		background: var(--ops-warn-tint);
	}

	.now .what {
		font-size: 15px;
	}

	.noreply {
		color: var(--ops-danger-ink);
	}

	.cols {
		display: grid;
		grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
		gap: 18px;
		align-items: start;
	}

	.cols .reports {
		position: sticky;
		top: 16px;
		max-height: calc(100vh - 32px);
		overflow-y: auto;
	}

	.sub {
		margin-top: 6px;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.now li > .msgs {
		margin-top: 2px;
	}

	.thread summary {
		cursor: pointer;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-accent);
		min-height: 32px;
		display: flex;
		align-items: center;
	}

	.thread[open] summary {
		margin-bottom: 6px;
	}

	.unfiled {
		display: grid;
		gap: 6px;
		padding-top: 12px;
		border-top: 1px solid var(--ops-divider);
	}

	.replink {
		justify-self: start;
		color: var(--ops-good);
		font-weight: 600;
	}

	.replist {
		display: grid;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.replist > li {
		display: grid;
		gap: 4px;
		padding: 12px 0 12px 12px;
		border-top: 1px solid var(--ops-divider);
		border-left: 3px solid var(--ops-good);
		scroll-margin-top: 16px;
	}

	.replist > li:first-child {
		border-top: 0;
	}

	.replist > li:target {
		background: var(--ops-good-tint);
	}

	.replist .text {
		margin: 2px 0 0;
		font-size: 14.5px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.linkish {
		justify-self: start;
		padding: 4px 0;
		background: none;
		border: 0;
		color: var(--ops-accent);
		font: inherit;
		font-size: 13.5px;
		font-weight: 600;
		text-decoration: underline;
		cursor: pointer;
	}

	.now li,
	.joblist > li {
		scroll-margin-top: 16px;
	}

	.msgs {
		display: grid;
		gap: 8px;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	li.msg {
		display: grid;
		gap: 4px;
		justify-self: start;
		max-width: min(560px, 92%);
		padding: 10px 12px;
		border: 1px solid var(--ops-line);
		border-radius: 10px;
		background: var(--ops-panel);
		font-size: 14px;
	}

	li.msg.out {
		justify-self: end;
		border-color: var(--ops-accent-line);
		background: var(--ops-accent-tint);
	}

	li.msg.report {
		border: 2px solid var(--ops-good);
	}

	.msg .text {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.tag {
		margin-left: 6px;
		color: var(--ops-good);
		white-space: nowrap;
	}

	.photos {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.photos img {
		width: 96px;
		height: 96px;
		object-fit: cover;
		border-radius: 6px;
		border: 1px solid var(--ops-line);
	}

	.joblist {
		display: grid;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.joblist > li {
		display: grid;
		gap: 6px;
		padding: 12px 0;
		border-top: 1px solid var(--ops-divider);
	}

	.joblist > li:first-child {
		border-top: 0;
		padding-top: 0;
	}

	.issues {
		display: grid;
		gap: 4px;
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.issues li {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 4px 10px;
		font-size: 14.5px;
	}

	.pill {
		padding: 0 8px;
		border: 1px solid var(--ops-line);
		border-radius: 999px;
		font-size: 12.5px;
		font-weight: 650;
		line-height: 20px;
		white-space: nowrap;
		color: var(--ops-ink-2);
		background: var(--ops-bg);
	}

	.pill.good {
		color: var(--ops-good);
		background: var(--ops-good-tint);
		border-color: var(--ops-good-line);
	}

	.pill.warn {
		color: var(--ops-warn-ink);
		background: var(--ops-warn-tint);
		border-color: var(--ops-warn-line);
	}


	@media (max-width: 900px) {
		.cols {
			grid-template-columns: minmax(0, 1fr);
		}

		li.msg {
			max-width: 100%;
		}

		.cols .reports {
			position: static;
			max-height: none;
			overflow: visible;
		}
	}
</style>
