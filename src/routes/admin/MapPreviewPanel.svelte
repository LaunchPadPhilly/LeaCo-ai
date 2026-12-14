<script lang="ts">
	import { enhance } from '$app/forms';
	import LandPreviewMap from '$lib/components/ops/map/LandPreviewMap.svelte';
	import { changedSourcesMany, type MapPreview } from '$lib/leaco/ops/landDiff';

	/**
	 * Admin → Map: what adding files (or folders) to the map, or taking listed entries off, would
	 * change, drawn on a map and in plain lines, with the button that saves it. One file, or the
	 * files ticked in the list, all in one change. Nothing is saved until that button; the change
	 * goes through the same setMapSources action as the list.
	 */
	type FileInfo = { modifiedAt: string | null; firstSeenAt: string; shapes: number; places: number } | null;
	/** Claude's suggestion for this file, when it made one (Admin → Map's Suggested list). */
	type Suggestion = { label: string; property: string | null; reason: string } | null;
	let {
		paths,
		op,
		sources,
		file,
		suggestion = null,
		unsaved,
		onclose
	}: { paths: string[]; op: 'add' | 'remove'; sources: string[]; file: FileInfo; suggestion?: Suggestion; unsaved: boolean; onclose: () => void } = $props();

	let preview = $state<MapPreview | null>(null);
	let failed = $state<string | null>(null);
	let busy = $state(false);

	const key = $derived(`${op}:${paths.join('\n')}`);
	$effect(() => {
		const want = key;
		preview = null;
		failed = null;
		const q = new URLSearchParams({ op });
		for (const p of paths) q.append('path', p);
		fetch(`/admin/map/preview?${q}`)
			.then(async (res) => {
				const body = await res.json().catch(() => null);
				if (key !== want) return; // moved on to other files meanwhile
				if (!res.ok) failed = (body && typeof body.message === 'string' && body.message) || 'Couldn’t work out the change.';
				else preview = body as MapPreview;
			})
			.catch(() => {
				if (key === want) failed = 'Couldn’t reach the server. Try again.';
			});
	});

	const next = $derived(changedSourcesMany(sources, paths, op).join('\n'));
	const many = $derived(paths.length > 1);
	const nameOf = (p: string) => p.split('/').pop() ?? p;
	const name = $derived(nameOf(paths[0] ?? ''));
	const folder = $derived(paths[0]?.includes('/') ? paths[0].slice(0, paths[0].lastIndexOf('/')) : '');
	const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'not known');
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<aside class="panel" aria-labelledby="mp-title">
	<div class="phead">
		<div>
			<h2 id="mp-title">{op === 'add' ? (many ? `Add ${paths.length} files to the map?` : 'Add to the map?') : many ? `Take ${paths.length} files off the map?` : 'Take off the map?'}</h2>
			{#if many}
				<ul class="files">
					{#each paths as p (p)}<li title={p}>{nameOf(p)}</li>{/each}
				</ul>
			{:else}
				<p class="file"><b>{name}</b>{#if folder}<span class="small">{folder}</span>{/if}</p>
			{/if}
			{#if file && !many}
				<p class="small">
					Changed in Dropbox {day(file.modifiedAt)} · first synced {day(file.firstSeenAt)} · {file.shapes}
					{file.shapes === 1 ? 'outline or line' : 'outlines and lines'}, {file.places} placemarks
				</p>
			{/if}
		</div>
		<button type="button" class="x" aria-label="Close" onclick={onclose}>
			<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
		</button>
	</div>

	{#if suggestion && !many}
		<p class="claude"><b>Claude: {suggestion.label}{suggestion.property ? ` · ${suggestion.property}` : ''}.</b> {suggestion.reason}</p>
	{/if}

	{#if failed}
		<p class="banner bad" role="alert">{failed}</p>
	{:else if !preview}
		<p class="small" aria-live="polite">Working out what changes…</p>
	{:else}
		<LandPreviewMap {preview} />
		<section aria-labelledby="mp-what">
			<h3 id="mp-what">What changes</h3>
			{#if preview.noChange}
				<p class="nochange">
					Nothing on the map changes. {preview.own.length
						? `Every shape in ${many ? 'them' : 'it'} is already drawn from another listed file that is newer or says better where it belongs.`
						: many
							? 'They hold no land the map can place.'
							: 'It holds no land the map can place.'}
				</p>
			{:else}
				<ul class="what">
					{#each preview.summary as line (line)}<li>{line}</li>{/each}
				</ul>
				{#if preview.replaced.length}
					<p class="small">A replaced shape is the same named area in two files. The map draws one copy: the one that says better which property it belongs to, then the newer file.</p>
				{/if}
			{/if}
		</section>
	{/if}

	{#if unsaved}
		<p class="banner info">You have unsaved edits in the list. They aren’t part of this preview, and saving here replaces them.</p>
	{/if}

	<p class="small">Who changed the list, and when, goes in the activity log. Open maps pick the change up within a few minutes.</p>

	<form
		method="POST"
		action="?/setMapSources"
		class="pacts"
		use:enhance={() => {
			busy = true;
			return async ({ result, update }) => {
				await update({ reset: false });
				busy = false;
				if (result.type === 'success') onclose();
			};
		}}
	>
		<input type="hidden" name="sources" value={next} />
		<button type="submit" class="btn primary" disabled={busy || !preview}>{op === 'add' ? (many ? `Add ${paths.length} to map` : 'Add to map') : many ? `Take ${paths.length} off map` : 'Take off map'}</button>
		<button type="button" class="btn" onclick={onclose}>Cancel</button>
	</form>
</aside>

<style>
	.claude {
		margin: 0;
		padding: 10px 12px;
		border-radius: 8px;
		background: var(--ops-accent-soft);
		color: var(--ops-ink-2);
		font-size: 13px;
		line-height: 1.45;
	}

	.claude b {
		color: var(--ops-ink);
	}

	/* Desktop: a card docked beside the file list (Admin → Map's side column), so the list
	   stays in view. Narrow screens: a bottom sheet over the page. */
	.panel {
		max-height: calc(100vh - 32px);
		overflow-y: auto;
		overscroll-behavior: contain;
		display: grid;
		align-content: start;
		gap: 14px;
		padding: 18px 20px 0;
		background: var(--ops-panel);
		border: 1px solid var(--ops-line);
		border-radius: var(--ops-radius);
	}

	.phead {
		display: flex;
		justify-content: space-between;
		align-items: flex-start;
		gap: 12px;
	}

	h2 {
		font-size: 19px;
		font-weight: 650;
	}

	h3 {
		font-size: 14.5px;
		font-weight: 650;
		margin-bottom: 6px;
	}

	.file {
		margin-top: 6px;
		overflow-wrap: anywhere;
	}

	.file .small {
		display: block;
	}

	.files {
		display: grid;
		gap: 2px;
		max-height: 120px;
		overflow-y: auto;
		margin: 6px 0 0;
		padding-left: 18px;
		font-size: 13.5px;
		overflow-wrap: anywhere;
	}

	.small {
		font-size: 13px;
		color: var(--ops-muted);
	}

	.x {
		flex: none;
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

	.x:hover {
		background: var(--ops-bg);
		color: var(--ops-ink);
	}

	.what {
		display: grid;
		gap: 6px;
		margin: 0;
		padding-left: 18px;
		font-size: 14.5px;
	}

	.nochange {
		font-size: 14.5px;
		color: var(--ops-ink-2);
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

	.banner.info {
		background: var(--ops-accent-soft);
		color: var(--ops-accent-hover);
	}

	.pacts {
		position: sticky;
		bottom: 0;
		display: flex;
		gap: 10px;
		padding: 12px 0 16px;
		background: var(--ops-panel);
		border-top: 1px solid var(--ops-divider);
	}

	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding: 0 14px;
		border: 1px solid var(--ops-line);
		border-radius: 8px;
		background: var(--ops-panel);
		font: inherit;
		font-size: 14px;
		font-weight: 600;
		color: var(--ops-ink);
		cursor: pointer;
		white-space: nowrap;
	}

	.btn.primary {
		flex: 1;
		background: var(--ops-accent);
		border-color: var(--ops-accent);
		color: var(--ops-on-fill);
	}

	.btn:disabled {
		opacity: 0.6;
		cursor: default;
	}

	@media (max-width: 1000px) {
		.panel {
			position: fixed;
			right: 0;
			bottom: 0;
			left: 0;
			z-index: 50;
			max-height: 90vh;
			border: 0;
			border-top: 1px solid var(--ops-line);
			border-radius: 16px 16px 0 0;
			box-shadow: var(--ops-shadow-float);
		}
	}
</style>
