<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { appConfig } from '$lib/appConfig';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const d = $derived(data.doc);

	const KIND: Record<string, string> = { PDF: 'PDF', DOCX: 'Word document', MSG: 'Email', KMZ: 'Map file', SPREADSHEET: 'Spreadsheet', PRESENTATION: 'Slides', OTHER: 'File' };
	const partWord = $derived(d.kind === 'PDF' ? 'Page' : d.kind === 'PRESENTATION' ? 'Slide' : 'Part');

	const dateText = (iso: string | null) =>
		iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'No date';
	const sentText = (iso: string | null) =>
		iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/Denver' }) + ' MT' : null;
	const size = (b: number | null) => (b === null ? null : b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

	const why = $derived(
		d.extraction === 'NO_TEXT'
			? 'This is a scanned file, and its text hasn’t been read yet. To see it, open it in Dropbox, in the folder shown above.'
			: d.extraction === 'UNSUPPORTED'
				? 'This kind of file (or a file this large) isn’t read by the sync, so there’s no text to show. To see it, open it in Dropbox, in the folder shown above.'
				: d.extraction === 'FAILED'
					? 'The sync couldn’t read this file. To see it, open it in Dropbox, in the folder shown above.'
					: null
	);
</script>

<svelte:head>
	<title>{d.name} · Documents · {appConfig.displayName}</title>
</svelte:head>

<div class="ops doc">
	<main class="body">
		<div>
			<a class="back" href={data.group ? `/documents?g=${data.group.key}` : '/documents'}>{data.group ? data.group.title : 'Documents'}</a>
			<h1>{d.name}</h1>
			<p class="sub">
				{KIND[d.kind] ?? 'File'} · in <b>{d.folder || 'the top folder'}</b> · changed {dateText(d.modifiedAt)}{#if size(d.sizeBytes)} · {size(d.sizeBytes)}{/if}
			</p>
		</div>

		<section class="card facts" aria-label="About this file">
			{#if d.email}
				<dl>
					{#if d.email.subject}<dt>Subject</dt><dd>{d.email.subject}</dd>{/if}
					{#if d.email.from}<dt>From</dt><dd>{d.email.from}</dd>{/if}
					{#if sentText(d.email.sentAt)}<dt>Sent</dt><dd>{sentText(d.email.sentAt)}</dd>{/if}
				</dl>
			{/if}
			<div class="line">
				<span class="lbl">Wells</span>
				{#if data.wells.length}
					<span class="wells">
						{#each data.wells as w (w.key)}<a class="well" href="/wells/{encodeURIComponent(w.key)}">{w.name}</a>{/each}
					</span>
				{:else}
					<span class="muted">Not linked to a well</span>
				{/if}
			</div>
			{#if d.parent}
				<div class="line"><span class="lbl">Attached to</span><a href="/documents/{d.parent.id}">{d.parent.name}</a></div>
			{/if}
			{#if d.attachments.length}
				<div class="line">
					<span class="lbl">Attachments</span>
					<span class="atts">{#each d.attachments as a (a.id)}<a href="/documents/{a.id}">{a.name}</a>{/each}</span>
				</div>
			{/if}
			{#if d.extractionNote}<p class="note">{d.extractionNote}</p>{/if}
		</section>

		{#if data.summary}
			<section class="card summary" aria-labelledby="sum-h" aria-live="polite">
				<h2 id="sum-h">What’s in this file</h2>
				{#await data.summary}
					<p class="muted">Reading the file… The first time someone opens a file this takes a few seconds.</p>
				{:then s}
					{#if s.state === 'ok'}
						<p class="what">{s.summary}</p>
						{#if s.facts.length}
							<dl class="keyfacts">
								{#each s.facts as f, i (i)}
									{@const at = f.indexOf(': ')}
									{#if at > 0 && at < 40}
										<dt>{f.slice(0, at)}</dt>
										<dd>{f.slice(at + 2)}</dd>
									{:else}
										<dd class="wide">{f}</dd>
									{/if}
								{/each}
							</dl>
						{/if}
						<p class="lbl foot">
							Written by Claude from the file’s text{s.pagesRead < s.pageCount ? `, first ${s.pagesRead} of ${s.pageCount} ${partWord.toLowerCase()}s only` : ''}. Check the file in Dropbox (the folder is shown above) before relying on a number or date.
						</p>
					{:else if s.state === 'unavailable' && s.reason === 'no_text'}
						<p class="muted">There’s no text in this file to summarize.</p>
					{:else}
						<p class="muted">The summary couldn’t be written just now. Reload to try again.</p>
					{/if}
				{/await}
			</section>
		{/if}

		{#if why}
			<p class="banner" role="status">{why}</p>
		{:else if data.canSummarize}
			<!-- The summary stands in for the text. -->
		{:else if data.pages.length === 0}
			<p class="banner" role="status">There’s no text in this file{data.from > 1 ? ' past this point' : ''}.</p>
		{:else}
			<section class="card text" aria-label="The file’s text">
				<p class="lbl hint">The text as the sync read it. Layout, pictures and signatures aren’t shown; open the file in Dropbox (the folder is shown above) for those.</p>
				{#if data.from > 1}<p class="more"><a href="?">Back to the start</a></p>{/if}
				{#each data.pages as p (p.n)}
					<article>
						{#if d.pageCount > 1}<h2 class="lbl">{partWord} {p.n} of {d.pageCount}</h2>{/if}
						<pre>{p.text}</pre>
					</article>
				{/each}
				{#if data.next}<p class="more"><a href="?from={data.next}">Show more, from {partWord.toLowerCase()} {data.next}</a></p>{/if}
			</section>
		{/if}
	</main>
</div>

<style>
	.doc {
		min-height: auto;
	}

	.body {
		max-width: 980px;
		margin: 0 auto;
		padding: 28px clamp(16px, 2.5vw, 24px) 40px;
		display: flex;
		flex-direction: column;
		gap: 18px;
	}

	.back {
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-accent);
	}

	.back::before {
		content: '‹ ';
	}

	h1 {
		margin-top: 6px;
		font-size: 26px;
		font-weight: 700;
		letter-spacing: -0.02em;
		overflow-wrap: anywhere;
	}

	.sub {
		margin-top: 4px;
		color: var(--ops-muted);
		overflow-wrap: anywhere;
	}

	.sub b {
		color: var(--ops-ink);
		font-weight: 600;
	}

	/* `.card` is also a global class (app.css): reset its padding, margin and shadow here. */
	.card {
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
		padding: 0;
		margin: 0;
		box-shadow: none;
	}

	.summary {
		padding: 20px 22px;
	}

	.summary h2 {
		font-size: 17px;
		font-weight: 700;
	}

	.summary .what {
		margin-top: 10px;
		max-width: 72ch;
		font-size: 16px;
		line-height: 1.6;
	}

	/* Key facts: label column and value column, one fact per row. */
	.keyfacts {
		margin: 18px 0 0;
		padding-top: 14px;
		border-top: 1px solid var(--ops-divider);
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 8px 20px;
		font-size: 14px;
		line-height: 1.45;
	}

	.keyfacts dt {
		color: var(--ops-muted);
		font-weight: 600;
	}

	.keyfacts dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.keyfacts .wide {
		grid-column: 1 / -1;
	}

	.summary .foot {
		margin-top: 16px;
	}

	@media (max-width: 560px) {
		.keyfacts {
			grid-template-columns: 1fr;
			gap: 2px;
		}

		.keyfacts dd {
			margin-bottom: 8px;
		}
	}

	.facts {
		padding: 16px 18px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	dl {
		display: grid;
		grid-template-columns: 90px 1fr;
		gap: 4px 12px;
		margin: 0;
		font-size: 14px;
	}

	dt {
		color: var(--ops-muted);
	}

	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.line {
		display: grid;
		grid-template-columns: 90px 1fr;
		gap: 12px;
		align-items: baseline;
		font-size: 14px;
	}

	.line a {
		color: var(--ops-accent);
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.lbl {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.muted {
		color: var(--ops-muted);
	}

	.wells,
	.atts {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 12px;
	}

	.well {
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--ops-accent-soft);
		font-size: 13px;
		text-decoration: none;
		white-space: nowrap;
	}

	.note {
		font-size: 13px;
		color: var(--ops-warn-ink);
	}

	.banner {
		padding: 12px 16px;
		border-radius: 10px;
		background: var(--ops-warn-soft);
		color: var(--ops-warn-ink);
		font-size: 14px;
	}

	.text {
		padding: 16px 18px;
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	article {
		border-top: 1px solid var(--ops-divider);
		padding-top: 12px;
	}

	article h2 {
		margin-bottom: 6px;
		font-weight: 600;
	}

	pre {
		margin: 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		font-family: inherit;
		font-size: 15px;
		line-height: 1.55;
		color: var(--ops-ink);
	}

	.more a {
		font-weight: 600;
		color: var(--ops-accent);
	}

	@media (max-width: 720px) {
		h1 {
			font-size: 22px;
		}
	}
</style>
