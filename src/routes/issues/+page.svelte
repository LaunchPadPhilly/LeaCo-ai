<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { deserialize, enhance } from '$app/forms';
	import { page } from '$app/state';
	import { appConfig } from '$lib/appConfig';
	import { dayText, INJECTOR_KINDS, isWellKey, KIND_GLYPH, KIND_LABEL, PRODUCTION_KINDS, REASON_LABEL, REASONS, sinceText } from '$lib/leaco/issues/labels';
	import { afterNavigate, invalidateAll, replaceState } from '$app/navigation';
	import { tick } from 'svelte';
	import { ACTION_PARAMS, ISSUE_PARAM, issueAction } from '$lib/leaco/issues/link';
	import { groupByLocation, OTHER, propertyOf } from '$lib/leaco/issues/locations';
	import { MAX_TRIP } from '$lib/leaco/dispatch/assign';
	import { addDays, leaseToday, MAX_NEED_DAYS, needLine, needText } from '$lib/leaco/dispatch/message';
	import { availabilityDetail } from '$lib/leaco/dispatch/availability';
	import ContractorStatus from '$lib/components/ops/ContractorStatus.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	type Tab = 'open' | 'sent' | 'archived' | 'resolved';
	const TABS: { key: Tab; label: string; status: string }[] = [
		{ key: 'open', label: 'Open', status: 'OPEN' },
		{ key: 'sent', label: 'Contractor sent', status: 'CONTRACTOR_SENT' },
		{ key: 'archived', label: 'Archived', status: 'ARCHIVED' },
		{ key: 'resolved', label: 'Resolved, last 7 days', status: 'RESOLVED' }
	];
	/*
	 * A link to one issue (`?issue=<id>`, issueHref in $lib/leaco/issues/link.ts): without a tab of
	 * its own it opens the issue's tab, and the row is expanded and scrolled to below.
	 */
	const targetId = $derived(page.url.searchParams.get(ISSUE_PARAM));
	const target = $derived(targetId ? (data.issues.find((i) => i.id === targetId) ?? null) : null);
	const tab = $derived<Tab>(
		(TABS.find((t) => t.key === page.url.searchParams.get('tab'))?.key ?? TABS.find((t) => t.status === target?.status)?.key ?? 'open') as Tab
	);
	const counts = $derived(Object.fromEntries(TABS.map((t) => [t.key, data.issues.filter((i) => i.status === t.status).length])) as Record<Tab, number>);
	const tabRows = $derived(
		data.issues
			.filter((i) => i.status === TABS.find((t) => t.key === tab)!.status)
			.sort((a, b) => (tab === 'resolved' ? (b.resolvedAt ?? '').localeCompare(a.resolvedAt ?? '') : a.firstSeenAt.localeCompare(b.firstSeenAt)))
	);

	/* Filters, kept in the URL so a filtered list can be shared: kind of issue, then location. */
	type KindFilter = 'all' | 'wells' | 'injectors' | 'production' | 'tickets' | 'notices';
	const KINDS: { key: KindFilter; label: string }[] = [
		{ key: 'all', label: 'All kinds' },
		{ key: 'wells', label: 'Wells' },
		{ key: 'injectors', label: 'Injectors' },
		{ key: 'production', label: 'Production and tanks' },
		{ key: 'tickets', label: 'Tickets' },
		{ key: 'notices', label: 'State notices' }
	];
	const kindSel = $derived<KindFilter>(KINDS.find((k) => k.key === page.url.searchParams.get('kind'))?.key ?? 'all');
	const locSel = $derived(page.url.searchParams.get('loc'));
	const ofKind = (r: (typeof data.issues)[number]) => {
		if (kindSel === 'all') return true;
		if (kindSel === 'tickets') return r.kind === 'TICKET';
		if (kindSel === 'notices') return r.kind === 'VIOLATION';
		if (kindSel === 'injectors') return INJECTOR_KINDS.has(r.kind);
		if (kindSel === 'production') return PRODUCTION_KINDS.has(r.kind);
		return r.kind !== 'TICKET' && r.kind !== 'VIOLATION' && !INJECTOR_KINDS.has(r.kind) && !PRODUCTION_KINDS.has(r.kind) && isWellKey(r.assetKey);
	};
	const kindRows = $derived(tabRows.filter(ofKind));
	const rows = $derived(kindRows.filter((r) => !locSel || propertyOf(r) === locSel));
	/*
	 * One box per property (land included), holding its issues under lease headings. Boxes with
	 * issues come first, in the usual property order; on the Open tab the quiet ones follow as
	 * small "All clear" boxes, so every property is visible without scrolling a long list.
	 */
	const groups = $derived(groupByLocation(rows, data.locations));
	const quiet = $derived(
		tab === 'open' && !locSel ? data.locations.filter((l) => l.property !== OTHER && !groups.some((g) => g.property === l.property)) : []
	);

	/* Rows are compact; one opens to show its full detail, actions and texts. */
	let expanded = $state<string[]>([]);
	const ago = (iso: string) => {
		const t = sinceText(iso);
		return t === 'just now' ? t : `${t} ago`;
	};
	const toggleRow = (id: string) => (expanded = expanded.includes(id) ? expanded.filter((e) => e !== id) : [...expanded, id]);

	/** This page's URL with some query values changed (null removes one). Moving on drops a link's issue. */
	function withParams(patch: Record<string, string | null>): string {
		const q = new URLSearchParams(page.url.searchParams);
		for (const k of [ISSUE_PARAM, ...ACTION_PARAMS]) q.delete(k);
		for (const [k, v] of Object.entries(patch)) {
			if (v === null) q.delete(k);
			else q.set(k, v);
		}
		const text = q.toString();
		return text ? `?${text}` : page.url.pathname;
	}

	let selected = $state<string[]>([]);
	/** Ids the archive panel will archive; null when it's closed. */
	let archiving = $state<string[] | null>(null);
	let reason = $state<string>('NOT_URGENT');
	let returnOn = $state('');
	let note = $state('');
	let busy = $state(false);

	$effect(() => {
		void tab;
		void kindSel;
		void locSel;
		selected = [];
		archiving = null;
		texting = null;
	});

	const nameOf = (id: string) => data.issues.find((i) => i.id === id)?.assetName ?? '';
	const archiveTitle = $derived(archiving ? (archiving.length === 1 ? `Archive ${nameOf(archiving[0])}?` : `Archive ${archiving.length} issues?`) : '');

	function openArchive(ids: string[]) {
		texting = null;
		archiving = ids;
		reason = 'NOT_URGENT';
		returnOn = '';
		note = '';
	}
	const toggle = (id: string, on: boolean) => (selected = on ? [...selected, id] : selected.filter((s) => s !== id));
	const allOn = $derived(rows.length > 0 && rows.every((r) => selected.includes(r.id)));

	const submitted = () => {
		busy = true;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			busy = false;
			selected = [];
			archiving = null;
		};
	};

	/*
	 * Assign contractor: the panel for one issue (texting.id), any other open issues on the same
	 * lease added to the trip (extra), who it goes to, when it's needed, and the message (Claude's
	 * draft, or the fixed wording). One trip is one job and one text.
	 */
	let texting = $state<{ id: string; name: string } | null>(null);
	let extra = $state<string[]>([]);
	/** Today at the leases when the panel opened, and the day the job is needed (YYYY-MM-DD). */
	let today = $state(leaseToday());
	let need = $state(leaseToday());
	let draftText = $state('');
	let draftByClaude = $state(false);
	let draftFixed = $state<string[]>([]);
	let drafting = $state(false);
	let draftFailed = $state(false);
	let contractorId = $state('');
	let newName = $state('');
	let newCompany = $state('');
	let newPhone = $state('');
	let newConsent = $state('');
	const tripIds = $derived(texting ? [texting.id, ...extra] : []);
	const panelIssue = $derived(texting ? (data.issues.find((i) => i.id === texting!.id) ?? null) : null);
	const chosen = $derived(data.contractors.find((c) => c.id === contractorId) ?? null);

	/** Run a page action from code (not a form) and return its data, or null when it failed. */
	async function action(name: string, fields: Record<string, string> | FormData): Promise<Record<string, unknown> | null> {
		const body = fields instanceof FormData ? fields : new FormData();
		if (!(fields instanceof FormData)) for (const [k, v] of Object.entries(fields)) body.set(k, v);
		try {
			const res = await fetch(`?/${name}`, { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
			const result = deserialize(await res.text());
			return result.type === 'success' ? (result.data ?? {}) : null;
		} catch {
			return null;
		}
	}

	async function loadDraft(ids: string[]) {
		drafting = true;
		draftFailed = false;
		const body = new FormData();
		for (const id of ids) body.append('id', id);
		const data = await action('draft', body);
		if (texting?.id !== ids[0] || tripIds.join() !== ids.join()) return; // closed, or changed meanwhile
		const draft = data?.draft as { text: string; byClaude: boolean; fixed: string[] } | undefined;
		if (draft) {
			draftText = draft.text;
			draftByClaude = draft.byClaude;
			draftFixed = draft.fixed;
		} else draftFailed = true;
		drafting = false;
	}

	/** Open the panel on one issue, with others already picked (Assign together…). */
	function openTexting(id: string, more: string[] = []) {
		archiving = null;
		texting = { id, name: nameOf(id) };
		extra = more.filter((m) => m !== id).slice(0, MAX_TRIP - 1);
		today = leaseToday();
		need = today;
		draftText = '';
		draftByClaude = false;
		draftFixed = [];
		// Someone available first, then anyone who can be texted.
		contractorId = (data.contractors.find((c) => !c.optedOut && c.availability?.status === 'available') ?? data.contractors.find((c) => !c.optedOut))?.id ?? '';
		newName = newCompany = newPhone = newConsent = '';
		void loadDraft([id, ...extra]);
	}

	/** One line about a contractor's open jobs, from this issue's point of view. */
	/** A current job of theirs near this issue ("already at …"), worth one trip. */
	function nearLine(c: (typeof data.contractors)[number]): string | null {
		const lease = panelIssue?.lease;
		const near = c.openJobs.find((j) => lease && j.lease === lease) ?? c.openJobs.find((j) => panelIssue?.property && j.property === panelIssue.property);
		return near ? `Already at ${near.assetName}, ${lease && near.lease === lease ? 'same lease' : 'same property'}` : null;
	}
	/** Said under the list when the picked contractor is busy or hasn't answered a job yet. */
	const busyNote = $derived.by(() => {
		const a = chosen?.availability;
		if (!chosen || !a || chosen.optedOut) return null;
		if (a.status === 'waiting') return `${chosen.name} hasn’t replied to a job yet (${availabilityDetail(a).replace(/^Texted /, 'texted ')}). You can still assign them, or pick someone available.`;
		if (a.status === 'working') return `${chosen.name} is on a job (${availabilityDetail(a)}). You can still assign them; it adds to their list.`;
		return null;
	});
	const workedLine = (c: (typeof data.contractors)[number]) => {
		const n = panelIssue?.property ? (c.jobsByProperty[panelIssue.property] ?? 0) : 0;
		return n ? `Worked ${panelIssue!.property} ${n} ${n === 1 ? 'time' : 'times'}` : null;
	};

	const sentText = () => {
		busy = true;
		return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
			await update();
			busy = false;
			if (result.type === 'success') texting = null;
		};
	};

	/*
	 * Arriving from a link to one issue: expand its row, scroll to it and, if the link asks, open
	 * its Assign or Archive panel (only when this viewer could open it from the row); the action is
	 * then taken out of the URL so a reload doesn't reopen the panel. In afterNavigate, which runs
	 * after SvelteKit's own scrolling (a `noscroll` link puts the old position back) and after the
	 * effect above that closes panels when the tab or filters change. Once per navigation.
	 */
	const targetShown = $derived(!!target && rows.some((r) => r.id === target.id));
	afterNavigate(() => {
		if (!targetId || !targetShown) return;
		const id = targetId;
		const action = issueAction(page.url.searchParams);
		if (!expanded.includes(id)) expanded = [...expanded, id];
		if (action === 'assign' && data.canText && (tab === 'open' || tab === 'sent')) openTexting(id);
		else if (action === 'archive' && data.canChange && tab !== 'archived' && tab !== 'resolved') openArchive([id]);
		if (action) {
			// On a full page load this runs while the page hydrates, before SvelteKit's router has
			// started (replaceState throws then), so it waits a turn.
			setTimeout(() => {
				const url = new URL(page.url);
				for (const k of ACTION_PARAMS) url.searchParams.delete(k);
				replaceState(url, page.state);
			}, 0);
		}
		void tick().then(() => {
			const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
			const el = document.getElementById(`issue-${id}`);
			el?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
			if (!action) el?.querySelector<HTMLElement>('button.more')?.focus({ preventScroll: true });
		});
	});

	const draftNote = $derived(
		drafting
			? 'Drafting from the issue and its last 3 days of readings…'
			: draftFailed
				? 'Couldn’t load a draft. Write the message yourself, or try Redraft.'
				: draftByClaude
					? 'Drafted from the issue and its last 3 days of readings. Check it before sending.'
					: data.texting.claude
						? 'Couldn’t draft with Claude; this is the fixed wording. Check this text.'
						: 'Fixed wording (Claude drafting isn’t set up on this server). Check it before sending.'
	);

	/* Text threads under an issue (admins). Opening one clears its "New reply" marker. */
	let openThreads = $state<string[]>([]);
	const threadsOf = (id: string) => data.threads[id] ?? [];
	const unreadOf = (id: string) => threadsOf(id).reduce((n, t) => n + t.events.filter((e) => e.unread).length, 0);
	const reportOf = (id: string) => threadsOf(id).flatMap((t) => t.events).find((e) => e.isReport) ?? null;

	async function toggleThread(id: string) {
		const open = openThreads.includes(id);
		openThreads = open ? openThreads.filter((t) => t !== id) : [...openThreads, id];
		if (!open && unreadOf(id) > 0) {
			await action('seen', { id });
			await invalidateAll();
		}
	}
	const DELIVERY: Record<string, string> = { queued: 'Sending', accepted: 'Sending', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', undelivered: 'Not delivered', failed: 'Failed' };
</script>

{#snippet row(r: (typeof data.issues)[number])}
	{@const g = KIND_GLYPH[r.kind]}
	{@const picks = (data.canChange || data.canText) && tab !== 'resolved'}
	{@const manage = data.canChange && tab !== 'resolved'}
	{@const canSend = data.canText && (tab === 'open' || tab === 'sent')}
	{@const who = data.assigned[r.id]}
	{@const isOpen = expanded.includes(r.id)}
	<li id="issue-{r.id}" class:sel={selected.includes(r.id)} class:nopick={!picks} class:open={isOpen} class:target={targetId === r.id}>
		{#if picks}
			<input type="checkbox" class="pick" aria-label="Select {r.assetName}" checked={selected.includes(r.id)} onchange={(e) => toggle(r.id, e.currentTarget.checked)} />
		{/if}
		<span class="glyph {g.tone} {g.shape}" aria-hidden="true">{g.mark}</span>
		<span class="main">
			<span class="who">
				{#if isWellKey(r.assetKey)}<a class="name" href="/wells/{encodeURIComponent(r.assetKey)}">{r.assetName}</a>{:else}<b class="name">{r.assetName}</b>{/if}
				{#if unreadOf(r.id)}<span class="newreply">New reply</span>{/if}
			</span>
			{#if who && tab === 'sent'}<span class="assigned small">Assigned to <b>{who.contractor}</b>{who.need ? ` · needed ${needText(who.need, today)}` : ''}{who.texted ? '' : ' · not texted'}</span>{/if}
			<span class="what"><b class="state {g.tone}">{KIND_LABEL[r.kind]}</b> · <span class="detail" class:clamp={!isOpen}>{r.detail}</span></span>
		</span>
		<span class="when small" title={tab === 'resolved' ? 'Resolved' : 'First seen'}>{ago(tab === 'resolved' && r.resolvedAt ? r.resolvedAt : r.firstSeenAt)}</span>
		<button type="button" class="more" aria-expanded={isOpen} aria-label="{isOpen ? 'Hide' : 'Show'} details{manage || canSend ? ' and actions' : ''} for {r.assetName}" onclick={() => toggleRow(r.id)}>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d={isOpen ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} /></svg>
		</button>
		{#if isOpen || threadsOf(r.id).length}
		<div class="extra">
		{#if isOpen}
			<span class="small">
				{#if tab === 'archived' && r.archiveReason}{REASON_LABEL[r.archiveReason]}{r.returnOn ? ` · back ${dayText(r.returnOn)}` : ''} · {/if}
				{#if r.note}“{r.note}” · {/if}
				{r.source}{#if r.kind === 'VIOLATION' && data.canReadDocs} (<a href={isWellKey(r.assetKey) ? `/documents?g=violations&well=${encodeURIComponent(r.assetKey)}` : '/documents?g=violations'}>see the notices</a>){/if} · {#if tab === 'resolved' && r.resolvedAt}resolved {sinceText(r.resolvedAt)} ago{:else}{@const s = sinceText(r.firstSeenAt)}first seen {s === 'just now' ? s : `${s} ago`}{/if}
			</span>
			{#if manage || canSend}
				<span class="acts">
					{#if canSend}
						<button type="button" class="btn" class:on={texting?.id === r.id} onclick={() => openTexting(r.id)}>{tab === 'sent' ? 'Assign again' : 'Assign contractor'}</button>
					{/if}
					{#if manage && tab !== 'archived'}<button type="button" class="btn" onclick={() => openArchive([r.id])}>Archive…</button>{/if}
					{#if manage && tab !== 'open'}
						<form method="POST" action="?/back" use:enhance={submitted}>
							<input type="hidden" name="id" value={r.id} />
							<button type="submit" class="btn" disabled={busy}>Bring back</button>
						</form>
					{/if}
				</span>
			{/if}
		{/if}
		{#if threadsOf(r.id).length}
			{@const report = reportOf(r.id)}
			{@const threadOpen = openThreads.includes(r.id)}
			<div class="thread">
				<button type="button" class="threadtoggle" aria-expanded={threadOpen} onclick={() => toggleThread(r.id)}>
					<span aria-hidden="true">{threadOpen ? '▾' : '▸'}</span>
					Texts with {threadsOf(r.id).map((t) => t.contractor).join(', ')}
					{#if report && !threadOpen}<span class="small">· Repair report: “{report.body.length > 90 ? `${report.body.slice(0, 88).trimEnd()}…` : report.body}”</span>{/if}
				</button>
				{#if threadOpen}
					{#each threadsOf(r.id) as t (t.workOrderId)}
						<div class="job">
							<p class="small">To {#if data.canSeeContractors}<a href="/contractors/{t.contractorId}">{t.contractor}</a>{:else}<b>{t.contractor}</b>{/if}{t.company ? `, ${t.company}` : ''} · {t.phone} · texted {sinceText(t.sentAt)} ago</p>
							<ol class="msgs">
								{#each t.events as e (e.id)}
									<li class="msg {e.direction === 'OUTBOUND' ? 'out' : 'in'}" class:report={e.isReport}>
										<span class="meta small">
											{e.direction === 'OUTBOUND' ? 'LeaCo' : t.contractor} · {sinceText(e.at)} ago
											{#if e.direction === 'OUTBOUND' && e.deliveryStatus} · {DELIVERY[e.deliveryStatus] ?? e.deliveryStatus}{/if}
											{#if e.isReport}<b class="tag">Repair report</b>{/if}
										</span>
										<span class="text">{e.body}</span>
										{#if e.photos}
											<span class="photos">
												{#each Array.from({ length: e.photos }, (_, i) => i) as i (i)}
													<a href="/issues/media/{e.id}/{i}" target="_blank" rel="noopener"><img src="/issues/media/{e.id}/{i}" alt="Photo {i + 1} from {t.contractor}" loading="lazy" /></a>
												{/each}
											</span>
										{/if}
										{#if data.canText && e.direction === 'INBOUND' && !e.isReport}
											<form method="POST" action="?/report" use:enhance={submitted}>
												<input type="hidden" name="id" value={e.id} />
												<button type="submit" class="linkbtn" disabled={busy}>Mark as report</button>
											</form>
										{/if}
									</li>
								{/each}
							</ol>
						</div>
					{/each}
				{/if}
			</div>
		{/if}
		</div>
		{/if}
	</li>
{/snippet}

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && (texting || archiving)) {
			texting = null;
			archiving = null;
		}
	}}
/>

<svelte:head>
	<title>Issues · {appConfig.displayName}</title>
</svelte:head>

<div class="ops issues">
	<main class="body">
		<div class="title">
			<h1>Issues</h1>
			<p>
				Everything the Overview flags.{data.canText ? ' Assign each issue to a contractor, who gets the job by text.' : ''}{data.canChange ? ' Archive what doesn’t need a truck today.' : ''} An archived issue comes back by itself if it gets worse or on its return date.
				<a href="/issues/rules">{data.canChange ? 'Change when issues open' : 'When issues open'}</a>
			</p>
		</div>

		<section class="flow" aria-labelledby="flow-title">
			<h2 id="flow-title" class="ops-eyebrow">How an issue moves</h2>
			<div class="steps">
				<div class="step open"><b>Open</b><p>Opened automatically when a rule matches: a well shuts down, an injector stops taking water, a ticket opens.</p></div>
				<div class="step sent"><b>Contractor sent</b><p>Someone is on it. Off the urgent list but kept here.</p></div>
				<div class="step res"><b>Resolved</b><p>Closes by itself when the data shows it fixed: the well running again, water going in, a response to a state notice filed in Dropbox.</p></div>
				<div class="step arch"><b>Archived</b><p>Doesn’t need a truck now. Comes back if it gets worse, or on its return date.</p></div>
			</div>
		</section>

		<div class="kinds" role="group" aria-label="Kind of issue">
			{#each KINDS as k (k.key)}
				<a href={withParams({ kind: k.key === 'all' ? null : k.key })} aria-current={kindSel === k.key ? 'true' : undefined} data-sveltekit-noscroll>{k.label}</a>
			{/each}
		</div>

		{#if form?.message}<p class="banner bad" role="alert">{form.message}</p>{/if}
		{#if form && 'done' in form && form.done}<p class="banner ok" role="status">{form.done}</p>{/if}
		{#if targetId && !target}
			<p class="banner info" role="status">That issue isn’t on this page any more: it was resolved more than 7 days ago, or no longer exists. <a href={withParams({})} data-sveltekit-noscroll>Dismiss</a></p>
		{:else if target && !targetShown}
			<p class="banner info" role="status">
				{target.assetName}’s issue is hidden by the tab or filters. <a href={withParams({ tab: null, kind: null, loc: null, lease: null, [ISSUE_PARAM]: target.id })} data-sveltekit-noscroll>Show it</a>
			</p>
		{/if}
		{#if !data.canChange}<p class="banner info">You can see issues; only people who can manage issues can change their status.</p>{/if}

		<nav class="tabs" aria-label="Issue status">
			{#each TABS as t (t.key)}
				<a href={withParams({ tab: t.key })} aria-current={tab === t.key ? 'page' : undefined} data-sveltekit-noscroll>
					{t.label} <span class="ops-num" class:hot={t.key === 'open' && counts.open > 0}>{counts[t.key]}</span>
				</a>
			{/each}
		</nav>

		<div class="layout" class:with-panel={archiving !== null || texting !== null}>
			<section class="list" aria-label="{TABS.find((t) => t.key === tab)?.label} issues">
				{#if (data.canChange || data.canText) && selected.length && tab !== 'resolved'}
					<div class="bulk" role="toolbar" aria-label="Selected issues">
						<b>{selected.length} selected</b>
						{#if data.canText && tab === 'open'}
							<button type="button" class="btn" disabled={selected.length > MAX_TRIP} title={selected.length > MAX_TRIP ? `One trip holds up to ${MAX_TRIP} issues` : undefined} onclick={() => openTexting(selected[0], selected.slice(1))}>Assign together…</button>
						{/if}
						{#if data.canChange && tab !== 'archived'}<button type="button" class="btn" onclick={() => openArchive([...selected])}>Archive…</button>{/if}
						{#if data.canChange && tab !== 'open'}
							<form method="POST" action="?/back" use:enhance={submitted}>
								{#each selected as id (id)}<input type="hidden" name="id" value={id} />{/each}
								<button type="submit" class="btn" disabled={busy}>Bring back</button>
							</form>
						{/if}
						<button type="button" class="btn ghost" onclick={() => (selected = [])}>Clear</button>
					</div>
				{/if}

				{#if locSel}
					<p class="only">Showing <b>{locSel}</b> only · <a href={withParams({ loc: null, lease: null })} data-sveltekit-noscroll>All locations</a></p>
				{/if}

				{#if rows.length === 0}
					<div class="empty">
						{#if tab === 'open' && (locSel || kindSel !== 'all')}
							<p><b>Nothing open here.</b> <a href={withParams({ loc: null, lease: null, kind: null })} data-sveltekit-noscroll>Show every location and kind</a></p>
						{:else if tab === 'open'}
							<span class="tick" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M5 12l5 5 9-10" /></svg></span>
							<p><b>All clear right now.</b> Nothing needs a contractor.</p>
						{:else}
							<p>None.</p>
						{/if}
					</div>
				{:else if (data.canChange || data.canText) && tab !== 'resolved'}
					<label class="selectall"><input type="checkbox" checked={allOn} onchange={(e) => (selected = e.currentTarget.checked ? rows.map((r) => r.id) : [])} /> Select all {rows.length}</label>
				{/if}

				{#if groups.length || quiet.length}
					<div class="board" class:single={!!locSel}>
						{#each groups as g (g.property)}
							{@const ids = g.leases.flatMap((l) => l.rows.map((r) => r.id))}
							{@const land = data.locations.find((l) => l.property === g.property)?.land}
							<section class="group" aria-labelledby="g-{g.property}">
								<div class="ghead">
									{#if (data.canChange || data.canText) && tab !== 'resolved'}
										<input
											type="checkbox"
											class="pick"
											aria-label="Select all in {g.property}"
											checked={ids.every((id) => selected.includes(id))}
											onchange={(e) => (selected = e.currentTarget.checked ? [...new Set([...selected, ...ids])] : selected.filter((id) => !ids.includes(id)))}
										/>
									{/if}
									<h2 id="g-{g.property}">{g.property}{#if land}<span class="small inline"> · land</span>{/if}</h2>
									<span class="ops-num count" class:hot={tab === 'open'}>{g.count}</span>
									{#if !locSel && g.property !== OTHER}
										<a class="solo" href={withParams({ loc: g.property, lease: null })} data-sveltekit-noscroll aria-label="Show only {g.property}">Show only</a>
									{/if}
								</div>
								<div class="gbody">
									{#each g.leases as l (l.lease)}
										{#if g.leases.length > 1 || l.lease !== g.property}
											<h3 class="lhead">{l.lease} <span class="small inline">{l.rows.length}</span></h3>
										{/if}
										<ul>
											{#each l.rows as r (r.id)}
												{@render row(r)}
											{/each}
										</ul>
									{/each}
								</div>
							</section>
						{/each}
						{#each quiet as q (q.property)}
							<section class="group clear" aria-label="{q.property}: no open issues">
								<span class="tick small-tick" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5 9-10" /></svg></span>
								<b>{q.property}</b>{#if q.land}<span class="small inline"> · land</span>{/if}
								<span class="small inline">All clear</span>
							</section>
						{/each}
					</div>
				{/if}
			</section>

			{#if texting}
				<aside class="panel" aria-labelledby="text-title">
					<form method="POST" action="?/assign" use:enhance={sentText}>
						{#each tripIds as id (id)}<input type="hidden" name="id" value={id} />{/each}
						<div class="phead">
							<h2 id="text-title">Assign {texting.name}{extra.length ? ` and ${extra.length} more` : ''}</h2>
							<button type="button" class="x" aria-label="Close" onclick={() => (texting = null)}>
								<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
							</button>
						</div>
						{#if panelIssue}
							<p class="small issuebox"><b>{panelIssue.assetName}</b> · {KIND_LABEL[panelIssue.kind]} · {panelIssue.detail}<br />{panelIssue.lease ?? panelIssue.property ?? ''} · open {sinceText(panelIssue.firstSeenAt)}</p>
						{/if}
						{#if !data.texting.sms}<p class="banner info">Texting isn’t set up on this server yet (Twilio keys), so you can assign without texting only. You can still check the draft.</p>{/if}

						<fieldset>
							<legend>Contractor</legend>
							<input type="hidden" name="contractorId" value={contractorId} />
							{#each data.contractors as c (c.id)}
								{@const worked = workedLine(c)}
								{@const near = nearLine(c)}
								<label class="radio ccard" class:on={contractorId === c.id} class:stopped={c.optedOut}>
									<input type="radio" name="pick" value={c.id} bind:group={contractorId} />
									<span>
										<span class="cname"><b>{c.name}</b>{c.company ? ` · ${c.company}` : ''}{#if c.availability}<ContractorStatus availability={c.availability} detail={false} />{/if}</span>
										{#if c.optedOut}
											<span class="small">Call them, then assign without texting</span>
										{:else}
											{#if c.availability && c.availability.status !== 'available'}<span class="small">{availabilityDetail(c.availability)}</span>{/if}
											{#if near}<span class="small">{near}</span>{/if}
											{#if c.replies || worked}<span class="small">{[c.replies && c.replies[0].toUpperCase() + c.replies.slice(1), worked].filter(Boolean).join(' · ')}</span>{/if}
										{/if}
									</span>
									{#if data.canSeeContractors}<a class="view small" href="/contractors/{c.id}" onclick={(e) => e.stopPropagation()}>View</a>{/if}
								</label>
							{/each}
							{#if busyNote}<p class="busynote small" role="status">{busyNote}</p>{/if}
							<label class="radio ccard" class:on={contractorId === ''}>
								<input type="radio" name="pick" value="" bind:group={contractorId} />
								<span><b>+ New contractor…</b><span class="small">Saved for next time.</span></span>
							</label>
							{#if contractorId === ''}
								<label class="note">Name<input name="name" required maxlength="120" bind:value={newName} autocomplete="off" /></label>
								<label class="note"><span>Company <span class="small">(optional)</span></span><input name="company" maxlength="120" bind:value={newCompany} autocomplete="off" /></label>
								<label class="note">Mobile number<input name="phone" type="tel" inputmode="tel" required maxlength="24" placeholder="(505) 555-0142" bind:value={newPhone} autocomplete="off" /></label>
								<label class="note">How did they agree to texts?<input name="consent" required minlength="3" maxlength="200" placeholder="Said yes on the phone, Dec 4" bind:value={newConsent} autocomplete="off" /></label>
								<p class="small">Only text people who said yes. Carriers require a record of it.</p>
							{/if}
						</fieldset>

						<fieldset>
							<legend>Needed</legend>
							<div class="needrow">
								<div class="seg quick">
									{#each [['Today', today], ['Tomorrow', addDays(today, 1)]] as [label, day] (label)}
										<button type="button" class:on={need === day} aria-pressed={need === day} onclick={() => (need = day)}>{label}</button>
									{/each}
								</div>
								<input type="date" class="needdate" name="need" aria-label="Needed on" required min={today} max={addDays(today, MAX_NEED_DAYS)} bind:value={need} />
							</div>
						</fieldset>

						<div class="note">
							<div class="msghead">
								<label for="text-msg">Text{draftByClaude && !drafting ? ' · drafted by Claude' : ''}</label>
								<span>
									{#if data.texting.trial}
										<button type="button" class="linkbtn" disabled={drafting} onclick={() => (draftText = 'sms_appointment_reminders')}>Use trial template</button>
										·
									{/if}
									<button type="button" class="linkbtn" disabled={drafting} onclick={() => loadDraft(tripIds)}>Redraft</button>
								</span>
							</div>
							{#if data.texting.trial}
								<p class="small">Twilio trial: texts only go to numbers verified in Twilio, and the message must be a template name. “Use trial template” sends Twilio’s sample appointment reminder, without the lines below. Turn trial mode off in Admin → Texting once the account is upgraded.</p>
							{/if}
							<textarea id="text-msg" name="description" rows="6" maxlength="600" bind:value={draftText} disabled={drafting} aria-describedby="text-msg-note"></textarea>
							<p class="small" id="text-msg-note" aria-live="polite">{draftNote}</p>
						</div>
						{#if draftFixed.length}
							<details class="fixedlines">
								<summary class="small">+ when it’s needed, location, map link, reply and STOP lines (added to every text)</summary>
								<pre>{[...(need ? [needLine(need, today)] : []), ...draftFixed].join('\n')}</pre>
							</details>
						{/if}
						<p class="small">
							Assigning marks {extra.length ? 'each issue' : 'the issue'} Contractor sent and shows “Assigned to {chosen?.name ?? (newName || 'them')}” on {extra.length ? 'their rows' : 'its row'}. Their replies land on the issue.
						</p>
						<div class="pacts sticky">
							<button type="submit" name="text" value="true" class="btn primary" disabled={busy || drafting || !data.texting.sms || !draftText.trim() || !!chosen?.optedOut}>Assign and text</button>
							<button type="button" class="btn" onclick={() => (texting = null)}>Cancel</button>
						</div>
						<p class="marksent">
							<span class="small">Already reached them another way?</span>
							<button type="submit" name="text" value="false" class="linkbtn" disabled={busy} formnovalidate={contractorId !== ''}>Assign without texting</button>
						</p>
					</form>
				</aside>
			{/if}

			{#if archiving}
				<aside class="panel" aria-labelledby="archive-title">
					<form method="POST" action="?/archive" use:enhance={submitted}>
						{#each archiving as id (id)}<input type="hidden" name="id" value={id} />{/each}
						<div class="phead">
							<h2 id="archive-title">{archiveTitle}</h2>
							<button type="button" class="x" aria-label="Close" onclick={() => (archiving = null)}>
								<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
							</button>
						</div>
						<fieldset>
							<legend>Why doesn’t it need attention now?</legend>
							{#each REASONS as r (r.value)}
								<label class="radio" class:on={reason === r.value}>
									<input type="radio" name="reason" value={r.value} bind:group={reason} />
									<span>{r.label}{#if r.hint}<span class="small">{r.hint}</span>{/if}</span>
								</label>
							{/each}
						</fieldset>
						<fieldset>
							<legend>Bring it back</legend>
							<p class="small">Always, if it gets worse.</p>
							<label class="date">On <input type="date" name="returnOn" bind:value={returnOn} min={new Date().toISOString().slice(0, 10)} /> <span class="small">(optional)</span></label>
						</fieldset>
						<label class="note">Note <span class="small">(optional)</span><textarea name="note" rows="2" maxlength="500" bind:value={note}></textarea></label>
						<p class="small">Archiving only takes it off the open list and the Overview. The well’s status on the map and in the numbers doesn’t change. Who archived it, and why, goes in the activity log.</p>
						<div class="pacts sticky">
							<button type="submit" class="btn primary" disabled={busy}>Archive</button>
							<button type="button" class="btn" onclick={() => (archiving = null)}>Cancel</button>
						</div>
					</form>
				</aside>
			{/if}
		</div>
	</main>
</div>

<style>
	.issues {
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
		font-size: 15px;
		max-width: 820px;
	}

	a {
		color: var(--ops-accent);
		font-weight: 600;
	}

	.banner {
		padding: 10px 14px;
		border-radius: 10px;
		font-size: 14px;
	}

	.banner.bad {
		background: var(--ops-danger-soft);
		color: var(--ops-danger-ink);
	}

	.banner.ok {
		background: var(--ops-good-soft);
		color: var(--ops-good);
	}

	.banner.info {
		background: var(--ops-accent-soft);
		color: var(--ops-accent-hover);
	}

	.tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		border-bottom: 1px solid var(--ops-line);
	}

	.tabs a {
		padding: 10px 14px;
		margin-bottom: -1px;
		color: var(--ops-ink-2);
		font-weight: 500;
		text-decoration: none;
		border-bottom: 2px solid transparent;
	}

	.tabs a[aria-current='page'] {
		color: var(--ops-ink);
		font-weight: 600;
		border-bottom-color: var(--ops-accent);
	}

	.tabs .ops-num {
		color: var(--ops-muted);
	}

	.tabs .hot {
		color: var(--ops-danger);
	}

	.layout {
		display: grid;
		gap: 20px;
		align-items: start;
	}


	.list {
		display: grid;
		gap: 16px;
		align-content: start;
		min-width: 0;
	}

	.kinds {
		display: flex;
		flex-wrap: wrap;
		width: fit-content;
		padding: 3px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 8px;
	}

	.kinds a {
		display: inline-flex;
		align-items: center;
		min-height: 38px;
		padding: 0 14px;
		border-radius: 6px;
		color: var(--ops-ink-2);
		font-weight: 500;
		text-decoration: none;
	}

	.kinds a[aria-current='true'] {
		background: var(--ops-accent);
		color: var(--ops-on-fill);
		font-weight: 600;
	}

	/* One box per property: a grid of them, so every property is in view without a long scroll. */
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
		padding: 14px 16px 12px;
	}

	.ghead h2 {
		flex: 1;
		min-width: 0;
		font-size: 18px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}

	.ghead .count {
		min-width: 28px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--ops-bg);
		text-align: center;
		font-weight: 700;
		color: var(--ops-ink-2);
	}

	.ghead .count.hot {
		color: var(--ops-danger);
	}

	.solo {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 4px;
		font-size: 13px;
		white-space: nowrap;
	}

	/* A box with many issues scrolls inside itself rather than pushing the others down. */
	@media (min-width: 761px) {
		.board:not(.single) .gbody {
			max-height: 460px;
			overflow-y: auto;
			overscroll-behavior: contain;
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

	.small.inline {
		display: inline;
	}

	.group.clear {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
		padding: 12px 16px;
		font-size: 15px;
	}

	.group.clear .small.inline:last-child {
		margin-left: auto;
	}

	.small-tick {
		width: 22px !important;
		height: 22px !important;
	}

	.only {
		font-size: 14px;
		color: var(--ops-ink-2);
	}

	.bulk {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px;
		padding: 10px 14px;
		background: var(--ops-accent-soft);
		border: 1px solid var(--ops-accent-line);
		border-radius: 10px;
		color: var(--ops-accent-hover);
	}

	.selectall {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 0 4px;
		font-size: 13px;
		color: var(--ops-muted);
	}

	ul {
		display: grid;
	}

	li {
		display: grid;
		grid-template-columns: auto 24px minmax(0, 1fr) auto 40px;
		gap: 4px 10px;
		align-items: center;
		padding: 8px 8px 8px 16px;
		border-top: 1px solid var(--ops-divider);
	}

	li.nopick {
		grid-template-columns: 24px minmax(0, 1fr) auto 40px;
	}

	.main {
		display: grid;
		gap: 1px;
		min-width: 0;
	}

	.detail.clamp {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.more {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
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

	.extra {
		grid-column: 1 / -1;
		display: grid;
		gap: 8px;
		padding: 2px 8px 6px 0;
	}

	li:not(.nopick) .extra {
		padding-left: 28px;
	}

	.extra .acts {
		justify-content: flex-start;
	}

	li.sel {
		background: var(--ops-accent-tint);
	}

	/* The issue a link pointed at: marked while the link is open, with a brief flash on arrival. */
	li.target {
		box-shadow: inset 3px 0 0 var(--ops-accent);
		animation: target-flash 1.6s ease-out;
	}

	@keyframes target-flash {
		from {
			background: var(--ops-accent-soft);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		li.target {
			animation: none;
		}
	}

	.pick,
	.selectall input {
		width: 18px;
		height: 18px;
		accent-color: var(--ops-accent);
	}

	.glyph {
		display: grid;
		place-items: center;
		width: 24px;
		height: 24px;
		color: var(--ops-on-fill);
		font-size: 12px;
		font-weight: 700;
	}

	.glyph.circle {
		border-radius: 50%;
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

	.glyph.offline {
		background: var(--ops-offline);
	}

	.who {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 8px;
		min-width: 0;
		font-size: 15px;
	}

	.what {
		min-width: 0;
		font-size: 14px;
		color: var(--ops-ink-2);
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
		display: block;
		font-size: 13px;
		color: var(--ops-muted);
		font-weight: 400;
	}

	.when {
		white-space: nowrap;
	}

	.state.danger {
		color: var(--ops-danger);
	}

	.state.warn {
		color: var(--ops-warn);
	}

	.state.offline {
		color: var(--ops-ink-2);
	}

	.acts {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		justify-content: flex-end;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 12px !important;
		border: 1px solid var(--ops-line) !important;
		border-radius: 6px;
		background: var(--ops-panel) !important;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-ink);
		white-space: nowrap;
	}

	.btn:hover:not(:disabled) {
		border-color: var(--ops-accent) !important;
		color: var(--ops-accent);
	}

	.btn:disabled {
		opacity: 0.6;
	}

	.btn.ghost {
		border-color: transparent !important;
		background: transparent !important;
		color: var(--ops-accent-hover);
	}

	.btn.primary {
		background: var(--ops-accent) !important;
		border-color: var(--ops-accent) !important;
		color: var(--ops-on-fill);
		flex: 1;
		justify-content: center;
		min-height: 46px;
	}

	.empty {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 22px 18px;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
	}

	.tick {
		display: grid;
		place-items: center;
		width: 40px;
		height: 40px;
		border-radius: 50%;
		background: var(--ops-good-soft);
		color: var(--ops-good);
	}

	.panel {
		background: var(--ops-panel);
		border-left: 2px solid var(--ops-accent);
		padding: 18px 20px 0;
		box-shadow: var(--ops-shadow-float);
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		z-index: 50;
		width: min(480px, 100vw);
		overflow-y: auto;
		overscroll-behavior: contain;
		display: grid;
		align-content: start;
		gap: 10px;
	}

	.pacts.sticky {
		position: sticky;
		bottom: 0;
		padding: 12px 0 16px;
		background: var(--ops-panel);
		border-top: 1px solid var(--ops-divider);
	}

	.marksent {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px;
		padding-bottom: 18px;
	}

	.marksent .small {
		display: inline;
	}

	.panel textarea {
		min-height: 150px;
	}

	.panel form {
		display: grid;
		gap: 14px;
	}

	.phead {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 12px;
	}

	.phead h2 {
		font-size: 19px;
		font-weight: 650;
	}

	.x {
		width: 40px;
		height: 40px;
		display: grid;
		place-items: center;
	}

	fieldset {
		border: 0;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}

	legend {
		font-weight: 600;
		margin-bottom: 8px;
		font-size: 14.5px;
	}

	.issuebox {
		margin: 0;
		padding: 10px 12px;
		border-radius: 8px;
		background: var(--ops-accent-tint);
	}

	.ccard {
		align-items: flex-start;
	}

	.ccard > span {
		flex: 1;
		min-width: 0;
		display: grid;
		gap: 2px;
	}

	.cname {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 8px;
	}

	.busynote {
		margin: 0;
		padding: 8px 10px;
		border: 1px solid var(--ops-warn-line);
		border-radius: 8px;
		background: var(--ops-warn-tint);
		color: var(--ops-warn-ink);
	}

	.ccard.stopped {
		color: var(--ops-muted);
	}

	.ccard .view {
		align-self: center;
	}

	.seg {
		display: flex;
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		overflow: hidden;
	}

	.seg button:first-child {
		border-left: 0;
	}

	.seg button {
		flex: 1;
		min-height: 40px;
		font: inherit;
		font-size: 14px;
		color: inherit;
		background: none;
		border: 0;
		border-left: 1px solid var(--ops-line);
		cursor: pointer;
	}

	.seg button:focus-visible {
		outline: 2px solid var(--ops-accent);
		outline-offset: -2px;
	}

	.seg button.on {
		background: var(--ops-accent);
		color: #fff;
		font-weight: 600;
	}

	.needrow {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.needrow .quick {
		flex: 2 1 180px;
	}

	.needdate {
		flex: 1 1 150px;
		min-height: 40px;
		padding: 6px 10px;
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		font: inherit;
		font-size: 14px;
		background: var(--ops-panel);
		color: inherit;
	}

	.assigned {
		display: block;
		color: var(--ops-ink-2);
	}

	.radio {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		padding: 10px 12px;
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		cursor: pointer;
		font-size: 14.5px;
	}

	.radio.on {
		border-color: var(--ops-accent);
		background: var(--ops-accent-tint);
	}

	.radio input {
		margin-top: 3px;
		accent-color: var(--ops-accent);
	}

	.date {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
		font-size: 14.5px;
	}

	.date input,
	textarea {
		min-height: 40px;
		padding: 6px 10px;
		border: 1px solid var(--ops-line);
		border-radius: 6px;
		font: inherit;
		background: var(--ops-panel);
	}

	.note {
		display: grid;
		gap: 6px;
		font-weight: 600;
		font-size: 14.5px;
	}

	textarea {
		font-weight: 400;
		resize: vertical;
	}

	.note .small,
	.date .small {
		display: inline;
	}

	.pacts {
		display: flex;
		gap: 10px;
	}

	.newreply {
		justify-self: start;
		padding: 0 6px;
		border: 1px solid var(--ops-accent);
		border-radius: 999px;
		color: var(--ops-accent);
		font-size: 12px;
		font-weight: 700;
		line-height: 18px;
	}

	.btn.on {
		border-color: var(--ops-accent) !important;
		color: var(--ops-accent);
	}

	.linkbtn {
		padding: 0;
		border: 0;
		background: none;
		color: var(--ops-accent);
		font: inherit;
		font-size: 13px;
		font-weight: 600;
		cursor: pointer;
	}

	.linkbtn:disabled {
		opacity: 0.6;
	}

	.thread {
		grid-column: 1 / -1;
		display: grid;
		gap: 10px;
		min-width: 0;
	}

	.threadtoggle {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 6px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--ops-ink-2);
		font: inherit;
		font-size: 13.5px;
		font-weight: 600;
		text-align: left;
		cursor: pointer;
	}

	.threadtoggle .small {
		display: inline;
	}

	.job {
		display: grid;
		gap: 8px;
		padding: 12px;
		background: var(--ops-accent-tint);
		border: 1px solid var(--ops-divider);
		border-radius: 10px;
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
		grid-template-columns: minmax(0, 1fr);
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
	}

	li.msg.report {
		border: 2px solid var(--ops-good);
	}

	.msg .text {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.msg .tag {
		margin-left: 6px;
		color: var(--ops-good);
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

	.msghead {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 10px;
	}

	.panel input:not([type='radio']):not([type='checkbox']):not([type='date']):not([type='hidden']) {
		min-height: 40px;
		padding: 6px 10px;
		border: 1px solid var(--ops-line);
		border-radius: 6px;
		font: inherit;
		font-weight: 400;
		background: var(--ops-panel);
		width: 100%;
	}

	.fixedlines {
		display: grid;
		gap: 6px;
	}

	.fixedlines summary {
		display: list-item;
		cursor: pointer;
	}

	.fixedlines pre {
		margin: 0;
		padding: 8px 10px;
		border: 1px dashed var(--ops-line);
		border-radius: 6px;
		font: inherit;
		font-size: 13px;
		color: var(--ops-ink-2);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.flow {
		display: grid;
		gap: 10px;
	}

	.steps {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
		gap: 12px;
	}

	.step {
		--step: var(--ops-offline);
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: 10px;
		padding: 14px;
		font-size: 14px;
	}

	.step b {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.step b::before {
		content: '';
		width: 10px;
		height: 10px;
		border-radius: 50%;
		background: var(--step);
	}

	.step p {
		margin-top: 4px;
		color: var(--ops-ink-2);
	}

	.step.open {
		--step: var(--ops-danger);
	}

	.step.sent {
		--step: var(--ops-warn-fill);
	}

	.step.res {
		--step: var(--ops-good);
	}

	/* Mid widths: "first seen" and the buttons go under the issue, so the name and description keep room. */
	@media (max-width: 1000px) {
		.panel {
			left: 0;
			top: auto;
			width: auto;
			max-height: 88vh;
			border-left: 0;
			border-top: 1px solid var(--ops-accent);
			border-radius: 16px 16px 0 0;
		}
	}

	@media (max-width: 760px) {
		li {
			grid-template-columns: auto 24px minmax(0, 1fr) 44px;
			padding: 8px 6px 8px 14px;
		}

		li.nopick {
			grid-template-columns: 24px minmax(0, 1fr) 44px;
		}

		.when {
			grid-column: -3;
			grid-row: 2;
		}

		.more {
			grid-column: -2;
			grid-row: 1;
			width: 44px;
			height: 44px;
		}

		li.msg {
			max-width: 100%;
		}

		.btn {
			min-height: 44px;
		}
	}
</style>
