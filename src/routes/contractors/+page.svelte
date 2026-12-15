<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { enhance } from '$app/forms';
	import { appConfig } from '$lib/appConfig';
	import ContractorStatus from '$lib/components/ops/ContractorStatus.svelte';
	import { sinceText } from '$lib/leaco/issues/labels';
	import type { PageProps } from './$types';

	/**
	 * The Contractors page (/issues/contractors redirects here): the people LeaCo texts about
	 * issues and who is free. Opens for See or Manage contractors (the list shows phone numbers);
	 * only managers add, edit and remove. Each name opens the contractor's own page.
	 */
	let { data, form }: PageProps = $props();
	const rows = $derived(data.rows);
	const canManage = $derived(data.canManage);
	const message = $derived(form && 'message' in form ? form.message : null);
	const done = $derived(form && 'done' in form ? form.done : null);

	type Row = (typeof rows)[number];
	/** null: form closed; 'new': adding; otherwise the contractor being edited. */
	let editing = $state<Row | 'new' | null>(null);
	let name = $state('');
	let company = $state('');
	let phone = $state('');
	let consent = $state('');
	let busy = $state(false);

	function open(target: Row | 'new') {
		editing = target;
		name = target === 'new' ? '' : target.name;
		company = target === 'new' ? '' : (target.company ?? '');
		phone = target === 'new' ? '' : target.phone;
		consent = target === 'new' ? '' : target.consentMethod;
	}

	const DELIVERY: Record<string, string> = { queued: 'Sending', accepted: 'Sending', sending: 'Sending', sent: 'Sent', delivered: 'Delivered', undelivered: 'Not delivered', failed: 'Failed' };
	const dayText = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
	const ago = (iso: string) => {
		const s = sinceText(iso);
		return s === 'just now' ? s : `${s} ago`;
	};

	const submitted = () => {
		busy = true;
		return async ({ result, update }: { result: { type: string }; update: () => Promise<void> }) => {
			await update();
			busy = false;
			if (result.type === 'success') editing = null;
		};
	};
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && editing && (editing = null)} />

<svelte:head>
	<title>Contractors · {appConfig.displayName}</title>
</svelte:head>

