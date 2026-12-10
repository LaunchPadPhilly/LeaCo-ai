<script lang="ts">
	import '$lib/components/ops/ops.css';
	import { appConfig } from '$lib/appConfig';
	import { GROUPS } from '$lib/leaco/documents/library';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const f = $derived(data.filters);
	const groupTitle = (key: string | null) => GROUPS.find((g) => g.key === key)?.title ?? 'Other files';

	/** A link to this page with some filters changed (null removes one); the page number resets. */
	function href(change: Partial<{ g: string | null; loc: string | null; well: string | null; q: string | null; page: number | null }>) {
		const next: Record<string, string | number | null> = { g: f.group, loc: f.area, well: f.well, q: f.q || null, page: null, ...change };
		const p = new URLSearchParams();
		for (const [k, v] of Object.entries(next)) if (v !== null && v !== '') p.set(k, String(v));
		return p.size ? `?${p}` : '/documents';
	}

	const dateText = (iso: string | null) =>
		iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'No date';

	const KIND: Record<string, string> = { PDF: 'PDF', DOCX: 'Word', MSG: 'Email', KMZ: 'Map', SPREADSHEET: 'Spreadsheet', PRESENTATION: 'Slides', OTHER: 'File' };
	const READ_NOTE: Record<string, string> = {
		NO_TEXT: 'Scanned: text not read yet',
		UNSUPPORTED: 'Can’t be shown here',
		FAILED: 'Couldn’t be read'
	};

	const heading = $derived(
		[f.group ? groupTitle(f.group) : null, f.well ? (data.wellNames[f.well] ?? f.well) : null, f.q ? `“${f.q}”` : null].filter(Boolean).join(' · ')
	);
</script>

<svelte:head>
	<title>Documents · {appConfig.displayName}</title>
</svelte:head>

<div class="ops docs">
	<main class="body">
		<div class="top">
			<div>
				<h1>Documents</h1>
				<p class="sub">LeaCo’s Dropbox files, sorted so they’re easy to find. Open a file to read it here; a file about a well also shows on that well’s page.</p>
			</div>
			<form method="GET" class="search" role="search">
				{#if f.group}<input type="hidden" name="g" value={f.group} />{/if}
				{#if f.area}<input type="hidden" name="loc" value={f.area} />{/if}
				{#if f.well}<input type="hidden" name="well" value={f.well} />{/if}
				<label>
					<span class="ops-sr">Search file and folder names</span>
					<input type="search" name="q" value={f.q} placeholder="Search file names" />
				</label>
				<button type="submit" class="btn">Search</button>
			</form>
		</div>

		{#if data.problem}
			<p class="banner" role="status">{data.problem}</p>
		{:else}
			<nav class="chips" aria-label="Property">
				<a class="chip" href={href({ loc: null })} aria-current={f.area === null ? 'true' : undefined}>All properties</a>
				{#each data.properties as p (p.key)}
					<a class="chip" href={href({ loc: p.key })} aria-current={f.area === p.key ? 'true' : undefined}>{p.name}</a>
				{/each}
			</nav>

			{#if !data.list}
				<ul class="grid">
					{#each data.groups as g (g.key)}
						<li>
							<a class="card tile" href={href({ g: g.key })}>
								<span class="thead">
									<h2>{g.title}</h2>
									<span class="ops-num count">{g.count}</span>
								</span>
								<span class="blurb">{g.blurb}</span>
								<span class="lbl">{g.count ? `Newest ${dateText(g.newest)}` : f.area ? 'None for this property' : 'None yet'}</span>
							</a>
						</li>
					{/each}
				</ul>
				<p class="foot lbl">
					Files are sorted by the words in their names and folders, so a few may sit in the wrong group, and files that fit no group only turn up in a search.
				</p>
			{:else}
				<section class="card list" aria-labelledby="list-h">
					<div class="lhead">
						<div>
							<a class="back" href={href({ g: null, well: null, q: null })}>All documents</a>
							<h2 id="list-h">{heading}</h2>
						</div>
						<span class="lbl">{data.list.total === 1 ? '1 file' : `${data.list.total} files`}, newest first</span>
					</div>

					{#if data.list.total === 0}
						<p class="none">No files match. <a href={href({ q: null, loc: null })}>Clear the search and property</a></p>
					{:else}
						<ul class="rows">
							{#each data.list.docs as d (d.id)}
								<li class="row">
									<span class="kind">{KIND[d.kind] ?? 'File'}</span>
									<span class="main">
										<a class="name" href="/documents/{d.id}">{d.name}</a>
										<span class="lbl folder">{d.folder || 'Top folder'}{!f.group && d.group ? ` · ${groupTitle(d.group)}` : ''}</span>
										{#if READ_NOTE[d.extraction]}<span class="lbl warn">{READ_NOTE[d.extraction]}</span>{/if}
									</span>
									<span class="wells">
										{#each d.wells as k (k)}<a class="well" href="/wells/{encodeURIComponent(k)}">{data.wellNames[k] ?? k}</a>{/each}
										{#if d.moreWells}<span class="lbl">+{d.moreWells} more</span>{/if}
									</span>
									<span class="date ops-num">{dateText(d.modifiedAt)}</span>
								</li>
							{/each}
						</ul>
						{#if data.list.pages > 1}
							<nav class="pager" aria-label="Pages">
								{#if data.list.page > 1}<a href={href({ page: data.list.page - 1 })}>Newer</a>{:else}<span></span>{/if}
								<span class="lbl">Page {data.list.page} of {data.list.pages}</span>
								{#if data.list.page < data.list.pages}<a href={href({ page: data.list.page + 1 })}>Older</a>{:else}<span></span>{/if}
							</nav>
						{/if}
					{/if}
				</section>
			{/if}
		{/if}
	</main>
</div>

<style>
	.docs {
		min-height: auto;
	}

	.body {
		max-width: 1360px;
		margin: 0 auto;
		padding: 28px clamp(16px, 2.5vw, 24px) 40px;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}

	h1 {
		font-size: 28px;
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.top {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 16px;
		flex-wrap: wrap;
	}

	.sub {
		margin-top: 4px;
		color: var(--ops-muted);
		max-width: 680px;
	}

	.search {
		display: flex;
		gap: 8px;
	}

	input[type='search'] {
		min-height: 40px;
		width: 260px;
		box-sizing: border-box;
		padding: 0 12px;
		border: 1px solid var(--ops-control-line);
		border-radius: 8px;
		background: var(--ops-panel);
		font: inherit;
		font-size: 14px;
		color: var(--ops-ink);
	}

	.btn {
		min-height: 40px;
		padding: 0 16px;
		border: 0;
		border-radius: 8px;
		background: var(--ops-accent);
		color: var(--ops-on-fill);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}

	.banner {
		padding: 12px 16px;
		border-radius: 10px;
		background: var(--ops-warn-soft);
		color: var(--ops-warn-ink);
		font-size: 14px;
	}

	.chips {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 14px;
		border: 1px solid var(--ops-line);
		border-radius: 999px;
		background: var(--ops-panel);
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-ink-2);
		text-decoration: none;
		white-space: nowrap;
	}

	.chip[aria-current='true'] {
		background: var(--ops-accent);
		border-color: var(--ops-accent);
		color: var(--ops-on-fill);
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

	.grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
		gap: 14px;
	}

	.tile {
		display: flex;
		flex-direction: column;
		gap: 8px;
		height: 100%;
		box-sizing: border-box;
		padding: 18px;
		color: inherit;
		text-decoration: none;
	}

	.tile:hover {
		border-color: var(--ops-accent);
	}

	.tile:focus-visible {
		outline: 2px solid var(--ops-accent);
		outline-offset: 2px;
	}

	.thead {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 12px;
	}

	.tile h2 {
		font-size: 18px;
		font-weight: 600;
		color: var(--ops-accent);
	}

	.count {
		font-size: 22px;
		font-weight: 600;
	}

	.blurb {
		font-size: 14px;
		color: var(--ops-ink-2);
		flex: 1;
	}

	.lbl {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.foot {
		max-width: 760px;
	}

	.list {
		overflow: hidden;
	}

	.lhead {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 12px;
		flex-wrap: wrap;
		padding: 16px 18px 12px;
		border-bottom: 1px solid var(--ops-line);
	}

	.back {
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-accent);
	}

	.back::before {
		content: '‹ ';
	}

	.lhead h2 {
		margin-top: 4px;
		font-size: 20px;
		font-weight: 700;
	}

	.none {
		padding: 18px;
		font-size: 14px;
		color: var(--ops-muted);
	}

	.none a {
		color: var(--ops-accent);
		font-weight: 600;
	}

	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		display: grid;
		grid-template-columns: 96px minmax(0, 1fr) minmax(0, 260px) 110px;
		gap: 14px;
		align-items: baseline;
		padding: 12px 18px;
		border-top: 1px solid var(--ops-divider);
	}

	.row:first-child {
		border-top: 0;
	}

	.kind {
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--ops-muted);
	}

	.main {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.name {
		font-weight: 600;
		color: var(--ops-accent);
		overflow-wrap: anywhere;
	}

	.folder {
		overflow-wrap: anywhere;
	}

	.warn {
		color: var(--ops-warn-ink);
	}

	.wells {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		align-items: baseline;
	}

	.well {
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--ops-accent-soft);
		color: var(--ops-accent);
		font-size: 13px;
		font-weight: 600;
		text-decoration: none;
		white-space: nowrap;
	}

	.date {
		font-size: 14px;
		text-align: right;
		color: var(--ops-ink-2);
	}

	.pager {
		display: flex;
		justify-content: space-between;
		align-items: center;
		padding: 12px 18px;
		border-top: 1px solid var(--ops-line);
	}

	.pager a {
		font-weight: 600;
		color: var(--ops-accent);
	}

	@media (max-width: 720px) {
		h1 {
			font-size: 24px;
		}

		.search,
		input[type='search'] {
			width: 100%;
		}

		.chips {
			flex-wrap: nowrap;
			overflow-x: auto;
		}

		.row {
			grid-template-columns: 1fr auto;
			gap: 6px 12px;
		}

		.kind {
			grid-column: 1;
		}

		.date {
			grid-column: 2;
			grid-row: 1;
		}

		.main,
		.wells {
			grid-column: 1 / -1;
		}
	}
</style>