<div class="ops">
<main class="contractors">
	<div class="title">
		<div>
			<h1>Contractors</h1>
			<p>The people LeaCo texts about issues, and who is free right now. Open a name to see their jobs and texts. Anyone added here shows up in the Assign panel on the Issues page, which can add someone too.</p>
		</div>
		{#if canManage}<button type="button" class="btn primary" onclick={() => open('new')}>Add contractor</button>{/if}
	</div>

	{#if message}<p class="banner bad" role="alert">{message}</p>{/if}
	{#if done}<p class="banner ok" role="status">{done}</p>{/if}

	<div class="layout" class:with-form={editing !== null}>
		<section class="list" aria-label="Saved contractors">
			{#if rows.length === 0}
				<p class="empty">No contractors yet. Add one here, or with “New contractor…” in the Assign panel on the Issues page.</p>
			{:else}
				<div class="row head" aria-hidden="true"><span>Contractor</span><span>Mobile</span><span>Agreed to texts</span><span>Status</span><span>Last texted</span><span></span></div>
				<ul>
					{#each rows as c (c.id)}
						<li class="row" class:stopped={c.optedOutAt} class:on={editing !== null && editing !== 'new' && editing.id === c.id}>
							<span><a class="cname" href="/contractors/{c.id}">{c.name}</a><span class="small">{c.company ?? 'No company'}</span></span>
							<span class="ops-num">{c.phone}</span>
							<span>{c.consentMethod}<span class="small">{dayText(c.consentAt)}{c.addedBy ? ` · added by ${c.addedBy}` : ''}</span></span>
							<span class="status">
								{#if c.availability}<ContractorStatus availability={c.availability} detail={c.availability.status !== 'available'} />{:else}<span class="small">Status not available</span>{/if}
								<span class="small">{c.totalJobs ? `${c.totalJobs} ${c.totalJobs === 1 ? 'job' : 'jobs'} in all` : 'No jobs yet'}</span>
							</span>
							<span>
								{#if c.optedOutAt}
									<span class="tag">Replied STOP</span><span class="small">{dayText(c.optedOutAt)} · call instead</span>
								{:else if c.lastTextedAt}
									{ago(c.lastTextedAt)}{#if c.lastDelivery}<span class="small">{DELIVERY[c.lastDelivery] ?? c.lastDelivery}</span>{/if}
								{:else}—{/if}
							</span>
							<span class="acts">
								{#if canManage}
									<button type="button" class="btn" onclick={() => open(c)}>Edit</button>
									{#if c.totalJobs === 0 && !c.lastTextedAt}
										<form method="POST" action="?/removeContractor" use:enhance={submitted}>
											<input type="hidden" name="id" value={c.id} />
											<button type="submit" class="btn danger" disabled={busy}>Remove</button>
										</form>
									{/if}
								{/if}
							</span>
						</li>
					{/each}
				</ul>
			{/if}
		</section>

		{#if editing}
			<aside class="panel" aria-labelledby="contractor-form-title">
				<form method="POST" action={editing === 'new' ? '?/addContractor' : '?/editContractor'} use:enhance={submitted}>
					{#if editing !== 'new'}<input type="hidden" name="id" value={editing.id} />{/if}
					<div class="phead">
						<h2 id="contractor-form-title">{editing === 'new' ? 'Add a contractor' : `Edit ${editing.name}`}</h2>
						<button type="button" class="x" aria-label="Close" onclick={() => (editing = null)}>
							<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
						</button>
					</div>
					<label class="field">Name<input name="name" required maxlength="120" bind:value={name} autocomplete="off" /></label>
					<label class="field"><span>Company <span class="small inline">(optional)</span></span><input name="company" maxlength="120" bind:value={company} autocomplete="off" /></label>
					<label class="field">Mobile number<input name="phone" type="tel" inputmode="tel" required maxlength="24" placeholder="(505) 555-0142" bind:value={phone} autocomplete="off" /></label>
					<label class="field">How did they agree to texts?<input name="consent" required minlength="3" maxlength="200" placeholder="Said yes on the phone, Dec 4" bind:value={consent} autocomplete="off" /></label>
					<p class="small">Only add people who said yes to work texts from LeaCo. Carriers require a record of it. A new number needs a new “yes”.</p>
					<div class="pacts">
						<button type="submit" class="btn primary" disabled={busy}>Save contractor</button>
						<button type="button" class="btn" onclick={() => (editing = null)}>Cancel</button>
					</div>
					<p class="small">Changes go in the activity log without the phone number.</p>
				</form>
			</aside>
		{/if}
	</div>

	<p class="small">A contractor who replies STOP can’t be texted until they reply START. Only contractors who have never been texted can be removed, so past texts and repair reports stay on their issues.</p>
</main>
</div>

<style>
	.contractors {
		max-width: 1360px;
		margin: 0 auto;
		padding: 24px clamp(16px, 2.5vw, 28px) 40px;
		display: grid;
		gap: 18px;
	}

	.title {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 16px;
		flex-wrap: wrap;
	}

	.title h1 {
		font-size: 26px;
		font-weight: 650;
		letter-spacing: -0.01em;
	}

	.title p {
		margin-top: 4px;
		color: var(--ops-muted);
		font-size: 15px;
		max-width: 760px;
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

	.layout {
		display: grid;
		gap: 20px;
		align-items: start;
	}

	.layout.with-form {
		grid-template-columns: minmax(0, 1fr) minmax(320px, 400px);
	}

	.list {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		overflow: hidden;
		min-width: 0;
	}

	.empty {
		padding: 22px 18px;
	}

	ul {
		display: grid;
	}

	.row {
		display: grid;
		/* The last column is fixed so every row's columns line up, whatever buttons it has (Edit, Remove). */
		grid-template-columns: minmax(0, 1.2fr) minmax(0, 0.9fr) minmax(0, 1.2fr) minmax(0, 1.6fr) minmax(0, 0.9fr) 172px;
		gap: 14px;
		align-items: center;
		padding: 14px 18px;
		border-top: 1px solid var(--ops-divider);
		font-size: 14px;
	}

	.row.head {
		border-top: 0;
		padding-block: 10px;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.cname {
		font-weight: 650;
		color: var(--ops-accent);
	}

	.status {
		display: grid;
		gap: 2px;
		min-width: 0;
	}

	.row.on {
		background: var(--ops-accent-tint);
	}

	.row.stopped {
		color: var(--ops-muted);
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

	.tag {
		display: inline-block;
		padding: 0 8px;
		border-radius: 999px;
		background: var(--ops-danger-soft);
		color: var(--ops-danger-ink);
		font-size: 12px;
		font-weight: 700;
		line-height: 20px;
	}

	.acts {
		display: flex;
		gap: 8px;
		justify-content: flex-end;
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 40px;
		padding: 0 14px !important;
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

	.btn.primary {
		background: var(--ops-accent) !important;
		border-color: var(--ops-accent) !important;
		color: var(--ops-on-fill);
		min-height: 44px;
	}

	.btn.danger {
		color: var(--ops-danger);
	}

	.panel {
		background: var(--ops-panel);
		border: 2px solid var(--ops-accent);
		border-radius: var(--ops-radius);
		padding: 18px;
		box-shadow: var(--ops-shadow-float);
		position: sticky;
		top: 16px;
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

	.field {
		display: grid;
		gap: 4px;
		font-weight: 600;
		font-size: 14.5px;
	}

	.field input {
		min-height: 42px;
		padding: 6px 10px;
		border: 1px solid var(--ops-line);
		border-radius: 6px;
		font: inherit;
		font-weight: 400;
		background: var(--ops-panel);
	}

	.pacts {
		display: flex;
		gap: 10px;
	}

	.pacts .btn.primary {
		flex: 1;
	}

	@media (max-width: 1000px) {
		.layout.with-form {
			grid-template-columns: minmax(0, 1fr);
		}

		.panel {
			position: fixed;
			left: 0;
			right: 0;
			bottom: 0;
			top: auto;
			z-index: 50;
			max-height: 88vh;
			overflow-y: auto;
			border-radius: 16px 16px 0 0;
			border-width: 1px;
		}
	}

	@media (max-width: 860px) {
		.row.head {
			display: none;
		}

		.row {
			grid-template-columns: minmax(0, 1fr) auto;
			gap: 4px 12px;
		}

		.row > span:not(.acts) {
			grid-column: 1;
		}

		.acts {
			grid-column: 2;
			grid-row: 1 / span 5;
			flex-direction: column;
			align-self: start;
		}
	}
</style>
